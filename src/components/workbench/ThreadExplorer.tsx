import { invoke } from "@tauri-apps/api/core";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { tx, localizeMessage } from "../../lib/i18n";
import type { FileData } from "../../lib/file-document";
import { gitFileKey, type GitFileState } from "../../lib/git-file-status";
import { useGitFileStatus } from "../../lib/useGitFileStatus";
import { sensitivePath } from "../../lib/workbench/context";
import type { ThreadStore } from "../../lib/workbench/threads";
import { FileTypeIcon } from "../FileTypeIcon";
import { Icon } from "./Icons";
import { ThreadChanges, type ThreadDiff } from "./ThreadChanges";
import { PanelHandle, useLayoutFlag } from "./ThreadPanelHandle";
import "./thread-explorer.css";

type Entry = { path: string; name: string; directory: boolean; symlink?: boolean };
type Listing = { entries: Entry[]; partial: boolean };
const marks = {
  modified: "M",
  added: "A",
  untracked: "?",
  deleted: "D",
  renamed: "R",
  conflict: "!",
};
type TreeProps = {
  directory: string;
  path: string;
  depth: number;
  revision: number;
  hidden: boolean;
  query: string;
  expanded: Set<string>;
  toggle: (path: string) => void;
  states: ReadonlyMap<string, GitFileState>;
  attach: (path: string) => void;
};
function Tree(props: TreeProps) {
  const { directory, path, depth, query, revision, hidden, expanded, toggle, states, attach } =
    props;
  const [listing, set] = useState<Listing>();
  const [error, fail] = useState("");
  const [limit, more] = useState(150);
  const [menu, show] = useState("");
  useEffect(() => {
    if (hidden) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        if (document.hidden) return;
        let result: Listing;
        if (query) {
          const files = await invoke<{ matches: { path: string }[]; partial: boolean }>(
            "files_search",
            { directory, query, hidden: false, content: false, sensitive: false },
          );
          result = {
            entries: files.matches.map(({ path }) => ({ name: path, path, directory: false })),
            partial: files.partial,
          };
        } else result = await invoke<Listing>("files_list", { directory, path, hidden: false });
        if (live) {
          set(result);
          fail("");
        }
      } catch (e) {
        if (live) {
          fail(localizeMessage(e));
          set(undefined);
        }
      } finally {
        // A slow directory or search must finish before its next automatic refresh.
        // 等待慢目录或搜索完成后，再安排下一次自动刷新。
        if (live) timer = setTimeout(() => void load(), 6000);
      }
    };
    timer = setTimeout(() => void load(), query ? 180 : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [directory, path, query, revision, hidden]);
  if (error) return <p role="alert">{error}</p>;
  if (!listing) return <p>{tx("正在加载…")}</p>;
  return (
    <>
      {listing.entries.slice(0, limit).map((file) => {
        const folder = file.directory,
          open = folder && expanded.has(file.path);
        const state = states.get(gitFileKey(directory, file.path));
        const allowed = !folder && !file.symlink && !sensitivePath(file.path);
        return (
          <div key={file.path}>
            <div
              className="tw-node"
              style={{ paddingLeft: Math.min(depth, 14) * 12 }}
              onContextMenu={(e) => {
                if (allowed) {
                  e.preventDefault();
                  show(file.path);
                }
              }}
            >
              <button
                title={file.path}
                data-thread-path={folder ? undefined : file.path}
                disabled={folder ? file.symlink || depth >= 30 : !allowed}
                aria-expanded={folder ? open : undefined}
                onClick={() => {
                  show("");
                  if (folder) toggle(file.path);
                }}
              >
                {folder && <Icon name={open ? "down" : "next"} size={13} />}
                <FileTypeIcon filename={file.name} directory={folder} />
                <span>{file.name}</span>
                {state && <b data-change={state}>{marks[state]}</b>}
              </button>
              {allowed && (
                <button
                  className="tw-ref"
                  title={tx("加入对话")}
                  onClick={() => {
                    attach(file.path);
                    show("");
                  }}
                >
                  <Icon name="plus" size={14} />
                </button>
              )}
            </div>
            {menu === file.path && (
              <button
                className="tw-attach-file"
                autoFocus
                onBlur={() => show("")}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    show("");
                  }
                }}
                onClick={() => {
                  attach(file.path);
                  show("");
                }}
              >
                <Icon name="plus" />
                {tx("加入对话")}
              </button>
            )}
            {open && <Tree {...props} path={file.path} depth={depth + 1} />}
          </div>
        );
      })}
      {!listing.entries.length && <p>{query ? tx("没有匹配的文件") : tx("空目录")}</p>}
      {listing.entries.length > limit && (
        <button onClick={() => more(limit + 150)}>{tx("加载更多")}</button>
      )}
      {listing.partial && <p>{tx("仅显示部分文件，请缩小范围。")}</p>}
    </>
  );
}

