import { invoke } from "@tauri-apps/api/core";
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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

type State = { expanded: Set<string>; query: string; scroll: number };
const views = new Map<string, State>();
export const ThreadExplorer = memo(function ThreadExplorer({
  directory,
  revision,
  close,
  store,
  hidden: covered,
  diffTarget,
  gitRef,
}: ThreadDiff & {
  directory: string;
  revision?: string;
  close: () => void;
  store: ThreadStore;
  hidden: boolean;
}) {
  const [changes, showChanges] = useLayoutFlag("changes");
  const hidden = covered || changes;
  const id = useId();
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
  return (
    <section className="tw-explorer" aria-label={tx("文件和变更文件")} hidden={covered}>
      <PanelHandle edge="right" />
      <div className="tw-tree-bar tw-explorer-bar">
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
            aria-controls={filesPanel}
            aria-selected={!changes}
            tabIndex={changes ? -1 : 0}
            onClick={() => showChanges(false)}
          >
            {tx("文件")}
          </button>
          <button
            role="tab"
            aria-controls={changesPanel}
            aria-selected={changes}
            tabIndex={changes ? 0 : -1}
            onClick={() => showChanges(true)}
          >
            {tx("变更文件")}
          </button>
        </div>
        {!changes && (
          <button title={tx("全部折叠")} onClick={() => expand(new Set())}>
            <Icon name="up" size={15} />
          </button>
        )}
        {!changes && (
          <button title={tx("刷新")} onClick={() => refresh((n) => n + 1)}>
            <Icon name="refresh" size={15} />
          </button>
        )}
        <button title={tx("关闭")} onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <div
        className="tw-file-panel"
        id={filesPanel}
        role="tabpanel"
        aria-label={tx("文件")}
        hidden={changes}
      >
        <div className="tw-search">
          <Icon name="search" size={15} />
          <input
            aria-label={tx("搜索文件")}
            placeholder={tx("搜索文件")}
            value={query}
            onChange={(e) => {
              saved.scroll = 0;
              search(e.target.value);
            }}
          />
        </div>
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
      <ThreadChanges
        id={changesPanel}
        diffTarget={diffTarget}
        gitRef={gitRef}
        directory={directory}
        revision={version}
        visible={!covered && changes}
      />
    </section>
  );
});
