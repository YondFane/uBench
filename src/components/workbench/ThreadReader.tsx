import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import {
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent,
  type KeyboardEvent,
} from "react";
import { localizeMessage, tx } from "../../lib/i18n";
import { editorText, openFilePath, type FileData } from "../../lib/file-document";
import { readMarkdownImage, renderMarkdownPreview } from "../../lib/markdown-preview";
import {
  fileTarget,
  markdownFile,
  systemDocument,
  threadLink,
} from "../../lib/workbench/thread-links";
import { sensitivePath } from "../../lib/workbench/context";
import { gitFileKey } from "../../lib/git-file-status";
import { createPortal } from "react-dom";
import { FileBar, FileTabs, useFileTabs, type Page, type Transfer } from "./ThreadFileTabs";
import { Icon } from "./Icons";
import type { GitPanelHandle } from "../GitPanel";
import type { PanelPreview, ThreadDiff } from "./ThreadChanges";
import type { ThreadExplorer } from "./ThreadExplorer";
import { PanelHandle } from "./ThreadPanelHandle";
import type { ThreadStore } from "../../lib/workbench/threads";
import "./chat.css";
import "./threads.css";
import "./thread-layout.css";
import "./thread-tabs.css";

// Keep only paths of successful previews in memory, scoped to their worktree.
// 仅在内存中按工作目录保存成功预览的文件路径。
const recentFiles = new Map<string, string[]>();

export type SplitReader = ThreadDiff & {
  scope: string;
  directory: string;
  picking: boolean;
  activate: (event: MouseEvent<HTMLElement>) => boolean | undefined;
  recent: string[];
  clearRecent: () => void;
};

export type FileWorkspaceProps = {
  bindExplorer?: (reader?: SplitReader) => void;
  scope?: string;
  onPreview?: ThreadDiff["onPreview"];
  directory: string;
  available: boolean;
  revision?: string;
  explorer: boolean;
  closeExplorer: () => void;
  showLog?: () => void;
  toggleShell?: () => void;
  store: ThreadStore;
  children: ReactNode;
  error: (reason: unknown) => void;
};

