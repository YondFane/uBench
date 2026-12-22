import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { positionRowMenu, rowMenuHandlers } from "../lib/context-menu";
import { displayLocalPath } from "../lib/file-target";
import { localizeMessage, tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import {
  HistoryPager,
  commitGraph,
  formatCommitTimestamp,
  type GraphRow,
  type HistoryPage,
} from "../lib/git-history";
import { referenceView, type GitMutationGuard, type GitReference } from "../lib/git-references";
import {
  gitFilePath,
  gitReadError,
  type GitChange,
  type GitSelectionChange,
} from "../lib/git-snapshot";
import {
  changeFileName,
  changeParents,
  changeStatus,
  changeLayout,
  type ChangeDirectory,
  type GitChangesView,
} from "../lib/git-changes";
import type { ReactNode } from "react";
import { GitFileViewButtons, GitExtensionGroups } from "./GitFileViews";
import { FileTypeIcon } from "./FileTypeIcon";
import { GitBranchTree, type GitBranchTreeHandle } from "./GitBranchTree";
import { GitHistoryToolbar, emptyHistoryFields } from "./GitHistoryToolbar";
import { GitChangeLabel } from "./GitChangeLabel";
import {
  GitFileMenu,
  gitCheckoutFilePath,
  gitFileMenuTrigger,
  type GitFileMenuAnchor,
} from "./GitFileMenu";
import { GitHistoryLayout } from "./GitHistoryLayout";
import {
  GitForcePushDialog,
  GitResetDialog,
  GitPickDialog,
  type PickPreview,
  shortCommit,
  type PushSource,
  type ResetMode,
  type ResetPreview,
  type ResetResult,
  type ResetTarget,
} from "./GitRewriteDialog";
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
  in_current_branch?: boolean;
}