// Keep a comparison in its original pane until another file is chosen or that pane closes.
// 差异留在最初打开它的窗格，直到选择其他文件或关闭该窗格。
type DiffPane = Pick<ThreadDiff, "diffTarget" | "gitRef"> & { scope?: string };
function useDiffPane(current: DiffPane) {
  const focused = useRef(current);
  const [owner, setOwner] = useState<DiffPane>();
  useLayoutEffect(() => {
    focused.current = current;
    if (owner?.diffTarget && !owner.diffTarget.isConnected) {
      owner.gitRef?.current?.closeDiff();
      setOwner(undefined);
    }
  });
  const expand = useCallback((value: boolean) => {
    setOwner(value ? focused.current : undefined);
  }, []);
  return { pane: owner ?? current, expanded: !!owner, expand };
}

type State = { expanded: Set<string>; query: string; scroll: number };
const views = new Map<string, State>();
export const ThreadExplorer = memo(function ThreadExplorer({
  directory,
  revision,
  activate,
  scope,
  select,
  close,
  store,
  recent = [],
  clearRecent,
  hidden: covered,
  picking,
  showLog,
  toggleShell,
  diffTarget,
  gitRef,
  onPreview,
}: ThreadDiff & {
  scope?: string;
  select?: (scope: string) => void;
  directory: string;
  revision?: string;
  activate?: (event: React.MouseEvent<HTMLElement>) => boolean | undefined;
  close: () => void;
  store: ThreadStore;
  recent?: string[];
  clearRecent: () => void;
  picking?: boolean;
  hidden: boolean;
  showLog?: () => void;
  toggleShell?: () => void;
}) {
  const [changes, showChanges] = useLayoutFlag("changes");
  const { pane, expanded: comparing, expand: compare } = useDiffPane({ scope, diffTarget, gitRef });
  function focusDiff(event: React.SyntheticEvent) {
    if (
      pane.scope &&
      pane.scope !== scope &&
      event.target instanceof Node &&
      pane.diffTarget?.contains(event.target)
    )
      select?.(pane.scope);
  }
  const filesTab = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!picking) return;
    showChanges(false);
    filesTab.current?.focus({ preventScroll: true });
  }, [picking, showChanges]);
  const [left, setLeft] = useLayoutFlag("explorerLeft");
  const [searching, setSearching] = useState(false);
  const hidden = covered || changes;
  const id = useId();
  const [count, setCount] = useState(0);
  const [recentOpen, setRecentOpen] = useState(true);
  const [more, setMore] = useState(false);
  const tools = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const browse = () => {
    showChanges(false);
    setSearching(true);
    window.requestAnimationFrame(() => input.current?.focus());
  };
  useEffect(() => {
    if (!more) return;
    const dismiss = (e: Event) => {
      if (!tools.current?.contains(e.target as Node)) setMore(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [more]);
  const filesPanel = id + "-files";
  const changesPanel = id + "-changes";
  const body = useRef<HTMLDivElement>(null);
  const [saved] = useState<State>(
    () => views.get(directory) ?? { expanded: new Set(), query: "", scroll: 0 },
  );
  const [query, search] = useState(saved.query);
  const [expanded, expand] = useState(saved.expanded);
  const [version, refresh] = useState(0);
  const [error, fail] = useState("");
  const live = useRef(false);
  const git = useGitFileStatus(directory, !hidden, version);
  const previous = useRef(revision);
  const [focus, refocus] = useState(0);
  useEffect(() => {
    if (previous.current !== revision) {
      previous.current = revision;
      refresh((n) => n + 1);
    }
  }, [revision]);
  useEffect(() => {
    live.current = true;
    const reload = () => {
      if (!document.hidden && !hidden) refocus((n) => n + 1);
    };
    window.addEventListener("focus", reload);
    document.addEventListener("visibilitychange", reload);
    return () => {
      window.removeEventListener("focus", reload);
      document.removeEventListener("visibilitychange", reload);
      live.current = false;
    };
  }, [hidden]);
  useLayoutEffect(() => {
    const el = body.current!;
    const observer = new ResizeObserver(() => {
      if (!hidden && saved.scroll > 0) el.scrollTop = saved.scroll;
    });
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [hidden, saved]);
  useEffect(() => {
    saved.expanded = expanded;
    saved.query = query;
    views.set(directory, saved);
    if (views.size > 50) views.delete(views.keys().next().value!);
  }, [directory, saved, query, expanded]);
  async function attach(path: string) {
    const thread = store.active;
    if (!thread || thread.directory !== directory || sensitivePath(path)) return;
    try {
      const file = await invoke<FileData>("file_read", { directory, path });
      if (!live.current || store.active?.id !== thread.id || store.active.directory !== directory)
        return;
      if (file.kind !== "text") throw Error(tx("请选择文本文件。"));
      store.attach({ page: "files", title: path, path, text: file.text });
      fail("");
    } catch (e) {
      if (live.current) fail(localizeMessage(e));
    }
  }
  const recents = recent.length > 0 && (
    <div className="tw-recents">
      <button
        className="tw-section-title"
        aria-expanded={recentOpen}
        onClick={() => setRecentOpen(!recentOpen)}
      >
        <Icon name={recentOpen ? "down" : "next"} size={14} />
        <Icon name="history" size={15} />
        {tx("最近打开")}
      </button>
      {recentOpen &&
        recent.map((path) => {
          const name = path.slice(path.lastIndexOf("/") + 1);
          const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
          return (
            <button key={path} className="tw-recent" title={path} data-thread-path={path}>
              <FileTypeIcon filename={name} />
              <span>{name}</span>
              {folder && <small>{folder}</small>}
            </button>
          );
        })}
    </div>
  );
  function empty(plain: boolean) {
    return (
      <div className="tw-empty-changes" data-centered={!recent.length || undefined}>
        <div role="status">
          <Icon name={plain ? "files" : "success"} size={18} />
          <span>{plain ? tx("当前目录未使用 Git") : tx("暂无变更")}</span>
          <button onClick={browse}>
            {tx("浏览文件")}
            <Icon name="next" size={14} />
          </button>
        </div>
        {recents}
      </div>
    );
  }
  return (
    <section
      className="tw-explorer"
      data-left={left || undefined}
      aria-label={tx("文件和变更文件")}
      hidden={covered}
      onFocusCapture={focusDiff}
      onPointerDownCapture={focusDiff}
      onClick={(event) => {
        if (activate?.(event) && getComputedStyle(event.currentTarget).position === "absolute")
          close();
      }}
      onKeyDown={(event) => {
        if (
          !activate ||
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          (event.target instanceof Element && event.target.closest("dialog"))
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (
          pane.diffTarget?.querySelector(".git-diff") ||
          event.currentTarget.querySelector(".tw-git:not([hidden]) .git-diff")
        )
          pane.gitRef?.current?.closeDiff();
        else {
          close();
          diffTarget?.parentElement
            ?.querySelector<HTMLButtonElement>(".tw-doc-title button:last-child")
            ?.focus({ preventScroll: true });
        }
      }}
    >
      <PanelHandle edge="right" reverse={left} />
      <div className="tw-explorer-bar">
        <div className="tw-rail-icons">
          <div
            className="tw-nav"
            role="tablist"
            aria-label={tx("项目文件")}
            title={directory}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" ? false : event.key === "End" ? true : !changes;
              event.currentTarget.querySelectorAll("button")[Number(next)].focus();
              showChanges(next);
            }}
          >
            <button
              role="tab"
              ref={filesTab}
              aria-controls={filesPanel}
              title={tx("资源管理器")}
              aria-selected={!changes}
              tabIndex={changes ? -1 : 0}
              onClick={() => showChanges(false)}
            >
              <Icon name="copy" size={15} />
              <span className="tw-icon-label">{tx("文件")}</span>
            </button>
            <button
              role="tab"
              aria-controls={changesPanel}
              title={tx("变更文件")}
              aria-selected={changes}
              tabIndex={changes ? 0 : -1}
              onClick={() => showChanges(true)}
            >
              <Icon name="git" size={15} />
              <span className="tw-icon-label">{tx("变更文件")}</span>
              {changes && count > 0 && (
                <span
                  className="tw-change-badge"
                  title={count === 1 ? tx("1 个文件") : tx("{p0} 个文件", { p0: count })}
                >
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </button>
          </div>
          {showLog && (
            <button title={tx("执行日志")} onClick={showLog}>
              <Icon name="logs" />
            </button>
          )}
          {toggleShell && (
            <button title={tx("终端")} onClick={toggleShell}>
              <Icon name="terminal" />
            </button>
          )}
          <button
            title={tx("最近打开")}
            disabled={!recent.length}
            onClick={() => {
              showChanges(false);
              setRecentOpen(true);
              search("");
              saved.scroll = 0;
              requestAnimationFrame(() => body.current?.scrollTo({ top: 0 }));
            }}
          >
            <Icon name="history" />
          </button>
          <button title={tx("收起侧栏")} onClick={close}>
            <Icon name="panelLeft" />
          </button>
        </div>
        <div className="tw-rail-tools">
          <strong title={directory}>
            {changes
              ? tx("变更文件")
              : directory.split(/[\\/]/).filter(Boolean).at(-1) || directory}
          </strong>
          {!changes && (
            <>
              <button
                title={tx("搜索文件")}
                aria-expanded={searching || !!query}
                onClick={() => {
                  if (searching || query) {
                    setSearching(false);
                    search("");
                  } else browse();
                }}
              >
                <Icon name="search" size={14} />
              </button>
              <button
                title={tx("全部折叠")}
                onClick={() => {
                  expand(new Set());
                  setRecentOpen(false);
                }}
              >
                <Icon name="collapse" size={15} />
              </button>
            </>
          )}
          <button
            className={changes ? "git-changes-refresh" : undefined}
            title={changes ? tx("刷新变更") : tx("刷新")}
            onClick={() => refresh((n) => n + 1)}
          >
            <Icon name="refresh" size={16} />
          </button>
          <div
            ref={tools}
            className="tw-explorer-tools"
            onKeyDown={(e) => {
              if (more && e.key === "Escape") {
                e.stopPropagation();
                setMore(false);
                tools.current?.querySelector("button")?.focus();
              }
            }}
          >
            <button title={tx("更多操作")} aria-expanded={more} onClick={() => setMore(!more)}>
              <Icon name="more" />
            </button>
            {more && (
              <div
                className="tw-explorer-menu"
                onClick={() => {
                  setMore(false);
                  tools.current?.querySelector("button")?.focus();
                }}
              >
                <button onClick={() => setLeft(!left)}>
                  <Icon name="panelLeft" />
                  {left ? tx("移到右侧") : tx("移到左侧")}
                </button>
                <button onClick={browse}>
                  <Icon name="search" />
                  {tx("搜索文件")}
                </button>
                {!changes && (
                  <button
                    onClick={() => {
                      expand(new Set());
                      setRecentOpen(false);
                    }}
                  >
                    <Icon name="up" />
                    {tx("全部折叠")}
                  </button>
                )}
                {recent.length > 0 && (
                  <button onClick={clearRecent}>
                    <Icon name="trash" />
                    {tx("清空最近记录")}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      <div
        className="tw-file-panel"
        id={filesPanel}
        role="tabpanel"
        aria-label={tx("文件")}
        hidden={changes}
      >
        {(searching || !!query) && (
          <div className="tw-search">
            <Icon name="search" size={15} />
            <input
              ref={input}
              aria-label={tx("搜索文件")}
              placeholder={tx("搜索文件")}
              value={query}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setSearching(false);
                  search("");
                }
              }}
              onChange={(e) => {
                saved.scroll = 0;
                search(e.target.value);
              }}
            />
            <button
              title={tx("关闭")}
              onClick={() => {
                setSearching(false);
                search("");
              }}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        )}
        {(error || git.error) && <p role="alert">{error || git.error}</p>}
        {git.truncated && <p>{tx("仅显示部分 Git 状态")}</p>}
        <div
          ref={body}
          className="tw-tree"
          onScroll={(e) => {
            if (!hidden) saved.scroll = e.currentTarget.scrollTop;
          }}
        >
          <div>
            {!query.trim() && <>{recents}</>}
            <div>
              <Tree
                key={query.trim()}
                path=""
                query={query.trim()}
                depth={0}
                directory={directory}
                revision={version + focus}
                hidden={hidden}
                expanded={expanded}
                states={git.states}
                toggle={(path) =>
                  expand((prev) => {
                    const next = new Set(prev);
                    if (!next.delete(path)) next.add(path);
                    return next;
                  })
                }
                attach={(path) => void attach(path)}
              />
            </div>
          </div>
        </div>
      </div>
      <ThreadChanges
        id={changesPanel}
        empty={empty}
        onCount={setCount}
        diffTarget={pane.diffTarget}
        gitRef={pane.gitRef}
        onPreview={onPreview}
        expanded={comparing}
        onExpandedChange={compare}
        directory={directory}
        revision={version}
        visible={!covered && changes}
      />
    </section>
  );
});