type Controls = {
  mac: boolean;
  copy?: (text: string) => Promise<void>;
  openFile?: (path: string, line: number | undefined, directory: string) => void;
};
export function DetachedReader({ directory, page }: Transfer) {
  const [warning, setWarning] = useState("");
  return (
    <div className="dual-workbench tw-reader">
      <div className="tw">
        <main>
          {warning && (
            <div role="alert" className="tw-warning">
              {warning}
              <button onClick={() => setWarning("")}>{tx("关闭")}</button>
            </div>
          )}
          <FileWorkspace
            directory={directory}
            available
            explorer={false}
            closeExplorer={() => {}}
            mac={navigator.platform.includes("Mac")}
            initial={page}
            error={(reason) => setWarning(localizeMessage(reason))}
          />
        </main>
      </div>
    </div>
  );
}
export function FileWorkspace({
  Explorer,
  bindExplorer,
  scope,
  initial,
  mac,
  copy,
  openFile,
  onPreview,
  directory,
  available,
  revision,
  children,
  error,
  explorer,
  closeExplorer,
  showLog,
  toggleShell,
  store,
}: Omit<FileWorkspaceProps, "store" | "children"> &
  Partial<Pick<FileWorkspaceProps, "store" | "children">> &
  Controls & { initial?: Page; Explorer?: typeof ThreadExplorer }) {
  const bar = useContext(FileBar);
  const reader = useFileTabs(
    directory,
    available && (!!initial || !!onPreview),
    error,
    initial,
    bar?.memory,
    scope,
  );
  const { target, picking, setPicking, hide, close, open } = reader;
  const browsing = !!(Explorer && explorer && available && store);
  useLayoutEffect(() => {
    if (!browsing || !target) setPicking(undefined);
    else if (picking === "files") setPicking("panel");
  }, [browsing, target, picking, setPicking]);
  const [recent, setRecent] = useState(() => recentFiles.get(directory) ?? []);
  const clearRecent = useCallback(() => {
    recentFiles.delete(directory);
    setRecent([]);
  }, [directory]);
  useLayoutEffect(() => {
    if (browsing) setRecent(recentFiles.get(directory) ?? []);
  }, [browsing, directory]);
  const remember = useCallback(
    (path: string) => {
      if (sensitivePath(path)) return;
      const key = gitFileKey(directory, path);
      const previous = recentFiles.get(directory) ?? [];
      if (previous[0] === path) return;
      const next = [path, ...previous.filter((item) => gitFileKey(directory, item) !== key)].slice(
        0,
        5,
      );
      recentFiles.delete(directory);
      recentFiles.set(directory, next);
      if (recentFiles.size > 50) recentFiles.delete(recentFiles.keys().next().value!);
      setRecent(next);
    },
    [directory],
  );

  const reading = !!target;
  const frame = useRef<HTMLDivElement>(null);
  const [paneWidth, setPaneWidth] = useState(0);
  const [overlay, setOverlay] = useState(false);
  const covered = reading && overlay && !picking;
  const [diff, setDiff] = useState<PanelPreview>();
  const [expanded, setExpanded] = useState(false);
  const compact = !!initial || paneWidth < 900;
  const fullWidth = reading && (expanded || compact);
  const [diffTarget, setDiffTarget] = useState<HTMLDivElement | null>(null);
  const git = useRef<GitPanelHandle>(null);
  const origin = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (initial && !reading) void getCurrentWindow().close().catch(error);
  }, [initial, reading, error]);
  useLayoutEffect(() => {
    const pane = frame.current;
    if (!reading) {
      setExpanded(false);
      if (origin.current?.isConnected) origin.current.focus({ preventScroll: true });
      origin.current = null;
      return;
    }
    if (!pane) return;
    const sidebar = pane.querySelector<HTMLElement>(":scope > .tw-explorer");
    const header = bar?.slot?.parentElement;
    // Only a docked sidebar takes width from the conversation and reader.
    // 只有停靠的侧栏会占用会话和阅读区的可用宽度。
    const measure = () => {
      const width = pane.clientWidth;
      const floating = !bindExplorer && width > 0 && width <= 820;
      const dock = floating ? 0 : (sidebar?.offsetWidth ?? 0);
      setOverlay(floating);
      setPaneWidth(width - dock);
      header?.style.setProperty("--tw-tree-width", dock + "px");
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(pane);
    if (sidebar) observer?.observe(sidebar);
    return () => {
      observer?.disconnect();
      header?.style.removeProperty("--tw-tree-width");
    };
  }, [reading, browsing, bar?.slot, bindExplorer]);
  useLayoutEffect(() => {
    if (!onPreview || (!diff && !fullWidth)) return;
    onPreview({
      revealFiles: diff ? diff.revealFiles : covered ? () => setPicking("panel") : undefined,
      revealTerminal: () => {
        diff?.revealTerminal();
        if (!fullWidth) return;
        if (!compact) setExpanded(false);
        else {
          origin.current = null;
          hide();
        }
      },
    });
    return () => onPreview();
  }, [diff, fullWidth, compact, covered, onPreview, hide, setPicking]);
  const activate = useCallback(
    (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLElement>("[data-thread-link],[data-thread-path]");
      if (!link) return;
      if (
        "key" in event &&
        (link.tagName === "BUTTON" || (event.key !== "Enter" && event.key !== " "))
      )
        return;
      event.preventDefault();
      const doc = link.closest<HTMLElement>("[data-thread-base]");
      const from = doc?.dataset.threadBase;
      try {
        const next =
          link.dataset.threadPath !== undefined
            ? fileTarget(
                directory,
                link.dataset.threadPath,
                "",
                Number(link.dataset.line) || undefined,
              )
            : threadLink(directory, link.dataset.threadLink ?? "", from);
        if ("url" in next) {
          void invoke("open_external", next).catch(error);
          return;
        }
        if (!available) throw Error(tx("工作目录已失效，请选择其他目录新建会话。"));
        if (!from) origin.current = link;
        open(next, !!from);
        return true;
      } catch (reason) {
        error(reason);
      }
    },
    [directory, available, open, error],
  );
  // A split owns one explorer. Only the focused reader handles its file and diff actions.
  // 整个分屏共用一个资源管理器，只有焦点窗格处理打开文件和查看差异的操作。
  useLayoutEffect(() => {
    if (!bindExplorer || !browsing || !scope) return;
    bindExplorer({
      scope,
      directory,
      activate,
      diffTarget,
      gitRef: git,
      onPreview: setDiff,
      picking: picking === "files",
      recent,
      clearRecent,
    });
    return () => bindExplorer(undefined);
  }, [
    bindExplorer,
    browsing,
    scope,
    directory,
    activate,
    diffTarget,
    picking,
    recent,
    clearRecent,
  ]);
  const fileTabs = (
    <FileTabs
      reader={reader}
      browse={
        bar
          ? () => {
              setPicking("files");
              bar.browse();
            }
          : undefined
      }
    />
  );
  return (
    <div
      ref={frame}
      className="tw-body"
      data-preview={reading || undefined}
      data-reading={fullWidth || undefined}
      data-tree={(browsing && !covered) || undefined}
      onClick={activate}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          (target || explorer) &&
          !(e.target instanceof Element && e.target.closest(".tw-dock,dialog")) &&
          !e.defaultPrevented &&
          !e.nativeEvent.isComposing &&
          !e.currentTarget.querySelector(".tw-compose-pop")
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (
            e.currentTarget.querySelector(
              ".tw-git-preview .git-diff, .tw-git:not([hidden]) .git-diff",
            )
          )
            git.current?.closeDiff();
          else if (
            browsing &&
            ((overlay && !covered) ||
              (e.target instanceof Element && e.target.closest(".tw-explorer")))
          ) {
            closeExplorer();
            e.currentTarget
              .querySelector<HTMLButtonElement>(".tw-doc-title button:last-child")
              ?.focus({ preventScroll: true });
          } else if (target) close();
          else closeExplorer();
        } else activate(e);
      }}
    >
      <div className="tw-conversation" inert={fullWidth}>
        {children}
      </div>
      <div className="tw-git-preview" ref={setDiffTarget} />
      {!bindExplorer && Explorer && explorer && available && store && (
        <Explorer
          onPreview={setDiff}
          diffTarget={diffTarget}
          gitRef={git}
          directory={directory}
          store={store}
          revision={revision}
          hidden={covered}
          picking={picking === "files"}
          recent={recent}
          clearRecent={clearRecent}
          close={closeExplorer}
          showLog={showLog}
          toggleShell={toggleShell}
        />
      )}
      {target && (
        <DocumentPane
          key={JSON.stringify([reader.tab?.id, target, available])}
          reader={reader}
          mac={mac}
          copy={copy}
          openFile={openFile}
          tabs={!fullWidth && !diff && bar?.slot ? createPortal(fileTabs, bar.slot) : fileTabs}
          target={target}
          paneWidth={paneWidth}
          expanded={expanded}
          toggleWidth={compact ? undefined : () => setExpanded(!expanded)}
          onRead={remember}
          directory={directory}
          available={available}
          revision={revision}
          close={close}
          back={reader.back}
        />
      )}
    </div>
  );
}