export function GitCommitBranchStatus({ included }: { included?: boolean }) {
  if (included === undefined) return null;
  return <span className="git-commit-branch-status">{included ? tx("已合入") : tx("未合入")}</span>;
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
  collapsed,
  toggle,
  renderFile,
}: {
  node: ChangeDirectory;
  collapsed: ReadonlySet<string>;
  toggle: (path: string) => void;
  renderFile: (change: GitChange) => ReactNode;
}) {
  return (
    <ul className="git-changes-tree">
      {node.directories.map((directory) => {
        let leaf = directory;
        const names = [leaf.name];
        while (leaf.files.length === 0 && leaf.directories.length === 1) {
          leaf = leaf.directories[0];
          names.push(leaf.name);
        }
        return (
          <li key={directory.path}>
            <details open={!collapsed.has(leaf.path)}>
              <summary
                className="git-change-directory"
                title={leaf.path}
                onClick={(event) => {
                  event.preventDefault();
                  toggle(leaf.path);
                }}
              >
                <span className="git-change-chevron" aria-hidden="true">
                  ▸
                </span>
                <FileTypeIcon filename={leaf.name} directory />
                <span className="git-directory-name">{names.join("/")}</span>
                <span className="git-change-count">{leaf.count}</span>
              </summary>
              <CommitFileTree
                node={leaf}
                collapsed={collapsed}
                toggle={toggle}
                renderFile={renderFile}
              />
            </details>
          </li>
        );
      })}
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
  filesView,
  disabled,
  checkoutRoot,
  onOpenFile,
  onComparison,
  activeCommitFile,
}: {
  directory: string;
  commits: GitCommit[];
  requests: RefObject<Promise<void>[]>;
  filesView: GitChangesView;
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
  const { tree, groups } = useMemo(
    () => changeLayout(result?.files ?? [], filesView),
    [filesView, result],
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!selectedPath || filesView !== "tree") return;
    const parents = new Set(changeParents(selectedPath));
    setCollapsed((previous) => {
      const next = [...previous].filter((path) => !parents.has(path));
      return next.length === previous.size ? previous : new Set(next);
    });
  }, [filesView, selectedPath]);
  useEffect(() => setMenu(undefined), [filesView]);

  function toggleDirectory(path: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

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
        onMouseDown={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
        onAuxClick={(event) => {
          if (event.button !== 1) return;
          event.preventDefault();
          if (disabled || !checkoutRoot || !onOpenFile) return;
          const path = gitFilePath(directory, checkoutRoot, change.path);
          if (path !== null) onOpenFile(path);
        }}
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
          showDirectory={filesView !== "tree"}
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
            <CommitFileTree
              node={tree}
              collapsed={collapsed}
              toggle={toggleDirectory}
              renderFile={renderFile}
            />
          ) : groups ? (
            <GitExtensionGroups
              groups={groups}
              selectedPath={selectedPath}
              renderFile={renderFile}
            />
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
type HistoryCursor = { heads: string[]; offset: number };

function historyDateBoundary(day: string, after: boolean) {
  if (!day) return null;
  const date = new Date(`${day}T00:00:00`);
  if (after) date.setDate(date.getDate() + 1);
  return date.getTime();
}

export function GitHistoryDock({
  popup = false,
  onOpenDock,
  directory,
  name,
  revision,
  disabled,
  dock,
  beforeMutation,
  guardReset,
  hasCheckoutDraft,
  onHardReset,
  onPick,
  onBusyChange,
  onBranchError,
  onChanged,
  onWorktreeCreated,
  onOpenFile,
  checkoutRoot,
  onCheckoutRoot,
  onComparison,
  activeCommitFile,
  filesView,
  onFilesViewChange,
}: {
  directory: string;
  name: string;
  revision: number;
  disabled: boolean;
  popup?: boolean;
  onOpenDock?: () => void;
  dock: RunDockControls;
  beforeMutation: GitMutationGuard;
  guardReset?: (action: () => Promise<void>) => void;
  hasCheckoutDraft?: (root: string) => boolean;
  onHardReset?: (root: string, paths: string[]) => Promise<void>;
  onPick?: (root: string, pending: boolean) => Promise<void>;
  onBusyChange: (busy: boolean) => void;
  onBranchError?: (reason: string) => void;
  onChanged: () => void;
  onWorktreeCreated: (root: string) => Promise<void>;
  onOpenFile?: (path: string) => void;
  checkoutRoot?: string;
  onCheckoutRoot?: (root: string | undefined) => void;
  onComparison: (comparison: GitComparison) => void;
  activeCommitFile?: ActiveCommitFile;
  filesView: GitChangesView;
  onFilesViewChange: (view: GitChangesView) => void;
}) {
  const language = useUiLanguage();
  const [reference, setReference] = useState<
    Pick<GitReference, "full_name" | "name"> & { oid?: string | null }
  >(() => {
    const selected = referenceView(directory).selected;
    return { full_name: selected, name: selected, oid: undefined };
  });
  const pager = useRef(new HistoryPager<GitCommit, HistoryCursor>());
  const [history, setHistory] = useState(pager.current.state);
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const [historyFields, setHistoryFields] = useState(emptyHistoryFields);
  const [allBranches, setAllBranches] = useState(false);
  const [branchChoices, setBranchChoices] = useState<GitReference[]>([]);
  const branchTree = useRef<GitBranchTreeHandle>(null);
  const lastFilter = useRef("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchText.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchText]);
  const commitList = useRef<HTMLDivElement>(null);
  const historyEnd = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState(emptySelection);
  const fileRequests = useRef(Array.from({ length: 4 }, () => Promise.resolve()));
  const [menu, setMenu] = useState<{ commit: GitCommit; x: number; y: number } | null>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const pushTrigger = useRef<HTMLButtonElement>(null);
  const [currentBranch, setCurrentBranch] = useState<GitReference>();
  const [resetTarget, setResetTarget] = useState<ResetTarget>();
  const [pickTarget, setPickTarget] = useState<ResetTarget>();
  const [pushSource, setPushSource] = useState<PushSource>();
  const [rewriteResult, setRewriteResult] = useState<{
    message: string;
    error?: boolean;
    push?: PushSource;
  }>();
  const alive = useRef(false);
  const resetting = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const filter = {
    text: query,
    regex: !!query && regex,
    match_case: !!query && matchCase,
    author: historyFields.author,
    from: historyDateBoundary(historyFields.start, false),
    until: historyDateBoundary(historyFields.end, true),
    paths: historyFields.paths
      .split("\n")
      .map((path) => path.trim())
      .filter(Boolean),
  };
  const filterKey = JSON.stringify(filter);
  const filtered = !!(
    query ||
    filter.author ||
    filter.from !== null ||
    filter.until !== null ||
    filter.paths.length
  );
  const commits = history.items;
  const selectedCommits = useMemo(
    () => commits.filter((commit) => selection.ids.has(commit.id)),
    [commits, selection.ids],
  );
  const selectionKey = JSON.stringify([directory, ...selectedCommits.map(({ id }) => id)]);
  const graph = useMemo(() => (filtered ? [] : commitGraph(commits)), [commits, filtered]);
  const graphWidth = Math.max(1, ...graph.map((row) => row.width)) * 16 + 8;
  const labels = useMemo(() => {
    const groups = new Map<string, GitReference[]>();
    for (const ref of branchChoices) {
      if (!ref.oid || ref.kind === "head") continue;
      const list = groups.get(ref.oid) ?? [];
      if (ref.current) list.unshift(ref);
      else list.push(ref);
      groups.set(ref.oid, list);
    }
    return groups;
  }, [branchChoices]);
  const scope = allBranches ? null : reference.full_name;
  const scopeOid = allBranches ? undefined : reference.oid;
  const scopeName = allBranches
    ? tx("全部分支")
    : scope === "HEAD"
      ? currentBranch?.name || tx("当前检出")
      : (branchChoices.find((branch) => branch.full_name === scope)?.name ?? reference.name);
  const comparisonBranch = scope === "HEAD" || scope === null ? undefined : currentBranch;
  const needsFetch = scopeOid === null && scope !== "HEAD";
  const canLoadEarlier = history.more && !history.loading && !history.error && !needsFetch;

  function requestPage(cursor: HistoryCursor | null) {
    return invoke<HistoryPage<GitCommit, HistoryCursor>>("git_history_query", {
      directory,
      reference: scope,
      filter,
      cursor,
    });
  }

  useEffect(() => {
    const historyPager = pager.current;
    if (needsFetch) {
      historyPager.invalidate();
      setHistory({ items: [], loading: false, more: false, error: "" });
      return;
    }
    const changed = filterKey !== lastFilter.current;
    if (changed && commitList.current) commitList.current.scrollTop = 0;
    void historyPager.loadPage(
      requestPage,
      (state) => {
        setHistory(state);
        if (changed && !state.loading) {
          lastFilter.current = filterKey;
          const visible = new Set(state.items.map(({ id }) => id));
          setSelection((previous) => {
            const ids = new Set([...previous.ids].filter((id) => visible.has(id)));
            const anchor = previous.anchor && ids.has(previous.anchor) ? previous.anchor : null;
            return ids.size === previous.ids.size && anchor === previous.anchor
              ? previous
              : { ids, anchor };
          });
        }
      },
      true,
    );
    return () => historyPager.invalidate();
  }, [
    directory,
    revision,
    scope,
    scopeOid,
    comparisonBranch?.full_name,
    comparisonBranch?.oid,
    filterKey,
  ]);

  useEffect(() => {
    const list = commitList.current;
    const end = historyEnd.current;
    if (!list || !end || !canLoadEarlier || pager.current.state !== history) return;

    let active = true;
    const observer = new window.IntersectionObserver(
      ([entry]) => {
        if (active && entry.isIntersecting && pager.current.state === history) {
          void pager.current.loadPage(requestPage, setHistory);
        }
      },
      { root: list, rootMargin: "0px 0px 96px" },
    );
    observer.observe(end);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [canLoadEarlier, directory, filterKey, history, scope]);

  useLayoutEffect(() => {
    if (!menu || !menuElement.current) return;
    const element = menuElement.current;
    positionRowMenu(element, menu);
    element.querySelector<HTMLButtonElement>("button")?.focus();
  }, [menu, disabled]);
  useEffect(() => {
    if (!menu) return;
    const dismiss = () => setMenu(null);
    const outside = (event: PointerEvent) => {
      if (!menuElement.current?.contains(event.target as Node)) dismiss();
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

  function preview(next: GitReference, navigate = true) {
    if (navigate) {
      setAllBranches(false);
      if (commitList.current) commitList.current.scrollTop = 0;
    }
    if (
      (navigate && allBranches) ||
      next.full_name !== reference.full_name ||
      next.oid !== reference.oid
    ) {
      setSelection(emptySelection);
      setMenu(null);
    }
    setReference(next);
  }
  function selectScope(next: string) {
    if (!next) {
      setAllBranches(true);
      setSelection(emptySelection);
      setMenu(null);
      if (commitList.current) commitList.current.scrollTop = 0;
      return;
    }
    const branch = branchChoices.find((item) => item.full_name === next);
    if (branch) branchTree.current?.preview(branch);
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
    if (menu && trigger.current === button) return;
    setSelection((previous) =>
      previous.ids.has(commit.id) ? previous : { ids: new Set([commit.id]), anchor: commit.id },
    );
    trigger.current = button;
    setMenu({
      commit,
      x,
      y,
    });
  }
  const canReset =
    menu &&
    currentBranch?.oid &&
    selection.ids.size === 1 &&
    (reference.full_name === "HEAD" || reference.full_name === currentBranch.full_name) &&
    menu.commit.id !== currentBranch.oid &&
    !disabled;

  const canPick =
    !!menu &&
    !disabled &&
    selection.ids.size === 1 &&
    !!currentBranch?.oid &&
    currentBranch.oid !== menu.commit.id &&
    !menu.commit.in_current_branch &&
    menu.commit.parents.length < 2;
  function pick(preview: PickPreview) {
    if (!guardReset || !onPick || disabled || resetting.current) return;
    setPickTarget(undefined);
    setRewriteResult(undefined);
    guardReset(async () => {
      if (!alive.current || resetting.current) return;
      resetting.current = true;
      onBusyChange(true);
      try {
        if (hasCheckoutDraft?.(preview.root)) throw Error(tx("请先保存或关闭未保存的文件。"));
        const result = await invoke<{ head: string; pending: boolean }>("git_pick_apply", {
          directory,
          root: preview.root,
          target: preview.target,
        });
        if (!result.pending)
          setRewriteResult({
            message: tx("已拣选为本地提交 {hash}。", { hash: shortCommit(result.head) }),
          });
        await onPick(preview.root, result.pending);
      } catch (reason) {
        setRewriteResult({ message: localizeMessage(String(reason)), error: true });
      } finally {
        resetting.current = false;
        onBusyChange(false);
        onChanged();
        window.requestAnimationFrame(() => trigger.current?.focus());
      }
    });
  }

  function reset(preview: ResetPreview, mode: ResetMode) {
    if (disabled || resetting.current || !guardReset) return;
    setResetTarget(undefined);
    setRewriteResult(undefined);
    guardReset(async () => {
      if (!alive.current || resetting.current) return;
      resetting.current = true;
      onBusyChange(true);
      const target = preview.target;
      try {
        const result = await invoke<ResetResult>("git_reset_apply", {
          directory,
          root: preview.root,
          target,
          mode,
        });
        const push = result.upstream
          ? { reference: target.reference, oid: target.commit }
          : undefined;
        setRewriteResult({
          message: tx("本地重置成功 · {p0}。备份分支 {p1}。", {
            p0: shortCommit(target.commit),
            p1: result.backup,
          }),
          push,
        });
        setSearchText("");
        setQuery("");
        setHistoryFields(emptyHistoryFields);
        setSelection({ ids: new Set([target.commit]), anchor: target.commit });
        if (mode === "hard") await onHardReset?.(preview.root, preview.changed_paths);
      } catch (reason) {
        setRewriteResult({ message: localizeMessage(String(reason)), error: true });
      } finally {
        resetting.current = false;
        onBusyChange(false);
        onChanged();
        window.requestAnimationFrame(() => trigger.current?.focus());
      }
    });
  }
  const error = gitReadError(history.error);
  const searchError = /^(?:Error: )?GIT_HISTORY_REGEX_INVALID$/.test(history.error);
  const historyErrorId = useId();
  const projectPath = displayLocalPath(directory);
  const chosen = branchChoices.find((ref) => ref.full_name === scope);
  const [maximized, setMaximized] = useState(false);
  const popupRoot = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    setMaximized(false);
    if (popup)
      popupRoot.current?.querySelector<HTMLInputElement>(".git-branch-tree input")?.focus();
  }, [popup]);
  const content = (
    <section
      ref={popupRoot}
      className="git-history-dock"
      aria-label={popup ? tx("分支预览") : tx("Git 历史")}
      role={popup ? "dialog" : undefined}
      data-preview={popup || undefined}
      data-maximized={(popup && maximized) || undefined}
      data-details={!!selectedCommits.length || undefined}
      onKeyDown={(event) => {
        if (
          !popup ||
          event.defaultPrevented ||
          document.querySelector("dialog[open],.context-menu")
        )
          return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          dock.close();
        }
        if (event.key === "Tab") {
          const controls = [
            ...event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled),input:not(:disabled),[tabindex="0"]',
            ),
          ].filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
          if (
            controls.length &&
            document.activeElement === (event.shiftKey ? controls[0] : controls.at(-1))
          ) {
            event.preventDefault();
            (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
          }
        }
      }}
    >
      <header className="java-panel-header">
        <ToolbarIcon name="git" />
        <strong>{popup ? tx("分支预览") : tx("Git · {p0}", { p0: name })}</strong>
        <span className="java-project-path" title={projectPath}>
          {popup ? tx("当前分支：{p0}", { p0: currentBranch?.name ?? "HEAD" }) : projectPath}
        </span>
        <div className="run-dock-header-actions">
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label={
              (popup ? maximized : dock.expanded) ? tx("还原 Git 面板") : tx("展开 Git 面板")
            }
            onClick={popup ? () => setMaximized(!maximized) : dock.toggleExpanded}
          >
            <ToolbarIcon name={(popup ? maximized : dock.expanded) ? "restore" : "maximize"} />
          </button>
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label={popup ? tx("关闭分支预览") : tx("隐藏 Git 面板")}
            onClick={dock.close}
          >
            <ToolbarIcon name="close" />
          </button>
        </div>
      </header>
      <GitHistoryLayout
        branches={
          <GitBranchTree
            ref={branchTree}
            onPreviewChoices={setBranchChoices}
            highlightedReference={scope === "HEAD" ? currentBranch?.full_name : scope}
            directory={directory}
            onCheckoutRoot={onCheckoutRoot}
            onCurrentReference={setCurrentBranch}
            hideHead
            disabled={disabled}
            refreshRevision={revision}
            beforeMutation={beforeMutation}
            onBusyChange={onBusyChange}
            onBackgroundError={onBranchError}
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
            <GitHistoryToolbar
              text={searchText}
              setText={setSearchText}
              search={() => setQuery(searchText.trim())}
              regex={regex}
              matchCase={matchCase}
              toggleRegex={() => {
                setRegex((value) => !value);
                setQuery(searchText.trim());
              }}
              toggleCase={() => {
                setMatchCase((value) => !value);
                setQuery(searchText.trim());
              }}
              scope={scope ?? ""}
              scopeName={scopeName}
              branches={branchChoices}
              setScope={selectScope}
              fields={historyFields}
              setFields={setHistoryFields}
              searchError={searchError ? historyErrorId : undefined}
              refresh={onChanged}
              loading={history.loading || disabled}
            />
            {searchError && (
              <p id={historyErrorId} className="inspector-message" role="alert">
                {tx("正则表达式无效或过于复杂。")}
              </p>
            )}
            <div ref={commitList} className="git-dock-commits">
              {commits.map((item, index) => (
                <button
                  type="button"
                  key={item.id}
                  className="git-commit"
                  data-in-current-branch={item.in_current_branch}
                  aria-pressed={selection.ids.has(item.id)}
                  aria-haspopup="menu"
                  title={
                    menu?.commit.id === item.id
                      ? undefined
                      : `${item.message || item.subject}\n\n${item.id} · ${item.author} · ${formatCommitTimestamp(item.timestamp, language)}`
                  }
                  onClick={(event) => {
                    if (!menu && event.button === 0)
                      selectCommit(index, event.shiftKey, event.metaKey || event.ctrlKey);
                  }}
                  {...rowMenuHandlers((row, x, y) => showCommitMenu(item, row, x, y))}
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
                  {!filtered && (
                    <GitCommitLane
                      row={graph[index]}
                      width={graphWidth}
                      merge={item.parents.length > 1}
                    />
                  )}
                  {labels.has(item.id) && (
                    <span
                      className="git-ref-labels"
                      title={
                        menu?.commit.id === item.id
                          ? undefined
                          : labels
                              .get(item.id)
                              ?.map((ref) => ref.full_name)
                              .join("\n")
                      }
                    >
                      {labels
                        .get(item.id)
                        ?.slice(0, 2)
                        .map((ref) => (
                          <span key={ref.full_name} data-kind={ref.kind}>
                            {ref.name}
                          </span>
                        ))}
                      {(labels.get(item.id)?.length ?? 0) > 2 && (
                        <small>+{labels.get(item.id)!.length - 2}</small>
                      )}
                    </span>
                  )}
                  <span className="git-dock-commit-subject">{item.subject}</span>
                  <GitCommitBranchStatus included={item.in_current_branch} />
                  <code>{item.id.slice(0, 8)}</code>
                  <span className="git-dock-commit-author">{item.author}</span>
                  <time dateTime={item.timestamp}>
                    {formatCommitTimestamp(item.timestamp, language)}
                  </time>
                </button>
              ))}
              {needsFetch && <p className="inspector-message">{tx("获取后预览")}</p>}
              {error && !searchError && (
                <p className="inspector-message" role="alert">
                  {localizeMessage(error)}
                </p>
              )}
              {history.loading && (
                <p className="inspector-message" role="status">
                  {tx("正在读取…")}
                </p>
              )}
              {!history.loading &&
                !needsFetch &&
                !error &&
                !commits.length &&
                (!history.more || !!history.error) && (
                  <p className="inspector-message">
                    {tx(filtered ? "没有匹配的提交。" : "还没有提交。")}
                  </p>
                )}
              {canLoadEarlier && <div ref={historyEnd} className="git-history-end" aria-hidden />}
              {history.more && !needsFetch && !searchError && !history.loading && error && (
                <button
                  type="button"
                  className="git-history-retry"
                  onClick={() => void pager.current.loadPage(requestPage, setHistory)}
                >
                  {tx("重试")}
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
              {selectedCommits.length > 0 && (
                <GitFileViewButtons dock view={filesView} onChange={onFilesViewChange} />
              )}
            </header>
            {selectedCommits.length ? (
              <>
                <CommitFiles
                  key={selectionKey}
                  directory={directory}
                  commits={selectedCommits}
                  requests={fileRequests}
                  filesView={filesView}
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
      {popup && (
        <footer className="git-preview-actions">
          <span>{tx("单击分支只预览历史")}</span>
          <button onClick={onOpenDock}>{tx("在历史中打开")}</button>
          <button
            title={chosen?.name}
            disabled={
              disabled ||
              !chosen ||
              chosen.current ||
              !!chosen.worktree ||
              !(chosen.kind === "local" || chosen.kind === "remote")
            }
            onClick={() => chosen && branchTree.current?.checkout(chosen)}
          >
            {chosen && chosen.kind !== "head"
              ? tx("切换到 {p0}", { p0: chosen.name })
              : tx("切换分支")}
          </button>
          <button
            className="primary"
            disabled={disabled || !chosen?.oid || chosen.current || chosen.kind === "head"}
            onClick={() =>
              chosen &&
              onComparison({ mode: "compare", reference: chosen.full_name, title: chosen.name })
            }
          >
            {tx("与当前分支对比")}
          </button>
        </footer>
      )}
      {rewriteResult && (
        <div className="git-rewrite-result">
          <span role={rewriteResult.error ? "alert" : "status"}>{rewriteResult.message}</span>
          {rewriteResult.push && (
            <button
              type="button"
              ref={pushTrigger}
              disabled={disabled}
              onClick={() => setPushSource(rewriteResult.push)}
            >
              {tx("检查推送…")}
            </button>
          )}
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label={tx("关闭")}
            onClick={() => setRewriteResult(undefined)}
          >
            <ToolbarIcon name="close" />
          </button>
        </div>
      )}
      {menu &&
        createPortal(
          <div
            ref={menuElement}
            role="menu"
            aria-label={tx("提交操作")}
            className="context-menu"
            style={{ left: menu.x, top: menu.y }}
            onKeyDown={(event) => {
              if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                const buttons = [
                  ...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
                ];
                if (event.key === "Home" || event.key === "End")
                  (event.key === "Home" ? buttons[0] : buttons.at(-1))?.focus();
                else {
                  const index = buttons.findIndex((button) => button === document.activeElement);
                  const step = event.key === "ArrowUp" ? -1 : 1;
                  const next =
                    index === -1
                      ? step === 1
                        ? 0
                        : buttons.length - 1
                      : (index + step + buttons.length) % buttons.length;
                  buttons[next]?.focus();
                }
              }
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
            {!disabled && guardReset && onPick && (
              <button
                type="button"
                role="menuitem"
                disabled={!canPick}
                title={!canPick ? tx("请选择当前分支尚未包含的单个非合并提交。") : undefined}
                onClick={() => {
                  if (!canPick || !currentBranch?.oid) return;
                  setPickTarget({
                    reference: currentBranch.full_name,
                    head: currentBranch.oid,
                    commit: menu.commit.id,
                  });
                  setMenu(null);
                }}
              >
                {tx("拣选到当前分支…")}
              </button>
            )}
            {!disabled && guardReset && (
              <button
                type="button"
                role="menuitem"
                disabled={!canReset}
                title={!canReset ? tx("请选择当前分支上的一条旧提交。") : undefined}
                onClick={() => {
                  if (!canReset || !currentBranch?.oid) return;
                  setResetTarget({
                    reference: currentBranch.full_name,
                    head: currentBranch.oid,
                    commit: menu.commit.id,
                  });
                  setMenu(null);
                }}
              >
                {tx("重置当前分支到此提交…")}
              </button>
            )}
          </div>,
          document.body,
        )}
      {pickTarget && (
        <GitPickDialog
          directory={directory}
          target={pickTarget}
          hasDraft={(root) => hasCheckoutDraft?.(root) ?? false}
          onPick={pick}
          onClose={() => {
            setPickTarget(undefined);
            window.requestAnimationFrame(() => trigger.current?.focus());
          }}
        />
      )}
      {resetTarget && (
        <GitResetDialog
          directory={directory}
          target={resetTarget}
          hasDraft={(root) => hasCheckoutDraft?.(root) ?? false}
          onReset={reset}
          onClose={() => {
            setResetTarget(undefined);
            window.requestAnimationFrame(() => trigger.current?.focus());
          }}
        />
      )}
      {pushSource && (
        <GitForcePushDialog
          directory={directory}
          source={pushSource}
          onBusyChange={onBusyChange}
          onChanged={onChanged}
          onSuccess={(message) => setRewriteResult({ message })}
          onClose={() => {
            setPushSource(undefined);
            window.requestAnimationFrame(() => (pushTrigger.current ?? trigger.current)?.focus());
          }}
        />
      )}
    </section>
  );
  return popup
    ? createPortal(
        <div
          className="git-preview-backdrop"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && !disabled) dock.close();
          }}
        >
          {content}
        </div>,
        document.body,
      )
    : content;
}
