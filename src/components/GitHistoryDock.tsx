import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { displayLocalPath } from "../lib/file-target";
import { localizeMessage, tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import {
  HistoryPager,
  commitGraph,
  formatCommitTimestamp,
  type GraphRow,
} from "../lib/git-history";
import { referenceView, type GitReference } from "../lib/git-references";
import {
  gitFilePath,
  gitReadError,
  type GitChange,
  type GitSelectionChange,
} from "../lib/git-snapshot";
import {
  changeFileName,
  changeStatus,
  changesTree,
  type ChangeDirectory,
} from "../lib/git-changes";
import type { ReactNode } from "react";
import { FileTypeIcon } from "./FileTypeIcon";
import { GitBranchTree } from "./GitBranchTree";
import { GitChangeLabel } from "./GitChangeLabel";
import {
  GitFileMenu,
  gitCheckoutFilePath,
  gitFileMenuTrigger,
  type GitFileMenuAnchor,
} from "./GitFileMenu";
import { GitHistoryLayout } from "./GitHistoryLayout";
import type { GitComparison } from "./GitPanel";
import type { RunDockControls } from "./RunDock";
import { ToolbarIcon } from "./SidebarIcon";

export interface GitCommit {
  id: string;
  parents: string[];
  subject: string;
  message?: string;
  author: string;
  timestamp: string;
}

const graphColors = ["#78b85b", "#d6a04a", "#728ee5", "#b778cf", "#54b7af", "#d87878"];
type ActiveCommitFile = { reference: string; path: string };

export function GitCommitLane({
  row,
  width,
  merge,
  height = 28,
}: {
  row: GraphRow;
  width: number;
  merge: boolean;
  height?: number;
}) {
  const color = (index: number) => graphColors[index % graphColors.length];
  const x = (lane: number) => lane * 16 + 12;
  const mid = height / 2;
  return (
    <svg className="commit-graph" width={width} height={height} aria-hidden="true">
      {row.continuations.map((edge) => (
        <path
          key={edge.from}
          d={`M ${x(edge.from)} 0 V ${mid} L ${x(edge.to)} ${height}`}
          fill="none"
          stroke={color(edge.color)}
        />
      ))}
      {row.incoming && <path d={`M ${x(row.lane)} 0 V ${mid}`} stroke={color(row.color)} />}
      {row.parents.map((edge) => (
        <path
          key={edge.lane}
          d={`M ${x(row.lane)} ${mid} L ${x(edge.lane)} ${height}`}
          stroke={color(edge.color)}
        />
      ))}
      <circle cx={x(row.lane)} cy={mid} r={merge ? 4 : 3} fill={color(row.color)} />
    </svg>
  );
}

function CommitFileTree({
  node,
  renderFile,
}: {
  node: ChangeDirectory;
  renderFile: (change: GitChange) => ReactNode;
}) {
  return (
    <ul className="git-changes-tree">
      {node.directories.map((directory) => (
        <li key={directory.path}>
          <details open>
            <summary className="git-change-directory" title={directory.path}>
              <span className="git-change-chevron" aria-hidden="true">
                ▸
              </span>
              <FileTypeIcon filename={directory.name} directory />
              <span className="git-directory-name">{directory.name}</span>
              <span className="git-change-count">{directory.count}</span>
            </summary>
            <CommitFileTree node={directory} renderFile={renderFile} />
          </details>
        </li>
      ))}
      {node.files.map((change) => (
        <li key={change.path}>{renderFile(change)}</li>
      ))}
    </ul>
  );
}

function CommitFiles({
  directory,
  commits,
  requests,
  disabled,
  checkoutRoot,
  onOpenFile,
  onComparison,
  activeCommitFile,
}: {
  directory: string;
  commits: GitCommit[];
  requests: RefObject<Promise<void>[]>;
  disabled: boolean;
  checkoutRoot?: string;
  onOpenFile?: (path: string) => void;
  onComparison: (comparison: GitComparison) => void;
  activeCommitFile?: ActiveCommitFile;
}) {
  const [result, setResult] = useState<{
    files: GitChange[];
    selectionFiles?: GitSelectionChange[];
  }>();
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<{ anchor: GitFileMenuAnchor; path: string }>();
  const [copyError, setCopyError] = useState("");
  const localPath = menu && checkoutRoot ? gitFilePath(directory, checkoutRoot, menu.path) : null;
  const combined = commits.length > 1;
  const reference = combined ? JSON.stringify(commits.map(({ id }) => id)) : commits[0].id;
  const selectedPath =
    activeCommitFile?.reference === reference ? activeCommitFile.path : undefined;
  const tree = useMemo(
    () => (result?.selectionFiles ? changesTree(result.selectionFiles) : null),
    [result],
  );

  useEffect(() => {
    let disposed = false;
    // Bound Git requests after rapid selection changes.
    // 限制快速切换选择时同时发出的 Git 请求数。
    const [previous, ...remaining] = requests.current;
    const request = previous.then(async () => {
      if (disposed) return;
      try {
        if (combined) {
          const files = await invoke<GitSelectionChange[]>("git_selection_files", {
            directory,
            commits: commits.map((commit) => commit.id),
          });
          if (!disposed) setResult({ files, selectionFiles: files });
        } else {
          const files = await invoke<GitChange[]>("git_files", {
            directory,
            reference: commits[0].id,
            compare: false,
          });
          if (!disposed) setResult({ files });
        }
      } catch (reason) {
        if (!disposed) setError(gitReadError(reason));
      }
    });
    requests.current = [...remaining, request];
    return () => {
      disposed = true;
    };
  }, [directory, commits, combined, requests]);

  function renderFile(change: GitChange) {
    return (
      <button
        key={change.path}
        type="button"
        className={`git-file${selectedPath === change.path ? " selected" : ""}`}
        aria-pressed={selectedPath === change.path}
        title={change.original ? `${change.original} → ${change.path}` : change.path}
        data-path={change.path}
        disabled={disabled}
        {...gitFileMenuTrigger((anchor) => {
          if (!disabled) setMenu({ anchor, path: change.path });
        })}
        onClick={() => {
          onComparison({
            mode: "commit",
            reference,
            title: combined ? tx("{p0} 个提交", { p0: commits.length }) : commits[0].id.slice(0, 8),
            file: { path: change.path, original: change.original },
            selectionFiles: result?.selectionFiles,
          });
        }}
      >
        <GitChangeLabel
          change={change}
          status={changeStatus(change, "commit")}
          showDirectory={!combined}
        />
      </button>
    );
  }

  return (
    <div className="git-dock-commit-files">
      {copyError && (
        <p className="inspector-message" role="alert">
          {copyError}
        </p>
      )}
      {error ? (
        <p className="inspector-message" role="alert">
          {localizeMessage(error)}
        </p>
      ) : !result ? (
        <p className="inspector-message" role="status">
          {tx("正在读取…")}
        </p>
      ) : result.files.length ? (
        <>
          <h3>{tx("变动文件（{p0}）", { p0: result.files.length })}</h3>
          {tree ? (
            <CommitFileTree node={tree} renderFile={renderFile} />
          ) : (
            result.files.map(renderFile)
          )}
        </>
      ) : (
        <p className="inspector-message">
          {combined ? tx("所选提交没有净变更。") : tx("此提交没有变动文件。")}
        </p>
      )}
      {menu && (
        <GitFileMenu
          anchor={menu.anchor}
          close={() => setMenu(undefined)}
          open={onOpenFile && localPath !== null ? () => onOpenFile(localPath) : undefined}
          name={changeFileName(menu.path)}
          path={gitCheckoutFilePath(checkoutRoot, menu.path)}
          disabled={disabled}
          onCopyError={setCopyError}
        />
      )}
    </div>
  );
}

interface CommitSelection {
  ids: Set<string>;
  anchor: string | null;
}

const emptySelection: CommitSelection = { ids: new Set(), anchor: null };

export function GitHistoryDock({
  directory,
  name,
  revision,
  disabled,
  dock,
  beforeMutation,
  onBusyChange,
  onChanged,
  onWorktreeCreated,
  onOpenFile,
  checkoutRoot,
  onCheckoutRoot,
  onComparison,
  activeCommitFile,
}: {
  directory: string;
  name: string;
  revision: number;
  disabled: boolean;
  dock: RunDockControls;
  beforeMutation: (action: () => Promise<void>) => void;
  onBusyChange: (busy: boolean) => void;
  onChanged: () => void;
  onWorktreeCreated: (root: string) => Promise<void>;
  onOpenFile?: (path: string) => void;
  checkoutRoot?: string;
  onCheckoutRoot?: (root: string | undefined) => void;
  onComparison: (comparison: GitComparison) => void;
  activeCommitFile?: ActiveCommitFile;
}) {
  const language = useUiLanguage();
  const [reference, setReference] = useState<
    Pick<GitReference, "full_name" | "name"> & { oid?: string | null }
  >(() => {
    const selected = referenceView(directory).selected;
    return { full_name: selected, name: selected, oid: undefined };
  });
  const pager = useRef(new HistoryPager<GitCommit>());
  const [history, setHistory] = useState(pager.current.state);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(emptySelection);
  const fileRequests = useRef(Array.from({ length: 4 }, () => Promise.resolve()));
  const [menu, setMenu] = useState<{ commit: GitCommit; x: number; y: number } | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const filter = query.trim().toLowerCase();
  const commits = filter
    ? history.items.filter(
        (item) =>
          item.subject.toLowerCase().includes(filter) || item.id.toLowerCase().includes(filter),
      )
    : history.items;
  const selectedCommits = useMemo(
    () => history.items.filter((commit) => selection.ids.has(commit.id)),
    [history.items, selection.ids],
  );
  const selectionKey = JSON.stringify([directory, ...selectedCommits.map(({ id }) => id)]);
  const graph = useMemo(() => commitGraph(history.items), [history.items]);
  const graphWidth = Math.max(1, ...graph.map((row) => row.width)) * 16 + 8;

  function requestPage(skip: number) {
    return invoke<GitCommit[]>("git_history", { directory, skip, reference: reference.full_name });
  }
  useEffect(() => {
    const historyPager = pager.current;
    if (reference.oid === null) {
      historyPager.invalidate();
      setHistory({ items: [], loading: false, more: false, error: "" });
      return;
    }
    void historyPager.load(requestPage, setHistory, true);
    return () => historyPager.invalidate();
  }, [directory, revision, reference.full_name, reference.oid]);

  useEffect(() => {
    if (!menu) return;
    menuButton.current?.focus();
    const dismiss = () => setMenu(null);
    const outside = (event: PointerEvent) => {
      if (!menuButton.current?.contains(event.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);

  function preview(next: GitReference) {
    if (next.full_name !== reference.full_name || next.oid !== reference.oid) {
      setSelection(emptySelection);
      setMenu(null);
    }
    setReference(next);
  }
  function selectCommit(index: number, extend: boolean, toggle: boolean) {
    const id = commits[index].id;
    setSelection((previous) => {
      if (extend) {
        const anchorIndex = commits.findIndex((commit) => commit.id === previous.anchor);
        const start = anchorIndex < 0 ? index : anchorIndex;
        const ids = new Set(toggle ? previous.ids : []);
        for (const commit of commits.slice(Math.min(start, index), Math.max(start, index) + 1)) {
          ids.add(commit.id);
        }
        return { ids, anchor: commits[start].id };
      }
      const ids = new Set(toggle ? previous.ids : []);
      if (!ids.delete(id)) ids.add(id);
      return { ids, anchor: id };
    });
  }
  function showCommitMenu(commit: GitCommit, button: HTMLButtonElement, x: number, y: number) {
    if (disabled) return;
    setSelection((previous) =>
      previous.ids.has(commit.id) ? previous : { ids: new Set([commit.id]), anchor: commit.id },
    );
    trigger.current = button;
    setMenu({
      commit,
      x: Math.max(4, Math.min(x, window.innerWidth - 224)),
      y: Math.max(4, Math.min(y, window.innerHeight - 45)),
    });
  }
  const error = gitReadError(history.error);
  const needsFetch = reference.oid === null && reference.full_name !== "HEAD";
  const projectPath = displayLocalPath(directory);
  return (
    <section className="git-history-dock" aria-label={tx("Git 历史")}>
      <header className="java-panel-header">
        <ToolbarIcon name="git" />
        <strong>{tx("Git · {p0}", { p0: name })}</strong>
        <span className="java-project-path" title={projectPath}>
          {projectPath}
        </span>
        <div className="run-dock-header-actions">
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label={dock.expanded ? tx("还原 Git 面板") : tx("展开 Git 面板")}
            onClick={dock.toggleExpanded}
          >
            <ToolbarIcon name={dock.expanded ? "restore" : "maximize"} />
          </button>
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label={tx("隐藏 Git 面板")}
            onClick={dock.close}
          >
            <ToolbarIcon name="close" />
          </button>
        </div>
      </header>
      <GitHistoryLayout
        branches={
          <GitBranchTree
            directory={directory}
            onCheckoutRoot={onCheckoutRoot}
            hideHead
            disabled={disabled}
            refreshRevision={revision}
            beforeMutation={beforeMutation}
            onBusyChange={onBusyChange}
            onChanged={onChanged}
            onWorktreeCreated={onWorktreeCreated}
            onPreview={preview}
            onCompare={(item) =>
              onComparison({
                mode: "reference-working",
                reference: item.full_name,
                title: item.name,
              })
            }
            onCompareBranches={(item) =>
              onComparison({ mode: "compare", reference: item.full_name, title: item.name })
            }
          />
        }
        history={
          <div className="git-dock-history">
            <header className="git-dock-history-header">
              <strong>{tx("提交历史")}</strong>
              {reference.full_name !== "HEAD" && (
                <span title={reference.name}>{reference.name}</span>
              )}
              <input
                type="search"
                aria-label={tx("搜索已加载的提交")}
                placeholder={tx("提交标题或哈希")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </header>
            <div className="git-dock-commits">
              {commits.map((item, index) => (
                <button
                  type="button"
                  key={item.id}
                  className="git-commit"
                  aria-pressed={selection.ids.has(item.id)}
                  aria-haspopup="menu"
                  title={`${item.message || item.subject}\n\n${item.id} · ${item.author} · ${formatCommitTimestamp(item.timestamp, language)}`}
                  onClick={(event) =>
                    selectCommit(index, event.shiftKey, event.metaKey || event.ctrlKey)
                  }
                  onContextMenu={(event) => {
                    event.preventDefault();
                    showCommitMenu(item, event.currentTarget, event.clientX, event.clientY);
                  }}
                  onKeyDown={(event) => {
                    const toggle = event.metaKey || event.ctrlKey;
                    if (
                      (event.shiftKey || toggle) &&
                      (event.key === "Enter" || event.key === " ")
                    ) {
                      event.preventDefault();
                      selectCommit(index, event.shiftKey, toggle);
                      return;
                    }
                    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
                      return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    showCommitMenu(item, event.currentTarget, rect.left, rect.bottom);
                  }}
                >
                  {!filter && (
                    <GitCommitLane
                      row={graph[index]}
                      width={graphWidth}
                      merge={item.parents.length > 1}
                    />
                  )}
                  <span className="git-dock-commit-subject">{item.subject}</span>
                  <code>{item.id.slice(0, 8)}</code>
                  <span className="git-dock-commit-author">{item.author}</span>
                  <time dateTime={item.timestamp}>
                    {formatCommitTimestamp(item.timestamp, language)}
                  </time>
                </button>
              ))}
              {needsFetch && <p className="inspector-message">{tx("获取后预览")}</p>}
              {error && (
                <p className="inspector-message" role="alert">
                  {localizeMessage(error)}
                </p>
              )}
              {history.loading && <p className="inspector-message">{tx("正在读取…")}</p>}
              {!history.loading && !needsFetch && !error && !commits.length && (
                <p className="inspector-message">
                  {tx(filter ? "没有匹配的提交。" : "还没有提交。")}
                </p>
              )}
              {history.more && (history.items.length > 0 || error) && (
                <button
                  className="git-history-more"
                  disabled={history.loading}
                  onClick={() => void pager.current.load(requestPage, setHistory)}
                >
                  {tx(history.items.length ? "加载更早的提交" : "重试")}
                </button>
              )}
            </div>
          </div>
        }
        details={
          <aside className="git-dock-details" aria-label={tx("提交详情")}>
            <header className="git-dock-history-header">
              <strong>{tx("提交详情")}</strong>
              {selectedCommits.length > 1 && (
                <span role="status">{tx("已选 {p0} 个提交", { p0: selectedCommits.length })}</span>
              )}
            </header>
            {selectedCommits.length ? (
              <>
                <CommitFiles
                  key={selectionKey}
                  directory={directory}
                  commits={selectedCommits}
                  requests={fileRequests}
                  disabled={disabled}
                  checkoutRoot={checkoutRoot}
                  onOpenFile={onOpenFile}
                  onComparison={onComparison}
                  activeCommitFile={activeCommitFile}
                />
                <div className="git-dock-commit-details">
                  {selectedCommits.map((commit) => (
                    <article key={commit.id}>
                      <div>
                        {commit.author} · {formatCommitTimestamp(commit.timestamp, language)}
                      </div>
                      <code>{commit.id}</code>
                      <pre>{commit.message || commit.subject}</pre>
                    </article>
                  ))}
                </div>
              </>
            ) : (
              <p className="inspector-message">{tx("请选择提交。")}</p>
            )}
          </aside>
        }
      />
      {menu &&
        createPortal(
          <div
            role="menu"
            aria-label={tx("提交操作")}
            className="context-menu"
            style={{ left: menu.x, top: menu.y }}
            onKeyDown={(event) => {
              if (event.key === "Escape" || event.key === "Tab") {
                setMenu(null);
                if (event.key === "Escape") {
                  event.preventDefault();
                  trigger.current?.focus();
                }
              }
            }}
          >
            <button
              type="button"
              role="menuitem"
              ref={menuButton}
              onClick={() => {
                setMenu(null);
                onComparison({
                  mode: "commit",
                  reference: menu.commit.id,
                  title: menu.commit.id.slice(0, 8),
                });
              }}
            >
              {tx("查看提交差异")}
            </button>
          </div>,
          document.body,
        )}
    </section>
  );
}