function DocumentPane({
  target,
  reader,
  mac,
  openFile,
  copy,
  tabs,
  paneWidth,
  expanded,
  toggleWidth,
  onRead,
  directory,
  available,
  revision,
  close,
  back,
}: Pick<FileWorkspaceProps, "directory" | "available" | "revision"> & {
  reader: ReturnType<typeof useFileTabs>;
  tabs: ReactNode;
  target: Page;
  paneWidth: number;
  expanded: boolean;
  toggleWidth?: () => void;
  onRead: (path: string) => void;
  close: () => void;
  back?: () => void;
} & Controls) {
  const { path, line, anchor } = target;
  const [data, setData] = useState<FileData>();
  const [error, setError] = useState("");
  const [refresh, reload] = useState(0);
  const [source, setSource] = useState(target.source ?? !!line);
  const [loading, setLoading] = useState(true);
  const body = reader.body;
  const title = useRef<HTMLButtonElement>(null);
  const full = openFilePath({ directory, path });
  const markdown = markdownFile.test(path) && data?.kind === "text";
  const text = useMemo(() => (data?.kind === "text" ? editorText(data.text) : ""), [data]);
  const rendered = useMemo(
    () =>
      markdown && !source
        ? renderMarkdownPreview(text, { threadLinks: true, highlightFences: true })
        : null,
    [markdown, source, text],
  );
  const at = useMemo(() => {
    if (!source || !line) return;
    let start = 0;
    for (let i = 1; i < line; i++) {
      start = text.indexOf("\n", start) + 1;
      if (!start) return;
    }
    const end = text.indexOf("\n", start);
    return { start, end: end < 0 ? text.length : end };
  }, [source, line, text]);
  useLayoutEffect(() => {
    if (!reader.focusTab.current) title.current?.focus({ preventScroll: true });
    reader.focusTab.current = false;
  }, [reader.focusTab]);
  useEffect(() => {
    if (!available) {
      setError(tx("工作目录已失效，请选择其他目录新建会话。"));
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setError("");
    void invoke<FileData>("file_read", { directory, path })
      .then((next) => {
        if (!alive) return;
        setData(next);
        onRead(path);
      })
      .catch((reason) => {
        if (alive) {
          setData(undefined);
          setError(localizeMessage(reason));
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [directory, path, available, refresh, revision, onRead]);
  useLayoutEffect(() => {
    const container = body.current;
    if (!container) return;
    if (target.scrollTop != null && data && source === (target.source ?? !!line)) {
      container.scrollTop = target.scrollTop;
      container.scrollLeft = target.scrollLeft ?? 0;
      return;
    }
    const slug = (v: string) =>
      v
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, "")
        .replace(/\s+/g, "-");
    let focus = container.querySelector("mark");
    if (anchor && rendered) {
      focus =
        Array.from(container.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")).find(
          (el) => slug(el.textContent ?? "") === slug(anchor),
        ) ?? null;
    }
    if (focus) container.scrollTop = Math.max(0, focus.offsetTop - container.clientHeight * 0.25);
    else container.scrollTop = 0;
  }, [source, at, anchor, rendered, target.scrollTop, !!data]);
  useLayoutEffect(() => {
    if (!loading && target.receipt != null) reader.finish(target.receipt, !!data && available);
  }, [loading, target.receipt, data, available, reader.finish]);
  useEffect(() => {
    const el = body.current;
    if (!el || !rendered) return;
    let alive = true;
    const labels = Array.from(el.querySelectorAll<HTMLElement>("[data-preview-image]")).slice(
      0,
      16,
    );
    void (async () => {
      for (const label of labels) {
        const img = rendered.images[Number(label.dataset.previewImage)];
        if (!img) continue;
        const url = await readMarkdownImage(directory, path, img.source);
        if (!alive) return;
        if (url && label.isConnected) {
          const node = new Image();
          node.src = url;
          node.alt = img.alt;
          node.title = img.title ?? "";
          label.replaceWith(node);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [rendered, directory, path]);
  function action(command: "file_reveal" | "file_open_document") {
    void invoke(command, { directory, path }).catch((e) => setError(localizeMessage(e)));
  }
  return (
    <section
      className="tw-doc"
      aria-label={tx("文件预览")}
      onKeyDown={(e) => {
        if (
          e.code === "KeyW" &&
          (mac ? e.metaKey : e.ctrlKey) &&
          !e.shiftKey &&
          !e.altKey &&
          !e.defaultPrevented &&
          !e.nativeEvent.isComposing
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) close();
        }
      }}
    >
      {toggleWidth && !expanded && <PanelHandle edge="preview" paneWidth={paneWidth} />}
      {tabs}
      <div className="tw-doc-title">
        {back && (
          <button title={tx("上一页")} onClick={back}>
            <Icon name="back" />
          </button>
        )}
        <strong title={full}>
          {directory.split(/[\\/]/).filter(Boolean).at(-1)} / {path}
        </strong>
        {line && <small>{`L${line}`}</small>}
        <button
          title={tx("刷新")}
          disabled={loading || !available}
          onClick={() => reload((n) => n + 1)}
        >
          <Icon name="refresh" />
        </button>
        <button
          className="tw-detach"
          title={tx("移到新窗口")}
          aria-label={tx("移到新窗口")}
          disabled={!available || !data || reader.moving != null}
          onClick={() => void reader.move(reader.tab!.id, "new")}
        >
          <Icon name="newWindow" />
        </button>
        {!openFile && (
          <button
            className="tw-return-file"
            title={tx("移回会话")}
            disabled={reader.moving != null}
            onClick={() => void reader.move(reader.tab!.id, "main")}
          >
            <Icon name="back" />
            {tx("移回会话")}
          </button>
        )}
        {toggleWidth && (
          <button
            className="tw-doc-width"
            title={expanded ? tx("返回并排视图") : tx("全宽阅读")}
            aria-label={expanded ? tx("返回并排视图") : tx("全宽阅读")}
            onClick={toggleWidth}
          >
            <Icon name={expanded ? "restorePreview" : "expandPreview"} />
          </button>
        )}
        <button
          ref={title}
          disabled={reader.moving === reader.tab?.id}
          aria-label={tx("关闭文件预览")}
          title={tx("关闭文件预览")}
          onClick={() => close()}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="tw-doc-tools">
        {markdown && (
          <div className="tw-doc-modes">
            <button aria-pressed={!source} onClick={() => setSource(false)}>
              {tx("预览")}
            </button>
            <button aria-pressed={source} onClick={() => setSource(true)}>
              {tx("源码")}
            </button>
          </div>
        )}
        {openFile && (
          <button
            className="tw-doc-edit"
            title={tx("在编辑器中打开")}
            disabled={!data || !available}
            onClick={() => openFile(path, line, directory)}
          >
            <Icon name="edit" />
            {tx("在编辑器中打开")}
          </button>
        )}
        <button
          title={tx("复制路径")}
          onClick={() =>
            void (copy
              ? copy(full)
              : navigator.clipboard.writeText(full).catch((e) => setError(localizeMessage(e))))
          }
        >
          <Icon name="copy" />
        </button>
        <button
          title={tx("在文件管理器中显示")}
          disabled={!available}
          onClick={() => action("file_reveal")}
        >
          <Icon name="files" />
        </button>
        {systemDocument.test(path) && (
          <button
            title={tx("用系统应用打开")}
            disabled={!available}
            onClick={() => action("file_open_document")}
          >
            <Icon name="open" />
          </button>
        )}
      </div>
      {error && (
        <div role="alert" className="tw-doc-message">
          {error}
        </div>
      )}
      {line && source && data?.kind === "text" && !at && (
        <div className="tw-doc-message">{tx("指定行已不存在，正在显示当前文件。")}</div>
      )}
      <div
        className="tw-doc-body"
        data-thread-base={path}
        data-source={source}
        ref={body}
        aria-busy={loading}
        tabIndex={0}
      >
        {loading && !data && <div className="tw-hint">{tx("正在打开文件…")}</div>}
        {rendered ? (
          <article className="wb-chat-answer" dangerouslySetInnerHTML={rendered.markup} />
        ) : data?.kind === "image" ? (
          <img alt={path} src={data.text} />
        ) : data?.kind === "pdf" ? (
          <p>{openFile ? tx("在编辑器中打开以阅读 PDF。") : tx("用系统应用打开")}</p>
        ) : (
          data?.kind === "text" && (
            <pre className="tw-source">
              {at ? (
                <>
                  {text.slice(0, at.start)}
                  <mark>{text.slice(at.start, at.end) || " "}</mark>
                  {text.slice(at.end)}
                </>
              ) : (
                text
              )}
            </pre>
          )
        )}
      </div>
    </section>
  );
}
