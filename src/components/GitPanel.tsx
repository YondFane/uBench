import { localizeMessage } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { tx, getUiLanguage } from "../lib/i18n";
import type { ReactNode, KeyboardEvent, Ref } from "react";
import { HistoryPager, formatCommitTimestamp } from "../lib/git-history";
import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { ToolbarIcon } from "./SidebarIcon";
import { FileTypeIcon } from "./FileTypeIcon";
import {
  GitFileViewPicker,
  GitFileViewButtons,
  GitExtensionGroups,
  GitChangeRows,
} from "./GitFileViews";
import { useResource } from "./workbench/Bridge";
import { sensitivePath } from "../lib/workbench/context";
import { fileLanguage } from "../lib/file-code";
import { GitImageDiff } from "./GitImageDiff";
import { GitBranchReview } from "./GitBranchReview";
import { GitChangeLabel } from "./GitChangeLabel";
import { GitConflictLauncher } from "./GitConflictLauncher";
import {
  GitFileMenu,
  gitCheckoutFilePath,
  gitFileMenuTrigger,
  type GitFileMenuAnchor,
} from "./GitFileMenu";
import { openFilePath } from "../lib/file-document";
import {
  blockLines,
  compactDiffFileHeader,
  diffSourceLines,
  hasCurrentWorkingDiff,
  isStaleWorkingDiffError,
  linkedDiffLayout,
  parseGitDiff,
} from "../lib/git-diff";
import { gitFilePath, gitReadError, sameGitSnapshot, requestSnapshot } from "../lib/git-snapshot";
import type { GitChange, GitSelectionChange, GitSnapshot } from "../lib/git-snapshot";
import { GitHistoryRows, HistoryDisplayButton, useHistoryDisplay } from "./GitHistoryGraph";
import { GitCommitBranchStatus, type GitCommit as Commit } from "./GitHistoryDock";
import { GitBranchTree } from "./GitBranchTree";
import { GitCommitForm } from "./GitCommitForm";
import {
  canSelectGitChange,
  emptyGitCommitDraft,
  gitCommitVersion,
  reconcileGitChoices,
  type GitCommitChoice,
  type GitCommitDraft,
  type GitCommitResult,
  type GitCommitVersion,
} from "../lib/git-commit";
import { GitDiffContent, type GitDiffContentHandle } from "./GitDiffContent";
import { referenceView, type GitMutationGuard, type GitReference } from "../lib/git-references";
import {
  changeFileName,
  changeParents,
  changeStatus,
  changeLayout,
  changeExtension,
  groupChanges,
  isUntrackedChange,
  readChangesView,
  gitChangesViewKey,
  type ChangeDirectory,
  type GitChangesView,
} from "../lib/git-changes";
type Change = GitChange;
type Snapshot = GitSnapshot;
export type GitComparison = {
  mode: "compare" | "commit" | "reference-working";
  reference: string;
  title: string;
  file?: Pick<GitChange, "path" | "original">;
  selectionFiles?: GitSelectionChange[];
};
export type GitPanelHandle = { closeDiff: () => void };
type RollbackConfirmation = (
  { batch: true; changes: Change[] } | { batch: false; change: Change }
) & {
  head: string | null;
};

export function GitPanel(props: React.ComponentProps<typeof GitPanelContent>) {
  if (props.comparison?.mode !== "compare") return <GitPanelContent {...props} />;
  return (
    <GitBranchReview
      directory={props.directory}
      initial={props.comparison.reference}
      revision={props.refreshRevision ?? 0}
      onClose={props.onCloseComparison}
    >
      {(comparison, header, root) => (
        <GitPanelContent
          {...props}
          key={comparison.reference + ":" + !!comparison.selectionFiles}
          comparison={comparison}
          reviewFiles
          checkoutRoot={root ?? props.checkoutRoot}
          headerActions={header}
        />
      )}
    </GitBranchReview>
  );
}

