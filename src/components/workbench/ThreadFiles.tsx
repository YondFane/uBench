import { invoke } from "@tauri-apps/api/core";
import {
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
  type FileTarget,
} from "../../lib/workbench/thread-links";
import { sensitivePath } from "../../lib/workbench/context";
import { gitFileKey } from "../../lib/git-file-status";
import { useDesk } from "./Bridge";
import { useActions } from "./Common";
import { Icon } from "./Icons";
import type { GitPanelHandle } from "../GitPanel";
import type { ThreadDiff } from "./ThreadChanges";
import { ThreadExplorer } from "./ThreadExplorer";
import type { ThreadStore } from "../../lib/workbench/threads";

// Keep only paths of successful previews in memory, scoped to their worktree.
// 仅在内存中按工作目录保存成功预览的文件路径。
const recentFiles = new Map<string, string[]>();

type Props = {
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

export function ThreadFiles({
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
}: Props) {
  const [recent, setRecent] = useState(() => recentFiles.get(directory) ?? []);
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
  const [stack, setStack] = useState<FileTarget[]>([]);
  const target = stack.at(-1);
  const [diffTarget, setDiffTarget] = useState<HTMLDivElement | null>(null);
  const git = useRef<GitPanelHandle>(null);
  const origin = useRef<HTMLElement | null>(null);
  function close() {
    setStack([]);
    if (origin.current?.isConnected) origin.current.focus({ preventScroll: true });
    origin.current = null;
  }
  useLayoutEffect(() => {
    if (!target || !onPreview) return;
    onPreview({
      covers: "files",
      close: () => {
        origin.current = null;
        setStack([]);
      },
    });
    return () => onPreview();
  }, [target, onPreview]);
  function activate(event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLElement>("[data-thread-link],[data-thread-path]");
    if (!link) return;
    if (
      "key" in event &&
      (link.tagName === "BUTTON" || (event.key !== "Enter" && event.key !== " "))
    )
      return;
    event.preventDefault();
    const from = link.closest<HTMLElement>("[data-thread-base]")?.dataset.threadBase;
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
      setStack((list) =>
        from && next.path !== from
          ? [...list.slice(-15), next]
          : from
            ? [...list.slice(0, -1), next]
            : [next],
      );
    } catch (reason) {
      error(reason);
    }
  }
  return (
    <div
      className="tw-body"
      data-preview={!!target || undefined}
      data-tree={(explorer && !target) || undefined}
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
          if (target) close();
          else if (
            e.currentTarget.querySelector(
              ".tw-git-preview .git-diff, .tw-git:not([hidden]) .git-diff",
            )
          )
            git.current?.closeDiff();
          else closeExplorer();
        } else activate(e);
      }}
    >
      <div className="tw-conversation">{children}</div>
      <div className="tw-git-preview" ref={setDiffTarget} />
      {explorer && available && (
        <ThreadExplorer
          onPreview={onPreview}
          diffTarget={diffTarget}
          gitRef={git}
          directory={directory}
          store={store}
          revision={revision}
          hidden={!!target}
          recent={recent}
          clearRecent={() => {
            recentFiles.delete(directory);
            setRecent([]);
          }}
          close={closeExplorer}
          showLog={showLog}
          toggleShell={toggleShell}
        />
      )}
      {target && (
        <DocumentPane
          key={JSON.stringify([target, available])}
          target={target}
          onRead={remember}
          directory={directory}
          available={available}
          revision={revision}
          close={close}
          back={stack.length > 1 ? () => setStack((s) => s.slice(0, -1)) : undefined}
        />
      )}
    </div>
  );
}

function DocumentPane({
  target,
  onRead,
  directory,
  available,
  revision,
  close,
  back,
}: Pick<Props, "directory" | "available" | "revision"> & {
  target: FileTarget;
  onRead: (path: string) => void;
  close: () => void;
  back?: () => void;
}) {
  const { host } = useDesk();
  const { copy } = useActions();
  const { path, line, anchor } = target;
  const [data, setData] = useState<FileData>();
  const [error, setError] = useState("");
  const [refresh, reload] = useState(0);
  const [source, setSource] = useState(!!line);
  const [loading, setLoading] = useState(true);
  const body = useRef<HTMLDivElement>(null);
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
    title.current?.focus({ preventScroll: true });
  }, []);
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
  }, [source, at, anchor, rendered]);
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
    <section className="tw-doc" aria-label={tx("文件预览")}>
      <div className="tw-doc-title">
        {back && (
          <button title={tx("上一页")} onClick={back}>
            <Icon name="back" />
          </button>
        )}
        <Icon name="file" />
        <strong title={full}>{path.split("/").at(-1)}</strong>
        {line && <small>{`L${line}`}</small>}
        <button
          title={tx("刷新")}
          disabled={loading || !available}
          onClick={() => reload((n) => n + 1)}
        >
          <Icon name="refresh" />
        </button>
        <button
          ref={title}
          aria-label={tx("关闭文件预览")}
          title={tx("关闭文件预览")}
          onClick={close}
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
        <button
          className="tw-doc-edit"
          title={tx("在编辑器中打开")}
          disabled={!data || !available}
          onClick={() => host.openFile(path, line, directory)}
        >
          <Icon name="edit" />
          {tx("在编辑器中打开")}
        </button>
        <button title={tx("复制路径")} onClick={() => void copy(full)}>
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
          <p>{tx("在编辑器中打开以阅读 PDF。")}</p>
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
      <div className="tw-doc-path" title={full}>
        <Icon name="files" size={13} />
        <span>{path}</span>
      </div>
    </section>
  );
}