function GitPanelContent({
  reviewFiles = false,
  ref,
  resizeHandle,
  headerActions,
  directory,
  expanded,
  diffTarget,
  diffVisible = true,
  active = true,
  restrictFiles = false,
  onDiffPathChange,
  onCloseComparison,
  onOpenFile,
  mac = false,
  onExpandedChange,
  disabled: panelDisabled = false,
  beforeMutation = (action) => void action(),
  onChanged,
  light = false,
  refreshRevision = 0,
  onBusyChange,
  onWorktreeCreated,
  changesOnly = false,
  explorer,
  comparison,
  commitFilesView,
  checkoutRoot,
  commitDrafts,
  dirtyFiles,
}: {
  reviewFiles?: boolean;
  ref?: Ref<GitPanelHandle>;
  resizeHandle?: ReactNode;
  headerActions: ReactNode;
  directory: string;
  expanded: boolean;
  diffTarget?: HTMLElement | null;
  diffVisible?: boolean;
  active?: boolean;
  restrictFiles?: boolean;
  onDiffPathChange?: (path: string | null) => void;
  onCloseComparison?: () => void;
  onOpenFile?: (path: string, line?: number) => void;
  mac?: boolean;
  onExpandedChange: (expanded: boolean) => void;
  disabled?: boolean;
  beforeMutation?: GitMutationGuard;
  onChanged?: () => void;
  light?: boolean;
  refreshRevision?: number;
  onBusyChange?: (busy: boolean) => void;
  onWorktreeCreated?: (root: string) => Promise<void>;
  changesOnly?: boolean;
  explorer?: {
    empty: (outsideRepository: boolean) => ReactNode;
    onCount: (count: number) => void;
  };
  comparison?: GitComparison;
  commitFilesView?: GitChangesView;
  checkoutRoot?: string;
  commitDrafts?: Map<string, GitCommitDraft>;
  dirtyFiles?: readonly { directory: string; path: string }[];
}) {
  useUiLanguage();

  const viewKey = explorer ? "ubench.ai.changesView" : gitChangesViewKey;
  const [changesView, setChangesView] = useState<GitChangesView>(
    reviewFiles || comparison?.mode === "reference-working"
      ? "extension"
      : () => readChangesView(changesOnly && !explorer ? "extension" : "list", viewKey),
  );
  const [openDirectories, setOpenDirectories] = useState<Set<string>>(new Set());
  useEffect(() => setOpenDirectories(new Set()), [directory]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>();
  const [showIgnored, setShowIgnored] = useState(false);
  const page = snapshot?.page;
  const reading = useRef<Promise<Snapshot> | null>(null);
  const restricted = useCallback(
    (root: string, file: Change) => {
      if (!restrictFiles) return false;
      const blocked = (path: string) => {
        const relative = gitFilePath(directory, root, path);
        return !relative || sensitivePath(relative);
      };
      return blocked(file.path) || !!(file.original && blocked(file.original));
    },
    [directory, restrictFiles],
  );
  const blockedPaths = useMemo(
    () =>
      new Set(
        snapshot?.changes
          .filter((file) => restricted(snapshot.root, file))
          .map((file) => file.path),
      ),
    [snapshot, restricted],
  );
  const pageIndex = useRef(0);
  const [paging, setPaging] = useState(false);
  const disabled = panelDisabled || paging;
  useEffect(() => {
    pageIndex.current = 0;
    setPaging(false);
  }, [directory]);
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());
  const localDrafts = useRef(new Map<string, GitCommitDraft>());
  const drafts = commitDrafts ?? localDrafts.current;
  const [, redrawDraft] = useState(0);
  const [committing, setCommitting] = useState(false);
  const draftKey =
    changesOnly && snapshot ? JSON.stringify([directory, snapshot.branch]) : undefined;
  const draft = (draftKey && drafts.get(draftKey)) || emptyGitCommitDraft;
  const [tab, setTab] = useState<"changes" | "compare" | "history" | "working">(
    comparison?.mode === "commit"
      ? "history"
      : comparison?.mode === "reference-working"
        ? "working"
        : comparison
          ? "compare"
          : "changes",
  );
  const [preview, setPreview] = useState<{ full_name: string; name: string; oid?: string | null }>(
    () => ({
      full_name: referenceView(directory).selected,
      name: referenceView(directory).selected,
    }),
  );
  const [workingReference, setWorkingReference] = useState<GitReference | null>(null);
  const [currentBranch, setCurrentBranch] = useState<GitReference>();
  const comparisonBranch = preview.full_name === "HEAD" ? undefined : currentBranch;
  const [branchBusy, setBranchBusy] = useState(false);
  const [base, setBase] = useState(comparison?.reference ?? "");
  const historyPager = useRef(new HistoryPager<Commit>());
  const [history, setHistory] = useState(historyPager.current.state);
  const commits = history.items;
  const [showGraph, setShowGraph] = useState(true);
  const firstParent = useHistoryDisplay().mode === "first";
  const loadHistory = (skip: number) =>
    invoke<Commit[]>("git_history", { directory, skip, reference: preview.full_name, firstParent });
  const loadEarlier = () => void historyPager.current.load(loadHistory, setHistory);
  const [selectedCommit, setCommit] = useState<(Commit & { directory: string }) | null>(null);
  const commit = selectedCommit?.directory === directory ? selectedCommit : null;
  const commitComparison = comparison?.mode === "commit";
  const commitReference = commitComparison ? comparison.reference : commit?.id;
  const requestedFile = commitComparison ? comparison.file : undefined;
  const selectionFiles = comparison?.selectionFiles;
  const workingComparisonReference = comparison?.reference ?? workingReference?.full_name;
  useEffect(() => setCommit(null), [directory]);
  useEffect(() => {
    setOpenDirectories((previous) => {
      const retained = [...previous].filter((path) => !path.startsWith("commit:"));
      return retained.length === previous.size ? previous : new Set(retained);
    });
  }, [commit?.id]);
  const showCommitFiles = tab === "history" && !!commitReference && !commitComparison;
  const showFileView = tab !== "history" || showCommitFiles || reviewFiles;
  const treeView = showFileView && changesView === "tree";
  const [files, setFiles] = useState<Change[]>([]);
  const fileView =
    commitComparison && !reviewFiles
      ? (commitFilesView ?? (selectionFiles ? "tree" : "list"))
      : changesView;
  const fileLayout = useMemo(
    () =>
      changeLayout(
        tab === "working" ? files.filter((file) => file.index !== "?") : files,
        fileView,
      ),
    [files, tab, fileView],
  );
  const extraLayout = useMemo(
    () =>
      changeLayout(tab === "working" ? files.filter((file) => file.index === "?") : [], fileView),
    [files, tab, fileView],
  );
  const orderedCommitFiles = fileLayout.ordered;
  const [selection, setSelection] = useState<{ path: string; mode: string } | null>(null);
  const listArea = useRef<HTMLDivElement>(null);
  const changeGroup =
    selection?.mode === "working" &&
    changesOnly &&
    snapshot?.changes.some((change) => change.path === selection.path && isUntrackedChange(change))
      ? "untracked"
      : selection?.mode;
  useEffect(() => {
    if (!changeGroup || !changesOnly) return;
    setClosedGroups((previous) => {
      if (!previous.has(changeGroup)) return previous;
      const next = new Set(previous);
      next.delete(changeGroup);
      return next;
    });
  }, [changeGroup, changesOnly, selection?.path]);
  useEffect(() => {
    if (reviewFiles)
      setOpenDirectories(
        new Set(files.flatMap((file) => changeParents(file.path).map((path) => "commit:" + path))),
      );
  }, [reviewFiles, files]);
  useEffect(() => {
    if (!treeView || !selection) return;
    setOpenDirectories(
      (previous) =>
        new Set([
          ...previous,
          ...changeParents(selection.path).map((path) => `${changeGroup}:${path}`),
        ]),
    );
  }, [directory, treeView, selection?.path, changeGroup]);
  useEffect(() => {
    if (!treeView || !selection) return;
    const row = Array.from(
      listArea.current?.querySelectorAll<HTMLElement>(".git-changes-tree .git-file") ?? [],
    ).find((item) => item.dataset.path === selection.path && item.dataset.mode === selection.mode);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [treeView, selection?.path, selection?.mode, openDirectories]);
  const scopedChanges = useMemo(() => snapshot?.changes ?? [], [snapshot]);
  const stagedChanges = useMemo(() => groupChanges(scopedChanges, "staged"), [scopedChanges]);
  const unstaged = useMemo(() => groupChanges(scopedChanges, "working"), [scopedChanges]);
  const workingChanges = useMemo(
    () => (changesOnly ? unstaged.filter((change) => !isUntrackedChange(change)) : unstaged),
    [unstaged, changesOnly],
  );
  const untrackedChanges = useMemo(
    () => (changesOnly ? unstaged.filter(isUntrackedChange) : []),
    [unstaged, changesOnly],
  );
  const selectableFiles = useMemo(() => {
    const files = new Map<string, GitCommitChoice>();
    for (const [version, changes] of [
      ["staged", stagedChanges],
      ["working", unstaged],
    ] as const) {
      for (const change of changes) {
        if (
          !blockedPaths.has(change.path) &&
          !files.has(change.path) &&
          canSelectGitChange(change, version)
        )
          files.set(change.path, { change, version });
      }
    }
    return files;
  }, [stagedChanges, unstaged, blockedPaths]);
  const allFilesSelected = selectableFiles.size > 0 && draft.choices.size === selectableFiles.size;
  const selectionLabel = allFilesSelected ? tx("取消全选") : page ? tx("全选本页") : tx("全选");
  const stagedLayout = useMemo(
    () => changeLayout(stagedChanges, changesView),
    [stagedChanges, changesView],
  );
  const workingLayout = useMemo(
    () => changeLayout(workingChanges, changesView),
    [workingChanges, changesView],
  );
  const untrackedLayout = useMemo(
    () => changeLayout(untrackedChanges, changesView),
    [untrackedChanges, changesView],
  );
  const [loadedDiff, setDiff] = useState<{
    selection: NonNullable<typeof selection>;
    result: { text: string; truncated: boolean; full_file: boolean; stage_token?: string };
  } | null>(null);
  const diff = loadedDiff && loadedDiff.selection === selection ? loadedDiff.result : null;
  const [folded, setFolded] = useState(false);
  const [picks, setPicks] = useState<Set<string> | null>(null);
  const [stageBusy, setStageBusy] = useState(false);
  const stagedPath = useRef<{ path: string; key: string } | null>(null);
  const [showFullFile, setShowFullFile] = useState(true);
  const patch = diff?.text ?? "";
  const changeInfo = () => ({
    page: "git" as const,
    title:
      comparison && selection
        ? comparison.title + " · " + selection.path
        : (selection?.path ?? snapshot?.branch ?? "Git"),
    path: selection?.path,
    text:
      originalPath && sensitivePath(originalPath)
        ? tx("敏感文件内容已排除。")
        : patch || snapshot?.changes.map((change) => change.path).join("\n") || "",
  });
  useResource("comparison", !!comparison && diffVisible && !!selection, { attachment: changeInfo });
  useResource("git", !!changesOnly, {
    attachment: changeInfo,
  });
  const diffLines = useMemo(() => parseGitDiff(patch), [patch]);
  const sourceLines = useMemo(() => diffSourceLines(diffLines), [diffLines]);
  const compactLines = useMemo(() => compactDiffFileHeader(diffLines), [diffLines]);
  const [showDiffFileHeader, setShowDiffFileHeader] = useState(false);
  const [preferredSideBySide, setPreferredSideBySide] = useState(false);
  const [unifiedChange, setUnifiedChange] = useState<typeof selection>(null);
  // A Changes file opens side by side, and refreshes retain its manually selected layout.
  // 变更文件默认使用左右对比，刷新时保留手动选择的布局。
  const sideBySide = tab === "changes" ? selection !== unifiedChange : preferredSideBySide;
  const diffSplit = useRef(50);
  const [diffWrap, setDiffWrap] = useState(false);
  const [showLinkedDiff, setShowLinkedDiff] = useState(commitComparison);
  const [linkedWrap, setLinkedWrap] = useState(false);
  const [activeBlock, setActiveBlock] = useState(0);
  const diffContentRef = useRef<GitDiffContentHandle>(null);
  const jumpCentered = useCallback(
    (index: number) => diffContentRef.current?.jump(index, "center"),
    [],
  );
  const positionedSelection = useRef<typeof selection>(null);
  const more = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (more.current && !more.current.contains(event.target as Node)) more.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  useEffect(() => {
    setPicks(null);
  }, [selection, diff?.stage_token, snapshot?.branch, snapshot?.head]);
  const diffRegion = useRef<HTMLElement>(null);
  const hideHunkHeader = diff?.full_file && !showDiffFileHeader && (sideBySide || showLinkedDiff);
  const visibleDiffLines = useMemo(() => {
    if (showDiffFileHeader) return diffLines;
    if (hideHunkHeader) {
      const header = compactLines.findIndex((line) => line.kind === "hunk");
      if (
        header >= 0 &&
        !compactLines.some((line, index) => index > header && line.kind === "hunk")
      )
        return compactLines.filter((_, index) => index !== header);
    }
    return compactLines;
  }, [showDiffFileHeader, diffLines, compactLines, hideHunkHeader]);
  const layout = useMemo(() => linkedDiffLayout(visibleDiffLines), [visibleDiffLines]);
  const blockCount = layout.blocks.length;
  const canLink = blockCount > 0;
  const linked = showLinkedDiff && canLink;
  const wrap = linked ? linkedWrap : diffWrap;
  const compareLabel = linked || sideBySide ? tx("切换统一 Diff") : tx("切换左右对比");
  const currentBlock = Math.min(activeBlock, blockCount - 1);
  useLayoutEffect(() => {
    const content = diffContentRef.current;
    if (!diffVisible || !diff || !canLink || !content || positionedSelection.current === selection)
      return;

    // Position each opened file once so refreshing the patch preserves manual scrolling.
    // 每次打开文件只定位一次，避免刷新差异时覆盖手动滚动位置。
    positionedSelection.current = selection;
    content.jump(0, "center");
  }, [diff, canLink, selection, diffVisible, expanded, diffTarget]);
  useEffect(
    () => setActiveBlock(0),
    [selection?.path, selection?.mode, sideBySide, showLinkedDiff, showFullFile],
  );
  const [diffFocused, setDiffFocused] = useState(false);
  const closeDiff = useCallback(() => {
    if (commitComparison && onCloseComparison) {
      onCloseComparison();
      return;
    }
    setSelection(null);
    setDiff(null);
    setDiffFocused(false);
    onExpandedChange(false);
  }, [commitComparison, onCloseComparison, onExpandedChange]);
  useImperativeHandle(ref, () => ({ closeDiff }), [closeDiff]);
  const [error, setError] = useState("");
  const changeCount = page?.total ?? scopedChanges.length;
  const reportCount = explorer?.onCount;
  useLayoutEffect(() => {
    if (active) reportCount?.(error ? 0 : changeCount);
  }, [active, changeCount, error, reportCount]);
  const [sourceError, setSourceError] = useState("");
  const sourceRequest = useRef(0);
  const [actionError, setActionError] = useState("");
  const [viewError, setViewError] = useState("");
  const [mutating, setMutating] = useState(false);
  const [menu, setMenu] = useState<{
    change: Change;
    head: string | null;
    anchor: GitFileMenuAnchor;
  } | null>(null);
  const menuRoot = comparison ? checkoutRoot : snapshot?.root;
  const menuLocalPath =
    menu && menuRoot ? gitFilePath(directory, menuRoot, menu.change.path) : null;
  const menuClipboardPath =
    menu && comparison
      ? gitCheckoutFilePath(menuRoot, menu.change.path)
      : menuLocalPath !== null
        ? openFilePath({ directory, path: menuLocalPath })
        : null;
  const [confirmation, setConfirmation] = useState<RollbackConfirmation | null>(null);
  const [rollbackPreview, setRollbackPreview] = useState<{
    target: RollbackConfirmation;
    fingerprint: string;
  }>();
  const fingerprint =
    rollbackPreview?.target === confirmation ? rollbackPreview?.fingerprint : undefined;
  const batchRollbackDisabled =
    !snapshot ||
    !draft.choices.size ||
    !!draft.result?.index_error ||
    !!error ||
    disabled ||
    mutating ||
    committing ||
    branchBusy;
  const trigger = useRef<HTMLButtonElement | null>(null);
  const conflicts =
    page?.conflicts ??
    scopedChanges.filter((change) => changeStatus(change, "working").state === "conflict").length;
  const commitBlocked = error
    ? localizeMessage(error)
    : snapshot?.merge_in_progress || conflicts
      ? tx("请在冲突解决窗口处理当前 Git 操作。")
      : snapshot?.branch === "Detached HEAD"
        ? tx("请先切换到本地分支再提交。")
        : [...draft.choices.values()].some(
              ({ version, change }) =>
                version === "working" &&
                snapshot &&
                dirtyFiles?.some(
                  (file) => gitFilePath(file.directory, snapshot.root, change.path) === file.path,
                ),
            )
          ? tx("请先保存勾选文件中的未保存修改。")
          : "";
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const alive = useRef(false);
  const changing = useRef(false);
  const [loading, setLoading] = useState(false);
  const [diffRevision, setDiffRevision] = useState(0);
  const [revision, setRevision] = useState(0);
  const request = useRef(0);
  const selectedChange = useRef(false);
  // Refresh working diffs after the snapshot succeeds, avoiding duplicate reads.
  // 工作目录差异在快照成功后再刷新，避免重复读取。
  const diffRefresh = tab === "changes" ? diffRevision : revision;
  const refresh = () => setRevision((value) => value + 1);
  function switchPage(index: number) {
    if (!page || changing.current || confirmation || paging) return;
    closeMenu();
    pageIndex.current = index;
    setPaging(true);
    refresh();
  }
  function previewReference(reference: GitReference, navigate = true) {
    setPreview(reference);
    if (!navigate) return;
    setCommit(null);
    setSelection(null);
    setDiff(null);
    setShowGraph(true);
    setTab("history");
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, [directory]);
  function setDraft(key: string, next: GitCommitDraft) {
    drafts.set(key, next);
    if (alive.current) redrawDraft((value) => value + 1);
  }
  function editDraft(patch: Partial<GitCommitDraft>) {
    if (draftKey) setDraft(draftKey, { ...draft, ...patch });
  }
  function toggleCommitFile(change: Change, version: GitCommitVersion) {
    if (!draftKey || disabled || changing.current || branchBusy || draft.result?.index_error)
      return;
    const choices = new Map(draft.choices);
    if (choices.get(change.path)?.version === version) choices.delete(change.path);
    else choices.set(change.path, { change, version });
    editDraft({ choices, error: undefined, result: undefined });
  }
  async function runCommit(sync: boolean) {
    if (!draftKey || !snapshot || disabled || changing.current || branchBusy) return;
    if (
      sync
        ? !draft.result?.index_error
        : commitBlocked || !draft.choices.size || !draft.message.trim() || draft.result?.index_error
    )
      return;
    changing.current = true;
    setCommitting(true);
    onBusyChange?.(true);
    editDraft({ error: undefined });
    try {
      let result: GitCommitResult;
      if (sync && draft.result) {
        await invoke("git_sync_commit_index", { directory, oid: draft.result.oid });
        result = { oid: draft.result.oid };
      } else {
        result = await invoke<GitCommitResult>("git_commit_selected", {
          directory,
          branch: snapshot.branch,
          head: snapshot.head ?? null,
          choices: [...draft.choices.values()],
          message: draft.message,
        });
      }
      const current = drafts.get(draftKey) ?? draft;
      setDraft(draftKey, { ...current, choices: new Map(), message: "", result, error: undefined });
      onChanged?.();
    } catch (reason) {
      setDraft(draftKey, { ...(drafts.get(draftKey) ?? draft), error: String(reason) });
    } finally {
      changing.current = false;
      onBusyChange?.(false);
      if (alive.current) {
        setCommitting(false);
        refresh();
      }
    }
  }
  function closeMenu() {
    setMenu(null);
  }
  useEffect(() => {
    closeMenu();
    setConfirmation(null);
  }, [tab, directory, base, commitReference, workingComparisonReference, active]);
  useEffect(() => {
    if (!confirmation) return;
    const current = dialog.current;
    current?.showModal();
    cancel.current?.focus();
    let active = true;
    void invoke<string>("git_rollback_preview", {
      directory,
      head: confirmation.head,
      expected: confirmation.batch ? confirmation.changes : [confirmation.change],
    })
      .then((value) => {
        if (active) setRollbackPreview({ target: confirmation, fingerprint: value });
      })
      .catch((reason) => {
        if (!active) return;
        closeConfirmation();
        setActionError(String(reason));
      });
    return () => {
      active = false;
      current?.close();
    };
  }, [confirmation]);
  function openMenu(change: Change, anchor: GitFileMenuAnchor) {
    if (disabled || changing.current || confirmation || branchBusy) return;
    trigger.current = anchor.button;
    setMenu({ change, head: snapshot?.head ?? null, anchor });
  }
  async function revealFile(path: string) {
    closeMenu();
    trigger.current?.focus();
    setActionError("");
    try {
      await invoke("file_reveal", { directory, path });
    } catch (reason) {
      if (alive.current) setActionError(String(reason));
    }
  }
  function closeConfirmation() {
    dialog.current?.close();
    setConfirmation(null);
    trigger.current?.focus();
  }
  function rollback() {
    if (!confirmation || !fingerprint || disabled || changing.current || branchBusy) return;
    const target = confirmation;
    const changes = target.batch ? target.changes : [target.change];
    closeConfirmation();
    beforeMutation(async () => {
      // A delayed save must not roll back a repository the user has left.
      // 延迟保存后，不能回滚用户已经离开的仓库。
      if (!alive.current || changing.current) return;
      changing.current = true;
      setMutating(true);
      onBusyChange?.(true);
      setActionError("");
      try {
        await invoke(target.batch ? "git_rollback_files" : "git_rollback_file", {
          directory,
          expected: target.batch ? target.changes : target.change,
          head: target.head,
          fingerprint,
        });
        if (alive.current) {
          if (
            !target.batch ||
            target.changes.some(
              (change) =>
                selection?.path === change.path ||
                ((change.index === "R" || change.working === "R") &&
                  selection?.path === change.original),
            )
          ) {
            setSelection(null);
            setDiff(null);
          }
          const currentDraft = draftKey ? drafts.get(draftKey) : undefined;
          if (draftKey && currentDraft) {
            const choices = new Map(currentDraft.choices);
            for (const change of changes) choices.delete(change.path);
            if (choices.size !== currentDraft.choices.size) {
              setDraft(draftKey, { ...currentDraft, choices });
            }
          }
        }
      } catch (reason) {
        if (alive.current) setActionError(String(reason));
      } finally {
        changing.current = false;
        onBusyChange?.(false);
        if (alive.current) {
          setMutating(false);
          refresh();
          onChanged?.();
          trigger.current?.focus();
        }
      }
    });
  }
  useEffect(() => {
    onDiffPathChange?.(selection?.path ?? null);
    return () => onDiffPathChange?.(null);
  }, [selection?.path, onDiffPathChange]);
  useEffect(() => {
    if (!selection) {
      onExpandedChange(false);
      setDiffFocused(false);
    }
  }, [selection, onExpandedChange]);
  useEffect(() => () => onExpandedChange(false), [onExpandedChange]);
  useEffect(() => {
    selectedChange.current = tab === "changes" && selection !== null;
  }, [tab, selection]);
  useEffect(() => {
    if (comparison || !active) return;
    let disposed = false,
      busy = false;
    let switching = paging;
    const previousPage = page?.index ?? 0;
    async function load() {
      if (disposed || busy || changing.current || branchBusy || document.hidden) return;
      busy = true;
      try {
        // A tab switch or refresh may supersede a read while Git is still running.
        // 切换页签或刷新时，上一次 Git 读取可能尚未结束。
        if (reading.current) await reading.current.catch(() => null);
        if (disposed || changing.current || document.hidden) return;
        reading.current = requestSnapshot(
          {
            directory,
            ...(changesOnly ? { selectedOnly: true, filterIgnored: !showIgnored } : {}),
            ...(pageIndex.current ? { page: pageIndex.current } : {}),
          },
          (args) => invoke<Snapshot>("git_snapshot", args),
        );
        const next = await reading.current;
        if (!disposed) {
          pageIndex.current = next.page?.index ?? 0;
          if (switching) {
            setSelection(null);
            setDiff(null);
            if (listArea.current) listArea.current.scrollTop = 0;
          }
          setSnapshot((previous) => (sameGitSnapshot(previous ?? null, next) ? previous : next));
          if (changesOnly && !changing.current) {
            const allowed = restrictFiles
              ? next.changes.filter((file) => !restricted(next.root, file))
              : next.changes;
            setMenu((current) =>
              current && allowed.some((file) => file.path === current.change.path) ? current : null,
            );
            setConfirmation((current) => {
              if (!current) return null;
              const paths = new Set(allowed.map((file) => file.path));
              const files = current.batch ? current.changes : [current.change];
              return files.every((file) => paths.has(file.path)) ? current : null;
            });
            const key = JSON.stringify([directory, next.branch]);
            const saved = drafts.get(key);
            if (saved) {
              const choices =
                switching && saved.choices.size
                  ? new Map<string, GitCommitChoice>()
                  : reconcileGitChoices(saved.choices, allowed);
              if (choices !== saved.choices)
                setDraft(key, {
                  ...saved,
                  choices,
                  error: switching ? undefined : tx("部分 Git 变更已改变，请重新勾选。"),
                });
            }
            const queued = stagedPath.current;
            if (queued) {
              stagedPath.current = null;
              const staged = next.changes.find(
                (c) => c.path === queued.path && c.index !== " " && c.index !== "?",
              );
              if (staged && key === queued.key && !restricted(next.root, staged)) {
                const current = drafts.get(key) ?? emptyGitCommitDraft;
                const choices = new Map(current.choices);
                choices.set(staged.path, { change: staged, version: "staged" });
                setDraft(key, {
                  ...current,
                  choices,
                  expanded: true,
                  error: undefined,
                  result: undefined,
                });
                setSelection({ path: staged.path, mode: "staged" });
              }
            }
          }
          setError("");
          if (selectedChange.current) setDiffRevision((value) => value + 1);
        }
      } catch (reason) {
        if (!disposed) {
          if (switching) pageIndex.current = previousPage;
          const message = gitReadError(reason);
          setError(message);
          if (!message) {
            setSnapshot(null);
            setSelection(null);
            setDiff(null);
            setFiles([]);
            setCommit(null);
            setWorkingReference(null);
            setBase("");
            setPreview({ full_name: "HEAD", name: "HEAD" });
            historyPager.current.invalidate();
            setHistory({ items: [], loading: false, more: false, error: "" });
          }
        }
      } finally {
        if (!disposed) reading.current = null;
        busy = false;
        if (switching && !disposed) {
          switching = false;
          setPaging(false);
        }
      }
    }
    void load();
    const timer = tab === "changes" ? window.setInterval(() => void load(), 4000) : undefined;
    const visible = () => {
      if (!document.hidden) {
        // The revision effect performs the read; starting one here duplicates it.
        // revision 对应的副作用会执行读取，此处再次启动会产生重复请求。
        refresh();
      }
    };
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearInterval(timer);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [
    directory,
    revision,
    tab,
    refreshRevision,
    branchBusy,
    comparison,
    changesOnly,
    active,
    showIgnored,
    restricted,
    restrictFiles,
  ]);
  useEffect(() => {
    setSelection(requestedFile ? { path: requestedFile.path, mode: "commit" } : null);
    setDiff(null);
    setError("");
  }, [tab, base, commit, preview.full_name, workingReference, requestedFile]);
  useEffect(() => {
    if (commitComparison && !requestedFile && orderedCommitFiles[0]) {
      const first = orderedCommitFiles[0].path;
      setSelection((current) => current ?? { path: first, mode: "commit" });
    }
  }, [commitComparison, orderedCommitFiles, requestedFile]);
  useEffect(() => {
    if (commitComparison && selection) diffRegion.current?.focus({ preventScroll: true });
  }, [commitComparison, selection]);
  useEffect(() => {
    if (tab !== "history" || comparison) return;
    const pager = historyPager.current;
    if (preview.oid === null) {
      pager.invalidate();
      setHistory({ items: [], loading: false, more: false, error: "" });
      return;
    }
    void pager.load(loadHistory, setHistory, true);
    return () => pager.invalidate();
  }, [
    directory,
    tab,
    revision,
    refreshRevision,
    firstParent,
    preview.full_name,
    preview.oid,
    comparison,
    comparisonBranch?.full_name,
    comparisonBranch?.oid,
  ]);
  useEffect(() => {
    if (selectionFiles) {
      setFiles(selectionFiles);
      setLoading(false);
      return;
    }
    if (
      tab === "changes" ||
      (tab === "compare"
        ? !base
        : tab === "working"
          ? !workingComparisonReference
          : !commitReference)
    ) {
      setFiles([]);
      setLoading(false);
      return;
    }
    let disposed = false;
    setFiles([]);
    setLoading(true);
    (tab === "working"
      ? invoke<Change[]>("git_working_comparison", {
          directory,
          reference: workingComparisonReference,
        })
      : invoke<Change[]>("git_files", {
          directory,
          reference: tab === "compare" ? base : commitReference,
          compare: tab === "compare",
        })
    )
      .then((result) => {
        if (!disposed) {
          setFiles(result);
          setError("");
        }
      })
      .catch((reason) => {
        if (!disposed) setError(gitReadError(reason));
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [
    directory,
    tab,
    base,
    commitReference,
    snapshot,
    revision,
    refreshRevision,
    workingComparisonReference,
    selectionFiles,
  ]);
  const commitOriginal =
    selection?.mode === "commit" && !selectionFiles
      ? (files.find((file) => file.path === selection.path)?.original ??
        (requestedFile?.path === selection.path ? requestedFile.original : null))
      : null;
  useEffect(() => {
    const current = ++request.current;
    setSourceError("");
    if (!selection) setDiff(null);
    if (!selection || !active) return;
    if (
      tab === "changes" &&
      (blockedPaths.has(selection.path) ||
        !hasCurrentWorkingDiff(scopedChanges, selection.path, selection.mode))
    ) {
      setSelection(null);
      setDiff(null);
      return;
    }
    const scopedFile = selectionFiles?.find((file) => file.path === selection.path);
    (scopedFile
      ? invoke<NonNullable<typeof diff>>("git_selection_diff", {
          directory,
          path: scopedFile.path,
          original: scopedFile.original,
          before: scopedFile.before,
          after: scopedFile.after,
          fullFile: showFullFile,
        })
      : invoke<NonNullable<typeof diff>>("git_diff", {
          directory,
          ...selection,
          fullFile: showFullFile,
          ...(commitOriginal ? { original: commitOriginal } : {}),
          reference:
            tab === "compare"
              ? base
              : tab === "history"
                ? commitReference
                : tab === "working"
                  ? workingComparisonReference
                  : null,
        })
    )
      .then((result) => {
        if (current === request.current) {
          setDiff({ selection, result });
          setError("");
        }
      })
      .catch((reason) => {
        if (current !== request.current) return;
        if (isStaleWorkingDiffError(reason)) {
          setSelection(null);
          setDiff(null);
          setError("");
          setRevision((value) => value + 1);
          return;
        }
        setError(gitReadError(reason));
      });
    return () => {
      request.current++;
    };
  }, [
    directory,
    selection,
    commitOriginal,
    base,
    commitReference,
    tab,
    scopedChanges,
    diffRefresh,
    workingComparisonReference,
    selectionFiles,
    showFullFile,
    active,
    blockedPaths,
  ]);
  const navigableFiles =
    tab === "changes"
      ? [
          ...stagedLayout.ordered.map((change) => ({
            path: change.path,
            mode: "staged",
          })),
          ...[...workingLayout.ordered, ...untrackedLayout.ordered].map((change) => ({
            path: change.path,
            mode: "working",
          })),
        ].filter((file) => !blockedPaths.has(file.path))
      : [...orderedCommitFiles, ...extraLayout.ordered].map((change) => ({
          path: change.path,
          mode:
            tab === "compare"
              ? "compare"
              : tab === "working"
                ? change.index === "?"
                  ? "working"
                  : "reference-working"
                : "commit",
        }));
  const selectedFileIndex = navigableFiles.findIndex(
    (file) => file.path === selection?.path && file.mode === selection.mode,
  );
  function navigateFile(offset: number) {
    if (loading || selectedFileIndex < 0) return;
    const next = navigableFiles[selectedFileIndex + offset];
    if (!next) return;
    setDiff(null);
    setSelection(next);
  }
  function navigateBlock(offset: number) {
    const next = currentBlock + offset;
    if (currentBlock >= 0 && next >= 0 && next < blockCount) diffContentRef.current?.jump(next);
  }
  const sourcePath =
    selection && menuRoot ? gitFilePath(directory, menuRoot, selection.path) : null;
  const sourceChange = (tab === "changes" ? scopedChanges : files).find(
    (change) => change.path === selection?.path,
  );
  const sourceDeleted =
    selection?.mode === "working" ? sourceChange?.working === "D" : sourceChange?.index === "D";
  const stageAvailable = !!(
    changesOnly &&
    selection?.mode === "working" &&
    sourceChange?.working === "M" &&
    !sourceChange.original &&
    diff?.stage_token &&
    snapshot?.branch !== "Detached HEAD" &&
    canLink
  );
  const stageDisabled = !!(
    disabled ||
    stageBusy ||
    committing ||
    mutating ||
    branchBusy ||
    draft.result?.index_error ||
    confirmation ||
    error ||
    dirtyFiles?.some(
      (file) =>
        snapshot &&
        sourceChange &&
        gitFilePath(file.directory, snapshot.root, sourceChange.path) === file.path,
    )
  );
  async function stagePicked() {
    if (
      !stageAvailable ||
      !selection ||
      !snapshot ||
      !draftKey ||
      changing.current ||
      stageDisabled ||
      !picks?.size
    )
      return;
    changing.current = true;
    setStageBusy(true);
    onBusyChange?.(true);
    setSourceError("");
    try {
      await invoke("git_stage_lines", {
        directory,
        selection: {
          path: selection.path,
          branch: snapshot.branch,
          head: snapshot.head ?? null,
          token: diff?.stage_token,
          lines: [...picks],
        },
      });
      stagedPath.current = { path: selection.path, key: draftKey };
      setPicks(null);
      onChanged?.();
    } catch (reason) {
      if (alive.current) setSourceError(String(reason));
    } finally {
      changing.current = false;
      onBusyChange?.(false);
      if (alive.current) {
        setStageBusy(false);
        refresh();
      }
    }
  }
  const imageFile =
    selection &&
    /\.(png|jpg|jpeg|gif|webp)$/i.test(selection.path) &&
    sourceChange &&
    !canLink &&
    !!patch;
  const imageVersion = selectionFiles?.find((file) => file.path === selection?.path);
  const canOpenSource = !!(
    onOpenFile &&
    sourcePath !== null &&
    sourceLines.size &&
    !sourceDeleted &&
    !disabled &&
    !mutating &&
    !branchBusy &&
    !confirmation
  );
  const jumpKey = mac ? "Meta+ArrowDown" : "Control+ArrowDown";
  async function jumpToSource() {
    if (!canOpenSource || !selection || sourcePath === null || !onOpenFile) return;
    const line = diffContentRef.current?.sourceLine();
    if (line === undefined) return;
    const requestId = ++sourceRequest.current;
    const diffRequest = request.current;
    const scopedFile = selectionFiles?.find((file) => file.path === selection.path);
    const reference =
      selection.mode === "commit"
        ? scopedFile
          ? scopedFile.after
          : commitReference
        : selection.mode === "compare"
          ? "HEAD"
          : null;
    setSourceError("");
    try {
      const mapped = await invoke<number>("git_source_line", {
        directory,
        path: selection.path,
        line,
        reference: reference ?? null,
        fromIndex: selection.mode === "staged",
      });
      if (request.current === diffRequest && sourceRequest.current === requestId) {
        onOpenFile(sourcePath, mapped);
      }
    } catch (reason) {
      if (request.current === diffRequest && sourceRequest.current === requestId)
        setSourceError(String(reason));
    }
  }

  function diffShortcut(event: KeyboardEvent<HTMLElement>) {
    if (
      !selection ||
      menu ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.shiftKey ||
      !(event.target instanceof HTMLElement) ||
      !event.target.closest(".git-diff, .git-file")
    )
      return;
    const key = event.key;
    if (
      key === "ArrowDown" &&
      !event.altKey &&
      (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
      event.target.closest(".git-diff") &&
      canOpenSource
    ) {
      event.preventDefault();
      event.stopPropagation();
      void jumpToSource();
      return;
    }
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === "ArrowUp" || key === "ArrowDown") {
      navigateBlock(key === "ArrowUp" ? -1 : 1);
    } else {
      diffRegion.current?.focus({ preventScroll: true });
      navigateFile(key === "ArrowLeft" ? -1 : 1);
    }
  }
  function fileRow(change: Change, mode: string, depth?: number) {
    const blocked = blockedPaths.has(change.path);
    const contextMenu =
      !blocked && (tab === "changes" || comparison)
        ? gitFileMenuTrigger((anchor) => openMenu(change, anchor))
        : undefined;
    const status = changeStatus(change, mode);
    const version = changesOnly && tab === "changes" ? gitCommitVersion(mode) : null;
    const selectable = !blocked && version !== null && canSelectGitChange(change, version);
    const label =
      version === "staged"
        ? tx("勾选暂存版本 · {p0}", { p0: change.path })
        : tx("勾选磁盘版本 · {p0}", { p0: change.path });
    const mixed = change.index !== " " && change.index !== "?" && change.working !== " ";
    const row = (
      <button
        key={change.path}
        role={depth ? "treeitem" : undefined}
        aria-level={depth}
        aria-selected={
          depth ? selection?.path === change.path && selection.mode === mode : undefined
        }
        aria-checked={
          depth && selectable ? draft.choices.get(change.path)?.version === version : undefined
        }
        data-path={change.path}
        data-mode={mode}
        tabIndex={depth ? -1 : undefined}
        data-git-status={tab === "changes" ? status.state : undefined}
        style={depth && !version ? { paddingLeft: 8 + (depth - 1) * 16 } : undefined}
        className={`git-file${selection?.path === change.path && selection.mode === mode ? " selected" : ""}`}
        title={
          blocked
            ? tx("文件不在可预览范围内。")
            : change.original
              ? `${change.original} → ${change.path}`
              : change.path
        }
        aria-haspopup={contextMenu?.["aria-haspopup"]}
        disabled={blocked || mutating || branchBusy || committing}
        onMouseDown={(event) => {
          if ((tab === "changes" || tab === "history") && event.button === 1)
            event.preventDefault();
        }}
        onAuxClick={(event) => {
          if ((tab !== "changes" && tab !== "history") || event.button !== 1) return;
          event.preventDefault();
          if (blocked || disabled || changing.current || branchBusy || confirmation || !menuRoot)
            return;
          const path = gitFilePath(directory, menuRoot, change.path);
          if (path === null || !onOpenFile) return;
          closeMenu();
          onOpenFile(path);
        }}
        onContextMenu={contextMenu?.onContextMenu}
        onKeyDown={(event) => {
          if (event.key === " " && depth && version && selectable) {
            event.preventDefault();
            toggleCommitFile(change, version);
          }
          contextMenu?.onKeyDown(event);
        }}
        onClick={() => {
          setDiff(null);
          setSelection({ path: change.path, mode });
          onExpandedChange(true);
        }}
      >
        <GitChangeLabel
          change={change}
          status={status}
          showDirectory={!depth}
          stats={version ? snapshot?.stats?.[version]?.[change.path] : change.stats}
        />
      </button>
    );
    return version ? (
      <div
        className="git-checkable-row"
        key={change.path}
        style={depth ? { paddingInlineStart: 8 + (depth - 1) * 16 } : undefined}
      >
        <input
          className="git-commit-checkbox"
          type="checkbox"
          tabIndex={depth ? -1 : undefined}
          aria-label={label}
          title={mixed ? tx("暂存版本和磁盘版本只能勾选其一。") : label}
          checked={draft.choices.get(change.path)?.version === version}
          disabled={
            !selectable || disabled || mutating || committing || !!draft.result?.index_error
          }
          onChange={() => toggleCommitFile(change, version)}
        />
        {row}
      </div>
    ) : (
      row
    );
  }
  function toggleDirectory(key: string, expand?: boolean) {
    setOpenDirectories((previous) => {
      const next = new Set(previous);
      if (expand ?? !next.has(key)) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  function treeKeyboard(event: KeyboardEvent<HTMLUListElement>, mode: string) {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="treeitem"]');
    if (
      !target ||
      !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="treeitem"]')];
    const index = items.indexOf(target);
    const folder = target.dataset.folder;
    if (event.key === "ArrowRight") {
      if (folder && target.getAttribute("aria-expanded") === "false")
        toggleDirectory(`${mode}:${folder}`, true);
      else if (folder) items[index + 1]?.focus();
    } else if (event.key === "ArrowLeft") {
      if (folder && target.getAttribute("aria-expanded") === "true")
        toggleDirectory(`${mode}:${folder}`, false);
      else {
        const path = folder ?? target.dataset.path ?? "";
        const parent = changeParents(path).at(-1);
        items.find((item) => item.dataset.folder === parent)?.focus();
      }
    } else
      items[
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : index + (event.key === "ArrowUp" ? -1 : 1)
      ]?.focus();
  }
  function directoryRows(node: ChangeDirectory, mode: string, group: string, depth = 1): ReactNode {
    return (
      <>
        {node.directories.map((child) => {
          const opened = openDirectories.has(`${group}:${child.path}`);
          return (
            <li key={child.path} role="none">
              <button
                className="git-change-directory"
                role="treeitem"
                tabIndex={-1}
                aria-level={depth}
                aria-expanded={opened}
                data-folder={child.path}
                title={child.path}
                style={{ paddingLeft: 8 + (depth - 1) * 16 }}
                onClick={() => toggleDirectory(`${group}:${child.path}`)}
              >
                <span className="git-change-chevron" aria-hidden="true">
                  {opened ? "▾" : "▸"}
                </span>
                <FileTypeIcon filename={child.name} directory />
                <span className="git-directory-name">{child.name}</span>
                <span className="git-change-count">{child.count}</span>
              </button>
              {opened && <ul role="group">{directoryRows(child, mode, group, depth + 1)}</ul>}
            </li>
          );
        })}
        {node.files.map((change) => (
          <li role="none" key={change.path}>
            {fileRow(change, mode, depth)}
          </li>
        ))}
      </>
    );
  }
  function fileList(
    { ordered: changes, tree, groups }: ReturnType<typeof changeLayout>,
    mode: string,
    group = mode,
  ) {
    const paged = !!page && tab === "changes" && changesOnly;
    const selectedPath = selection?.mode === mode ? selection.path : undefined;
    if (groups)
      return (
        <GitExtensionGroups
          groups={groups}
          selectedPath={selectedPath}
          paged={paged}
          renderFile={(change) => fileRow(change, mode)}
        />
      );
    if (tree && changes.length)
      return (
        <ul
          className="git-changes-tree"
          role="tree"
          ref={(node) => {
            if (node && !node.querySelector('[tabindex="0"]'))
              node.querySelector<HTMLElement>('[role="treeitem"]')?.setAttribute("tabindex", "0");
          }}
          onFocus={(event) => {
            const focused = event.target as HTMLElement;
            const target =
              focused.closest('[role="treeitem"]') ??
              focused.closest(".git-checkable-row")?.querySelector('[role="treeitem"]');
            for (const item of event.currentTarget.querySelectorAll<HTMLElement>(
              '[role="treeitem"]',
            ))
              item.tabIndex = item === target ? 0 : -1;
          }}
          aria-label={
            group === "untracked"
              ? tx("未跟踪文件")
              : mode === "staged"
                ? tx("已暂存")
                : mode === "working"
                  ? tx("工作目录")
                  : tx("变动文件（{p0}）", { p0: changes.length })
          }
          onKeyDown={(event) => treeKeyboard(event, group)}
        >
          {directoryRows(tree, mode, group)}
        </ul>
      );
    return (
      <div className="git-files">
        <GitChangeRows
          files={changes}
          paged={paged}
          selectedPath={selectedPath}
          renderFile={(change) => fileRow(change, mode)}
        />
      </div>
    );
  }
  function changeSection(
    group: "staged" | "working" | "untracked",
    title: string,
    layout: ReturnType<typeof changeLayout>,
  ) {
    const changes = layout.ordered;
    if (!changes.length) return null;
    const closed = changesOnly && closedGroups.has(group);
    const count = <span className="git-change-count">{changes.length}</span>;
    return (
      <section className="git-change-section">
        <h3>
          {changesOnly ? (
            <button
              className="git-change-group-toggle"
              aria-expanded={!closed}
              onClick={() =>
                setClosedGroups((previous) => {
                  const next = new Set(previous);
                  if (next.has(group)) next.delete(group);
                  else next.add(group);
                  return next;
                })
              }
            >
              <span className="git-change-chevron" aria-hidden="true">
                {closed ? "▸" : "▾"}
              </span>
              <span className="git-change-group-name">{title}</span>
              {count}
            </button>
          ) : (
            <>
              {title} {count}
            </>
          )}
        </h3>
        {!closed && fileList(layout, group === "staged" ? "staged" : "working", group)}
      </section>
    );
  }
  function switchChangesView(next: GitChangesView) {
    setChangesView(next);
    closeMenu();
    if (comparison) return;
    try {
      localStorage.setItem(viewKey, next);
      setViewError("");
    } catch (reason) {
      setViewError(tx("无法保存 Git 视图：{p0}", { p0: String(reason) }));
    }
  }
  const originalPath =
    selection?.mode === "working" ? null : (sourceChange?.original ?? commitOriginal);
  const language = useMemo(
    () => (selection ? fileLanguage(selection.path) : null),
    [selection?.path],
  );
  const originalLanguage = useMemo(
    () => (originalPath ? fileLanguage(originalPath) : language),
    [originalPath, language],
  );
  const currentType = selection && (language?.name ?? changeExtension(selection.path));
  const previousType = originalPath && (originalLanguage?.name ?? changeExtension(originalPath));
  const languageLabel =
    previousType && currentType && previousType !== currentType
      ? `${previousType} → ${currentType}`
      : currentType;
  const diffView = selection && (
    <section
      ref={diffRegion}
      className="git-diff"
      data-linked={!!linked || undefined}
      aria-label={tx("{p0} 的差异", { p0: selection.path })}
      tabIndex={-1}
    >
      <header>
        <span className="git-diff-path" title={selection.path}>
          <FileTypeIcon
            filename={changeFileName(selection.path)}
            directory={selection.path.endsWith("/")}
          />
          <span>{selection.path}</span>
        </span>
        {languageLabel && languageLabel !== "/" && (
          <span className="git-diff-type" title={languageLabel}>
            {languageLabel}
          </span>
        )}
        {canLink && (
          <div className="git-linked-counts">
            <span data-kind="added" aria-label={tx("新增 {p0} 行", { p0: layout.counts.added })}>
              +{layout.counts.added}
            </span>
            <span
              data-kind="removed"
              aria-label={tx("删除 {p0} 行", { p0: layout.counts.removed })}
            >
              −{layout.counts.removed}
            </span>
          </div>
        )}
        <div className="git-diff-actions">
          {stageAvailable && (
            <button
              aria-pressed={!!picks}
              disabled={stageBusy}
              onClick={() => setPicks(picks ? null : new Set())}
            >
              {tx("部分暂存")}
            </button>
          )}
          {canLink && diff?.full_file && (
            <button aria-pressed={folded} onClick={() => setFolded(!folded)}>
              {folded ? tx("全部展开") : tx("折叠未改动")}
            </button>
          )}
          <details
            ref={more}
            className="git-diff-more"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.currentTarget.open = false;
                e.currentTarget.querySelector("summary")?.focus();
              }
            }}
          >
            <summary aria-label={tx("更多对比操作")} title={tx("更多对比操作")}>
              •••
            </summary>
            <div
              onClick={(e) => {
                if ((e.target as Element).closest("button") && more.current)
                  more.current.open = false;
              }}
            >
              <button
                className="git-diff-compact-action"
                aria-label={tx("复制 Diff")}
                title={tx("复制 Diff")}
                disabled={!diff}
                onClick={() => {
                  if (diff)
                    void navigator.clipboard
                      .writeText(diff.text)
                      .catch((reason) => setError(gitReadError(reason)));
                }}
              >
                <ToolbarIcon name="copy" />
                <span>{tx("复制 Diff")}</span>
              </button>
              {compactLines.length !== diffLines.length && (
                <button
                  type="button"
                  className="icon-button"
                  title={tx("Git 文件头")}
                  aria-label={tx("Git 文件头")}
                  aria-pressed={showDiffFileHeader}
                  onClick={() => setShowDiffFileHeader((value) => !value)}
                >
                  <ToolbarIcon name="info" />
                </button>
              )}
              {(canLink || !diff) && (
                <button
                  type="button"
                  className="git-diff-compact-action"
                  title={tx("完整文件")}
                  aria-label={tx("完整文件")}
                  aria-pressed={showFullFile}
                  onClick={() => {
                    setDiff(null);
                    setShowFullFile((value) => !value);
                  }}
                >
                  <ToolbarIcon name="quick" />
                  <span>{tx("完整文件")}</span>
                </button>
              )}
            </div>
          </details>
          {canLink && (
            <button
              type="button"
              aria-pressed={!!linked}
              onClick={() => setShowLinkedDiff(!linked)}
            >
              {tx("连线对比")}
            </button>
          )}
          {!imageFile && (
            <>
              <button
                className="icon-button"
                title={compareLabel}
                aria-label={compareLabel}
                aria-pressed={!linked && sideBySide}
                onClick={() => {
                  const next = !linked && !sideBySide;
                  setShowLinkedDiff(false);
                  setPreferredSideBySide(next);
                  if (tab === "changes") setUnifiedChange(next ? null : selection);
                }}
              >
                <ToolbarIcon name="compare" />
              </button>
              <button
                className="git-diff-compact-action"
                aria-label={tx("自动换行")}
                title={tx("自动换行")}
                aria-pressed={wrap}
                onClick={() => (linked ? setLinkedWrap(!wrap) : setDiffWrap(!wrap))}
              >
                <ToolbarIcon name="wrap" />
                <span>{tx("自动换行")}</span>
              </button>
              {canLink && (
                <div className="git-linked-navigation">
                  <button
                    className="icon-button"
                    title={`${tx("上一个改动")} (Alt+↑)`}
                    aria-label={tx("上一个改动")}
                    aria-keyshortcuts="Alt+ArrowUp"
                    disabled={currentBlock <= 0}
                    onClick={() => navigateBlock(-1)}
                  >
                    <ToolbarIcon name="previous" />
                  </button>
                  <output
                    aria-label={tx("改动 {p0} / {p1}", { p0: currentBlock + 1, p1: blockCount })}
                    aria-live="off"
                  >
                    {currentBlock + 1} / {blockCount}
                  </output>
                  <button
                    className="icon-button"
                    title={`${tx("下一个改动")} (Alt+↓)`}
                    aria-label={tx("下一个改动")}
                    aria-keyshortcuts="Alt+ArrowDown"
                    disabled={currentBlock >= blockCount - 1}
                    onClick={() => navigateBlock(1)}
                  >
                    <ToolbarIcon name="next" />
                  </button>
                </div>
              )}
              <button
                type="button"
                className="icon-button"
                title={`${tx("跳到源文件")} (${mac ? "⌘↓" : "Ctrl+↓"})`}
                aria-label={tx("跳到源文件")}
                aria-keyshortcuts={jumpKey}
                disabled={!canOpenSource}
                onClick={() => void jumpToSource()}
              >
                <ToolbarIcon name="edit" />
              </button>
            </>
          )}
          <button
            className="icon-button"
            title={`${tx("上一个文件")} (Alt+←)`}
            aria-label={tx("上一个文件")}
            aria-keyshortcuts="Alt+ArrowLeft"
            disabled={loading || selectedFileIndex <= 0}
            onClick={() => navigateFile(-1)}
          >
            <ToolbarIcon name="previous" />
          </button>
          <button
            className="icon-button"
            title={`${tx("下一个文件")} (Alt+→)`}
            aria-label={tx("下一个文件")}
            aria-keyshortcuts="Alt+ArrowRight"
            disabled={
              loading || selectedFileIndex < 0 || selectedFileIndex >= navigableFiles.length - 1
            }
            onClick={() => navigateFile(1)}
          >
            <ToolbarIcon name="next" />
          </button>
          {!comparison && (
            <>
              <button
                className="icon-button"
                title={tx("全展示")}
                aria-label={tx("全展示：在中栏显示差异，保留工具面板")}
                aria-pressed={expanded}
                onClick={() => {
                  setDiffFocused(true);
                  onExpandedChange(true);
                }}
              >
                <ToolbarIcon name="maximize" />
              </button>
              <button
                className="icon-button"
                title={tx("工具面板全展示")}
                aria-label={tx("工具面板全展示：保留主工作区，差异铺满工具面板")}
                aria-pressed={diffFocused && !expanded}
                onClick={() => {
                  setDiffFocused(true);
                  onExpandedChange(false);
                }}
              >
                <ToolbarIcon name="splitRight" />
              </button>
            </>
          )}
          <button
            className="icon-button"
            title={tx("关闭差异")}
            aria-label={tx("关闭差异")}
            onClick={closeDiff}
          >
            <ToolbarIcon name="close" />
          </button>
        </div>
      </header>
      {stageAvailable && picks && (
        <div className="git-stage-tools">
          <button
            disabled={stageBusy}
            onClick={() => setPicks(new Set([...picks, ...blockLines(layout, currentBlock)]))}
          >
            {tx("选中当前块")}
          </button>
          <button disabled={stageBusy} onClick={() => setPicks(new Set())}>
            {tx("清空选择")}
          </button>
          <span>
            {stageDisabled && !stageBusy
              ? tx("请先保存文件并检查 Git 状态。")
              : tx("将勾选暂存版本，含此文件原有的暂存内容。")}
          </span>
          <button disabled={!picks.size || stageDisabled} onClick={() => void stagePicked()}>
            {tx("暂存选中行（{p0}）", { p0: picks.size })}
          </button>
        </div>
      )}
      {sourceError && (
        <p className="inspector-message" role="alert">
          {localizeMessage(sourceError)}
        </p>
      )}
      {diff ? (
        <>
          {showFullFile && diff.full_file === false && (
            <p className="inspector-message">
              {tx("完整文件超出显示上限，已显示改动附近的代码。")}
            </p>
          )}
          {diff.truncated && (
            <p className="inspector-message">{tx("Diff 较大，仅显示前 2 MB 或 10,000 行。")}</p>
          )}
          {imageFile && sourceChange ? (
            <GitImageDiff
              directory={directory}
              patch={patch}
              request={JSON.stringify({
                mode: imageVersion ? "selection" : selection.mode,
                path: selection.path,
                original: selection.mode === "working" ? null : sourceChange.original,
                status: selection.mode === "working" ? sourceChange.working : sourceChange.index,
                before: imageVersion?.before,
                after: imageVersion?.after,
                reference:
                  selection.mode === "commit" ? commitReference : workingComparisonReference,
              })}
            />
          ) : diff.text ? (
            <GitDiffContent
              activeBlock={currentBlock}
              onJump={jumpCentered}
              folded={folded && !!diff.full_file}
              staging={
                stageAvailable && picks
                  ? {
                      picks,
                      toggle: (key) => {
                        if (stageBusy) return;
                        const next = new Set(picks);
                        if (next.has(key)) next.delete(key);
                        else next.add(key);
                        setPicks(next);
                      },
                    }
                  : undefined
              }
              ref={diffContentRef}
              key={JSON.stringify([selection.path, selection.mode, !!linked, sideBySide])}
              language={language}
              originalLanguage={originalLanguage}
              lines={visibleDiffLines}
              sourceLines={sourceLines}
              sideBySide={sideBySide}
              split={diffSplit}
              wrap={wrap}
              layout={layout}
              linked={linked}
              onActiveBlock={setActiveBlock}
              light={light}
            />
          ) : (
            <p className="inspector-message">{tx("没有差异。")}</p>
          )}
        </>
      ) : (
        !error && <p className="inspector-message">{tx("正在读取 Diff…")}</p>
      )}
    </section>
  );
  const rollbackButton = (
    <button
      type="button"
      className="git-changes-rollback"
      title={tx("批量回滚")}
      aria-label={tx("批量回滚")}
      disabled={batchRollbackDisabled}
      onClick={(event) => {
        if (!snapshot || changing.current || confirmation) return;
        trigger.current = event.currentTarget;
        closeMenu();
        setConfirmation({
          changes: [...draft.choices.values()].map(({ change }) => change),
          head: snapshot.head ?? null,
          batch: true,
        });
      }}
    >
      {explorer ? tx("回滚") : <ToolbarIcon name="undo" />}
    </button>
  );
  return (
    <aside
      className={comparison ? "git-panel git-comparison-view" : "git-panel"}
      data-branch-tree={(!changesOnly && !comparison) || undefined}
      data-diff-focused={(!!selection && diffFocused && !expanded) || undefined}
      aria-label={tx("Git 面板")}
      onKeyDownCapture={diffShortcut}
    >
      {resizeHandle}
      {(!explorer || changeCount > 0) && (
        <header className="inspector-header" data-changes={changesOnly || undefined}>
          {headerActions}
          {changesOnly && !explorer && (
            <button
              type="button"
              className="toolbar-icon-button git-changes-refresh"
              title={tx("刷新变更")}
              aria-label={tx("刷新变更")}
              disabled={committing || mutating}
              onClick={refresh}
            >
              <ToolbarIcon name="restart" />
            </button>
          )}
          {!explorer && (changesOnly || comparison) && showFileView && (
            <GitFileViewButtons
              compact={changesOnly}
              view={changesView}
              onChange={switchChangesView}
            />
          )}
          {changesOnly && (
            <>
              <div className="git-batch-actions">
                <button
                  type="button"
                  className="git-changes-select-all"
                  aria-label={selectionLabel}
                  aria-pressed={
                    explorer && draft.choices.size && !allFilesSelected ? "mixed" : allFilesSelected
                  }
                  title={page && !allFilesSelected ? tx("仅选择本页文件") : selectionLabel}
                  disabled={
                    !selectableFiles.size ||
                    disabled ||
                    mutating ||
                    committing ||
                    branchBusy ||
                    !!error ||
                    !!draft.result?.index_error
                  }
                  onClick={() => {
                    if (changing.current || confirmation) return;
                    const choices = allFilesSelected
                      ? new Map<string, GitCommitChoice>()
                      : new Map(selectableFiles);
                    if (!allFilesSelected) {
                      for (const [path, choice] of draft.choices) {
                        if (choices.has(path)) choices.set(path, choice);
                      }
                    }
                    editDraft({ choices, error: undefined, result: undefined });
                  }}
                >
                  {explorer ? (
                    <>
                      <span aria-hidden="true" className="tw-select-box" />
                      {page
                        ? selectionLabel
                        : changeCount === 1
                          ? tx("1 个文件")
                          : tx("{p0} 个文件", { p0: changeCount })}
                    </>
                  ) : (
                    <ToolbarIcon name="selectAll" />
                  )}
                </button>
                {!explorer && rollbackButton}
              </div>
              {explorer && <GitFileViewPicker view={changesView} onChange={switchChangesView} />}
            </>
          )}
        </header>
      )}
      <div className="git-reference-layout">
        {!changesOnly && !comparison && (
          <GitBranchTree
            key={directory}
            directory={directory}
            disabled={disabled || mutating}
            refreshRevision={refreshRevision + revision}
            beforeMutation={beforeMutation}
            onChanged={onChanged}
            onWorktreeCreated={onWorktreeCreated}
            onCurrentReference={setCurrentBranch}
            onPreview={previewReference}
            onCompare={(reference) => {
              setWorkingReference(reference);
              setCommit(null);
              setTab("working");
            }}
            onBusyChange={(value) => {
              setBranchBusy(value);
              onBusyChange?.(value);
            }}
          />
        )}
        <div className="git-reference-content">
          {!changesOnly && !comparison && (
            <div className="git-navigation">
              <div className="inspector-tabs" role="tablist" aria-label={tx("Git 视图")}>
                {(
                  [
                    ["changes", tx("变更")],
                    ["compare", tx("对比")],
                    ["history", tx("历史")],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                    {label}
                  </button>
                ))}
                {workingReference && (
                  <button
                    role="tab"
                    aria-selected={tab === "working"}
                    onClick={() => setTab("working")}
                  >
                    {tx("工作目录比较")}
                  </button>
                )}
              </div>
              {showFileView && (
                <GitFileViewButtons view={changesView} onChange={switchChangesView} />
              )}
              {tab === "history" && !commit && <HistoryDisplayButton />}
              {tab === "history" && !commit && (
                <button
                  className="icon-button"
                  title={showGraph ? tx("隐藏历史提交图") : tx("显示历史提交图")}
                  aria-label={showGraph ? tx("隐藏历史提交图") : tx("显示历史提交图")}
                  aria-pressed={showGraph}
                  onClick={() => setShowGraph((value) => !value)}
                >
                  <ToolbarIcon name="git" />
                </button>
              )}
            </div>
          )}
          {!comparison && (
            <GitConflictLauncher
              visible={!!snapshot?.merge_in_progress || conflicts > 0}
              count={conflicts}
              directory={directory}
              disabled={disabled || committing || mutating || branchBusy}
              beforeMutation={beforeMutation}
              onBusyChange={onBusyChange}
              onChanged={() => {
                refresh();
                onChanged?.();
              }}
            />
          )}
          {(actionError ||
            viewError ||
            error ||
            (tab === "history" && gitReadError(history.error))) && (
            <p role="alert" className="inspector-message">
              {localizeMessage(actionError || viewError || error || gitReadError(history.error))}
            </p>
          )}
          {mutating && (
            <p role="status" className="inspector-message">
              {tx("正在回滚文件…")}
            </p>
          )}
          {tab === "history" && !comparison && preview.full_name !== "HEAD" && (
            <h3 className="git-history-target" title={preview.name}>
              {preview.name}
            </h3>
          )}
          {changesOnly && snapshot && (showIgnored || !!snapshot.hidden_ignored) && (
            <button
              type="button"
              className="git-ignored-toggle"
              disabled={disabled || committing || mutating || branchBusy}
              onClick={() => {
                closeMenu();
                setPaging(true);
                pageIndex.current = 0;
                setShowIgnored(!showIgnored);
              }}
            >
              {showIgnored
                ? tx("隐藏 .gitignore 匹配的变更")
                : explorer
                  ? tx(".gitignore 已隐藏 {p0} 项 · 显示", { p0: snapshot.hidden_ignored ?? 0 })
                  : tx("显示 .gitignore 隐藏的 {p0} 项变更", { p0: snapshot.hidden_ignored ?? 0 })}
            </button>
          )}
          <div className="git-content">
            {tab === "changes" && page && (
              <div className="git-change-pages" aria-busy={paging}>
                <span role="status">
                  {paging
                    ? tx("正在读取…")
                    : draft.choices.size
                      ? tx("翻页会清除勾选")
                      : tx("共 {p0} 项变更", { p0: page.total.toLocaleString(getUiLanguage()) })}
                </span>
                <div>
                  <button
                    type="button"
                    className="toolbar-icon-button"
                    aria-label={tx("上一页")}
                    title={tx("上一页")}
                    disabled={!page.index || disabled || mutating || committing || branchBusy}
                    onClick={() => switchPage(page.index - 1)}
                  >
                    <ToolbarIcon name="previous" />
                  </button>
                  <span>
                    {page.index + 1} / {page.count}
                  </span>
                  <button
                    type="button"
                    className="toolbar-icon-button"
                    aria-label={tx("下一页")}
                    title={tx("下一页")}
                    disabled={
                      page.index + 1 >= page.count ||
                      disabled ||
                      mutating ||
                      committing ||
                      branchBusy
                    }
                    onClick={() => switchPage(page.index + 1)}
                  >
                    <ToolbarIcon name="next" />
                  </button>
                </div>
              </div>
            )}
            <div ref={listArea} className="git-list-area" hidden={commitComparison && !reviewFiles}>
              {reviewFiles && (
                <>
                  <h3>{tx("变动文件（{p0}）", { p0: files.length })}</h3>
                  {fileList(fileLayout, "commit")}
                </>
              )}
              {tab === "changes" && snapshot && (
                <>
                  {snapshot.truncated && !page && (
                    <p className="inspector-message">{tx("仅显示前 2,000 个文件。")}</p>
                  )}
                  {!scopedChanges.length &&
                    (!explorer || (!error && !changeCount)) &&
                    (explorer ? (
                      explorer.empty(false)
                    ) : (
                      <p className="inspector-message">{tx("没有未提交的变更。")}</p>
                    ))}
                  {changeSection("staged", tx("已暂存"), stagedLayout)}
                  {changeSection(
                    "working",
                    changesOnly ? tx("变更") : tx("工作目录"),
                    workingLayout,
                  )}
                  {changeSection("untracked", tx("未跟踪文件"), untrackedLayout)}
                </>
              )}
              {changesOnly &&
                !snapshot &&
                !error &&
                (explorer && snapshot === null ? (
                  explorer.empty(true)
                ) : (
                  <p className="inspector-message">
                    {tx(snapshot === undefined ? "正在读取…" : "没有未提交的变更。")}
                  </p>
                ))}
              {tab === "compare" && (
                <>
                  {!comparison && (
                    <label className="compare-picker">
                      {tx("对比分支")}
                      <select
                        aria-label={tx("对比分支")}
                        value={base}
                        onChange={(event) => setBase(event.target.value)}
                      >
                        <option value="">{tx("选择分支")}</option>
                        {snapshot?.references
                          .filter((reference) => reference !== snapshot.branch)
                          .map((reference) => (
                            <option key={reference}>{reference}</option>
                          ))}
                      </select>
                    </label>
                  )}
                  {base && !loading && !files.length && !error && (
                    <p className="inspector-message">{tx("与所选分支没有差异。")}</p>
                  )}
                  {fileList(fileLayout, "compare")}
                </>
              )}
              {tab === "working" && (workingReference || comparison) && (
                <>
                  <h3 title={workingReference?.name ?? comparison?.title}>
                    {tx("与工作目录比较：{p0}", {
                      p0: workingReference?.name ?? comparison?.title ?? "",
                    })}
                  </h3>
                  {!loading && !files.length && !error && (
                    <p className="inspector-message">{tx("没有差异。")}</p>
                  )}
                  {fileList(fileLayout, "reference-working")}
                  {extraLayout.ordered.length > 0 && (
                    <>
                      <h3>{tx("未跟踪文件")}</h3>
                      {fileList(extraLayout, "working")}
                    </>
                  )}
                </>
              )}
              {tab === "history" && !comparison && (
                <>
                  {preview.oid === null && preview.full_name !== "HEAD" && (
                    <p className="inspector-message">{tx("获取后预览")}</p>
                  )}
                  {commit ? (
                    <>
                      <button className="history-back" onClick={() => setCommit(null)}>
                        {tx("‹ 返回历史 · {p0}", { p0: commit.id.slice(0, 8) })}
                      </button>
                      <section className="git-commit-details" aria-label={tx("提交详情")}>
                        <h3>{tx("提交信息")}</h3>
                        <dl className="git-commit-meta">
                          <dt>{tx("作者")}</dt>
                          <dd>{commit.author}</dd>
                          <dt>{tx("提交时间")}</dt>
                          <dd>{formatCommitTimestamp(commit.timestamp, getUiLanguage())}</dd>
                          <dt>{tx("提交哈希")}</dt>
                          <dd>
                            <code>{commit.id}</code>
                          </dd>
                        </dl>
                        <pre className="git-commit-message">{commit.message || commit.subject}</pre>
                      </section>
                      {!loading && !error && (
                        <h3>{tx("变动文件（{p0}）", { p0: files.length })}</h3>
                      )}
                    </>
                  ) : (
                    <>
                      <GitHistoryRows
                        directory={directory}
                        list={listArea}
                        height={48}
                        history={history}
                        show={showGraph}
                        loadMore={loadEarlier}
                      >
                        {(item, _index, graph) => (
                          <button
                            key={item.id}
                            className="git-commit"
                            data-in-current-branch={item.in_current_branch}
                            title={`${item.message || item.subject}\n\n${item.id}\n${item.author} · ${formatCommitTimestamp(item.timestamp, getUiLanguage())}`}
                            onClick={() => setCommit({ ...item, directory })}
                          >
                            {graph}
                            <div className="commit-summary">
                              <span>{item.subject}</span>
                              <small>
                                {item.id.slice(0, 8)} · {item.author} ·{" "}
                                {formatCommitTimestamp(item.timestamp, getUiLanguage())}
                              </small>
                            </div>
                            <GitCommitBranchStatus included={item.in_current_branch} />
                          </button>
                        )}
                      </GitHistoryRows>
                      {(preview.oid !== null || preview.full_name === "HEAD") &&
                        !commits.length &&
                        !error &&
                        !gitReadError(history.error) &&
                        !history.loading && (
                          <p className="inspector-message">{tx("还没有提交。")}</p>
                        )}
                      {history.more && commits.length > 0 && (
                        <button disabled={history.loading} onClick={loadEarlier}>
                          {tx("加载更早的提交")}
                        </button>
                      )}
                    </>
                  )}
                  {commit && fileList(fileLayout, "commit")}
                  {commit && !loading && !files.length && !error && (
                    <p className="inspector-message">{tx("此提交没有变动文件。")}</p>
                  )}
                </>
              )}
              {(loading || (tab === "history" && history.loading)) && (
                <p className="inspector-message">{tx("正在读取…")}</p>
              )}
            </div>
            {commitComparison && !selection && !error && (
              <p className="inspector-message">
                {tx(
                  loading || files.length
                    ? "正在读取…"
                    : reviewFiles
                      ? "与所选分支没有差异。"
                      : "此提交没有变动文件。",
                )}
              </p>
            )}
            {active && (expanded && diffTarget ? createPortal(diffView, diffTarget) : diffView)}
          </div>
          {changesOnly && snapshot && (
            <GitCommitForm
              selectionActions={explorer ? rollbackButton : undefined}
              patch={
                selection &&
                patch &&
                !sensitivePath(selection.path) &&
                draft.choices.get(selection.path)?.version === selection.mode
                  ? { path: selection.path, text: patch }
                  : undefined
              }
              draft={draft}
              branch={snapshot.branch}
              busy={committing || disabled || mutating}
              blocked={commitBlocked}
              onToggle={() => editDraft({ expanded: !draft.expanded })}
              onMessage={(message) => editDraft({ message, error: undefined })}
              onSubmit={() => void runCommit(false)}
              onSync={() => void runCommit(true)}
            />
          )}
        </div>
      </div>
      {menu && (
        <GitFileMenu
          anchor={menu.anchor}
          close={closeMenu}
          open={onOpenFile && menuLocalPath !== null ? () => onOpenFile(menuLocalPath) : undefined}
          name={comparison ? changeFileName(menu.change.path) : undefined}
          path={menuClipboardPath}
          disabled={disabled || mutating || branchBusy || committing}
          onCopyError={(message) => {
            if (alive.current) setActionError(message);
          }}
        >
          {tab === "changes" && (
            <>
              <button
                role="menuitem"
                disabled={disabled || mutating || menuLocalPath === null}
                onClick={() => {
                  if (menuLocalPath !== null) void revealFile(menuLocalPath);
                }}
              >
                {tx("在文件管理器中打开")}
              </button>
              <button
                role="menuitem"
                className="danger"
                disabled={disabled || mutating}
                onClick={() => {
                  setConfirmation({ change: menu.change, head: menu.head, batch: false });
                  closeMenu();
                }}
              >
                {tx("回滚文件")}
              </button>
            </>
          )}
        </GitFileMenu>
      )}
      {confirmation &&
        createPortal(
          <dialog
            ref={dialog}
            className="name-dialog git-rollback-dialog"
            aria-labelledby="git-rollback-title"
            onCancel={(event) => {
              event.preventDefault();
              closeConfirmation();
            }}
          >
            <h2 id="git-rollback-title">{confirmation.batch ? tx("批量回滚") : tx("回滚文件")}</h2>
            {confirmation.batch ? (
              <>
                <p>
                  {tx(
                    "将回滚已勾选的 {p0} 个文件。暂存和工作目录改动将恢复到 HEAD，新增和未跟踪文件将被删除。此操作无法撤销。",
                    { p0: confirmation.changes.length },
                  )}
                </p>
                <ul className="git-rollback-path git-rollback-paths" tabIndex={0}>
                  {confirmation.changes.map((change) => (
                    <li key={change.path}>
                      {change.original ? `${change.original} → ${change.path}` : change.path}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <p className="git-rollback-path">
                  {confirmation.change.original
                    ? `${confirmation.change.original} → ${confirmation.change.path}`
                    : confirmation.change.path}
                </p>
                <p>
                  {["?", "A", "C"].includes(confirmation.change.index)
                    ? tx("将删除此新增文件及其暂存记录，此操作无法撤销。")
                    : tx("将此文件的暂存和工作目录改动恢复到 HEAD，此操作无法撤销。")}
                </p>
              </>
            )}
            <div className="git-rollback-actions">
              <button ref={cancel} onClick={closeConfirmation}>
                {tx("取消")}
              </button>
              <button
                className="danger"
                disabled={!fingerprint || disabled || mutating || branchBusy}
                onClick={rollback}
              >
                {tx("确认回滚")}
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </aside>
  );
}
