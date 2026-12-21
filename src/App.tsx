import { useWorktreeDiscovery } from "./lib/useWorktreeDiscovery";
import {
  DeveloperTools,
  DatabaseWorkspace,
  RedisWorkspace,
  GitPanel,
  GitHistoryDock,
  GitHubPanel,
  SettingsPanel,
} from "./components/DeferredPanels";
import type { SessionControls } from "./components/TerminalView";
import { WorkspaceOverview } from "./components/workbench/WorkspaceOverview";
import { RailHandoff, TaskSummary } from "./components/workbench/Shortcuts";
import { Icon as WorkbenchIcon } from "./components/workbench/Icons";
import { DualWorkbench } from "./components/workbench/DualWorkbench";
import type { DevPage, Attachment } from "./lib/workbench/types";
import type { Host } from "./components/workbench/Bridge";
import { sensitivePath } from "./lib/workbench/context";
import type { ToolPage } from "./components/DeveloperTools";
import { useRunCapabilities } from "./lib/useRunCapabilities";
import { RunPanel } from "./components/RunPanel";
import { RunDock, RunDockTaskList } from "./components/RunDock";
import { CodeUsageDock } from "./components/CodeUsageDock";
import { CodeStructure } from "./components/CodeStructure";
import { useCodeNavigation } from "./lib/code-navigation";
import {
  runLanguages,
  runTabKey,
  taskLanguage,
  type RunLanguage,
  type RunTab,
} from "./lib/run-tabs";
import { useRunTasks } from "./lib/useRunTasks";
import { DatabaseConnectionDialog } from "./components/DatabaseConnectionDialog";
import { DatabaseComponents } from "./components/DatabaseComponents";
import {
  databaseError,
  databaseSnapshot,
  subscribeDatabase,
  type DatabaseConfig,
} from "./lib/database";
import { RedisConnectionDialog } from "./components/RedisConnectionDialog";
import {
  redisError,
  redisSnapshot,
  subscribeRedis,
  resolveRedisSsh,
  type RedisConfig,
} from "./lib/redis";
import { SshConnectionDialog } from "./components/SshConnectionDialog";
import { SshConnectionHeader } from "./components/SshConnectionHeader";
import { SshQuickConnect } from "./components/SshQuickConnect";
import { SshTunnels } from "./components/SshTunnels";
import type { SshFileStatus, TerminalStatus, SshTunnelStatus } from "./lib/ssh";
import { RemoteFiles, RemoteTransferShelf } from "./components/RemoteFiles";
import { displayLocalPath, displayProjectPath, fileTarget, sshError } from "./lib/file-target";
import { subscribeTransfers, transferSnapshot } from "./lib/remote-transfers";
import { UpdateInstallDialog } from "./components/UpdateInstallDialog";
import { WorktreeUnlockDialog } from "./components/WorktreeUnlockDialog";
import { activeLanguage, getUiLanguage, localizeMessage, translate, tx } from "./lib/i18n";
import { useUiLanguage } from "./lib/useUiLanguage";
import { WindowsWindowControls } from "./components/WindowsWindowControls";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { sessionSyncErrorMessage } from "./lib/session-sync";
import type { CSSProperties } from "react";
import { hasInspectorContent } from "./lib/inspector-layout";
import { CommandPalette } from "./components/CommandPalette";
import { useUpdates } from "./lib/useUpdates";
import { BreakReminder } from "./components/BreakReminder";
import { useSettings } from "./lib/SettingsContext";
import { isLightInterfaceTheme } from "./lib/interface-themes";
import { quotaAgent, remainingUsage, scheduleUsageRefresh, type UsageWindow } from "./lib/usage";
import {
  availableAgents,
  binding,
  commands,
  sessionLink,
  sessionFromLink,
  shortcutLabel,
  shortcutCommand,
  chord,
  workspaceNumberBinding,
} from "./lib/settings";
import type { CommandId, FontSizeSetting } from "./lib/settings";
import { clipboardPath, isDirty, openFileLocation } from "./lib/file-document";
import { gitFilePath } from "./lib/git-snapshot";
import type { GitChangesView } from "./lib/git-changes";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { agentNames, SidebarIcon, ToolbarIcon } from "./components/SidebarIcon";
import { AgentPanel, notificationKey } from "./components/AgentPanel";
import { DirectoryPanel } from "./components/DirectoryPanel";
import type { GitComparison, GitPanelHandle } from "./components/GitPanel";
import type { GitCommitDraft } from "./lib/git-commit";
import { BranchSelector } from "./components/BranchSelector";
import { ProjectColorMenu, ProjectMenuActions } from "./components/ProjectMenuActions";
import { FilePanel } from "./components/FilePanel";
import type { FileMode } from "./components/FilePanel";
import { RunningTasks } from "./components/TaskUsage";
import { WorkspaceTabs } from "./components/WorkspaceTabs";
import {
  DirectoryCopyDialog,
  DirectoryWorkspaceDialog,
} from "./components/DirectoryWorkspaceDialogs";
import {
  ownsProtectedPath,
  useDirectoryWorkspaces,
  type DirectoryScan,
} from "./lib/useDirectoryWorkspaces";
import { DeferredFileEditor } from "./components/DeferredFileEditor";
import { useFileDocument, useVisibleFileRefresh } from "./lib/useFileDocument";
import type { GitMutationGuard } from "./lib/git-references";
import { useAgentConfig } from "./lib/useAgentConfig";
import { useNotes } from "./lib/useNotes";
import { useDesktopFileDrop } from "./lib/useDesktopFileDrop";
import { Sidebar } from "./components/Sidebar";
import type { SidebarMenu, SidebarView } from "./components/Sidebar";
import { TerminalWorkspace } from "./components/TerminalWorkspace";
import { getRuntimeInfo, isDesktop } from "./lib/desktop";
import type { RuntimeInfo } from "./lib/desktop";
import { buildTaskbarSnapshot, taskbarSnapshotSignature } from "./lib/taskbar";
import { useMacosMenu } from "./lib/useMacosMenu";
import { findRunProject, projectRunRootKey, runTaskDirectory } from "./lib/useProjectRunSummary";
import { ProjectRunButton } from "./components/ProjectRunButton";
import type { JavaTask } from "./lib/java-build";
import {
  emptyWorkspace,
  sshTargetFor,
  createWorkspaceGroup,
  readWorkspace,
  removeSession,
  selectProject,
  workspaceKey,
  switchWorkspace,
  connectionOwner,
  reorder,
  moveProject,
  localPathKey,
  reconcileDirectoryProjects,
  removeProject,
  splitGroup,
  selectedRoster,
  nextSessionToClose,
  cycleSession,
  cycleWorkspace,
  sessionRosters,
  sessionEntries,
  updateRoster,
  selectSession,
  groupableSessions,
  reconcileWorktrees,
  reconcileLocalSessionSnapshot,
  reconcileSshSessions,
  groupSessions,
  ungroupSession,
  neighborPane,
} from "./lib/workspace";
import type {
  PaneDirection,
  Project,
  SessionConfig,
  SplitAxis,
  Worktree,
  Workspace,
  LocalSessionSnapshot,
  SshConnection,
  SshTarget,
} from "./lib/workspace";

import { workspaceBarSize, workspaceColumns } from "./lib/sidebar-layout";
import { usePanelResize } from "./components/usePanelResize";

type UnlockRequest = { status: "confirm_unlock"; token: string; path: string; orca: boolean };
type WorktreeDeletion =
  | UnlockRequest
  | { status: "confirm_removal"; token: string }
  | { status: "updated"; worktrees: { path: string; branch: string; missing: boolean }[] };

const javaPanelNavigationCommands = new Set<CommandId>([
  "splitRight",
  "splitDown",
  "zoom",
  "ungroup",
  "left",
  "right",
  "up",
  "down",
  "link",
  "next",
  "previous",
]);

function focusedRunPanel() {
  return document.activeElement?.closest(".run-dock .java-build-panel:not([hidden])");
}

function availableProjectDirectory(project?: Project, worktree?: Worktree) {
  if (worktree) return worktree.missing ? null : worktree.path;
  return project?.directoryMissing ? null : (project?.directory ?? null);
}

const AgentChat = lazy(() => import("./components/workbench/AgentChat"));
const AgentConfigPanel = lazy(() => import("./components/AgentConfigPanel"));
const AgentConfigExit = lazy(() =>
  import("./components/AgentConfigPanel").then((module) => ({ default: module.AgentConfigExit })),
);
const WorkspaceConflict = lazy(() =>
  import("./components/GitConflictDialog").then((m) => ({ default: m.GitConflictDialog })),
);
const NotesEditor = lazy(() => import("./components/NotesEditor"));
const ProjectSearchDialog = lazy(() =>
  import("./components/ProjectSearchDialog").then((module) => ({
    default: module.ProjectSearchDialog,
  })),
);

export function App() {
  useUiLanguage();

  const { settings, light, resizeFont } = useSettings();
  const t = (key: string) => translate(activeLanguage(settings.language), key);
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [aiActive, setAiActive] = useState(false);
  const [panePage, setPanePage] = useState<DevPage | null>(null);
  const [benchConflict, setBenchConflict] = useState<string | null>(null);
  const [knownBranch, setKnownBranch] = useState<{ directory: string; current: string }>();
  const observeBranch = useCallback(
    (directory: string, current: string) =>
      setKnownBranch((old) =>
        old?.directory === directory && old.current === current ? old : { directory, current },
      ),
    [],
  );
  const [toolPage, setToolPage] = useState<ToolPage | "workspace" | "sessions" | null>();
  const [apiRequest, setApiRequest] = useState<{ url: string }>();
  const [logRequest, setLogRequest] = useState<{
    scope: string;
    trace?: string;
    group?: string;
    service?: string;
  }>();
  const [structureOpen, setStructureOpen] = useState(false);
  const [structureCaret, setStructureCaret] = useState<{ documentId: number; offset: number }>();
  const reportStructureCaret = useCallback((documentId: number, offset: number) => {
    setStructureCaret((previous) =>
      previous?.documentId === documentId && previous.offset === offset
        ? previous
        : { documentId, offset },
    );
  }, []);
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [selectedSidebarView, setSidebarView] = useState<SidebarView>();
  const macos = runtime
    ? runtime.platform === "macos"
    : isDesktop() && navigator.userAgent.includes("Macintosh");
  const sidebarView = selectedSidebarView ?? (macos ? "projects" : "all");
  const firstWorkspace = useRef<Workspace | null>(null);
  const [sidebarHeaderHost, setSidebarHeaderHost] = useState<HTMLDivElement | null>(null);
  const [runTabs, setRunTabs] = useState<RunTab[]>([]);
  const [runSelection, setActiveRun] = useState<{
    key: string;
    workbenchRoot?: string | null;
  } | null>(null);
  const [runDockExpanded, setRunDockExpanded] = useState(false);
  const [suspendedUsage, setSuspendedUsage] = useState<number>();
  const [collapsedUsage, setCollapsedUsage] = useState<number>();
  const runPreparers = useRef(new Map<string, () => Promise<boolean>>());
  const registerRunClose = useCallback((key: string, prepare: (() => Promise<boolean>) | null) => {
    if (prepare) runPreparers.current.set(key, prepare);
    else runPreparers.current.delete(key);
  }, []);
  const selectRunTask = useCallback((key: string, taskId: string | null) => {
    setRunTabs((previous) =>
      previous.map((tab) =>
        tab.key === key && tab.taskId !== (taskId ?? undefined)
          ? {
              ...tab,
              taskId: taskId ?? undefined,
              restartRequest: tab.language === "frontend" ? undefined : tab.restartRequest,
            }
          : tab,
      ),
    );
  }, []);
  async function closeRun(key: string) {
    const focusedPanel = focusedRunPanel();
    const prepare = runPreparers.current.get(key);
    if (prepare && !(await prepare())) {
      setError(tx("无法切换运行项目，请先完成当前操作或处理配置保存错误。"));
      return;
    }
    setRunTabs((previous) =>
      previous.map((tab) => (tab.key === key ? { ...tab, open: false } : tab)),
    );
    if (focusedPanel?.contains(document.activeElement)) {
      shellElement.current
        ?.querySelector<HTMLButtonElement>('.sidebar-rail-footer button[aria-pressed="true"]')
        ?.focus();
    }
    setActiveRun((previous) => (previous?.key === key ? null : previous));
  }
  const [inspectorCollapseHint, setInspectorCollapseHint] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const [gitPreview, setGitPreview] = useState(false);
  const [gitDockOpen, setGitDockOpen] = useState(false);
  const [commitFilesView, setCommitFilesView] = useState<GitChangesView>("tree");
  const [gitComparison, setGitComparison] = useState<{
    directory: string;
    request: GitComparison;
  } | null>(null);
  const [gitComparisonFile, setGitComparisonFile] = useState<string | null>(null);
  const [gitCheckout, setGitCheckout] = useState<{ directory: string; root?: string }>();
  const [gitExpanded, setGitExpanded] = useState(false);
  const [gitDiffSource, setGitDiffSource] = useState<"working" | "comparison" | null>(null);
  const [gitDiffPath, setGitDiffPath] = useState<string | null>(null);
  const changesPanel = useRef<GitPanelHandle>(null);
  const changeGitExpanded = useCallback((expanded: boolean) => {
    setGitExpanded(expanded);
    setGitDiffSource((current) => (expanded ? "working" : current === "working" ? null : current));
    if (expanded) setGitComparison(null);
  }, []);
  const [gitDiffTarget, setGitDiffTarget] = useState<HTMLDivElement | null>(null);
  const shellElement = useRef<HTMLDivElement>(null);
  const toolbarElement = useRef<HTMLElement>(null);
  const transfers = useSyncExternalStore(subscribeTransfers, transferSnapshot);
  const redisStatuses = useSyncExternalStore(subscribeRedis, redisSnapshot);
  const databaseStatuses = useSyncExternalStore(subscribeDatabase, databaseSnapshot);
  const [databaseDialog, setDatabaseDialog] = useState<{
    workspaceId: string;
    connection?: DatabaseConfig;
  } | null>(null);
  const [databaseViews, setDatabaseViews] = useState<DatabaseConfig[]>([]);
  const [selectedDatabaseId, setSelectedDatabaseId] = useState<string | null>(null);
  const [databasePasswords, setDatabasePasswords] = useState<Record<string, string>>({});
  const [databaseExit, setDatabaseExit] = useState(false);
  const databaseExitDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (databaseExit) databaseExitDialog.current?.showModal();
    else databaseExitDialog.current?.close();
  }, [databaseExit]);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen("database-close-request", () => {
      const id = Object.entries(databaseSnapshot()).find(
        ([, status]) => status.dirty || status.busy,
      )?.[0];
      const owner = currentWorkspace.current?.groups?.find((group) =>
        group.databaseConnections?.some((connection) => connection.id === id),
      );
      if (owner && id) {
        setForeignSsh(null);
        setSelectedSshId(null);
        setSelectedRedisId(null);
        setSelectedDatabaseId(id);
      } else setSelectedDatabaseId("components");
      setSidebarView("database");
      setDatabaseExit(true);
    })
      .then((value) => {
        if (disposed) value();
        else stop = value;
      })
      .catch((reason) => setError(databaseError(reason)));
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);
  const [redisDialog, setRedisDialog] = useState<{
    workspaceId: string;
    connection?: RedisConfig;
  } | null>(null);
  const [redisViews, setRedisViews] = useState<RedisConfig[]>([]);
  const [selectedRedisId, setSelectedRedisId] = useState<string | null>(null);
  const [redisPasswords, setRedisPasswords] = useState<Record<string, string>>({});
  const [sshDialog, setSshDialog] = useState<{
    workspaceId: string;
    connection?: SshConnection;
  } | null>(null);
  const [quickSshOpen, setQuickSshOpen] = useState(false);
  const [sshFilesOpen, setSshFilesOpen] = useState(false);
  const [tunnelsOpen, setTunnelsOpen] = useState(false);
  const [tunnelStatuses, setTunnelStatuses] = useState<SshTunnelStatus[]>([]);
  const [tunnelError, setTunnelError] = useState("");
  const tunnelRevision = useRef(0);
  const tunnelRequests = useRef(0);
  const [selectedSshId, setSelectedSshId] = useState<string | null>(null);
  const localSelections = useRef(
    new Map<
      string | undefined,
      Pick<Workspace, "selectedProject" | "selectedWorktree" | "selectedSession">
    >(),
  );
  const [foreignSsh, setForeignSsh] = useState<{
    connectionId: string;
    sessionId: string | null;
  } | null>(null);
  const [remoteDirectories, setRemoteDirectories] = useState<Record<string, string>>({});
  const [remoteFileStates, setRemoteFileStates] = useState<
    Record<string, { connectionId: string; status: SshFileStatus; error: string }>
  >({});
  const controls = useRef<SessionControls>(new Map());
  const refreshSessions = useRef<() => Promise<void>>(async () => {});
  const [terminalStatuses, setTerminalStatuses] = useState<Record<string, TerminalStatus>>({});
  const lastSshSessions = useRef<Record<string, string>>({});
  const onTerminalStatus = useCallback((id: string, status: TerminalStatus | null) => {
    setTerminalStatuses((previous) => {
      if (previous[id] === (status ?? undefined)) return previous;
      const next = { ...previous };
      if (status) next[id] = status;
      else delete next[id];
      return next;
    });
  }, []);
  const [sshLaunches, setSshLaunches] = useState<ReadonlySet<string>>(() => new Set());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsFromWorkspace, setSettingsFromWorkspace] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const runTasks = useRunTasks(!!runtime);
  const latestRunTasks = runTasks.latestRunTasks;
  const enabledAgents = availableAgents(settings, runtime?.agents ?? []);
  const chatAgent = enabledAgents.includes(settings.defaultAgent)
    ? settings.defaultAgent
    : enabledAgents[0];
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentStates, setAgentStates] = useState<Record<string, string>>({});
  const [unreadCompletedSessions, setUnreadCompletedSessions] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [detectedAgents, setDetectedAgents] = useState<Record<string, string>>({});
  const agentStateValues = useRef<Record<string, string>>({});
  const pendingAgentNotifications = useRef(new Map<string, symbol>());
  const seenAgentEvents = useRef(new Map<string, Set<string>>());
  const lastAgentEvent = useRef(new Map<string, string>());

  const [sessionNotices, setSessionNotices] = useState<Host["sessionNotices"]>([]);
  function remindSession(id: string, event: string) {
    if (event !== "done" && event !== "waiting") return;
    const text = settings.agentReminders[event];
    const value = currentWorkspace.current;
    if (!text || !value) return;
    const session = sessionEntries(value).find((entry) => entry.session.id === id)?.session;
    const agent = session?.agent ?? detectedAgents[id];
    if (!agent) return;
    const notice = { session: id, agent, text, at: Date.now() };
    setSessionNotices((old) => [notice, ...old.filter((item) => item.session !== id)].slice(0, 20));
  }
  function notifyAgentActivity(id: string, body: string) {
    const current = currentWorkspace.current;
    if (
      !runtime ||
      runtime.debug ||
      localStorage.getItem(notificationKey) !== "true" ||
      !current ||
      (document.hasFocus() && current.selectedSession === id)
    )
      return;
    const request = Symbol();
    pendingAgentNotifications.current.set(id, request);
    void invoke<boolean | null>("plugin:notification|is_permission_granted")
      .then(async (granted) => {
        const current = currentWorkspace.current;
        if (
          !granted ||
          pendingAgentNotifications.current.get(id) !== request ||
          localStorage.getItem(notificationKey) !== "true" ||
          !current ||
          (document.hasFocus() && current.selectedSession === id)
        )
          return;
        const session = sessionEntries(current).find((entry) => entry.session.id === id)?.session;
        if (!session) return;
        await invoke("plugin:notification|notify", { options: { title: session.name, body } });
      })
      .catch((reason) => {
        if (pendingAgentNotifications.current.get(id) === request) setError(String(reason));
      })
      .finally(() => {
        if (pendingAgentNotifications.current.get(id) === request)
          pendingAgentNotifications.current.delete(id);
      });
  }
  useEffect(() => {
    const pending = pendingAgentNotifications.current;
    return () => pending.clear();
  }, []);
  const [repositoryRevisions, setRepositoryRevisions] = useState(new Map<string, number>());
  const [gitBusy, setGitBusy] = useState(false);
  const gitCommitDrafts = useRef(new Map<string, GitCommitDraft>());
  const lastInspector = useRef<"files" | "git" | "github" | "directory">("files");
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [githubOpen, setGithubOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(true);
  const [fileMode, setFileMode] = useState<FileMode>("tree");
  const [searchScope, setSearchScope] = useState<{
    directory: string;
    project: string;
    label: string;
  } | null>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchFallbackFocus = useCallback(() => searchButton.current, []);
  const [fileRequest, setFileRequest] = useState(0);
  const notes = useNotes();
  const agentConfig = useAgentConfig(notes.beforeExit);
  const documentMode = notes.active || agentConfig.active;
  useEffect(() => {
    if (documentMode) setToolPage((old) => (old ? null : old));
  }, [documentMode]);
  const sidebarListVisible = sidebarVisible && !agentConfig.active;
  const [notesToolbarHost, setNotesToolbarHost] = useState<HTMLDivElement | null>(null);
  const editor = useFileDocument(
    settings.fileTabLimit,
    async () => (await notes.beforeExit()) && (await agentConfig.beforeExit()),
  );
  useEffect(() => {
    if (editor.document) {
      setGitDiffSource(null);
    }
  }, [editor.document?.id]);
  const updates = useUpdates(
    async () => {
      await agentConfig.prepareUpdate();
      await notes.prepareUpdate();
      await editor.prepareUpdate();
    },
    async () => {
      try {
        await editor.restoreUpdateGuard();
      } finally {
        try {
          await notes.restoreUpdateGuard();
        } finally {
          await agentConfig.restoreUpdate();
        }
      }
    },
    settings.automaticUpdates,
  );
  const [error, setError] = useState("");
  const [sessionSyncError, setSessionSyncError] = useState("");
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const currentWorkspace = useRef<Workspace | null>(null);
  const [directory, setDirectory] = useState("");
  const [shell, setShell] = useState<"default" | "cmd">("default");
  useEffect(() => {
    setShell(settings.defaultShell);
  }, [settings.defaultShell]);
  const [adding, setAdding] = useState(false);
  const [selectingDirectory, setSelectingDirectory] = useState(false);
  const [batchDirectories, setBatchDirectories] = useState<string | null>(null);
  const [projectDirectoriesToAdd, setProjectDirectoriesToAdd] = useState<string[]>([]);
  const [showProjectDialog, setShowProjectDialog] = useState(false);
  const directoryPicker = useRef(false);
  const [directoryScan, setDirectoryScan] = useState<DirectoryScan>();
  const [directoryCopy, setDirectoryCopy] = useState<{
    source: string;
    workspaceId: string;
  }>();
  const projectDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (showProjectDialog) projectDialog.current?.showModal();
    else projectDialog.current?.close();
  }, [showProjectDialog]);
  const [closeRequest, setCloseRequest] = useState<{ id: string; sequence: number } | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (!settingsOpen && !paletteOpen && !agentOpen && !editor.document)
      setFocusRequest((value) => value + 1);
  }, [settingsOpen, paletteOpen, agentOpen]);
  const [zoomedGroup, setZoomedGroup] = useState<string | null>(null);

  const [menu, setMenu] = useState<SidebarMenu | null>(null);
  const [editing, setEditing] = useState<{
    kind: "workspace" | "project" | "worktree" | "session" | "new";
    id: string;
    name: string;
    project?: string;
  } | null>(null);
  const [creatingWorktree, setCreatingWorktree] = useState(false);
  const deletingWorktree = useRef(false);
  const [unlockRequest, setUnlockRequest] = useState<{
    project: Project;
    worktree: Worktree;
    prompt: UnlockRequest;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const nameDialog = useRef<HTMLDialogElement>(null);
  const isEditing = editing !== null;
  useEffect(() => {
    if (isEditing) nameDialog.current?.showModal();
    else nameDialog.current?.close();
  }, [isEditing]);
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", escape);
    };
  }, [menu]);

  async function load(cancelled: () => boolean = () => false) {
    setError("");
    try {
      const serialized = localStorage.getItem(workspaceKey);
      const saved = readWorkspace(serialized);
      const savedVersion = serialized ? JSON.parse(serialized).version : saved.version;
      if (cancelled()) return;
      firstWorkspace.current = serialized === null ? saved : null;
      currentWorkspace.current = saved;
      setWorkspace(saved);
      if (selectedRoster(saved)?.connection) setSidebarView("ssh");
      if (serialized && savedVersion !== saved.version) {
        try {
          const backup = `${workspaceKey}.v${savedVersion}-backup`;
          if (!localStorage.getItem(backup)) localStorage.setItem(backup, serialized);
          localStorage.setItem(workspaceKey, JSON.stringify(saved));
        } catch (reason) {
          setError(tx("无法保存工作区：{p0}", { p0: String(reason) }));
        }
      }
    } catch (reason) {
      if (!cancelled()) setError(tx("无法读取工作区：{p0}", { p0: String(reason) }));
    }
  }
  useEffect(() => {
    if (!isDesktop()) {
      const empty = emptyWorkspace();
      currentWorkspace.current = empty;
      setWorkspace(empty);
      return;
    }
    let cancelled = false;
    void load(() => cancelled);
    getRuntimeInfo().then(
      (info) => {
        if (!cancelled) {
          setRuntime(info);
          setDirectory(info.home);
        }
      },
      (reason: unknown) => {
        if (!cancelled) setError(String(reason));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  function update(change: (workspace: Workspace) => Workspace) {
    const previous = currentWorkspace.current;
    if (!previous) return false;
    try {
      const next = change(previous);
      if (next === previous) return true;
      // Synchronous persistence prevents an older asynchronous save from winning.
      // 同步保存可防止较早的异步写入覆盖当前工作区。
      localStorage.setItem(workspaceKey, JSON.stringify(next));
      if (
        next.selectedWorkspace !== previous.selectedWorkspace ||
        next.selectedProject !== previous.selectedProject ||
        next.selectedWorktree !== previous.selectedWorktree ||
        next.selectedSession !== previous.selectedSession
      ) {
        if (
          (previous.selectedProject || previous.selectedSession) &&
          !selectedRoster(previous)?.connection
        )
          localSelections.current.set(previous.selectedWorkspace, {
            selectedProject: previous.selectedProject,
            selectedWorktree: previous.selectedWorktree,
            selectedSession: previous.selectedSession,
          });
        clearConnectionSelection();
      }
      currentWorkspace.current = next;
      setWorkspace(next);
      setError("");
      return true;
    } catch (reason) {
      setError(tx("无法保存工作区：{p0}", { p0: String(reason) }));
      return false;
    }
  }

  const directoryProtectedPaths = new Set([
    ...editor.documents.map((file) => localPathKey(file.directory)),
    ...runTasks.tasks
      .filter((task) => task.running)
      .flatMap((task) => [
        localPathKey(task.task.root),
        localPathKey(runTaskDirectory(workspace, task)),
      ]),
  ]);
  const directoryWorkspaces = useDirectoryWorkspaces(
    !!runtime,
    workspace?.selectedWorkspace,
    currentWorkspace,
    update,
    directoryProtectedPaths,
    runTasks.ready,
  );
  const activeDirectoryRoot = workspace?.groups?.find(
    (group) => group.id === workspace.selectedWorkspace,
  )?.directoryRoot;

  function revealDirectoryRoot(root: string) {
    void invoke("directory_open", { directory: root, target: "reveal" }).catch((reason) =>
      setError(localizeMessage(String(reason))),
    );
  }

  async function chooseDirectoryWorkspace() {
    if (!runtime || directoryPicker.current || directoryScan) return;
    directoryPicker.current = true;
    try {
      const roots = await invoke<string[] | null>("select_project_directory", {
        directory: activeDirectoryRoot ?? directory,
        title: tx("选择工作区根目录"),
        single: true,
      });
      if (!roots?.[0]) return;
      const scan = await invoke<DirectoryScan>("directory_workspace_scan", { root: roots[0] });
      const existing = currentWorkspace.current?.groups?.find(
        (group) =>
          group.directoryRoot && localPathKey(group.directoryRoot) === localPathKey(scan.root),
      );
      if (existing) switchToWorkspace(existing.id);
      else setDirectoryScan(scan);
    } catch (reason) {
      setError(tx("无法添加目录工作区：{error}", { error: localizeMessage(String(reason)) }));
    } finally {
      directoryPicker.current = false;
    }
  }

  function addDirectoryWorkspace(name: string) {
    if (!directoryScan) return;
    const scan = directoryScan;
    const id = crypto.randomUUID();
    setDirectoryScan(undefined);
    revealWithEditorGuard(() => {
      const saved = update((previous) => {
        const existing = previous.groups?.find(
          (group) =>
            group.directoryRoot && localPathKey(group.directoryRoot) === localPathKey(scan.root),
        );
        if (existing) return switchWorkspace(previous, existing.id);
        return switchWorkspace(
          reconcileDirectoryProjects(
            {
              ...previous,
              groups: [...(previous.groups ?? []), createWorkspaceGroup(id, name, scan.root)],
            },
            id,
            scan.projects,
          ),
          id,
        );
      });
      if (saved) {
        setActiveRun(null);
        setGitDiffSource(null);
        setFocusRequest((value) => value + 1);
      }
    });
  }

  function requestDirectoryCopy(project: Project, worktree?: Worktree) {
    const source = worktree?.path ?? project.directory;
    const workspaceId = project.workspaceId ?? "local";
    const sourceKey = localPathKey(source);
    const belongsToSource = (path: string) => {
      const key = localPathKey(path);
      return key === sourceKey || key.startsWith(`${sourceKey}/`);
    };
    if (
      editor.documents.some(
        (file) =>
          file.id !== editor.document?.id && belongsToSource(file.directory) && isDirty(file),
      )
    ) {
      setError(tx("请先保存项目中的修改再复制。"));
      return;
    }
    const begin = () => setDirectoryCopy({ source, workspaceId });
    if (editor.document && belongsToSource(editor.document.directory) && isDirty(editor.document))
      void editor.hide(begin);
    else begin();
  }

  function projectTerminalWorkspace(state: Workspace) {
    const owner = connectionOwner(state, "sshConnections", foreignSsh?.connectionId);
    const connection = owner?.sshConnections?.find((item) => item.id === foreignSsh?.connectionId);
    if (!owner || !connection || owner.id === state.selectedWorkspace) return state;
    return {
      ...state,
      selectedWorkspace: owner.id,
      selectedProject: null,
      selectedWorktree: null,
      selectedSession:
        connection.sessions.find((item) => item.id === foreignSsh?.sessionId)?.id ??
        connection.sessions[0]?.id ??
        null,
    };
  }

  function updateTerminalWorkspace(change: (state: Workspace) => Workspace) {
    let selection: string | null | undefined;
    const saved = update((previous) => {
      const displayed = projectTerminalWorkspace(previous);
      const next = change(displayed);
      if (displayed === previous) return next;
      selection = next.selectedSession;
      // Keep the remote pane's selection out of the saved local workspace.
      // 远程窗格的选择独立于保存的本地工作区。
      return {
        ...next,
        selectedWorkspace: previous.selectedWorkspace,
        selectedProject: previous.selectedProject,
        selectedWorktree: previous.selectedWorktree,
        selectedSession: previous.selectedSession,
      };
    });
    if (saved && selection !== undefined)
      setForeignSsh((current) =>
        current && current.sessionId !== selection
          ? { ...current, sessionId: selection ?? null }
          : current,
      );
    return saved;
  }

  useEffect(() => {
    if (!runtime || !workspace) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let pending: Promise<void> | undefined;
    const readSessions = async () => {
      try {
        const [snapshot, sshSnapshot] = await Promise.all([
          invoke<LocalSessionSnapshot>("local_session_list"),
          invoke<LocalSessionSnapshot>("ssh_session_list"),
        ]);
        if (cancelled) return;
        setSessionSyncError("");
        const current = currentWorkspace.current;
        if (current) {
          const next = reconcileSshSessions(
            reconcileLocalSessionSnapshot(current, snapshot),
            sshSnapshot,
          );
          if (next !== current) update(() => next);
        }
      } catch (reason) {
        if (!cancelled) setSessionSyncError(sessionSyncErrorMessage(reason));
        throw reason;
      }
    };
    function discover() {
      void refresh().catch(() => {});
    }
    function refresh() {
      if (pending) return pending;
      clearTimeout(timer);
      pending = readSessions().finally(() => {
        pending = undefined;
        if (!cancelled) timer = setTimeout(discover, 2000);
      });
      return pending;
    }
    refreshSessions.current = refresh;
    discover();
    return () => {
      cancelled = true;
      refreshSessions.current = async () => {};
      clearTimeout(timer);
    };
  }, [!!runtime, !!workspace]);

  function acknowledgeCompletedSession(id: string) {
    setUnreadCompletedSessions((previous) => {
      if (!previous.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    const acknowledged = agentStateValues.current[id];
    if (acknowledged !== "done" && acknowledged !== "notice") return;
    const activityEvent = lastAgentEvent.current.get(id);
    void invoke("control_session", { id, action: "acknowledge", activityEvent })
      .then(() => {
        if (
          agentStateValues.current[id] !== acknowledged ||
          lastAgentEvent.current.get(id) !== activityEvent
        )
          return;
        agentStateValues.current = { ...agentStateValues.current, [id]: "idle" };
        setAgentStates(agentStateValues.current);
      })
      .catch((reason) => setError(tx("无法确认任务状态：{p0}", { p0: String(reason) })));
  }

  function revealTaskbarSession(id: string) {
    const reveal = () => {
      setAiActive(false);
      leaveTools();
      setPanePage(null);
      setGitDiffSource(null);
      const state = currentWorkspace.current;
      const target = state
        ? sessionRosters(state).find((roster) =>
            roster.sessions.some((session) => session.id === id),
          )
        : undefined;
      if (!target) {
        setError(tx("找不到此会话；它可能已被关闭。"));
        return;
      }
      if (target.connection) showSsh(target.connection, target.workspaceId, id);
      else if (
        update((previous) => selectSession(switchWorkspace(previous, target.workspaceId), id))
      ) {
        clearConnectionSelection();
        if (!projectCategory) setSidebarView("projects");
      }
      setFocusRequest((value) => value + 1);
      acknowledgeCompletedSession(id);
    };
    if (editor.document) void editor.hide(reveal);
    else reveal();
  }

  const taskbarSelection = useRef(revealTaskbarSession);
  taskbarSelection.current = revealTaskbarSession;
  useEffect(() => {
    if (!runtime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<string>("taskbar-session-selected", (event) =>
      taskbarSelection.current(event.payload),
    )
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((reason) => setError(tx("无法监听任务栏操作：{p0}", { p0: String(reason) })));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [!!runtime]);

  const lastTaskbarSnapshot = useRef("");
  const pendingTaskbarSnapshot = useRef("");
  useEffect(() => {
    if (!runtime || !workspace) return;
    const snapshot = buildTaskbarSnapshot(
      workspace,
      agentStates,
      detectedAgents,
      settings.language,
      undefined,
      unreadCompletedSessions,
    );
    const signature = taskbarSnapshotSignature(snapshot);
    if (signature === lastTaskbarSnapshot.current || signature === pendingTaskbarSnapshot.current)
      return;
    pendingTaskbarSnapshot.current = signature;
    let invoked = false;
    const timer = window.setTimeout(() => {
      invoked = true;
      void invoke("taskbar_sync", { snapshot })
        .then(() => {
          lastTaskbarSnapshot.current = signature;
        })
        .catch((reason) => setError(tx("无法更新任务栏：{p0}", { p0: String(reason) })))
        .finally(() => {
          if (pendingTaskbarSnapshot.current === signature) pendingTaskbarSnapshot.current = "";
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      if (!invoked && pendingTaskbarSnapshot.current === signature)
        pendingTaskbarSnapshot.current = "";
    };
  }, [runtime, workspace, agentStates, detectedAgents, settings.language, unreadCompletedSessions]);

  const directoryGroupIds = useWorktreeDiscovery(
    runtime ? workspace : null,
    repositoryRevisions,
    update,
  );

  function openProjectDialog() {
    showProjects(false);
  }

  function showProjects(batch: boolean) {
    if (activeDirectoryRoot) {
      revealDirectoryRoot(activeDirectoryRoot);
      return;
    }
    if (showProjectDialog) return;
    setBatchDirectories(batch ? "" : null);
    setProjectDirectoriesToAdd([]);
    setError("");
    setShowProjectDialog(true);
    if (runtime && !batch) void selectProjectDirectory();
  }

  async function selectProjectDirectory() {
    if (selectingDirectory) return;
    setSelectingDirectory(true);
    setError("");
    try {
      const selected = await invoke<string[] | null>("select_project_directory", {
        directory,
        title: tx("选择项目目录"),
      });
      if (selected?.length) {
        setProjectDirectoriesToAdd([...new Set(selected)]);
        setDirectory(selected[0]);
      }
    } catch (reason) {
      setError(tx("无法选择目录：{p0}", { p0: String(reason) }));
    } finally {
      setSelectingDirectory(false);
    }
  }

  async function addProject() {
    if (adding || selectingDirectory) return;
    setAdding(true);
    try {
      const targetWorkspace = currentWorkspace.current?.selectedWorkspace;
      // Validate the whole selection before persisting any project.
      // 保存项目之前先校验全部所选目录，避免部分添加。
      const resolvedDirectories: string[] = [];
      const paths =
        batchDirectories === null
          ? projectDirectoriesToAdd.length
            ? projectDirectoriesToAdd
            : [directory]
          : [
              ...new Set(
                batchDirectories
                  .split(/\r?\n/)
                  .map((value) => value.trim())
                  .filter(Boolean),
              ),
            ];
      if (!paths.length) throw Error(tx("输入项目绝对路径"));
      for (const path of paths) {
        try {
          resolvedDirectories.push(await invoke<string>("project_directory", { directory: path }));
        } catch (reason) {
          throw new Error(`${path} · ${localizeMessage(reason)}`);
        }
      }
      update((previous) => {
        if (!previous.groups?.some((group) => group.id === targetWorkspace && !group.directoryRoot))
          return previous;
        const projects = [...previous.projects];
        let selectedProject = previous.selectedProject;
        for (const resolved of new Set(resolvedDirectories)) {
          const existing = projects.find(
            (project) =>
              project.directory === resolved &&
              (project.workspaceId ?? "local") === targetWorkspace,
          );
          if (existing) {
            selectedProject = existing.id;
            continue;
          }
          const id = crypto.randomUUID();
          const name = resolved.split(/[\\/]/).filter(Boolean).at(-1) ?? resolved;
          projects.push({
            id,
            name,
            directory: resolved,
            sessions: [],
            workspaceId: targetWorkspace,
          });
          selectedProject = id;
        }
        return {
          ...switchWorkspace(previous, targetWorkspace ?? "local"),
          projects,
          selectedProject,
          selectedSession: null,
        };
      });
      setShowProjectDialog(false);
    } catch (reason) {
      setError(tx("无法添加项目：{p0}", { p0: localizeMessage(reason) }));
    } finally {
      setAdding(false);
    }
  }

  async function createWorktree(project: Project) {
    if (creatingWorktree) return;
    setCreatingWorktree(true);
    try {
      const discovered = await invoke<{ path: string; branch: string; missing: boolean }[]>(
        "create_worktree",
        { directory: project.directory },
      );
      update((previous) => reconcileWorktrees(previous, project.id, discovered));
    } catch (reason) {
      setError(tx("无法创建 Worktree：{p0}", { p0: String(reason) }));
    } finally {
      setCreatingWorktree(false);
    }
  }
  async function deleteWorktree(project: Project, worktree: Worktree, unlockToken?: string) {
    if (deletingWorktree.current) return;
    deletingWorktree.current = true;
    const missingOnly = !!worktree.missing || !!unlockToken;
    setMenu(null);
    setUnlockRequest(null);
    try {
      const request = (token?: string) => {
        const owner = currentWorkspace.current?.projects.find((item) => item.id === project.id);
        const tree = owner?.worktrees?.find((item) => item.id === worktree.id);
        if (!owner || owner.directory !== project.directory || tree?.path !== worktree.path)
          throw tx("Worktree 登记或锁已变更，请重新检查后再试。");
        if (owner.sessions.some((session) => session.worktreeId === worktree.id))
          throw tx("请先关闭此 Worktree 中的所有会话");
        return invoke<WorktreeDeletion>("delete_worktree", {
          directory: owner.directory,
          path: tree.path,
          missingOnly,
          confirmation: token ?? null,
        });
      };
      let result = await request(unlockToken);
      if (result.status === "confirm_unlock") {
        setUnlockRequest({ project, worktree, prompt: result });
        return;
      }
      if (result.status === "confirm_removal") {
        if (
          !window.confirm(
            tx(
              "删除 Worktree “{p0}”及其文件夹？未提交或未跟踪的文件会阻止删除。若 Git 已移除登记，只清理侧栏条目。",
              { p0: worktree.name },
            ),
          )
        )
          return;
        result = await request(result.token);
      }
      if (result.status !== "updated") throw tx("Worktree 登记或锁已变更，请重新检查后再试。");
      const discovered = result.worktrees;
      if (!update((previous) => reconcileWorktrees(previous, project.id, discovered))) return;
      if (
        missingOnly &&
        discovered.some(
          (item) => !item.missing && localPathKey(item.path) === localPathKey(worktree.path),
        )
      )
        setError(tx("Worktree 目录已恢复，已保留该目录。"));
    } catch (reason) {
      setError(tx("无法删除 Worktree：{p0}", { p0: localizeMessage(String(reason)) }));
    } finally {
      deletingWorktree.current = false;
    }
  }
  function agentLaunch(id?: string) {
    if (!id) return {};
    return settings.terminalAgents.includes(id)
      ? { agent: id, agentTerminal: true as const }
      : { agent: id };
  }
  function addLoose(kind: "terminals" | "chats", agent?: SessionConfig["agent"]) {
    leaveTools();
    if (!runtime || (kind === "chats" && (!agent || !enabledAgents.includes(agent)))) return;
    const start = () => {
      setZoomedGroup(null);
      update((previous) => {
        const roster = sessionRosters(previous).find(
          (item) => item.workspaceId === previous.selectedWorkspace && item.kind === kind,
        );
        if (!roster) return previous;
        const id = crypto.randomUUID();
        const name =
          kind === "chats" && agent
            ? (runtime.agent_definitions.find((item) => item.id === agent)?.name ??
              agentNames[agent] ??
              agent)
            : tx("终端");
        const session: SessionConfig = {
          id,
          name,
          shell,
          directory: kind === "chats" ? runtime.chat_directory : runtime.home,
          ...(kind === "chats" ? agentLaunch(agent) : {}),
        };
        return selectSession(
          updateRoster(previous, roster.id, (item) => ({
            ...item,
            sessions: [...item.sessions, session],
          })),
          id,
        );
      });
    };
    if (editor.document) void editor.hide(start);
    else start();
  }
  useEffect(() => {
    if (!runtime || !workspace || !firstWorkspace.current) return;
    // Only a fresh workspace opens the home shell. An intentionally empty saved workspace stays empty.
    // 仅首次创建工作区时打开主目录终端，用户主动清空并保存的工作区继续保持为空。
    const first = firstWorkspace.current;
    firstWorkspace.current = null;
    if (
      first === workspace &&
      first === currentWorkspace.current &&
      settings.interfaceTheme === "workbench"
    ) {
      setSidebarView("projects");
      addLoose("terminals");
    }
  }, [runtime, workspace, settings.interfaceTheme]);

  function addSession(
    axis?: SplitAxis,
    target?: { project: string; worktree?: string; agent?: SessionConfig["agent"] },
  ) {
    leaveTools();
    if (!target && activeSshConnection && !activeRedis && !activeDatabase) {
      newSshTerminal(activeSshConnection, axis);
      return;
    }
    const start = () => {
      setZoomedGroup(null);
      update((state) => {
        const targetProject = target && state.projects.find((item) => item.id === target.project);
        const previous =
          targetProject && target
            ? selectProject(
                switchWorkspace(state, targetProject.workspaceId ?? "local"),
                targetProject.id,
                target.worktree,
              )
            : state;
        const roster = selectedRoster(previous);
        if (!roster) return previous;
        if (roster.kind === "ssh" && roster.connection) {
          const connection = roster.connection;
          const id = crypto.randomUUID();
          setSshLaunches((previous) => new Set(previous).add(id));
          const session: SessionConfig = {
            id,
            name: connection.name,
            shell: "default",
            directory: runtime?.home ?? "",
            ssh: sshTarget(connection, previous.selectedWorkspace ?? "local"),
          };
          const next = selectSession(
            updateRoster(previous, roster.id, (item) => ({
              ...item,
              sessions: [...item.sessions, session],
            })),
            id,
          );
          return axis && previous.selectedSession
            ? groupSessions(next, id, previous.selectedSession, axis)
            : next;
        }
        const source = roster.sessions.find((session) => session.id === previous.selectedSession);
        const project = previous.projects.find((project) => project.id === roster.projectId);
        const worktreeId = source?.worktreeId ?? previous.selectedWorktree ?? undefined;
        if (project?.directoryMissing && !worktreeId) return previous;
        if (worktreeId && project?.worktrees?.find((item) => item.id === worktreeId)?.missing)
          return previous;
        const id = crypto.randomUUID();
        const agent = target?.agent ?? (roster.kind === "chats" ? source?.agent : undefined);
        const name = agent
          ? (runtime?.agent_definitions.find((item) => item.id === agent)?.name ??
            agentNames[agent] ??
            agent)
          : "Terminal";
        const session: SessionConfig = {
          id,
          name,
          shell,
          ...agentLaunch(agent),
          ...(worktreeId ? { worktreeId } : {}),
          ...(roster.projectId ? {} : { directory: source?.directory, agent: source?.agent }),
        };
        const next = selectSession(
          updateRoster(previous, roster.id, (item) => ({
            ...item,
            sessions: [...item.sessions, session],
          })),
          id,
        );
        return axis && previous.selectedSession
          ? groupSessions(next, id, previous.selectedSession, axis)
          : next;
      });
    };
    if (editor.document) void editor.hide(start);
    else start();
  }

  function saveName() {
    if (!editing || !editing.name.trim()) return;
    const name = editing.name.trim();
    update((previous) => {
      if (editing.kind === "new") {
        const id = crypto.randomUUID();
        return switchWorkspace(
          { ...previous, groups: [...(previous.groups ?? []), createWorkspaceGroup(id, name)] },
          id,
        );
      }
      if (editing.kind === "workspace")
        return {
          ...previous,
          groups: previous.groups?.map((group) =>
            group.id === editing.id ? { ...group, name } : group,
          ),
        };
      if (editing.kind === "session" && editing.project)
        return updateRoster(previous, editing.project, (roster) => ({
          ...roster,
          sessions: roster.sessions.map((session) =>
            session.id === editing.id ? { ...session, name } : session,
          ),
        }));
      if (editing.kind === "worktree")
        return {
          ...previous,
          projects: previous.projects.map((project) => ({
            ...project,
            worktrees: project.worktrees?.map((item) =>
              item.id === editing.id ? { ...item, name } : item,
            ),
          })),
        };
      return {
        ...previous,
        projects: previous.projects.map((project) =>
          editing.kind === "project" && project.id === editing.id
            ? { ...project, name }
            : {
                ...project,
                sessions: project.sessions.map((session) =>
                  editing.kind === "session" && session.id === editing.id
                    ? { ...session, name }
                    : session,
                ),
              },
        ),
      };
    });
    setEditing(null);
  }

  const terminalWorkspace = workspace ? projectTerminalWorkspace(workspace) : null;
  const activeSessionId = terminalWorkspace?.selectedSession ?? null;
  const selected = terminalWorkspace?.projects.find(
    (project) => project.id === terminalWorkspace.selectedProject,
  );
  const roster = terminalWorkspace ? selectedRoster(terminalWorkspace) : undefined;
  const selectedWorktree = selected?.worktrees?.find(
    (item) => item.id === terminalWorkspace?.selectedWorktree,
  );
  const selectedRunDirectory = availableProjectDirectory(selected, selectedWorktree);
  const workbenchRunRoot = selectedRunDirectory ? projectRunRootKey(selectedRunDirectory) : null;
  const lastRunLanguage = useRef(new Map<string, RunLanguage>());
  const runCapabilities = useRunCapabilities(
    selectedRunDirectory,
    !!runtime,
    repositoryRevisions.get(selectedRunDirectory ?? ""),
  );
  const activeSession = roster?.sessions.find((session) => session.id === activeSessionId);
  const [chatUsageWindows, setChatUsage] = useState<UsageWindow[] | null>(null);
  const [chatUsageDetailsOpen, setChatUsageDetailsOpen] = useState(false);
  const chatUsageDetailsRef = useRef<HTMLDivElement>(null);
  const chatUsage = chatUsageWindows ? remainingUsage(chatUsageWindows) : null;
  useEffect(() => {
    if (!chatUsage) setChatUsageDetailsOpen(false);
  }, [chatUsage]);
  useEffect(() => {
    const agent = quotaAgent(activeSession?.agent);
    setChatUsageDetailsOpen(false);
    if (!agent) {
      setChatUsage(null);
      return;
    }
    let active = true;
    setChatUsage(null);
    const stop = scheduleUsageRefresh(async () => {
      try {
        const usage = await invoke<{ windows: UsageWindow[] }>("agent_usage", {
          agent,
          remote: true,
        });
        if (active) setChatUsage(usage.windows);
      } catch {
        if (active) setChatUsage(null);
      }
    }, settings.usageRefreshInterval);
    return () => {
      active = false;
      stop();
    };
  }, [activeSession?.agent, activeSession?.id, settings.usageRefreshInterval]);
  useEffect(() => {
    if (!chatUsageDetailsOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!chatUsageDetailsRef.current?.contains(event.target as Node))
        setChatUsageDetailsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setChatUsageDetailsOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [chatUsageDetailsOpen]);
  function sshTarget(connection: SshConnection, workspaceId: string): SshTarget {
    return sshTargetFor(connection, workspaceId);
  }
  function sshInUse(connection: SshConnection): boolean {
    return (
      !!tunnelError ||
      tunnelStatuses.some(
        (item) => item.connection_id === connection.id && item.state !== "error",
      ) ||
      !!connection.sessions.length ||
      Object.values(remoteFileStates).some(
        (value) =>
          value.connectionId === connection.id &&
          ["connected", "connecting", "disconnecting"].includes(value.status),
      ) ||
      editor.documents.some((file) => {
        const target = fileTarget(file.directory);
        return target.kind === "ssh" && target.root.connection.connection_id === connection.id;
      }) ||
      transfers.some((task) => task.state === "running") ||
      redisViews.some((view) => {
        const status = redisStatuses[view.id];
        return (
          view.ssh_target?.connection_id === connection.id &&
          !!(status?.connected || status?.dirty || status?.opening)
        );
      })
    );
  }
  function canEditSsh(connection: SshConnection): boolean {
    return (
      !sshInUse(connection) &&
      !workspace?.groups?.some((group) =>
        group.databaseConnections?.some((item) => item.ssh_target?.connection_id === connection.id),
      )
    );
  }
  useEffect(() => {
    if (!runtime) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const revision = tunnelRevision.current;
      try {
        const statuses = await invoke<SshTunnelStatus[]>("ssh_tunnel_list");
        if (!disposed && revision === tunnelRevision.current && !tunnelRequests.current) {
          setTunnelStatuses((previous) =>
            JSON.stringify(previous) === JSON.stringify(statuses ?? [])
              ? previous
              : (statuses ?? []),
          );
          setTunnelError("");
        }
      } catch (reason) {
        if (!disposed) setTunnelError(sshError(reason));
      } finally {
        if (!disposed) timer = setTimeout(() => void refresh(), 1500);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [!!runtime]);
  useEffect(() => {
    const removable =
      workspace?.groups?.flatMap((group) =>
        (group.sshConnections ?? []).filter(
          (connection) =>
            connection.temporary &&
            !sshInUse(connection) &&
            !group.redisConnections?.some(
              (item) => item.ssh_target?.connection_id === connection.id,
            ) &&
            !group.databaseConnections?.some(
              (item) => item.ssh_target?.connection_id === connection.id,
            ),
        ),
      ) ?? [];
    if (!removable.length) return;
    const ids = new Set(removable.map((item) => item.id));
    const removed = update((previous) => ({
      ...previous,
      groups: previous.groups?.map((group) => ({
        ...group,
        sshConnections: group.sshConnections?.filter((connection) => !ids.has(connection.id)),
      })),
    }));
    if (removed && selectedSshId && ids.has(selectedSshId)) setSelectedSshId(null);
  }, [
    workspace,
    remoteFileStates,
    tunnelStatuses,
    tunnelError,
    transfers,
    editor.documents,
    redisStatuses,
  ]);
  function showSsh(connection: SshConnection, ownerId: string, sessionId: string | null) {
    const state = currentWorkspace.current;
    if (!state || !connectionOwner(state, "sshConnections", connection.id)) return;
    const isForeign = ownerId !== state.selectedWorkspace;
    if (
      !isForeign &&
      (sessionId !== state.selectedSession || state.selectedProject) &&
      !update((previous) =>
        sessionId
          ? selectSession(previous, sessionId)
          : { ...previous, selectedProject: null, selectedSession: null, selectedWorktree: null },
      )
    )
      return;
    setSelectedRedisId(null);
    setSelectedDatabaseId(null);
    setSelectedSshId(connection.id);
    setForeignSsh(isForeign ? { connectionId: connection.id, sessionId } : null);
    setSidebarView("ssh");
  }

  function newSshTerminal(connection: SshConnection, axis?: SplitAxis) {
    revealWithEditorGuard(() => {
      const owner = connectionOwner(currentWorkspace.current, "sshConnections", connection.id);
      const savedConnection = owner?.sshConnections?.find((item) => item.id === connection.id);
      if (!owner || !savedConnection) return;
      const id = crypto.randomUUID();
      const source = savedConnection.sessions.find((item) => item.id === activeSessionId);
      const saved = update((previous) => {
        const next = updateRoster(previous, `ssh:${connection.id}`, (item) => ({
          ...item,
          sessions: [
            ...item.sessions,
            {
              id,
              name: savedConnection.name,
              shell: "default",
              directory: runtime?.home ?? "",
              ssh: sshTarget(savedConnection, owner.id),
            },
          ],
        }));
        const layout = axis && source ? groupSessions(next, id, source.id, axis) : next;
        return owner.id === previous.selectedWorkspace ? selectSession(layout, id) : layout;
      });
      if (saved) {
        setSshLaunches((previous) => new Set(previous).add(id));
        showSsh(savedConnection, owner.id, id);
        setFocusRequest((value) => value + 1);
      }
    });
  }
  useEffect(() => {
    if (activeSession?.ssh)
      lastSshSessions.current[activeSession.ssh.connection_id] = activeSession.id;
  }, [activeSession?.id]);
  const activeDatabaseConfig = connectionOwner(
    workspace,
    "databaseConnections",
    selectedDatabaseId,
  )?.databaseConnections?.find((connection) => connection.id === selectedDatabaseId);
  const activeDatabase = selectedDatabaseId === "components" || !!activeDatabaseConfig;
  const activeRedis = connectionOwner(
    workspace,
    "redisConnections",
    selectedRedisId,
  )?.redisConnections?.find((connection) => connection.id === selectedRedisId);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<string | null>("redis-close-request", (event) => {
      const view = redisViews.find((view) => view.id === event.payload);
      const group = currentWorkspace.current?.groups?.find((group) =>
        group.redisConnections?.some((connection) => connection.id === event.payload),
      );
      if (view && group) {
        const reveal = () => {
          setForeignSsh(null);
          setSelectedSshId(null);
          setSelectedDatabaseId(null);
          setSelectedRedisId(view.id);
          setSidebarView("redis");
        };
        if (editor.document) void editor.hide(reveal);
        else reveal();
      }
    })
      .then((value) => {
        if (disposed) value();
        else stop = value;
      })
      .catch((error) => setError(redisError(error)));
    return () => {
      disposed = true;
      stop?.();
    };
  }, [redisViews, !!editor.document]);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen("redis-operation-exit-request", () =>
      setError(tx("Redis 操作仍在执行，请等待完成后退出。")),
    )
      .then((value) => {
        if (disposed) value();
        else stop = value;
      })
      .catch((error) => setError(redisError(error)));
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);
  const activeSshId =
    activeSession?.ssh?.connection_id ??
    foreignSsh?.connectionId ??
    (!selected && !activeSessionId ? selectedSshId : null);
  const activeSshOwner = connectionOwner(workspace, "sshConnections", activeSshId);
  const activeSshConnection = activeSshOwner?.sshConnections?.find(
    (connection) => connection.id === activeSshId,
  );
  const activeSsh =
    activeRedis || activeDatabase
      ? null
      : (activeSession?.ssh ??
        (activeSshConnection && activeSshOwner
          ? sshTarget(activeSshConnection, activeSshOwner.id)
          : null));
  useEffect(() => {
    setSshFilesOpen(false);
    setTunnelsOpen(false);
  }, [activeSsh?.connection_id]);
  const sshTargetKey = activeSsh ? JSON.stringify(activeSsh) : "";
  const projectCategory = sidebarView === "all" || sidebarView === "projects";
  const showProjectTools =
    !documentMode && projectCategory && !activeSsh && !activeRedis && !activeDatabase;
  const showSshFiles = !documentMode && !!activeSsh && sidebarView === "ssh";
  const showToolRail = showProjectTools || showSshFiles;
  const categoryTitle =
    sidebarView === "ssh"
      ? (activeSsh?.name ?? tx("SSH 连接"))
      : sidebarView === "redis"
        ? (activeRedis?.name ?? tx("Redis 连接"))
        : sidebarView === "database"
          ? (activeDatabaseConfig?.name ?? (activeDatabase ? tx("数据库组件") : tx("数据库连接")))
          : null;
  const fileDirectory =
    activeRedis || activeDatabase
      ? ""
      : activeSsh
        ? (remoteDirectories[sshTargetKey] ?? "")
        : selected
          ? (selectedRunDirectory ?? "")
          : (activeSession?.directory ?? runtime?.home ?? "");
  const [fileImportRevision, setFileImportRevision] = useState(0);
  const repositoryRevision = repositoryRevisions.get(fileDirectory) ?? 0;
  const projectTitlePath =
    !documentMode && !activeRedis && !activeDatabase && !activeSsh ? selectedRunDirectory : null;
  const projectSearch =
    searchScope &&
    searchScope.directory === projectTitlePath &&
    searchScope.project === selected?.id
      ? searchScope
      : null;
  useEffect(() => {
    if (searchScope && !projectSearch) setSearchScope(null);
  }, [searchScope, projectSearch]);
  const activeGitComparison =
    projectTitlePath && gitComparison?.directory === fileDirectory ? gitComparison.request : null;
  const gitCheckoutRoot = gitCheckout?.directory === fileDirectory ? gitCheckout.root : undefined;
  const gitWorkingDiffAvailable =
    !activeSsh && !activeRedis && !activeDatabase && gitOpen && gitExpanded;
  const gitDiffActive = activeGitComparison
    ? gitDiffSource === "comparison"
    : gitWorkingDiffAvailable && gitDiffSource === "working";
  const gitWorkingDiffActive = gitDiffActive && !activeGitComparison;
  useVisibleFileRefresh(editor, !documentMode && !gitDiffActive && !activeRedis && !activeDatabase);
  const activeFileLocation =
    !documentMode && !gitDiffActive && editor.document ? openFileLocation(editor.document) : null;
  const activeFileTreePath =
    activeFileLocation && fileTarget(activeFileLocation.directory).kind === "local"
      ? gitFilePath(fileDirectory, activeFileLocation.directory, activeFileLocation.path)
      : null;
  useEffect(() => {
    setGitComparison((current) => (current?.directory === fileDirectory ? current : null));
  }, [fileDirectory]);
  const localDropDirectory = workspace && !activeSsh && !documentMode ? fileDirectory : "";
  const importDirectory =
    localDropDirectory && localDropDirectory === selectedRunDirectory ? localDropDirectory : "";
  const fileDropTarget = useDesktopFileDrop(
    runtime?.platform,
    (target, paths) => {
      setError("");
      if (target === "open" && localDropDirectory) {
        void editor.openDropped(
          localDropDirectory,
          paths,
          () => {
            setGitDiffSource(null);
          },
          setError,
        );
      } else if (target === "import" && importDirectory) {
        void importDroppedFiles(importDirectory, paths);
      }
    },
    setError,
  );
  async function importDroppedFiles(directory: string, paths: string[]) {
    const failures: string[] = [];
    for (const source of paths) {
      try {
        await invoke("file_import_dropped", { directory, source });
      } catch (reason) {
        failures.push(`${source.split(/[\\/]/).at(-1)}: ${localizeMessage(String(reason))}`);
      }
    }
    setFileImportRevision((value) => value + 1);
    runCapabilities.refresh();
    if (failures.length) setError(tx("未能导入部分拖入的文件：{p0}", { p0: failures.join("\n") }));
  }
  const activeRunTab =
    runSelection && !activeRedis && !activeDatabase && !activeSsh
      ? runTabs.find(
          (tab) =>
            tab.open &&
            tab.key === runSelection.key &&
            (runSelection.workbenchRoot !== undefined
              ? runSelection.workbenchRoot === workbenchRunRoot
              : selectedRunDirectory !== null &&
                tab.key === runTabKey(tab.language, selectedRunDirectory)),
        )
      : undefined;
  const rememberedRun = workbenchRunRoot
    ? lastRunLanguage.current.get(workbenchRunRoot)
    : undefined;
  const entryLanguage =
    activeRunTab?.language ??
    rememberedRun ??
    (selectedRunDirectory
      ? (runLanguages.find(runCapabilities.available) ?? "java")
      : runLanguages.find((language) => !!latestRunTasks[language]));
  const activeRun = activeRunTab?.key ?? null;
  const codeNavigation = useCodeNavigation(editor, selectedRunDirectory, repositoryRevision);
  const usages =
    codeNavigation.usages?.directory === selectedRunDirectory ? codeNavigation.usages : undefined;
  const usageDockVisible =
    showProjectTools && !!projectTitlePath && !!usages && suspendedUsage !== usages.id;
  const usageDockCollapsed = usageDockVisible && collapsedUsage === usages.id;
  useEffect(() => setGitPreview(false), [fileDirectory, showProjectTools]);
  const gitDockVisible = showProjectTools && gitDockOpen && !!projectTitlePath && !usageDockVisible;
  const dockVisible =
    showProjectTools && (usageDockVisible || gitDockVisible || activeRun !== null);
  const dockExpanded = dockVisible && !usageDockVisible && runDockExpanded;
  useEffect(() => {
    if (showProjectTools && runSelection && !activeRun) setActiveRun(null);
  }, [activeRun, runSelection, showProjectTools]);
  useEffect(() => {
    if (showProjectTools && !(gitDockOpen && projectTitlePath) && !activeRun)
      setRunDockExpanded(false);
  }, [activeRun, gitDockOpen, projectTitlePath, showProjectTools]);
  useEffect(() => {
    if (!editor.document) setFocusRequest((value) => value + 1);
  }, [editor.document?.id]);
  const activeGroup = roster && activeSessionId ? splitGroup(roster, activeSessionId) : undefined;
  const activeGroupId = activeGroup?.kind === "split" ? activeGroup.id : null;
  const zoomed = activeGroupId !== null && activeGroupId === zoomedGroup;
  useEffect(() => {
    if (showProjectTools && githubOpen && !selected) {
      setGithubOpen(false);
      setDirectoryOpen(false);
      setFilesOpen(true);
    }
  }, [githubOpen, selected, showProjectTools]);
  function toggleZoom() {
    if (activeGroupId) setZoomedGroup(zoomed ? null : activeGroupId);
  }
  useEffect(() => {
    setZoomedGroup(null);
  }, [workspace?.selectedProject, workspace?.selectedWorkspace, activeGroupId]);
  function contentFontKey(): FontSizeSetting | null {
    if (agentConfig.active) return null;
    if (notes.active) return "noteFontSize";
    if (focusedRunPanel()) return "fontSize";
    if (gitDiffActive) return "gitDiffFontSize";
    if (editor.document)
      return editor.document.kind === "text" && !document.querySelector(".html-preview")
        ? "fileFontSize"
        : null;
    return activeSessionId && !activeRedis && !activeDatabase ? "fontSize" : null;
  }
  function switchToWorkspace(id: string) {
    const state = currentWorkspace.current;
    if (state?.selectedWorkspace === id || editor.pending || editor.transitioning) return;
    const select = () => {
      if (!currentWorkspace.current?.groups?.some((group) => group.id === id)) return;
      if (update((previous) => switchWorkspace(previous, id))) {
        leaveTools();
        if (currentWorkspace.current && selectedRoster(currentWorkspace.current)?.connection)
          setSidebarView("ssh");
        else if (!projectCategory) setSidebarView("projects");
        setActiveRun(null);
        setGitDiffSource(null);
        setFocusRequest((value) => value + 1);
      }
    };
    if (editor.document) void editor.hide(select);
    else select();
  }

  function selectSidebarProject(id: string, worktree?: string) {
    revealWithEditorGuard(() => {
      leaveTools();
      const project = currentWorkspace.current?.projects.find((item) => item.id === id);
      const tree = project?.worktrees?.find((item) => item.id === worktree);
      if (!project || (worktree && !tree)) return;
      if (
        update((previous) =>
          selectProject(switchWorkspace(previous, project.workspaceId ?? "local"), id, worktree),
        )
      ) {
        if (activeRunTab && !gitDockVisible && !usageDockVisible) {
          const directory = availableProjectDirectory(project, tree);
          if (directory && projectRunRootKey(directory) !== workbenchRunRoot) {
            const language =
              lastRunLanguage.current.get(projectRunRootKey(directory)) ?? activeRunTab.language;
            showRun(language, directory);
          }
        }
        setGitDiffSource(null);
        clearConnectionSelection();
        if (!projectCategory) setSidebarView("projects");
        setFocusRequest((value) => value + 1);
      }
    });
  }

  function commandAvailable(id: CommandId): boolean {
    if (!runtime || !workspace || editor.transitioning || editor.pending) return false;
    if (agentConfig.active)
      return !agentConfig.busy && ["palette", "settings", "agents", "close"].includes(id);
    if (notes.active)
      return (
        !notes.busy &&
        [
          "palette",
          "settings",
          "agents",
          "close",
          "toggleSidebar",
          "fontDecrease",
          "fontIncrease",
        ].includes(id)
      );
    if (focusedRunPanel()) {
      if (id === "close" || id === "terminalSearch") return true;
      // While the run panel has focus, navigation must not switch the workspace terminal.
      // 运行面板有焦点时，导航命令不能切换工作区终端。
      if (javaPanelNavigationCommands.has(id)) return false;
    }
    if (id === "nextWorkspace" || id === "previousWorkspace")
      return (workspace.groups?.length ?? 0) > 1;
    if (id === "fontDecrease" || id === "fontIncrease") return contentFontKey() !== null;
    if (
      (activeRedis || activeDatabase) &&
      !["palette", "settings", "agents", "project", "terminal", "close", "toggleSidebar"].includes(
        id,
      )
    )
      return false;
    if ((activeRedis || activeDatabase) && id === "close") return true;
    if (id === "next" || id === "previous")
      return (
        !editor.document && sessionRosters(workspace).some((roster) => roster.sessions.length > 0)
      );
    if (["splitRight", "splitDown", "terminalSearch"].includes(id))
      return !!activeSessionId && !editor.document;
    if (["zoom", "ungroup", "left", "right", "up", "down"].includes(id))
      return !!activeGroup && !editor.document;
    if (id === "close") return !!editor.document || !!activeSsh || !!nextSessionToClose(workspace);
    if (id === "link") return !!activeSessionId && !editor.document;
    if (id === "search") return showProjectTools && !!projectTitlePath && !!selected;
    if (["git", "github", "quick"].includes(id) && !showProjectTools) return false;
    if (id === "chat" && activeSsh) return false;
    if (id === "github") return !!selected;
    if (id === "files" || id === "toggleInspector")
      return showToolRail && (!!fileDirectory || !!activeSsh);
    if (id === "chat") return !!chatAgent;
    return true;
  }
  function runCommand(id: CommandId) {
    if (!commandAvailable(id)) return;
    if (
      [
        "quick",
        "files",
        "search",
        "git",
        "github",
        "terminal",
        "chat",
        "splitRight",
        "splitDown",
      ].includes(id)
    )
      leaveTools();
    if (agentConfig.active && id === "close") {
      void agentConfig.setVisible(false);
      return;
    }
    if (notes.active && id === "close") {
      void notes.setVisible(false);
      return;
    }
    const runPanel = focusedRunPanel();
    if (runPanel) {
      if (id === "close") {
        if (activeRun) void closeRun(activeRun);
        return;
      }
      if (id === "terminalSearch") {
        const output = runPanel.querySelector(".java-task-output [data-session-id]");
        if (output)
          window.dispatchEvent(
            new CustomEvent("uterm-search", {
              detail: { sessionId: output.getAttribute("data-session-id") },
            }),
          );
        return;
      }
    }
    if (id === "nextWorkspace" || id === "previousWorkspace") {
      const state = currentWorkspace.current;
      const target =
        state && cycleWorkspace(state, id === "nextWorkspace" ? 1 : -1).selectedWorkspace;
      if (target) switchToWorkspace(target);
      return;
    }
    if (activeDatabase && id === "close") {
      setSelectedDatabaseId(null);
      return;
    }
    if (activeDatabase && id === "terminal") setSelectedDatabaseId(null);
    if (activeRedis && id === "close") {
      setSelectedRedisId(null);
      return;
    }
    if (activeRedis && id === "terminal") setSelectedRedisId(null);
    if (id === "fontDecrease" || id === "fontIncrease") {
      const key = contentFontKey();
      if (key) {
        try {
          resizeFont(key, id === "fontIncrease" ? 1 : -1, runtime?.platform === "macos");
        } catch (reason) {
          setError(tx("无法保存字号：{p0}", { p0: String(reason) }));
        }
      }
    } else if (id === "palette") setPaletteOpen(true);
    else if (id === "toggleSidebar") setSidebarVisible((value) => !value);
    else if (id === "toggleInspector") toggleInspector();
    else if (id === "settings") setSettingsOpen(true);
    else if (id === "project") openProjectDialog();
    else if (id === "terminal") {
      if (activeSshConnection) newSshTerminal(activeSshConnection);
      else if (roster) addSession();
      else addLoose("terminals");
    } else if (id === "chat") {
      // Project chats inherit the selected project/worktree directory through its roster.
      // 项目聊天通过所属会话集合继承当前项目或 Worktree 的工作目录。
      if (selected)
        addSession(undefined, {
          project: selected.id,
          worktree: selectedWorktree?.id,
          agent: chatAgent,
        });
      else addLoose("chats", chatAgent);
    } else if (id === "agents") setAgentOpen(true);
    else if (id === "files") {
      if (activeSsh) {
        setTunnelsOpen(false);
        setSshFilesOpen((value) => !value);
        return;
      }
      setGithubOpen(false);
      setDirectoryOpen(false);
      setGitOpen(false);
      setPanePage(filesOpen ? null : "files");
      setFilesOpen((value) => !value);
    } else if (id === "github") {
      setDirectoryOpen(false);
      setFilesOpen(false);
      setGitOpen(false);
      setPanePage(githubOpen ? null : "hosting");
      setGithubOpen((value) => !value);
    } else if (id === "git") {
      setGithubOpen(false);
      setDirectoryOpen(false);
      setFilesOpen(false);
      setPanePage(gitOpen ? null : "git");
      setGitOpen((value) => !value);
    } else if (id === "search" && projectTitlePath && selected) {
      setSearchScope({
        directory: projectTitlePath,
        project: selected.id,
        label: selectedWorktree ? `${selected.name} / ${selectedWorktree.name}` : selected.name,
      });
    } else if (id === "quick") {
      setGithubOpen(false);
      setDirectoryOpen(false);
      setGitOpen(false);
      setFilesOpen(true);
      setFileMode(id);
      setFileRequest((value) => value + 1);
    } else if (id === "splitRight" || id === "splitDown")
      addSession(id === "splitRight" ? "horizontal" : "vertical");
    else if (id === "zoom") toggleZoom();
    else if (id === "ungroup" && activeSessionId)
      updateTerminalWorkspace((previous) => ungroupSession(previous, activeSessionId));
    else if (["left", "right", "up", "down"].includes(id) && activeGroup) {
      const neighbor = neighborPane(activeGroup, activeSessionId ?? "", id as PaneDirection);
      if (neighbor) updateTerminalWorkspace((previous) => selectSession(previous, neighbor));
    } else if ((id === "next" || id === "previous") && workspace) {
      const state = currentWorkspace.current;
      const target =
        state &&
        cycleSession(projectTerminalWorkspace(state), id === "next" ? 1 : -1).selectedSession;
      if (target && target !== activeSessionId) revealTaskbarSession(target);
    } else if (id === "terminalSearch") window.dispatchEvent(new Event("uterm-search"));
    else if (id === "close" && editor.document) void editor.close();
    else if (id === "close" && activeSsh && !activeSessionId) selectSidebarView("projects");
    else if (id === "close" && workspace) {
      const target = foreignSsh ? activeSessionId : nextSessionToClose(workspace);
      if (target) {
        const targetRoster = sessionRosters(workspace).find((item) =>
          item.sessions.some((session) => session.id === target),
        );
        if (targetRoster && !foreignSsh)
          update((previous) =>
            selectSession(switchWorkspace(previous, targetRoster.workspaceId), target),
          );
        setCloseRequest((previous) => ({
          id: target,
          sequence: (previous?.sequence ?? 0) + 1,
        }));
      }
    } else if (id === "link" && activeSessionId)
      void navigator.clipboard
        .writeText(sessionLink(activeSessionId))
        .catch((reason) => setError(String(reason)));
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        aiActive ||
        event.isComposing ||
        event.repeat ||
        document.querySelector("dialog[open], .branch-menu, .git-file-menu") ||
        menu ||
        !runtime
      )
        return;
      const mac = runtime.platform === "macos";
      const command = shortcutCommand(settings, event, mac);
      const contextMenu = document.querySelector(".context-menu");
      const key = chord(event, mac);
      const digit = /^Mod\+Digit([1-9])$/.exec(key);
      if (
        !command &&
        digit &&
        commandAvailable("nextWorkspace") &&
        (!contextMenu || contextMenu.matches(".sidebar-popover.workspace"))
      ) {
        const index = Number(digit[1]) - 1;
        const target = currentWorkspace.current?.groups?.[index];
        if (target && workspaceNumberBinding(settings, index, mac) === key) {
          event.preventDefault();
          event.stopImmediatePropagation();
          switchToWorkspace(target.id);
          return;
        }
      }
      if (contextMenu && (command !== "toggleSidebar" || !contextMenu.matches(".sidebar-popover")))
        return;
      if (command && commandAvailable(command)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        runCommand(command);
      }
    };
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  });
  async function handleControl(method: string, params: Record<string, unknown>) {
    const state = currentWorkspace.current;
    if (!state || !runtime) throw new Error(tx("工作区尚未加载。"));
    const entries = sessionEntries(state);
    if (method === "status")
      return {
        version: runtime.version,
        selectedSession: state.selectedSession,
        sessions: entries.length,
      };
    if (method === "projects.list")
      return state.projects.map(({ id, name, directory, workspaceId }) => ({
        id,
        name,
        directory,
        workspaceId,
      }));
    if (method === "sessions.list")
      return entries.map(({ session, directory }) => ({
        ...session,
        directory,
        state: agentStateValues.current[session.id] ?? null,
        link: sessionLink(session.id),
      }));
    if (document.querySelector("dialog[open]") || editor.transitioning || editor.pending)
      throw new Error(tx("请先完成应用中的对话框或文件操作。"));
    const id = method === "open" ? sessionFromLink(String(params.url)) : String(params.id ?? "");
    if (["sessions.focus", "open", "sessions.new"].includes(method)) {
      if (isDirty(editor.document))
        throw new Error(tx("编辑器有未保存的修改，请先保存或关闭文件。"));
      if (editor.document) await editor.hide();
    }
    if (method === "sessions.new") {
      if (typeof params.directory !== "string" || params.directory.length > 4096)
        throw new Error(tx("需要有效的绝对目录路径。"));
      if (
        params.agent !== undefined &&
        (typeof params.agent !== "string" || !runtime.agents.includes(params.agent))
      )
        throw new Error(tx("Agent 不可用。"));
      const directory = await invoke<string>("project_directory", { directory: params.directory });
      const session: SessionConfig = {
        id: crypto.randomUUID(),
        name: params.agent ? String(params.agent) : "Terminal",
        directory,
        shell: settings.defaultShell,
        ...agentLaunch(typeof params.agent === "string" ? params.agent : undefined),
      };
      const project = state.projects.find((item) => item.directory === directory);
      const target = project
        ? sessionRosters(state).find((item) => item.projectId === project.id)
        : sessionRosters(state).find(
            (item) =>
              item.workspaceId === state.selectedWorkspace &&
              item.kind === (params.agent ? "chats" : "terminals"),
          );
      if (!target) throw new Error(tx("找不到目标工作区。"));
      update((previous) =>
        selectSession(
          updateRoster(switchWorkspace(previous, target.workspaceId), target.id, (item) => ({
            ...item,
            sessions: [...item.sessions, session],
          })),
          session.id,
        ),
      );
      if (
        !currentWorkspace.current ||
        !sessionEntries(currentWorkspace.current).some((item) => item.session.id === session.id)
      )
        throw new Error(tx("会话配置未保存。"));
      return { id: session.id, link: sessionLink(session.id), status: "created" };
    }
    if (!entries.some((item) => item.session.id === id))
      throw new Error(tx("找不到此会话；链接可能属于其他安装版本。"));
    if (method === "sessions.focus" || method === "open") {
      const roster = sessionRosters(state).find((item) =>
        item.sessions.some((session) => session.id === id),
      );
      if (!roster) throw new Error(tx("会话所属工作区不存在。"));
      update((previous) => selectSession(switchWorkspace(previous, roster.workspaceId), id));
      setFocusRequest((value) => value + 1);
      await invoke("control_focus");
    } else if (method === "sessions.send" || method === "sessions.close") {
      if (
        method === "sessions.send" &&
        (typeof params.text !== "string" || new TextEncoder().encode(params.text).length > 65536)
      )
        throw new Error(tx("输入应为不超过 64 KB 的文本。"));
      await invoke("control_session", {
        id,
        action: method === "sessions.send" ? "send" : "close",
        text: params.text ?? null,
      });
      if (method === "sessions.close") update((previous) => removeSession(previous, id));
    } else throw new Error(tx("未知控制操作。"));
    return { id };
  }
  const controlHandler = useRef(handleControl);
  controlHandler.current = handleControl;
  useEffect(() => {
    if (!runtime || !workspace) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const ready = await invoke<boolean>("control_wait");
        if (disposed) return;
        if (!ready) {
          timer = setTimeout(() => void poll(), 250);
          return;
        }
        const request = await invoke<{
          id: string;
          method: string;
          params: Record<string, unknown>;
        } | null>("control_poll");
        if (request && !disposed) {
          let result;
          try {
            result = { result: await controlHandler.current(request.method, request.params ?? {}) };
          } catch (reason) {
            result = { error: String(reason) };
            setError(String(reason));
          }
          await invoke("control_reply", { id: request.id, result });
        }
      } catch (reason) {
        if (!disposed) setError(tx("本地控制：{p0}", { p0: String(reason) }));
      }
      if (!disposed) timer = setTimeout(() => void poll(), 250);
    }
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [!!runtime, !!workspace]);
  const menuProject = workspace?.projects.find((project) => project.id === menu?.project);
  const menuProjectDirectoryOwned = directoryGroupIds.has(menuProject?.workspaceId ?? "local");
  const hasOtherDirectoryWorkspace = workspace?.groups?.some(
    (group) => group.directoryRoot && group.id !== menuProject?.workspaceId,
  );
  const menuRoster = workspace
    ? sessionRosters(workspace).find((roster) => roster.id === menu?.project)
    : undefined;
  const menuItem =
    menu?.kind === "project"
      ? menuProject
      : menu?.kind === "worktree"
        ? menuProject?.worktrees?.find((item) => item.id === menu.id)
        : menuRoster?.sessions.find((session) => session.id === menu?.id);
  const menuWorktree =
    menu?.kind === "worktree"
      ? menuProject?.worktrees?.find((worktree) => worktree.id === menu.id)
      : undefined;
  const menuDirectory = menu?.kind === "project" ? menuProject?.directory : menuWorktree?.path;
  const menuWorktreeHasSessions =
    !!menuWorktree &&
    menuProject?.sessions.some((session) => session.worktreeId === menuWorktree.id);
  function editMenuItem(
    change: (item: { name: string; pinned?: boolean }) => { name: string; pinned?: boolean },
  ) {
    if (!menu) return;
    update((previous) => {
      if (menu.kind === "session")
        return updateRoster(previous, menu.project, (roster) => ({
          ...roster,
          sessions: roster.sessions.map((session) =>
            session.id === menu.id ? { ...session, ...change(session) } : session,
          ),
        }));
      return {
        ...previous,
        projects: previous.projects.map((project) =>
          project.id !== menu.project
            ? project
            : menu.kind === "project"
              ? { ...project, ...change(project) }
              : {
                  ...project,
                  worktrees: project.worktrees?.map((item) =>
                    item.id === menu.id ? { ...item, ...change(item) } : item,
                  ),
                },
        ),
      };
    });
    setMenu(null);
  }
  function moveMenuItem(direction: -1 | 1) {
    if (!menu) return;
    update((previous) => {
      if (menu.kind === "session")
        return updateRoster(previous, menu.project, (roster) => {
          const worktree = roster.sessions.find((session) => session.id === menu.id)?.worktreeId;
          const peers = reorder(
            roster.sessions.filter((session) => session.worktreeId === worktree),
            menu.id,
            direction,
          );
          let index = 0;
          return {
            ...roster,
            sessions: roster.sessions.map((session) =>
              session.worktreeId === worktree ? peers[index++] : session,
            ),
          };
        });
      if (menu.kind === "worktree")
        return {
          ...previous,
          projects: previous.projects.map((project) =>
            project.id === menu.project
              ? { ...project, worktrees: reorder(project.worktrees ?? [], menu.id, direction) }
              : project,
          ),
        };
      const ownerId = previous.projects.find((project) => project.id === menu.id)?.workspaceId;
      if (!ownerId) return previous;
      const peers = reorder(
        previous.projects.filter((project) => project.workspaceId === ownerId),
        menu.id,
        direction,
      );
      let index = 0;
      return {
        ...previous,
        projects: previous.projects.map((project) =>
          project.workspaceId === ownerId ? peers[index++] : project,
        ),
      };
    });
    setMenu(null);
  }
  const inspectorVisible =
    (showSshFiles && sshFilesOpen) ||
    (showProjectTools &&
      hasInspectorContent(fileDirectory, !!selected, {
        files: filesOpen,
        directory: directoryOpen,
        git: gitOpen,
        github: githubOpen,
      }));
  const nativeMenuBlocked = !!(
    aiActive ||
    benchConflict ||
    toolPage ||
    settingsOpen ||
    paletteOpen ||
    projectSearch ||
    agentOpen ||
    editing ||
    menu ||
    showProjectDialog ||
    unlockRequest ||
    databaseDialog ||
    redisDialog ||
    sshDialog ||
    quickSshOpen ||
    (showSshFiles && tunnelsOpen) ||
    databaseExit ||
    agentConfig.exitPrompt ||
    updates.confirmation !== null ||
    editor.transitioning ||
    editor.pending
  );
  useMacosMenu(
    runtime?.platform === "macos",
    {
      settings,
      workspace,
      version: runtime?.version ?? "",
      enabled: Object.fromEntries(
        commands.map(([id]) => [id, !nativeMenuBlocked && commandAvailable(id)]),
      ),
      checked: {
        toggleSidebar: sidebarVisible,
        toggleInspector: inspectorVisible,
        files: (activeSsh ? sshFilesOpen : filesOpen) && inspectorVisible,
        git: showProjectTools && gitOpen && inspectorVisible,
        github: showProjectTools && githubOpen && inspectorVisible,
        zoom: zoomed,
      },
      navigationEnabled: !!runtime && !!workspace && !nativeMenuBlocked,
      closeLabel: t(
        editor.document
          ? "关闭文件"
          : activeRedis
            ? "关闭 Redis 工作台"
            : activeDatabase
              ? "关闭数据库工作台"
              : "关闭会话",
      ),
    },
    (action) => {
      const language = activeLanguage(settings.language);
      const links: Record<string, string> = {
        guide: `https://github.com/YondFane/uBench/blob/release/docs/features${language === "zh-Hans" ? ".zh-CN" : ""}.md`,
        website: `https://yondfane.github.io/uBench/?lang=${language === "zh-Hans" ? "zh-CN" : "en"}`,
        issues: "https://github.com/YondFane/uBench/issues/new",
      };
      if (Object.hasOwn(links, action)) {
        void invoke("open_external", { url: links[action] }).catch((reason) =>
          setError(String(reason)),
        );
        return;
      }
      if (nativeMenuBlocked || document.querySelector("dialog[open]")) return;
      if (action.startsWith("command:")) {
        const command = commands.find(([id]) => id === action.slice("command:".length));
        if (command) runCommand(command[0]);
      } else if (action.startsWith("session:"))
        revealTaskbarSession(action.slice("session:".length));
      else if (action.startsWith("workspace:"))
        switchToWorkspace(action.slice("workspace:".length));
      else if (action === "new-workspace") setEditing({ kind: "new", id: "", name: "" });
    },
    setError,
  );
  useEffect(() => {
    if (!inspectorCollapseHint) return;
    if (inspectorVisible) {
      setInspectorCollapseHint(false);
      return;
    }
    const timer = window.setTimeout(() => setInspectorCollapseHint(false), 3000);
    return () => window.clearTimeout(timer);
  }, [inspectorCollapseHint, inspectorVisible]);
  function toggleInspector() {
    if (activeSsh) {
      setTunnelsOpen(false);
      setSshFilesOpen((value) => !value);
      return;
    }
    if (inspectorVisible) {
      lastInspector.current = directoryOpen
        ? "directory"
        : githubOpen
          ? "github"
          : gitOpen
            ? "git"
            : "files";
      setFilesOpen(false);
      setGitOpen(false);
      setGithubOpen(false);
      setDirectoryOpen(false);
    } else {
      const panel =
        ["github", "git"].includes(lastInspector.current) && !selected
          ? "files"
          : lastInspector.current;
      setFilesOpen(panel === "files");
      setGitOpen(panel === "git");
      setGithubOpen(panel === "github");
      setDirectoryOpen(panel === "directory");
    }
  }
  function revealWithEditorGuard(reveal: () => void) {
    // Resolve the editor's save/discard/cancel choice before changing the visible workbench.
    // 先处理编辑器的保存／放弃／取消选择，再切换可见工作台。
    if (editor.document) void editor.hide(reveal);
    else reveal();
  }
  function showRun(
    language: RunLanguage,
    directory: string,
    taskId?: string,
    restart = false,
    workbenchRoot?: string | null,
  ) {
    lastRunLanguage.current.set(workbenchRoot ?? projectRunRootKey(directory), language);
    const key = runTabKey(language, directory);
    const restartRequest = restart ? Date.now() : undefined;
    setRunTabs((previous) =>
      previous.some((tab) => tab.key === key)
        ? previous.map((tab) =>
            tab.key === key
              ? {
                  ...tab,
                  open: true,
                  taskId: taskId ?? tab.taskId,
                  restartRequest: restartRequest ?? tab.restartRequest,
                }
              : tab,
          )
        : [...previous, { key, language, directory, open: true, taskId, restartRequest }],
    );
    setSuspendedUsage(usages?.id);
    setGitDockOpen(false);
    setPanePage("run");
    setActiveRun({ key, workbenchRoot });
  }
  async function openRun(
    language: RunLanguage,
    directory: string,
    project?: Project,
    worktree?: string,
    taskId?: string,
    restart = false,
  ) {
    const key = runTabKey(language, directory);
    const sameWorkspaceView =
      !documentMode &&
      !activeSsh &&
      !activeRedis &&
      !activeDatabase &&
      selectedRunDirectory !== null &&
      runTabKey(language, selectedRunDirectory) === key;
    const target = project
      ? { project, worktree: project.worktrees?.find((w) => w.id === worktree) }
      : currentWorkspace.current && findRunProject(currentWorkspace.current, directory);
    const reveal = () => {
      if (
        !sameWorkspaceView &&
        target &&
        !update((previous) =>
          selectProject(
            switchWorkspace(previous, target.project.workspaceId ?? "local"),
            target.project.id,
            target.worktree?.id,
          ),
        )
      )
        return;
      if (!sameWorkspaceView) {
        clearConnectionSelection();
        setGitDiffSource(null);
      }
      showRun(language, directory, taskId, restart);
    };
    if (!sameWorkspaceView && (editor.document || documentMode)) await editor.hide(reveal);
    else reveal();
  }
  async function onGitWorktreeCreated(root: string) {
    const owner =
      selected ??
      currentWorkspace.current?.projects.find(
        (project) =>
          project.directory === root || project.worktrees?.some((item) => item.path === root),
      );
    const workspaceId = workspace?.selectedWorkspace ?? "local";
    const discovered = await invoke<{ path: string; branch: string; missing: boolean }[]>(
      "project_worktrees",
      { directory: owner?.directory ?? root },
    );
    if (
      !update((previous) => {
        if (owner) return reconcileWorktrees(previous, owner.id, discovered);
        const existing = previous.projects.find(
          (project) =>
            project.directory === root && (project.workspaceId ?? "local") === workspaceId,
        );
        const id = existing?.id ?? crypto.randomUUID();
        const next = existing
          ? previous
          : {
              ...previous,
              projects: [
                ...previous.projects,
                {
                  id,
                  name: root.split(/[\\/]/).filter(Boolean).at(-1) ?? root,
                  directory: root,
                  workspaceId,
                  sessions: [],
                },
              ],
            };
        return reconcileWorktrees(next, id, discovered);
      })
    )
      throw new Error(tx("Worktree 已创建，但项目树保存失败。请刷新项目。"));
  }
  function closeGitDock() {
    if (shellElement.current?.querySelector(".git-history-dock")?.contains(document.activeElement))
      shellElement.current.querySelector<HTMLButtonElement>(".git-history-launcher")?.focus();
    setGitDockOpen(false);
  }
  function openGitComparison(request: GitComparison) {
    if (editor.transitioning || editor.pending || gitBusy) return;
    setGitPreview(false);
    if (request.mode === "compare") setRunDockExpanded(false);
    setPanePage("git");
    setGitComparison({ directory: fileDirectory, request });
    setGitDiffSource("comparison");
  }
  function openGitFile(path: string, line?: number) {
    setPanePage("files");
    setGitPreview(false);
    if (gitDockVisible) setRunDockExpanded(false);
    setGitDiffSource(null);
    void editor.open(fileDirectory, path, line);
  }
  function closeGitComparison() {
    setGitComparison(null);
    setGitDiffSource(null);
  }
  function refreshGitRepository() {
    setRepositoryRevisions((previous) =>
      new Map(previous).set(fileDirectory, (previous.get(fileDirectory) ?? 0) + 1),
    );
  }
  function reportGitBranchError(reason: string) {
    setError(`${displayLocalPath(fileDirectory)} · ${localizeMessage(reason)}`);
  }
  const beforeGitBranchMutation: GitMutationGuard = (action, checkout) => {
    if (!checkout) {
      void editor.closeDirectory(fileDirectory, action);
      return;
    }
    const run = async () => {
      await action();
      await editor.invalidateCleanFiles(
        (file) => !file.external && gitFilePath(checkout.root, file.directory, file.path) !== null,
      );
    };
    if (checkout.background) {
      // Release the editor transition after saving, while Git waits for the remote.
      // 保存后结束编辑器切换状态，等待远端响应时继续使用工作台。
      void editor.closeDirectory(fileDirectory, () => {
        void run().catch((reason) => reportGitBranchError(String(reason)));
      });
    } else void editor.guardMutation(run);
  };
  function openProjectRun(language: RunLanguage) {
    if (selectedRunDirectory) {
      void openRun(language, selectedRunDirectory);
    } else if (latestRunTasks[language]) {
      void selectDockRun(latestRunTasks[language]);
    } else if (activeRunTab) {
      showRun(language, activeRunTab.directory, undefined, false, workbenchRunRoot);
    }
  }
  function revealProjectRun(language: RunLanguage, task: JavaTask, restart = false) {
    const state = currentWorkspace.current;
    const target = state && findRunProject(state, runTaskDirectory(state, task));
    if (!target) {
      setError(tx("此运行项目已从工作区移除，请先重新添加项目。"));
      return;
    }
    void openRun(
      language,
      target.worktree?.path ?? target.project.directory,
      target.project,
      target.worktree?.id,
      task.spec.id,
      restart,
    );
  }
  async function selectDockRun(task: JavaTask, restart = false) {
    const language = taskLanguage(task);
    const state = currentWorkspace.current;
    const target = state && findRunProject(state, runTaskDirectory(state, task));
    const directory = target?.worktree?.path ?? target?.project.directory ?? task.task.root;
    const key = runTabKey(language, directory);
    const prepare =
      activeRun && (activeRun !== key || language === "frontend")
        ? runPreparers.current.get(activeRun)
        : undefined;
    if (prepare && !(await prepare())) {
      setError(tx("无法切换运行项目，请先完成当前操作或处理配置保存错误。"));
      return;
    }
    showRun(language, directory, task.spec.id, restart, workbenchRunRoot);
  }
  function stopProjectRun(task: JavaTask) {
    return invoke<void>("python_stop", {
      id: task.spec.id,
      generation: task.generation,
      force: true,
    }).catch((reason) => setError(String(reason)));
  }
  function clearConnectionSelection() {
    setForeignSsh(null);
    setSelectedSshId(null);
    setSelectedRedisId(null);
    setSelectedDatabaseId(null);
  }
  function selectSidebarView(view: SidebarView) {
    if (editor.transitioning || editor.pending) return;
    leaveTools();
    const select = () => {
      if (view !== "ssh" && (activeSshId || sidebarView === "ssh")) {
        const state = currentWorkspace.current;
        if (
          state &&
          !state.selectedProject &&
          (!state.selectedSession || selectedRoster(state)?.connection)
        ) {
          const previous = localSelections.current.get(state.selectedWorkspace);
          const project =
            state.projects.find(
              (item) =>
                item.id === previous?.selectedProject &&
                item.workspaceId === state.selectedWorkspace,
            ) ?? state.projects.find((item) => item.workspaceId === state.selectedWorkspace);
          const worktree = project?.worktrees?.find(
            (item) => item.id === previous?.selectedWorktree,
          );
          const localSession =
            previous?.selectedSession &&
            selectedRoster({ ...state, ...previous })?.sessions.find(
              (session) => session.id === previous.selectedSession && !session.ssh,
            );
          if (
            !update((current) =>
              localSession
                ? selectSession(current, localSession.id)
                : project
                  ? selectProject(current, project.id, worktree?.id)
                  : {
                      ...current,
                      selectedProject: null,
                      selectedSession: null,
                      selectedWorktree: null,
                    },
            )
          )
            return;
        }
        setForeignSsh(null);
        setSelectedSshId(null);
        setSshFilesOpen(false);
        setTunnelsOpen(false);
      }
      if (view !== "redis") setSelectedRedisId(null);
      if (view !== "database") setSelectedDatabaseId(null);
      setSidebarView(view);
    };
    if (
      view !== "ssh" &&
      activeSshId &&
      editor.document &&
      fileTarget(editor.document.directory).kind === "ssh"
    )
      revealWithEditorGuard(select);
    else select();
  }
  function focusWorkspaceContent() {
    leaveTools();
    clearConnectionSelection();
    if (editor.document) void editor.hide();
    else setFocusRequest((value) => value + 1);
  }
  function selectDatabaseConnection(connection: DatabaseConfig) {
    leaveTools();
    revealWithEditorGuard(() => {
      setForeignSsh(null);
      if (githubOpen) {
        setGithubOpen(false);
        setFilesOpen(true);
      }
      setSelectedRedisId(null);
      setSelectedSshId(null);
      setSelectedDatabaseId(connection.id);
      setSidebarView("database");
      setDatabaseViews((previous) =>
        previous.some((item) => item.id === connection.id) ? previous : [...previous, connection],
      );
    });
  }
  function selectRedisConnection(connection: RedisConfig) {
    leaveTools();
    const owner = currentWorkspace.current?.groups?.find((group) =>
      group.redisConnections?.some((item) => item.id === connection.id),
    );
    if (owner) connection = resolveRedisSsh(connection, owner.sshConnections ?? [], owner.id);
    revealWithEditorGuard(() => {
      setForeignSsh(null);
      setSelectedSshId(null);
      setSelectedDatabaseId(null);
      setSelectedRedisId(connection.id);
      setSidebarView("redis");
      setRedisViews((previous) =>
        previous.some((item) => item.id === connection.id) ? previous : [...previous, connection],
      );
    });
  }
  function selectSshConnection(connection: SshConnection) {
    leaveTools();
    revealWithEditorGuard(() => {
      const owner = connectionOwner(currentWorkspace.current, "sshConnections", connection.id);
      const current = owner?.sshConnections?.find((item) => item.id === connection.id);
      if (!owner || !current) return;
      const session =
        current.sessions.find((item) => item.id === lastSshSessions.current[current.id]) ??
        current.sessions[0];
      showSsh(current, owner.id, session?.id ?? null);
      setFocusRequest((value) => value + 1);
    });
  }
  const inspectorHint = !inspectorVisible && inspectorCollapseHint ? lastInspector.current : null;
  const inspectorActions = (
    <div className="inspector-switcher" role="group" aria-label={tx("工具面板")}>
      <button
        className="toolbar-icon-button"
        data-caption={tx("文件")}
        aria-label={tx("文件")}
        aria-pressed={activeSsh ? sshFilesOpen : !toolPage && filesOpen}
        data-collapse-hint={inspectorHint === "files" || undefined}
        disabled={!runtime || (!fileDirectory && !activeSsh)}
        onClick={() => {
          if (toolPage) setToolPage(null);
          if (activeSsh) return toggleInspector();
          if (!toolPage && filesOpen && inspectorVisible) return toggleInspector();
          setPanePage("files");
          setGithubOpen(false);
          setDirectoryOpen(false);
          setGitOpen(false);
          setFilesOpen(true);
        }}
        title={tx("文件")}
      >
        <ToolbarIcon name="files" />
      </button>
      {showProjectTools && (
        <>
          <button
            type="button"
            className="toolbar-icon-button"
            title={tx("项目搜索")}
            aria-label={tx("项目搜索")}
            data-caption={tx("搜索")}
            disabled={!commandAvailable("search")}
            onClick={() => {
              leaveTools();
              runCommand("search");
            }}
          >
            <ToolbarIcon name="search" />
          </button>
          <button
            className="toolbar-icon-button"
            data-caption="Git"
            aria-label="Git"
            aria-pressed={!toolPage && gitOpen}
            data-collapse-hint={inspectorHint === "git" || undefined}
            disabled={!!activeSsh || (!selected && !roster)}
            onClick={() => {
              if (toolPage) setToolPage(null);
              if (!toolPage && gitOpen && inspectorVisible) return toggleInspector();
              setPanePage("git");
              setGithubOpen(false);
              setDirectoryOpen(false);
              setFilesOpen(false);
              setGitOpen(true);
            }}
            title="Git"
          >
            <ToolbarIcon name="commit" />
          </button>
          <button
            type="button"
            className="toolbar-icon-button"
            title={tx("Git 分支")}
            aria-label={tx("Git 分支")}
            data-caption={tx("分支")}
            disabled={!selectedRunDirectory}
            onClick={() => {
              leaveTools();
              if (gitDockVisible && !toolPage) setGitDockOpen(false);
              else
                void openDeveloper("branches").catch((reason) => setError(localizeMessage(reason)));
            }}
          >
            <WorkbenchIcon name="branches" />
          </button>
          <button
            className="toolbar-icon-button"
            data-caption={tx("托管")}
            aria-label="GitHub"
            disabled={!selected}
            aria-pressed={!toolPage && githubOpen}
            data-collapse-hint={inspectorHint === "github" || undefined}
            onClick={() => {
              if (toolPage) setToolPage(null);
              if (!toolPage && githubOpen && inspectorVisible) return toggleInspector();
              setPanePage("hosting");
              setFilesOpen(false);
              setGitOpen(false);
              setDirectoryOpen(false);
              setGithubOpen(true);
            }}
            title="GitHub"
          >
            <ToolbarIcon name="github" />
          </button>
          <button
            className="toolbar-icon-button"
            data-caption={tx("目录")}
            aria-label={tx("工作目录")}
            title={tx("工作目录")}
            aria-pressed={!toolPage && directoryOpen}
            data-collapse-hint={inspectorHint === "directory" || undefined}
            disabled={!!activeSsh || !runtime || !fileDirectory}
            onClick={() => {
              if (toolPage) setToolPage(null);
              if (!toolPage && directoryOpen && inspectorVisible) return toggleInspector();
              setFilesOpen(false);
              setGitOpen(false);
              setGithubOpen(false);
              setDirectoryOpen(true);
            }}
          >
            <ToolbarIcon name="circleAlert" />
          </button>
          <button
            type="button"
            className="toolbar-icon-button api-launcher"
            title={tx("API 调试")}
            data-caption="API"
            aria-label={tx("API 调试")}
            aria-pressed={toolPage === "api"}
            onClick={() => setToolPage(toolPage === "api" ? null : "api")}
          >
            <ToolbarIcon name="api" />
          </button>
        </>
      )}
      <RailHandoff />
    </div>
  );
  const showTerminalBackground =
    !documentMode &&
    !activeRedis &&
    !activeDatabase &&
    !!activeSessionId &&
    !editor.document &&
    !gitDiffActive;
  const workspaceError = error || sessionSyncError;
  const windowsTitlebar = runtime
    ? runtime.platform === "windows"
    : isDesktop() && navigator.userAgent.includes("Windows");
  const searchShortcut = shortcutLabel(
    binding(settings, "search", runtime?.platform === "macos"),
    runtime?.platform === "macos",
  );
  const {
    sidebarWidth,
    sidebarHeaderWidth,
    inspectorWidth,
    resizingSidebar,
    resizingInspector,
    sidebarResizeHandle,
    resizeHandle,
    resizeGuide,
  } = usePanelResize({
    defaultRatio: settings.interfaceTheme === "workbench" ? 0.236 : undefined,
    shellElement,
    toolbarElement,
    gitOpen,
    sidebarVisible,
    setSidebarVisible,
    inspectorVisible,
    showToolRail,
    onCollapseInspector: () => {
      if (!inspectorVisible) return;
      toggleInspector();
      setInspectorCollapseHint(true);
    },
  });
  const workspaceId = workspace?.selectedWorkspace ?? "local";
  const group = workspace?.groups?.find((item) => item.id === workspaceId);
  const lastLocal = localSelections.current.get(workspace?.selectedWorkspace);
  const benchProject =
    selected ??
    (activeSsh
      ? workspace?.projects.find(
          (item) =>
            item.id === lastLocal?.selectedProject && (item.workspaceId ?? "local") === workspaceId,
        )
      : undefined);
  const benchTree = selected
    ? selectedWorktree
    : benchProject?.worktrees?.find((tree) => tree.id === lastLocal?.selectedWorktree);
  const benchDirectory = availableProjectDirectory(benchProject, benchTree) ?? "";
  const canChat =
    !!selected &&
    !!benchDirectory &&
    !activeDatabase &&
    !activeRedis &&
    !activeSsh &&
    !documentMode;
  const chatOpen = toolPage === "sessions" && canChat;
  function currentPage(): DevPage {
    if (agentOpen) return "agents";
    if (settingsOpen) return settingsFromWorkspace ? "workspace" : "settings";
    if (benchConflict) return "conflicts";
    if (projectSearch) return "search";
    if (toolPage && (toolPage !== "sessions" || chatOpen)) return toolPage;
    if (agentConfig.active) return "config";
    if (notes.active) return "notes";
    if (activeDatabase || sidebarView === "database") return "database";
    if (activeRedis || sidebarView === "redis") return "redis";
    if (activeSsh || sidebarView === "ssh") return "ssh";
    // A side panel and a terminal can stay visible together. Use the active pane for paging and handoff.
    // 侧栏和终端可同时显示。翻页与派任务应跟随当前操作的区域。
    if (panePage === "branches" && gitDockVisible) return "branches";
    if (panePage === "run" && activeRunTab) return "run";
    if (panePage === "git" && (gitOpen || gitDiffActive)) return "git";
    if (panePage === "hosting" && githubOpen) return "hosting";
    if (panePage === "files" && (filesOpen || (editor.document && !gitDiffActive))) return "files";
    if (gitDiffActive) return "git";
    if (editor.document) return "files";
    if ((panePage === "sessions" || panePage === "terminal") && activeSession)
      return activeSession.agent ? "sessions" : "terminal";
    if (gitDockVisible) return "branches";
    if (activeRunTab) return "run";
    if (gitOpen) return "git";
    if (githubOpen) return "hosting";
    return activeSession?.agent ? "sessions" : "terminal";
  }
  const benchPage = currentPage();
  function followPane(target: EventTarget) {
    if (!(target instanceof window.Element) || target.closest('[role="separator"],dialog')) return;
    if (
      chatOpen &&
      target.closest(".github-panel,.git-panel,.file-panel,.git-history-dock,.java-build-panel")
    )
      leaveTools();
    if (target.closest(".github-panel")) setPanePage("hosting");
    else if (target.closest(".git-panel,.git-main-diff")) setPanePage("git");
    else if (target.closest(".file-panel,.file-editor")) setPanePage("files");
    else if (target.closest(".git-history-dock")) setPanePage("branches");
    else if (target.closest(".java-build-panel")) setPanePage("run");
    else if (target.closest(".local-session"))
      setPanePage(activeSession?.agent ? "sessions" : "terminal");
  }
  const benchLabel =
    benchPage === "files"
      ? editor.document?.path.split(/[\\/]/).at(-1)
      : benchPage === "git"
        ? (gitDiffActive && activeGitComparison
            ? gitComparisonFile || activeGitComparison.title
            : gitDiffPath
          )
            ?.split(/[\\/]/)
            .at(-1)
        : chatOpen
          ? tx("Agent 对话")
          : benchPage === "sessions" || benchPage === "terminal"
            ? activeSession?.name
            : categoryTitle;
  async function leaveDocuments() {
    if (agentConfig.active) await agentConfig.setVisible(false);
    return !notes.active || (await notes.setVisible(false));
  }
  function leaveTools() {
    if (toolPage) setToolPage(null);
  }
  async function openDeveloper(page: DevPage) {
    if (page === "settings") {
      setSettingsFromWorkspace(false);
      setSettingsOpen(true);
      return;
    }
    if (page === "agents") {
      setAgentOpen(true);
      return;
    }
    if (page === "workspace") {
      setToolPage("workspace");
      return;
    }
    if (page === "api" || page === "services" || page === "logs") {
      if (!(await leaveDocuments())) return;
      selectSidebarView("projects");
      setToolPage(page);
      return;
    }
    leaveTools();
    if (page === "notes" || page === "config") {
      if (!(await notes.setVisible(page === "notes"))) return;
      await agentConfig.setVisible(page === "config");
      setStructureOpen(false);
      setSidebarVisible(true);
      return;
    }
    if (!(await leaveDocuments())) return;
    if (page === "ssh" || page === "database" || page === "redis") {
      setSidebarVisible(true);
      setStructureOpen(false);
      selectSidebarView(page);
      if (page === "database" && !group?.databaseConnections?.length)
        setDatabaseDialog({ workspaceId });
      if (page === "redis" && !group?.redisConnections?.length) setRedisDialog({ workspaceId });
      if (page === "ssh" && !group?.sshConnections?.length) setSshDialog({ workspaceId });
      return;
    }
    selectSidebarView("projects");
    if (page === "sessions" && benchDirectory) {
      setToolPage("sessions");
      return;
    }
    if (page === "terminal" || page === "sessions") {
      setPanePage(page);
      setGitDiffSource(null);
      setGitExpanded(false);
      const wantsAgent = page === "sessions";
      const state = currentWorkspace.current;
      const sessions =
        benchProject?.sessions ??
        (state &&
          sessionRosters(state).find(
            (item) =>
              item.workspaceId === workspaceId &&
              item.kind === (wantsAgent ? "chats" : "terminals"),
          )?.sessions) ??
        [];
      const suitable = (session: SessionConfig) =>
        !session.ssh &&
        !!session.agent === wantsAgent &&
        (session.worktreeId ?? null) === (benchTree?.id ?? null);
      const existing =
        sessions.find((session) => session.id === state?.selectedSession && suitable(session)) ??
        sessions.find(suitable);
      if (existing) revealTaskbarSession(existing.id);
      else if (wantsAgent && !chatAgent) setAgentOpen(true);
      else if (benchProject)
        addSession(undefined, {
          project: benchProject.id,
          worktree: benchTree?.id,
          agent: wantsAgent ? chatAgent : undefined,
        });
      else if (wantsAgent) addLoose("chats", chatAgent);
      else addLoose("terminals");
      return;
    }
    if (!benchDirectory || !benchProject) {
      openProjectDialog();
      return;
    }
    if (page !== "search" && page !== "conflicts") setPanePage(page);
    if (page === "branches") {
      setSuspendedUsage(usages?.id);
      setActiveRun(null);
      setRunDockExpanded(false);
      setGitDockOpen(true);
      return;
    }
    if (page === "run") {
      openProjectRun(entryLanguage ?? "java");
      return;
    }
    if (page === "search") {
      setSearchScope({
        directory: benchDirectory,
        project: benchProject.id,
        label: benchProject.name,
      });
      return;
    }
    setDirectoryOpen(false);
    setFilesOpen(page === "files");
    setGithubOpen(page === "hosting");
    setGitOpen(page === "git" || page === "conflicts");
    if (page === "conflicts") setBenchConflict(benchDirectory);
  }
  function benchAttachment(): Attachment | null {
    if (benchPage === "files") {
      const file = editor.flushEdits().document;
      if (file && !file.external && file.directory === benchDirectory)
        return {
          page: "files",
          title: file.path,
          path: file.path,
          text: file.kind === "text" && !sensitivePath(file.path) ? file.text.slice(0, 32000) : "",
        };
    }
    return null;
  }
  const host: Host = {
    openRelated: (target) => {
      const scope = workspace?.selectedWorkspace ?? "local";
      if ("url" in target) {
        setApiRequest({ url: target.url });
        setToolPage("api");
      } else {
        setLogRequest({ scope, trace: target.trace });
        setToolPage("logs");
      }
    },
    sessionNotices,
    reviewMessage: settings.agentReminders.review,
    gitRevision: repositoryRevision,
    focusSession: (id) => {
      setSessionNotices((old) => old.filter((n) => n.session !== id));
      if (
        !currentWorkspace.current ||
        !sessionEntries(currentWorkspace.current).some((value) => value.session.id === id)
      )
        return;
      setAiActive(false);
      leaveTools();
      void leaveDocuments()
        .then((ok) => {
          if (ok) revealTaskbarSession(id);
        })
        .catch((reason) => setError(localizeMessage(reason)));
    },
    active: aiActive,
    setActive: setAiActive,
    current: benchPage,
    label: benchLabel ?? "",
    mac: macos,
    windows: windowsTitlebar,
    platform: [runtime?.platform, runtime?.architecture].filter(Boolean).join(" · ") || "—",
    project: benchProject?.name ?? "",
    version: runtime?.version ?? "",
    workspace: group?.name ?? "",
    directory: benchDirectory,
    branch:
      knownBranch?.directory === benchDirectory ? knownBranch.current : (benchTree?.branch ?? ""),
    projects: workspace?.projects ?? [],
    selectProject: (id, tree) => {
      leaveTools();
      void leaveDocuments()
        .then((ok) => {
          if (ok) selectSidebarProject(id, tree);
        })
        .catch((reason) => setError(localizeMessage(reason)));
    },
    agents: enabledAgents.map((id) => ({
      id,
      name: runtime?.agent_definitions?.find((a) => a.id === id)?.name ?? agentNames[id] ?? id,
    })),
    agent: chatAgent ?? "",
    selectAgent: (id) => {
      if (!enabledAgents.includes(id)) return;
      setAiActive(false);
      leaveTools();
      void leaveDocuments()
        .then((ok) => {
          if (!ok) return;
          if (benchProject)
            addSession(undefined, { project: benchProject.id, worktree: benchTree?.id, agent: id });
          else addLoose("chats", id);
        })
        .catch((reason) => setError(localizeMessage(reason)));
    },
    addProject: () => {
      setAiActive(false);
      openProjectDialog();
    },
    onCommand: () => {
      setAiActive(false);
      setPaletteOpen(true);
    },
    open: (page) => {
      setAiActive(false);
      void openDeveloper(page).catch((reason) => setError(localizeMessage(reason)));
    },
    openFile: (path, line) => {
      setAiActive(false);
      leaveTools();
      void leaveDocuments()
        .then((ok) => {
          if (!ok) return;
          selectSidebarView("projects");
          setPanePage("files");
          setGitDiffSource(null);
          return editor.open(benchDirectory, path, line);
        })
        .catch((reason) => setError(localizeMessage(reason)));
    },
    changed: () => {
      refreshGitRepository();
      if (benchDirectory)
        void onGitWorktreeCreated(benchDirectory).catch((reason) =>
          setError(localizeMessage(reason)),
        );
    },
    goToTree: async (path) => {
      if (!benchProject) return;
      await onGitWorktreeCreated(benchProject.directory);
      const tree = currentWorkspace.current?.projects
        .find((p) => p.id === benchProject.id)
        ?.worktrees?.find((w) => w.path === path);
      if (!tree) throw Error(tx("任务工作目录已失效，无法执行此操作。"));
      setAiActive(false);
      leaveTools();
      if (!(await leaveDocuments())) return;
      selectSidebarProject(benchProject.id, tree.id);
      setGitOpen(true);
      setDirectoryOpen(false);
      setFilesOpen(false);
      setGithubOpen(false);
    },
    protect: (action) => {
      const run = async () => {
        const after = await action();
        await editor.invalidateCleanFiles(
          (file) => !file.external && file.directory === benchDirectory,
        );
        refreshGitRepository();
        if (after) requestAnimationFrame(() => after());
      };
      if (
        editor
          .flushEdits()
          .documents.some(
            (file) => !file.external && file.directory === benchDirectory && isDirty(file),
          )
      )
        setAiActive(false);
      void editor.guardMutation(run);
    },
    customKey: (event) => !!shortcutCommand(settings, event, macos),
    attachment: benchAttachment,
    busy: editor.transitioning || !!editor.pending || gitBusy || !!menu || !runtime,
    running: runTasks.tasks.filter((task) => task.running).length,
    branchPicker: showProjectTools && runtime && fileDirectory && (
      <BranchSelector
        onCurrent={observeBranch}
        previewOpen={gitPreview}
        onPreview={() => {
          setAiActive(false);
          leaveTools();
          setGitPreview((value) => !value);
        }}
        key={fileDirectory}
        directory={fileDirectory}
        disabled={editor.transitioning || editor.pending || gitBusy}
        refreshRevision={repositoryRevision}
        onBusyChange={setGitBusy}
        beforeSwitch={(action) => {
          setAiActive(false);
          leaveTools();
          beforeGitBranchMutation(action, {
            root: gitCheckoutRoot ?? fileDirectory,
            background: true,
          });
        }}
        onChanged={refreshGitRepository}
        onError={reportGitBranchError}
      />
    ),
    controls: windowsTitlebar ? <WindowsWindowControls onError={setError} /> : null,
  };
  const development = (
    <div
      ref={shellElement}
      onPointerDownCapture={(event) => followPane(event.target)}
      style={
        {
          gridTemplateColumns: workspaceColumns(
            agentConfig.active ? workspaceBarSize : sidebarWidth,
            inspectorVisible ? inspectorWidth : null,
            showToolRail,
          ),
          "--sidebar-header-width": `${sidebarHeaderWidth}px`,
          "--workspace-bar-size": `${workspaceBarSize}px`,
        } as CSSProperties
      }
      data-tool-rail={showToolRail || undefined}
      data-run-dock-open={dockVisible || undefined}
      data-run-dock-expanded={dockExpanded || undefined}
      data-run-dock-collapsed={usageDockCollapsed || undefined}
      data-sidebar-style={settings.sidebarStyle}
      data-sidebar-collapsed={!sidebarListVisible || undefined}
      data-resizing-inspector={resizingInspector || undefined}
      data-resizing-sidebar={resizingSidebar || undefined}
      data-expanded-inspector={(inspectorVisible && gitWorkingDiffActive) || undefined}
      className={`app-shell${runtime?.platform === "macos" ? " platform-macos" : ""}${inspectorVisible ? " with-inspector" : ""}${inspectorVisible && (activeSsh ? sshFilesOpen : filesOpen || directoryOpen) ? " with-files" : ""}`}
    >
      {resizeGuide}
      <BreakReminder />
      {agentConfig.exitPrompt && (
        <Suspense>
          <AgentConfigExit config={agentConfig} />
        </Suspense>
      )}
      <Sidebar
        view={sidebarView}
        onViewChange={selectSidebarView}
        codeStructure={{
          active: structureOpen && !documentMode,
          disabled: documentMode || editor.transitioning || !!editor.pending,
          onOpen: () => {
            leaveTools();
            setStructureOpen(true);
            setSidebarVisible(true);
          },
          onClose: () => setStructureOpen(false),
          content: (
            <CodeStructure
              file={gitDiffActive ? null : editor.document}
              caret={
                structureCaret?.documentId === editor.document?.id
                  ? structureCaret?.offset
                  : undefined
              }
              blocked={editor.transitioning || !!editor.pending}
              onJump={editor.revealRange}
              onClose={() => {
                setStructureOpen(false);
                shellElement.current
                  ?.querySelector<HTMLButtonElement>(".code-structure-launcher")
                  ?.focus();
              }}
            />
          ),
        }}
        headerHost={sidebarHeaderHost}
        notes={notes}
        agentConfig={agentConfig}
        resizeHandle={agentConfig.active ? undefined : sidebarResizeHandle}
        closeSession={(id) =>
          setCloseRequest((previous) => ({ id, sequence: (previous?.sequence ?? 0) + 1 }))
        }
        visible={sidebarListVisible}
        toggleVisibility={() => {
          setMenu(null);
          setSidebarVisible(!sidebarListVisible);
        }}
        workspace={workspace}
        runtime={runtime}
        projectRuns={runTasks.status}
        repositoryRevision={repositoryRevision}
        runTasks={runTasks.tasks}
        activeRunTask={activeRunTab?.taskId}
        onOpenRun={(task) => revealProjectRun(taskLanguage(task), task)}
        onRestartRun={(task) => revealProjectRun(taskLanguage(task), task, true)}
        onStopRun={stopProjectRun}
        update={update}
        focus={focusWorkspaceContent}
        menu={setMenu}
        addDatabase={() =>
          setDatabaseDialog({ workspaceId: workspace?.selectedWorkspace ?? "local" })
        }
        editDatabase={(connection) => {
          const owner = connectionOwner(workspace, "databaseConnections", connection.id);
          if (owner) setDatabaseDialog({ workspaceId: owner.id, connection });
        }}
        databaseStatuses={databaseStatuses}
        selectedDatabaseId={activeDatabaseConfig?.id ?? null}
        selectDatabase={selectDatabaseConnection}
        removeDatabase={(connection) => {
          const remove = async () => {
            const owner = currentWorkspace.current?.groups?.find((group) =>
              group.databaseConnections?.some((item) => item.id === connection.id),
            );
            if (!owner) return;
            const saved = update((previous) => ({
              ...previous,
              groups: previous.groups?.map((group) => ({
                ...group,
                databaseConnections: group.databaseConnections?.filter(
                  (item) => item.id !== connection.id,
                ),
              })),
            }));
            if (!saved) return;
            try {
              if (connection.credential_id)
                await invoke("database_credential", {
                  config: connection,
                  password: null,
                  remove: true,
                });
            } catch (reason) {
              update((previous) => ({
                ...previous,
                groups: previous.groups?.map((group) =>
                  group.id === owner.id
                    ? {
                        ...group,
                        databaseConnections: [...(group.databaseConnections ?? []), connection],
                      }
                    : group,
                ),
              }));
              throw reason;
            }
            setDatabaseViews((previous) => previous.filter((item) => item.id !== connection.id));
            if (selectedDatabaseId === connection.id) setSelectedDatabaseId(null);
            setDatabasePasswords((previous) => {
              const next = { ...previous };
              delete next[connection.id];
              return next;
            });
          };
          void remove().catch((reason) => setError(databaseError(reason)));
        }}
        addRedis={() => setRedisDialog({ workspaceId: workspace?.selectedWorkspace ?? "local" })}
        editRedis={(connection) => {
          const owner = connectionOwner(workspace, "redisConnections", connection.id);
          if (owner) setRedisDialog({ workspaceId: owner.id, connection });
        }}
        redisStatuses={redisStatuses}
        selectedRedisId={activeRedis?.id ?? null}
        selectRedis={selectRedisConnection}
        removeRedis={(connection) => {
          const remove = async () => {
            const owner = currentWorkspace.current?.groups?.find((group) =>
              group.redisConnections?.some((item) => item.id === connection.id),
            );
            if (!owner) return;
            const removed = update((previous) => ({
              ...previous,
              groups: previous.groups?.map((group) => ({
                ...group,
                redisConnections: group.redisConnections?.filter(
                  (item) => item.id !== connection.id,
                ),
              })),
            }));
            if (!removed) return;
            try {
              if (connection.credential_id)
                await invoke("redis_credential", {
                  config: connection,
                  password: null,
                  remove: true,
                });
            } catch (error) {
              update((previous) => ({
                ...previous,
                groups: previous.groups?.map((group) =>
                  group.id === owner.id
                    ? {
                        ...group,
                        redisConnections: [...(group.redisConnections ?? []), connection],
                      }
                    : group,
                ),
              }));
              throw error;
            }
            setRedisViews((previous) => previous.filter((item) => item.id !== connection.id));
            if (selectedRedisId === connection.id) setSelectedRedisId(null);
          };
          void remove().catch((error) => setError(redisError(error)));
        }}
        addSsh={() => setSshDialog({ workspaceId: workspace?.selectedWorkspace ?? "local" })}
        quickSsh={() => revealWithEditorGuard(() => setQuickSshOpen(true))}
        editSsh={(connection) => {
          const owner = connectionOwner(workspace, "sshConnections", connection.id);
          if (owner) setSshDialog({ workspaceId: owner.id, connection });
        }}
        selectSsh={selectSshConnection}
        newSshTerminal={newSshTerminal}
        canEditSsh={canEditSsh}
        canRemoveSsh={(connection) =>
          !sshInUse(connection) &&
          !workspace?.groups?.some((group) =>
            group.databaseConnections?.some(
              (item) => item.ssh_target?.connection_id === connection.id,
            ),
          ) &&
          !workspace?.groups?.some((group) =>
            group.redisConnections?.some(
              (redis) => redis.ssh_target?.connection_id === connection.id,
            ),
          )
        }
        removeSsh={(connection) => {
          void invoke("ssh_files_disconnect", { connectionId: connection.id })
            .then(() => {
              const removed = update((previous) => ({
                ...previous,
                groups: previous.groups?.map((group) => ({
                  ...group,
                  sshConnections: group.sshConnections?.filter((item) => item.id !== connection.id),
                })),
              }));
              if (!removed) return;
              if (connection.credential_id)
                void invoke("ssh_forget_auth", {
                  reference: connection.credential_id,
                  remember: connection.remember_password ?? false,
                }).catch((error) => setError(sshError(error)));
              if (selectedSshId === connection.id) setSelectedSshId(null);
            })
            .catch((error) => setError(sshError(error)));
        }}
        addProject={openProjectDialog}
        addProjects={() => showProjects(true)}
        newWorkspace={() => setEditing({ kind: "new", id: "", name: "" })}
        addDirectoryWorkspace={() => void chooseDirectoryWorkspace()}
        manageWorkspaces={() => {
          setSettingsFromWorkspace(true);
          setSettingsOpen(true);
        }}
        refreshDirectoryWorkspace={(id) => void directoryWorkspaces.refresh(id)}
        revealDirectoryRoot={revealDirectoryRoot}
        directoryStatuses={directoryWorkspaces.statuses}
        renameWorkspace={() =>
          setEditing({
            kind: "workspace",
            id: workspace?.selectedWorkspace ?? "",
            name:
              workspace?.groups?.find((group) => group.id === workspace.selectedWorkspace)?.name ??
              "",
          })
        }
        workbenchActions={<TaskSummary />}
        runActions={
          showProjectTools &&
          runtime && (
            <>
              {selected && fileDirectory && (
                <button
                  type="button"
                  className="toolbar-icon-button git-history-launcher"
                  title={tx("Git 历史")}
                  aria-label={tx("Git 历史")}
                  aria-controls="workspace-run-dock"
                  aria-pressed={gitDockVisible}
                  onClick={() => {
                    if (gitDockVisible) closeGitDock();
                    else {
                      setSuspendedUsage(usages?.id);
                      setActiveRun(null);
                      setRunDockExpanded(false);
                      setGitDockOpen(true);
                    }
                  }}
                >
                  <ToolbarIcon name="git" />
                </button>
              )}
              {usages && !usageDockVisible && (
                <button
                  type="button"
                  className="toolbar-icon-button usage-dock-launcher"
                  title={tx("显示用法结果")}
                  aria-label={tx("显示用法结果")}
                  aria-controls="workspace-run-dock"
                  onClick={() => {
                    setSuspendedUsage(undefined);
                    setCollapsedUsage(undefined);
                  }}
                >
                  <ToolbarIcon name="outline" />
                </button>
              )}
              <ProjectRunButton
                title={tx("运行")}
                runTasks={runTasks}
                disabled={!entryLanguage}
                disabledReason={tx("没有可用的运行类型")}
                running={runLanguages.some((language) => !!latestRunTasks[language])}
                pressed={!usageDockVisible && !!activeRunTab}
                onClick={() => {
                  if (activeRunTab && !usageDockVisible) void closeRun(activeRunTab.key);
                  else if (entryLanguage) openProjectRun(entryLanguage);
                }}
                onSelect={(task) => revealProjectRun(taskLanguage(task), task)}
              />
            </>
          )
        }
        agentStates={agentStates}
        detectedAgents={detectedAgents}
        unreadCompletedSessions={unreadCompletedSessions}
        onSessionViewed={acknowledgeCompletedSession}
        activityDisabled={editor.transitioning || editor.pending}
        onSelectProject={selectSidebarProject}
        onSwitchWorkspace={switchToWorkspace}
        activeSessionId={activeSessionId}
        onActivitySession={(id) => {
          if (!editor.transitioning && !editor.pending) revealTaskbarSession(id);
        }}
        addLoose={addLoose}
        newSessionShell={
          runtime?.platform === "windows" ? { value: shell, select: setShell } : undefined
        }
        addSession={(project, worktree, agent) =>
          addSession(undefined, { project, worktree, agent })
        }
      />
      {databaseDialog && (
        <DatabaseConnectionDialog
          report={setError}
          connection={databaseDialog.connection}
          workspaceId={databaseDialog.workspaceId}
          ssh={
            workspace?.groups?.find((group) => group.id === databaseDialog.workspaceId)
              ?.sshConnections ?? []
          }
          close={() => setDatabaseDialog(null)}
          save={(connection, password) => {
            const owner = currentWorkspace.current?.groups?.find(
              (group) => group.id === databaseDialog.workspaceId,
            );
            if (
              !owner ||
              (databaseDialog.connection &&
                !owner.databaseConnections?.some((item) => item.id === connection.id))
            )
              return false;
            const saved = update((previous) => ({
              ...previous,
              groups: previous.groups?.map((group) =>
                group.id !== databaseDialog.workspaceId
                  ? group
                  : {
                      ...group,
                      databaseConnections: group.databaseConnections?.some(
                        (item) => item.id === connection.id,
                      )
                        ? group.databaseConnections.map((item) =>
                            item.id === connection.id ? connection : item,
                          )
                        : [...(group.databaseConnections ?? []), connection],
                    },
              ),
            }));
            if (saved) {
              setDatabaseViews((previous) =>
                previous.map((item) => (item.id === connection.id ? connection : item)),
              );
              setDatabasePasswords((previous) => ({ ...previous, [connection.id]: password }));
            }
            return saved;
          }}
        />
      )}
      <dialog
        ref={databaseExitDialog}
        className="database-confirm-dialog"
        onCancel={(event) => {
          event.preventDefault();
          setDatabaseExit(false);
        }}
      >
        <p>
          {tx(
            "数据库仍有操作、事务或未保存修改。请等待操作完成，提交或回滚事务，并保存或放弃修改后退出。",
          )}
        </p>
        <button onClick={() => setDatabaseExit(false)}>{tx("返回工作台")}</button>
        <button
          onClick={() => {
            void invoke("database_exit").catch((reason) => setError(databaseError(reason)));
          }}
        >
          {tx("放弃未保存修改并退出")}
        </button>
      </dialog>
      {redisDialog && (
        <RedisConnectionDialog
          workspaceId={redisDialog.workspaceId}
          connection={redisDialog.connection}
          ssh={
            workspace?.groups?.find((group) => group.id === redisDialog.workspaceId)
              ?.sshConnections ?? []
          }
          close={() => setRedisDialog(null)}
          save={(connection, password) => {
            const owner = currentWorkspace.current?.groups?.find(
              (group) => group.id === redisDialog.workspaceId,
            );
            if (
              !owner ||
              (redisDialog.connection &&
                !owner.redisConnections?.some((item) => item.id === connection.id))
            )
              return false;
            const saved = update((previous) => ({
              ...previous,
              groups: previous.groups?.map((group) =>
                group.id === redisDialog.workspaceId
                  ? {
                      ...group,
                      redisConnections: group.redisConnections?.some(
                        (item) => item.id === connection.id,
                      )
                        ? group.redisConnections.map((item) =>
                            item.id === connection.id ? connection : item,
                          )
                        : [...(group.redisConnections ?? []), connection],
                    }
                  : group,
              ),
            }));
            if (saved) {
              setRedisViews((previous) =>
                previous.map((item) => (item.id === connection.id ? connection : item)),
              );
              setRedisPasswords((previous) => ({ ...previous, [connection.id]: password }));
            }
            return saved;
          }}
        />
      )}
      {quickSshOpen && (
        <SshQuickConnect
          close={() => setQuickSshOpen(false)}
          connect={(connection) => {
            const current = currentWorkspace.current;
            const group = current?.groups?.find((item) => item.id === current.selectedWorkspace);
            if (!group || !runtime) return false;
            const id = crypto.randomUUID();
            const value = {
              ...connection,
              sessions: [
                {
                  id,
                  name: connection.name,
                  shell: "default" as const,
                  directory: runtime.home,
                  ssh: sshTarget(connection, group.id),
                },
              ],
            };
            const saved = update((previous) =>
              selectSession(
                {
                  ...previous,
                  groups: previous.groups?.map((item) =>
                    item.id === group.id
                      ? { ...item, sshConnections: [...(item.sshConnections ?? []), value] }
                      : item,
                  ),
                },
                id,
              ),
            );
            if (saved) {
              setSshLaunches((previous) => new Set(previous).add(id));
              showSsh(value, group.id, id);
              setSshFilesOpen(false);
              setTunnelsOpen(false);
            }
            return saved;
          }}
        />
      )}
      {sshDialog && (
        <SshConnectionDialog
          workspaceId={sshDialog.workspaceId}
          connection={sshDialog.connection}
          close={() => setSshDialog(null)}
          connect={newSshTerminal}
          save={(connection) => {
            const owner = currentWorkspace.current?.groups?.find(
              (group) => group.id === sshDialog.workspaceId,
            );
            if (
              !owner ||
              (sshDialog.connection &&
                !owner.sshConnections?.some((item) => item.id === connection.id))
            )
              return false;
            const updateRedis = (value: RedisConfig): RedisConfig =>
              value.ssh_target?.connection_id === connection.id
                ? {
                    ...value,
                    ssh_host: connection.host,
                    ssh_target: sshTarget(connection, value.ssh_target.workspace_id),
                  }
                : value;
            const saved = update((previous) => ({
              ...previous,
              groups: previous.groups?.map((group) => ({
                ...group,
                redisConnections: group.redisConnections?.map(updateRedis),
                ...(group.id === sshDialog.workspaceId
                  ? {
                      sshConnections: group.sshConnections?.some(
                        (item) => item.id === connection.id,
                      )
                        ? group.sshConnections.map((item) =>
                            item.id === connection.id
                              ? {
                                  ...connection,
                                  sessions: item.sessions,
                                  splitGroups: item.splitGroups,
                                }
                              : item,
                          )
                        : [...(group.sshConnections ?? []), connection],
                    }
                  : {}),
              })),
            }));
            if (saved) {
              setRedisViews((previous) => previous.map(updateRedis));
              showSsh(connection, owner.id, null);
              setSshFilesOpen(false);
            }
            return saved;
          }}
        />
      )}
      {runtime && <RemoteTransferShelf />}
      <header
        ref={toolbarElement}
        className={notes.active && !agentConfig.active ? "toolbar notes-toolbar-header" : "toolbar"}
        data-file-drop-target={localDropDirectory ? "open" : undefined}
        data-tauri-drag-region
      >
        <div
          className="workspace-sidebar-toolbar"
          ref={setSidebarHeaderHost}
          data-tauri-drag-region
        />
        <div className="workspace-toolbar-content" data-tauri-drag-region>
          <div className="workspace-heading" data-tauri-drag-region>
            <h1
              title={
                showProjectTools && projectTitlePath
                  ? displayLocalPath(projectTitlePath)
                  : undefined
              }
              onContextMenu={
                showProjectTools && projectTitlePath
                  ? (event) => {
                      event.preventDefault();
                      void navigator.clipboard
                        .writeText(clipboardPath(projectTitlePath))
                        .catch((reason) => setError(tx("复制失败：{p0}", { p0: String(reason) })));
                    }
                  : undefined
              }
              data-tauri-drag-region
            >
              {agentConfig.active
                ? tx("全局配置")
                : notes.active
                  ? tx("记事本")
                  : (categoryTitle ??
                    (activeDatabase
                      ? (activeDatabaseConfig?.name ?? tx("数据库组件"))
                      : activeRedis
                        ? activeRedis.name
                        : projectTitlePath
                          ? displayProjectPath(projectTitlePath)
                          : (activeSsh?.name ??
                            selected?.name ??
                            (roster?.kind === "chats" ? tx("聊天") : tx("终端")))))}
            </h1>
          </div>
          {notes.active && !agentConfig.active && (
            <div className="notes-toolbar-host" ref={setNotesToolbarHost} />
          )}
          {windowsTitlebar && (
            <div className="windows-titlebar-drag-space" data-tauri-drag-region />
          )}
        </div>
        {showToolRail && roster && (
          <div className="toolbar-actions">
            <div className="workspace-actions">
              {chatUsage && (
                <div className="chat-usage-control" ref={chatUsageDetailsRef}>
                  <button
                    type="button"
                    className="chat-usage"
                    title={chatUsage.title}
                    aria-expanded={chatUsageDetailsOpen}
                    aria-controls="chat-usage-details"
                    onClick={() => setChatUsageDetailsOpen((value) => !value)}
                  >
                    {tx("剩余 {p0}%", { p0: chatUsage.percent })}
                  </button>
                  {chatUsageDetailsOpen && (
                    <div
                      className="chat-usage-popover"
                      id="chat-usage-details"
                      role="region"
                      aria-label={tx("{p0} 用量详情", {
                        p0:
                          agentNames[quotaAgent(activeSession?.agent) ?? ""] ??
                          activeSession?.agent ??
                          "Agent",
                      })}
                    >
                      <strong>
                        {tx("{p0} 用量详情", {
                          p0:
                            agentNames[quotaAgent(activeSession?.agent) ?? ""] ??
                            activeSession?.agent ??
                            "Agent",
                        })}
                      </strong>
                      {chatUsage.windows.map((window, index) => (
                        <div className="chat-usage-window" key={`${window.label}-${index}`}>
                          <span>
                            {window.seconds
                              ? tx("{p0} 小时", { p0: window.seconds / 3600 })
                              : localizeMessage(window.label)}
                          </span>
                          <b>{tx("剩余 {p0}%", { p0: window.percent })}</b>
                          <progress max="100" value={window.percent} />
                          {window.resetsAt && (
                            <small>
                              {tx("重置于 {p0}", {
                                p0: new Date(
                                  typeof window.resetsAt === "number"
                                    ? window.resetsAt * 1000
                                    : window.resetsAt,
                                ).toLocaleString(getUiLanguage()),
                              })}
                            </small>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {activeSessionId && activeGroup && (
                <button
                  className="toolbar-icon-button"
                  onClick={toggleZoom}
                  aria-label={zoomed ? tx("还原窗格") : tx("放大窗格")}
                  title={zoomed ? tx("还原窗格") : tx("放大窗格")}
                >
                  <ToolbarIcon name={zoomed ? "restore" : "maximize"} />
                </button>
              )}
            </div>
          </div>
        )}
        <div className="toolbar-global-actions">
          {showProjectTools && (
            <button
              ref={searchButton}
              type="button"
              className="toolbar-icon-button project-search-trigger"
              aria-label={tx("项目搜索")}
              aria-haspopup="dialog"
              title={tx("项目搜索") + (searchShortcut ? ` (${searchShortcut})` : "")}
              disabled={!commandAvailable("search")}
              onClick={() => runCommand("search")}
            >
              <ToolbarIcon name="search" />
              <span>{tx("项目搜索")}</span>
            </button>
          )}
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label="Agent"
            title="Agent"
            disabled={!runtime}
            aria-haspopup="dialog"
            onClick={() => setAgentOpen(true)}
          >
            <ToolbarIcon name="agent" />
          </button>
          <button
            type="button"
            className="toolbar-icon-button"
            aria-label={tx("设置")}
            title={tx("设置")}
            disabled={!runtime}
            onClick={() => setSettingsOpen(true)}
          >
            <ToolbarIcon name="settings" />
          </button>
        </div>
      </header>
      <main
        data-terminal-background={showTerminalBackground || undefined}
        data-file-drop-target={localDropDirectory ? "open" : undefined}
        data-file-drop-active={localDropDirectory && fileDropTarget === "open" ? "true" : undefined}
      >
        {updates.available?.version && ["available", "ready"].includes(updates.phase) && (
          <div role="status" className="editor-notice">
            {tx("新版本 uBench {p0} 可用。", { p0: updates.available.version })}
            <button onClick={() => setSettingsOpen(true)}>{tx("前往设置更新")}</button>
          </div>
        )}
        {workspaceError && <TransientError key={workspaceError} message={workspaceError} />}
        {!workspace && error && <button onClick={() => void load()}>{tx("重试读取")}</button>}
        {agentConfig.active && (
          <Suspense
            fallback={
              <p className="editor-notice" role="status">
                {tx("正在读取全局配置…")}
              </p>
            }
          >
            <AgentConfigPanel config={agentConfig} />
          </Suspense>
        )}
        {notes.active && !agentConfig.active && (
          <Suspense
            fallback={
              <p className="editor-notice" role="status">
                {tx("正在读取笔记…")}
              </p>
            }
          >
            <NotesEditor notes={notes} toolbarHost={notesToolbarHost} />
          </Suspense>
        )}
        {!documentMode && activeSsh && activeSshConnection && (
          <SshConnectionHeader
            target={activeSsh}
            terminalStatus={activeSession ? terminalStatuses[activeSession.id] : undefined}
            sessions={activeSshConnection.sessions.length}
            filesStatus={remoteFileStates[sshTargetKey]?.status ?? "idle"}
            filesVisible={sshFilesOpen}
            disabled={!runtime || editor.transitioning || editor.pending}
            canEdit={canEditSsh(activeSshConnection)}
            newTerminal={() => newSshTerminal(activeSshConnection)}
            showFiles={toggleInspector}
            edit={() =>
              activeSshOwner &&
              setSshDialog({ workspaceId: activeSshOwner.id, connection: activeSshConnection })
            }
            temporary={activeSshConnection.temporary}
            promote={() =>
              update((previous) => ({
                ...previous,
                groups: previous.groups?.map((group) => ({
                  ...group,
                  sshConnections: group.sshConnections?.map((connection) =>
                    connection.id === activeSshConnection.id
                      ? { ...connection, temporary: false }
                      : connection,
                  ),
                })),
              }))
            }
            tunnelsVisible={tunnelsOpen}
            showTunnels={() => {
              if (!tunnelsOpen) setSshFilesOpen(false);
              setTunnelsOpen((value) => !value);
            }}
          />
        )}
        {!documentMode && activeSsh && activeSshConnection && tunnelsOpen && (
          <SshTunnels
            key={activeSshConnection.id}
            rules={activeSshConnection.forwards ?? []}
            statuses={tunnelStatuses.filter(
              (item) => item.connection_id === activeSshConnection.id,
            )}
            error={tunnelError}
            save={(forwards) =>
              update((previous) => ({
                ...previous,
                groups: previous.groups?.map((group) => ({
                  ...group,
                  sshConnections: group.sshConnections?.map((connection) =>
                    connection.id === activeSshConnection.id
                      ? { ...connection, forwards }
                      : connection,
                  ),
                })),
              }))
            }
            start={async (rule) => {
              tunnelRevision.current++;
              tunnelRequests.current++;
              const status: SshTunnelStatus = {
                id: rule.id,
                connection_id: activeSshConnection.id,
                state: "starting",
              };
              const put = (value: SshTunnelStatus) =>
                setTunnelStatuses((previous) => [
                  ...previous.filter(
                    (item) => item.id !== rule.id || item.connection_id !== value.connection_id,
                  ),
                  value,
                ]);
              put(status);
              try {
                put(
                  await invoke<SshTunnelStatus>("ssh_tunnel_start", {
                    connection: activeSsh,
                    rule,
                  }),
                );
              } catch (reason) {
                put({ ...status, state: "error", error: String(reason) });
                throw reason;
              } finally {
                tunnelRevision.current++;
                tunnelRequests.current--;
              }
            }}
            stop={async (id) => {
              tunnelRevision.current++;
              tunnelRequests.current++;
              try {
                await invoke("ssh_tunnel_stop", { connectionId: activeSshConnection.id, id });
                setTunnelStatuses((previous) =>
                  previous.filter(
                    (item) => item.id !== id || item.connection_id !== activeSshConnection.id,
                  ),
                );
              } finally {
                tunnelRevision.current++;
                tunnelRequests.current--;
              }
            }}
          />
        )}
        {!documentMode && (
          <WorkspaceTabs
            sessions={
              roster?.sessions.filter(
                (session) =>
                  session.id === activeSessionId ||
                  (session.worktreeId ?? null) === (selectedWorktree?.id ?? null),
              ) ?? []
            }
            showSessions={settings.showSessionTabs && !activeDatabase && !activeRedis}
            chatOpen={chatOpen}
            openChat={canChat ? () => setToolPage("sessions") : undefined}
            newTerminal={roster && roster.kind !== "chats" ? () => addSession() : undefined}
            documents={editor.documents.filter((item) => item.directory === fileDirectory)}
            activeFile={editor.document?.id ?? null}
            activeSession={activeSessionId}
            detectedAgents={detectedAgents}
            disabled={editor.transitioning || editor.pending}
            selectSession={revealTaskbarSession}
            selectFile={(file) => {
              leaveTools();
              if (file.id === editor.document?.id) {
                setGitDiffSource(null);
                if (gitDiffActive) void editor.checkCurrentFile(() => true);
              } else void editor.open(file.directory, file.path, undefined, file.external);
            }}
            diff={
              activeGitComparison
                ? {
                    path: activeGitComparison.title,
                    label:
                      activeGitComparison.mode === "compare"
                        ? tx("分支对比")
                        : tx("Git 对比 · {p0}", { p0: activeGitComparison.title }),
                    active: gitDiffActive,
                  }
                : gitWorkingDiffAvailable && gitDiffPath
                  ? { path: gitDiffPath, active: gitDiffActive }
                  : undefined
            }
            selectDiff={() => {
              leaveTools();
              if (activeGitComparison) setGitDiffSource("comparison");
              else void editor.hide(() => setGitDiffSource("working"));
            }}
            closeDiff={
              activeGitComparison ? closeGitComparison : () => changesPanel.current?.closeDiff()
            }
            closeFile={(id) => void editor.close(undefined, id)}
            closeFiles={(ids, keepId) => void editor.closeFiles(ids, keepId)}
          />
        )}
        {!documentMode && activeDatabase && selectedDatabaseId === "components" && (
          <div className="database-component-workspace">
            <DatabaseComponents />
          </div>
        )}
        {databaseViews.map((connection) => (
          <DatabaseWorkspace
            key={JSON.stringify(connection)}
            config={connection}
            active={!documentMode && activeDatabaseConfig?.id === connection.id}
            password={databasePasswords[connection.id] ?? ""}
          />
        ))}
        {redisViews.map((connection) => (
          <RedisWorkspace
            key={JSON.stringify(connection)}
            config={connection}
            active={!documentMode && activeRedis?.id === connection.id}
            password={redisPasswords[connection.id] ?? ""}
            consumed={() => setRedisPasswords((previous) => ({ ...previous, [connection.id]: "" }))}
          />
        ))}
        <div
          hidden={documentMode || !!activeRedis || activeDatabase}
          className="terminal-container"
          id="workspace-content"
          role="tabpanel"
          aria-labelledby={
            chatOpen
              ? "workspace-chat"
              : gitDiffActive
                ? "workspace-git-diff"
                : editor.document
                  ? `workspace-file-${editor.document.id}`
                  : activeSessionId
                    ? `workspace-session-${activeSessionId}`
                    : undefined
          }
        >
          {chatOpen && (
            <Suspense fallback={null}>
              <AgentChat close={leaveTools} />
            </Suspense>
          )}
          <div
            inert={chatOpen || !!editor.document || gitDiffActive}
            className={
              chatOpen || editor.document || gitDiffActive ? "terminal-behind-editor" : undefined
            }
          >
            {!activeSessionId && activeSsh && activeSshConnection && (
              <section className="welcome" aria-label={tx("SSH 连接")}>
                <div className="welcome-content">
                  <h2>{activeSsh.name}</h2>
                  <p className="welcome-description">{activeSsh.host}</p>
                  <p className="welcome-description">
                    {tx("选择已有会话，或新建终端。文件通过 SFTP 单独连接。")}
                  </p>
                  <dl className="ssh-overview-details">
                    <div>
                      <dt>{tx("远端系统")}</dt>
                      <dd>{activeSsh.os === "windows" ? "Windows" : "Linux / macOS"}</dd>
                    </div>
                    <div>
                      <dt>{tx("远程文件根目录")}</dt>
                      <dd>{activeSsh.root || tx("服务端登录目录")}</dd>
                    </div>
                    <div>
                      <dt>{tx("认证方式")}</dt>
                      <dd>
                        {activeSsh.authentication === "password"
                          ? tx("密码")
                          : activeSsh.authentication === "key"
                            ? tx("私钥 / ssh-agent")
                            : tx("OpenSSH 自动认证")}
                      </dd>
                    </div>
                  </dl>
                  <button
                    className="welcome-action primary"
                    onClick={() => newSshTerminal(activeSshConnection)}
                  >
                    <SidebarIcon name="terminal" />
                    <strong>{tx("新建 SSH 终端")}</strong>
                  </button>
                </div>
              </section>
            )}
            {!activeSessionId && !activeSsh && (
              <section className="welcome" aria-label={t("开始工作")}>
                <div className="welcome-content">
                  <div className="welcome-eyebrow">uBench / {tx("工作区")}</div>
                  <h2>{selected ? selected.name : t("专注于下一行。")}</h2>
                  <p className="welcome-description">
                    {!isDesktop()
                      ? t("请在桌面应用中管理项目和会话。")
                      : !workspace
                        ? t("正在读取工作区。")
                        : t("项目、终端与 Agent，在一个工作空间中。")}
                  </p>
                  <div className="welcome-actions">
                    <button
                      className="welcome-action primary"
                      disabled={!runtime || !workspace}
                      onClick={selected ? () => addSession() : openProjectDialog}
                    >
                      <SidebarIcon name={selected ? "terminal" : "folder"} />
                      <span>
                        <strong>
                          {selected
                            ? tx("新建终端")
                            : activeDirectoryRoot
                              ? tx("打开根目录")
                              : tx("打开项目")}
                        </strong>
                        <small>
                          {selected
                            ? tx("在当前项目中启动 Shell。")
                            : activeDirectoryRoot
                              ? displayLocalPath(activeDirectoryRoot)
                              : tx("选择目录，开始你的工作。")}
                        </small>
                      </span>
                      <kbd>
                        {shortcutLabel(
                          binding(
                            settings,
                            selected ? "terminal" : "project",
                            runtime?.platform === "macos",
                          ),
                          runtime?.platform === "macos",
                        )}
                      </kbd>
                    </button>
                    <button
                      className="welcome-action"
                      disabled={!commandAvailable("chat")}
                      onClick={() => runCommand("chat")}
                    >
                      <ToolbarIcon name="agent" />
                      <span>
                        <strong>{t("新建聊天")}</strong>
                        <small>{t("与本地 Agent 一起处理任务。")}</small>
                      </span>
                      <kbd>
                        {shortcutLabel(
                          binding(settings, "chat", runtime?.platform === "macos"),
                          runtime?.platform === "macos",
                        )}
                      </kbd>
                    </button>
                    {!selected && (
                      <button
                        className="welcome-action"
                        disabled={!runtime || !workspace}
                        onClick={() => addLoose("terminals")}
                      >
                        <SidebarIcon name="terminal" />
                        <span>
                          <strong>{t("新建终端")}</strong>
                          <small>{t("无需项目，直接打开 Shell。")}</small>
                        </span>
                        <kbd>
                          {shortcutLabel(
                            binding(settings, "terminal", runtime?.platform === "macos"),
                            runtime?.platform === "macos",
                          )}
                        </kbd>
                      </button>
                    )}
                    <div className="welcome-connections">
                      <button
                        className="welcome-action"
                        disabled={!runtime || !workspace}
                        onClick={() =>
                          setSshDialog({ workspaceId: workspace?.selectedWorkspace ?? "local" })
                        }
                      >
                        <SidebarIcon name="terminal" />
                        <span>
                          <strong>{tx("添加 SSH 连接")}</strong>
                        </span>
                      </button>
                      <button
                        className="welcome-action"
                        disabled={!runtime || !workspace}
                        onClick={() =>
                          setRedisDialog({ workspaceId: workspace?.selectedWorkspace ?? "local" })
                        }
                      >
                        <SidebarIcon name="database" />
                        <span>
                          <strong>{tx("添加 Redis 连接")}</strong>
                        </span>
                      </button>
                      <button
                        className="welcome-action"
                        disabled={!runtime || !workspace}
                        onClick={() =>
                          setDatabaseDialog({
                            workspaceId: workspace?.selectedWorkspace ?? "local",
                          })
                        }
                      >
                        <SidebarIcon name="sqlDatabase" />
                        <span>
                          <strong>{tx("添加数据库连接")}</strong>
                        </span>
                      </button>
                    </div>
                  </div>
                  <div className="welcome-footer">
                    <span>{t("本地运行 · 自由掌控")}</span>
                    <button disabled={!runtime} onClick={() => setPaletteOpen(true)}>
                      {t("所有命令")} ↗
                    </button>
                  </div>
                </div>
              </section>
            )}
            {runtime && terminalWorkspace && (
              <TerminalWorkspace
                controls={controls.current}
                contentVisible={!documentMode}
                onTerminalStatus={onTerminalStatus}
                sshLaunches={sshLaunches}
                onSshRestart={(id) => {
                  const entry = sessionRosters(currentWorkspace.current!).find((roster) =>
                    roster.sessions.some((session) => session.id === id),
                  );
                  if (entry?.connection) newSshTerminal(entry.connection);
                }}
                agentStates={agentStates}
                onSessionViewed={acknowledgeCompletedSession}
                onDetectedAgent={(id, agent) => {
                  setDetectedAgents((previous) => {
                    if (previous[id] === agent || (!agent && !(id in previous))) return previous;
                    if (!agent) {
                      const next = { ...previous };
                      delete next[id];
                      return next;
                    }
                    return { ...previous, [id]: agent };
                  });
                }}
                workspace={terminalWorkspace}
                zoomed={zoomed}
                focusRequest={focusRequest}
                closeRequest={closeRequest}
                update={updateTerminalWorkspace}
                onAgentState={(id, state, initial, eventDriven) => {
                  if (agentStateValues.current[id] === state) return;
                  pendingAgentNotifications.current.delete(id);
                  agentStateValues.current = { ...agentStateValues.current, [id]: state };
                  setAgentStates(agentStateValues.current);
                  const selectedSession = currentWorkspace.current?.selectedSession;
                  if (!initial && !eventDriven) remindSession(id, state);
                  if (state === "done" && selectedSession !== id) {
                    setUnreadCompletedSessions((previous) => new Set(previous).add(id));
                  } else if (state !== "done") {
                    setUnreadCompletedSessions((previous) => {
                      if (!previous.has(id)) return previous;
                      const next = new Set(previous);
                      next.delete(id);
                      return next;
                    });
                  }
                  if (
                    ["done", "notice"].includes(state) &&
                    selectedSession === id &&
                    (!eventDriven || initial)
                  )
                    acknowledgeCompletedSession(id);
                  if (
                    !initial &&
                    !eventDriven &&
                    !runtime.debug &&
                    ["waiting", "done"].includes(state) &&
                    localStorage.getItem(notificationKey) === "true" &&
                    (!document.hasFocus() || selectedSession !== id)
                  ) {
                    notifyAgentActivity(
                      id,
                      state === "waiting" ? tx("需要你处理") : tx("任务已完成"),
                    );
                  }
                }}
                onAgentEvent={(id, event) => {
                  const seen = seenAgentEvents.current.get(id) ?? new Set<string>();
                  if (seen.has(event.id)) return;
                  seen.add(event.id);
                  if (seen.size > 128) seen.delete(seen.values().next().value!);
                  seenAgentEvents.current.set(id, seen);
                  lastAgentEvent.current.set(id, event.id);
                  pendingAgentNotifications.current.delete(id);
                  if (event.kind !== agentStateValues.current[id]) return;
                  remindSession(id, event.kind);
                  if (event.kind === "done" && currentWorkspace.current?.selectedSession !== id)
                    setUnreadCompletedSessions((previous) => new Set(previous).add(id));
                  if (["idle", "working"].includes(event.kind)) return;
                  if (
                    ["done", "notice"].includes(event.kind) &&
                    currentWorkspace.current?.selectedSession === id
                  )
                    acknowledgeCompletedSession(id);
                  const body =
                    event.kind === "notice"
                      ? tx("会话有新提醒")
                      : event.kind === "waiting"
                        ? tx("需要你处理")
                        : event.kind === "error"
                          ? event.source === "process"
                            ? tx("会话异常退出")
                            : tx("任务执行失败")
                          : event.source === "process"
                            ? tx("会话已结束")
                            : tx("任务已完成");
                  notifyAgentActivity(id, body);
                }}
                onClosed={(id) => {
                  seenAgentEvents.current.delete(id);
                  lastAgentEvent.current.delete(id);
                  pendingAgentNotifications.current.delete(id);
                  delete agentStateValues.current[id];
                  setAgentStates({ ...agentStateValues.current });
                  setUnreadCompletedSessions((previous) => {
                    if (!previous.has(id)) return previous;
                    const next = new Set(previous);
                    next.delete(id);
                    return next;
                  });
                  setDetectedAgents((previous) => {
                    const next = { ...previous };
                    delete next[id];
                    return next;
                  });
                  update((previous) => removeSession(previous, id));
                }}
              />
            )}
          </div>
          <div inert={gitDiffActive || chatOpen} hidden={gitDiffActive || chatOpen}>
            <DeferredFileEditor
              copied={() => {
                setFileImportRevision((value) => value + 1);
                refreshGitRepository();
              }}
              editor={editor}
              projectDirectory={selectedRunDirectory}
              repositoryRevision={repositoryRevision}
              codeNavigation={codeNavigation}
              onCaretChange={
                structureOpen && sidebarVisible && !documentMode && !gitDiffActive
                  ? reportStructureCaret
                  : undefined
              }
            />
          </div>
          <div className="git-main-diff" hidden={!gitDiffActive || chatOpen}>
            <div
              ref={setGitDiffTarget}
              className="git-working-diff"
              hidden={!!activeGitComparison}
            />
            {activeGitComparison && (
              <GitPanel
                key={JSON.stringify([
                  fileDirectory,
                  activeGitComparison.mode,
                  activeGitComparison.reference,
                ])}
                comparison={activeGitComparison}
                commitFilesView={commitFilesView}
                onDiffPathChange={
                  activeGitComparison.mode === "commit" ? setGitComparisonFile : undefined
                }
                onCloseComparison={closeGitComparison}
                directory={fileDirectory}
                checkoutRoot={gitCheckoutRoot}
                headerActions={
                  <strong>{tx("Git 对比 · {p0}", { p0: activeGitComparison.title })}</strong>
                }
                light={isLightInterfaceTheme(settings.interfaceTheme, light)}
                refreshRevision={repositoryRevision}
                expanded={false}
                diffVisible={gitDiffActive}
                disabled={editor.transitioning || editor.pending || gitBusy}
                onOpenFile={openGitFile}
                mac={runtime?.platform === "macos"}
                onExpandedChange={() => {}}
              />
            )}
          </div>
          {!editor.document && editor.error && (
            <div className="file-open-error" role="alert">
              {localizeMessage(editor.error)}
              <button onClick={editor.dismissError}>{tx("关闭")}</button>
            </div>
          )}
          {!editor.document && editor.transitioning && (
            <p className="file-open-error" role="status">
              {tx("正在打开文件…")}
            </p>
          )}
        </div>
        {selectedRunDirectory &&
          !dockVisible &&
          !toolPage &&
          !documentMode &&
          !activeRedis &&
          !activeDatabase &&
          !activeSsh &&
          !editor.document &&
          !gitDiffActive && (
            <RunningTasks
              directory={selectedRunDirectory}
              tasks={runTasks.tasks}
              workspace={workspace}
              logs={(source) => {
                setLogRequest({
                  scope: workspace?.selectedWorkspace ?? "local",
                  group: source?.group,
                  service: source?.key,
                });
                setToolPage("logs");
              }}
              open={(task) => void selectDockRun(task)}
            />
          )}
        {showProjectTools && runTasks.error && (
          <p className="java-help" role="status">
            {tx("运行状态暂不可用")}
          </p>
        )}
      </main>
      {showToolRail && inspectorActions}
      <RunDock
        shell={shellElement}
        visible={dockVisible}
        expanded={dockExpanded}
        collapsed={usageDockCollapsed}
        label={usageDockVisible ? tx("查找用法") : undefined}
        taskList={
          !usageDockVisible &&
          !gitDockVisible &&
          dockVisible && (
            <RunDockTaskList
              language={activeRunTab?.language ?? entryLanguage ?? "java"}
              selectLanguage={openProjectRun}
              tasks={runTasks.tasks}
              workspace={workspace}
              activeTask={activeRunTab?.taskId}
              onOpen={(task) => void selectDockRun(task)}
              onRestart={(task) => void selectDockRun(task, true)}
              onStop={stopProjectRun}
              openTools={setToolPage}
            />
          )
        }
      >
        {usages && (
          <CodeUsageDock
            key={usages.id}
            results={usages}
            visible={usageDockVisible}
            collapsed={usageDockCollapsed}
            disabled={editor.pending || editor.transitioning || gitBusy}
            onToggle={() => setCollapsedUsage(usageDockCollapsed ? undefined : usages.id)}
            onClose={() => {
              codeNavigation.closeUsages();
              shellElement.current?.querySelector<HTMLElement>(".file-editor .cm-content")?.focus();
            }}
            onOpen={(target) => {
              setGitDiffSource(null);
              codeNavigation.chooseUsage(target);
            }}
          />
        )}
        {(gitDockVisible || (gitPreview && showProjectTools && !!projectTitlePath)) && (
          <GitHistoryDock
            key={fileDirectory}
            popup={gitPreview}
            onOpenDock={() => {
              setGitPreview(false);
              setSuspendedUsage(usages?.id);
              setActiveRun(null);
              setRunDockExpanded(false);
              setGitDockOpen(true);
            }}
            directory={fileDirectory}
            checkoutRoot={gitCheckoutRoot}
            onCheckoutRoot={(root) =>
              setGitCheckout((previous) =>
                previous?.directory === fileDirectory && previous.root === root
                  ? previous
                  : { directory: fileDirectory, root },
              )
            }
            name={selectedWorktree?.name ?? selected?.name ?? displayLocalPath(fileDirectory)}
            filesView={commitFilesView}
            onFilesViewChange={setCommitFilesView}
            revision={repositoryRevision}
            disabled={editor.transitioning || editor.pending || gitBusy}
            dock={{
              expanded: runDockExpanded,
              toggleExpanded: () => setRunDockExpanded((value) => !value),
              close: gitPreview
                ? () => {
                    setGitPreview(false);
                    shellElement.current
                      ?.querySelector<HTMLButtonElement>(".git-preview-launcher")
                      ?.focus();
                  }
                : closeGitDock,
            }}
            beforeMutation={beforeGitBranchMutation}
            guardReset={(action) => void editor.guardMutation(action)}
            hasCheckoutDraft={(root) =>
              editor.documents.some(
                (file) =>
                  !file.external &&
                  isDirty(file) &&
                  gitFilePath(root, file.directory, file.path) !== null,
              )
            }
            onPick={async (root, pending) => {
              if (pending) setBenchConflict(root);
              await editor.invalidateCleanFiles(
                (file) => !file.external && gitFilePath(root, file.directory, file.path) !== null,
              );
            }}
            onHardReset={(root, paths) => {
              const windows =
                /^[a-z]:/i.test(root) || root.startsWith("\\\\") || root.startsWith("//");
              const pathKey = (path: string) => (windows ? path.toLowerCase() : path);
              const changed = new Set(paths.map(pathKey));
              return editor.invalidateCleanFiles((file) => {
                if (file.external) return false;
                const path = gitFilePath(root, file.directory, file.path);
                return path !== null && changed.has(pathKey(path));
              });
            }}
            onBusyChange={setGitBusy}
            onBranchError={reportGitBranchError}
            onChanged={refreshGitRepository}
            onWorktreeCreated={onGitWorktreeCreated}
            onComparison={openGitComparison}
            activeCommitFile={
              gitDiffActive && activeGitComparison?.mode === "commit" && gitComparisonFile
                ? { reference: activeGitComparison.reference, path: gitComparisonFile }
                : undefined
            }
            onOpenFile={openGitFile}
          />
        )}
        {runTabs.map((tab) => (
          <RunPanel
            key={tab.key}
            tab={tab}
            frontendPackages={runCapabilities.packagesFor(tab.directory)}
            rescanFrontend={runCapabilities.rescan}
            scanningFrontend={
              runCapabilities.scanning && projectRunRootKey(tab.directory) === workbenchRunRoot
            }
            runTasks={runTasks}
            visible={!usageDockVisible && !gitDockVisible && dockVisible && activeRun === tab.key}
            register={registerRunClose}
            onSelectTask={selectRunTask}
            dock={{
              projectActionsDisabled:
                projectRunRootKey(tab.directory) !== workbenchRunRoot ||
                (tab.language !== "frontend" && !runCapabilities.available(tab.language)),
              expanded: runDockExpanded,
              toggleExpanded: () => setRunDockExpanded((value) => !value),
              close: () => void closeRun(tab.key),
            }}
          />
        ))}
      </RunDock>
      {inspectorVisible && directoryOpen && fileDirectory && !activeSsh && (
        <DirectoryPanel
          key={fileDirectory}
          directory={fileDirectory}
          platform={runtime?.platform ?? ""}
          resizeHandle={resizeHandle}
          headerActions={<strong>{tx("工作目录")}</strong>}
        />
      )}
      {showSshFiles && sshFilesOpen && activeSsh && (
        <RemoteFiles
          key={sshTargetKey}
          connection={activeSsh}
          directory={remoteDirectories[sshTargetKey]}
          status={remoteFileStates[sshTargetKey]?.status ?? "idle"}
          lastError={remoteFileStates[sshTargetKey]?.error}
          onStatus={(status, error = "") =>
            setRemoteFileStates((previous) => ({
              ...previous,
              [sshTargetKey]: { connectionId: activeSsh.connection_id, status, error },
            }))
          }
          onRoot={(directory) =>
            setRemoteDirectories((previous) => ({ ...previous, [sshTargetKey]: directory }))
          }
          open={(directory, path) => void editor.open(directory, path)}
          beforeMutation={(directory, action) => void editor.closeDirectory(directory, action)}
          beforeDelete={(action) => void editor.guardMutation(action)}
          resizeHandle={resizeHandle}
          headerActions={<strong>{tx("远程文件")}</strong>}
          newTerminal={() => {
            if (activeSshConnection) newSshTerminal(activeSshConnection);
          }}
        />
      )}
      {inspectorVisible && filesOpen && fileDirectory && !activeSsh && (
        <FilePanel
          resizeHandle={resizeHandle}
          headerActions={<strong>{tx("文件")}</strong>}
          key={`${fileDirectory}:${repositoryRevision}`}
          directory={fileDirectory}
          mode={fileMode}
          activeFilePath={activeFileTreePath ?? undefined}
          request={fileRequest}
          importRevision={fileImportRevision}
          onFilesChanged={runCapabilities.refresh}
          dropEnabled={!!importDirectory && fileMode === "tree"}
          dropActive={fileDropTarget === "import"}
          setMode={setFileMode}
          openProjectSearch={() => runCommand("search")}
          projectSearchEnabled={commandAvailable("search")}
          open={(path, line) => {
            leaveTools();
            void editor.open(fileDirectory, path, line);
          }}
          beforeMutation={(action) => void editor.closeDirectory(fileDirectory, action)}
          beforeDelete={(action) => void editor.guardMutation(action)}
        />
      )}
      {inspectorVisible && githubOpen && selected && (
        <GitHubPanel
          resizeHandle={resizeHandle}
          headerActions={null}
          key={`${fileDirectory}:${repositoryRevision}`}
          directory={fileDirectory}
          canAssociate={!!workspace?.selectedSession}
          canInsert={
            !!roster?.sessions.find((item) => item.id === workspace?.selectedSession)?.agent
          }
          associate={(item) => {
            if (workspace?.selectedSession)
              update((previous) =>
                updateRoster(previous, roster?.id ?? "", (value) => ({
                  ...value,
                  sessions: value.sessions.map((session) =>
                    session.id === workspace.selectedSession
                      ? { ...session, issue: { url: item.url, title: item.title } }
                      : session,
                  ),
                })),
              );
          }}
          insert={async (url) => {
            const id = currentWorkspace.current?.selectedSession;
            if (!id) throw new Error(tx("请先选择 Agent 会话。"));
            await invoke("control_session", { id, action: "send", text: url });
          }}
          createSession={(item) => {
            const start = () => {
              const id = crypto.randomUUID();
              update((previous) => {
                const target = selectedRoster(previous);
                if (!target) return previous;
                return selectSession(
                  updateRoster(previous, target.id, (value) => ({
                    ...value,
                    sessions: [
                      ...value.sessions,
                      {
                        id,
                        name: `#${item.number} ${item.title}`.slice(0, 100),
                        shell,
                        ...agentLaunch(chatAgent),
                        ...(previous.selectedWorktree
                          ? { worktreeId: previous.selectedWorktree }
                          : {}),
                        issue: { url: item.url, title: item.title },
                      },
                    ],
                  })),
                  id,
                );
              });
            };
            if (editor.document) void editor.hide(start);
            else start();
          }}
        />
      )}
      {paletteOpen && runtime && (
        <CommandPalette
          mac={runtime.platform === "macos"}
          available={commandAvailable}
          run={runCommand}
          close={() => setPaletteOpen(false)}
        />
      )}
      {benchConflict && (
        <Suspense>
          <WorkspaceConflict
            directory={benchConflict}
            disabled={editor.transitioning || !!editor.pending || gitBusy}
            beforeMutation={beforeGitBranchMutation}
            onBusyChange={setGitBusy}
            onChanged={refreshGitRepository}
            close={() => setBenchConflict(null)}
          />
        </Suspense>
      )}
      {toolPage === "workspace" && workspace && (
        <WorkspaceOverview
          key={workspaceId}
          workspace={workspace}
          controls={controls.current}
          statuses={terminalStatuses}
          creating={creatingWorktree}
          create={(project) => void createWorktree(project)}
          discover={() => refreshSessions.current()}
          add={showProjects}
          menu={setMenu}
          close={leaveTools}
          settings={() => {
            setSettingsFromWorkspace(true);
            setSettingsOpen(true);
          }}
          addDirectory={() => void chooseDirectoryWorkspace()}
        />
      )}
      {toolPage !== undefined && (
        <DeveloperTools
          addressRequest={apiRequest}
          logRequest={logRequest}
          page={toolPage === "workspace" || toolPage === "sessions" ? null : toolPage}
          embedded
          suspended={aiActive}
          switchPage={setToolPage}
          workspace={workspace}
          runTasks={runTasks}
          configure={(service) => {
            setToolPage(null);
            void openRun(service.language, service.directory);
          }}
          source={(directory, path, line) => {
            setToolPage(null);
            setGitDiffSource(null);
            void editor.open(directory, path, line);
          }}
          close={() => setToolPage(null)}
          directory={projectTitlePath ?? undefined}
          file={
            !gitDiffActive &&
            editor.document?.directory === projectTitlePath &&
            !editor.document.external
              ? editor.document
              : null
          }
        />
      )}
      {projectSearch && (
        <Suspense>
          <ProjectSearchDialog
            directory={projectSearch.directory}
            label={projectSearch.label}
            light={isLightInterfaceTheme(settings.interfaceTheme, light)}
            mac={runtime?.platform === "macos"}
            fallbackFocus={searchFallbackFocus}
            close={() => setSearchScope(null)}
            open={(path, line) => void editor.open(projectSearch.directory, path, line)}
          />
        </Suspense>
      )}
      {updates.confirmation !== null && <UpdateInstallDialog updates={updates} />}
      {unlockRequest && (
        <WorktreeUnlockDialog
          project={unlockRequest.project.name}
          path={unlockRequest.prompt.path}
          orca={unlockRequest.prompt.orca}
          cancel={() => setUnlockRequest(null)}
          confirm={() =>
            void deleteWorktree(
              unlockRequest.project,
              unlockRequest.worktree,
              unlockRequest.prompt.token,
            )
          }
        />
      )}
      {settingsOpen && runtime && (
        <SettingsPanel
          runtime={runtime}
          updates={updates}
          close={() => {
            setSettingsOpen(false);
            setSettingsFromWorkspace(false);
          }}
          initialTab={settingsFromWorkspace ? "workspace" : undefined}
          allowDirectoryRemoval={(state, id) =>
            runTasks.ready &&
            !state.projects.some(
              (project) =>
                project.workspaceId === id && ownsProtectedPath(project, directoryProtectedPaths),
            )
          }
          addDirectoryWorkspace={() => {
            setSettingsOpen(false);
            setSettingsFromWorkspace(false);
            void chooseDirectoryWorkspace();
          }}
          reloadAgents={async () => setRuntime(await getRuntimeInfo())}
          workspace={workspace}
          updateWorkspace={update}
        />
      )}
      {inspectorVisible && gitOpen && workspace && !activeSsh && (
        <GitPanel
          ref={changesPanel}
          resizeHandle={resizeHandle}
          light={isLightInterfaceTheme(settings.interfaceTheme, light)}
          diffTarget={gitDiffTarget}
          expanded={gitExpanded}
          diffVisible={!gitExpanded || gitWorkingDiffActive}
          onExpandedChange={changeGitExpanded}
          onDiffPathChange={setGitDiffPath}
          onOpenFile={openGitFile}
          mac={runtime?.platform === "macos"}
          headerActions={<strong>{tx("变更")}</strong>}
          changesOnly
          commitDrafts={gitCommitDrafts.current}
          dirtyFiles={editor.documents.filter((file) => !file.external && isDirty(file))}
          key={fileDirectory}
          directory={fileDirectory}
          refreshRevision={repositoryRevision}
          disabled={editor.transitioning || editor.pending || gitBusy}
          onBusyChange={setGitBusy}
          beforeMutation={beforeGitBranchMutation}
          onChanged={refreshGitRepository}
        />
      )}
      {menu && menuItem && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={tx("侧栏操作")}
          className="context-menu"
          style={{
            left: Math.max(0, Math.min(menu.x, window.innerWidth - 220)),
            top: Math.max(0, Math.min(menu.y, window.innerHeight - 320)),
          }}
          onKeyDown={(event) => {
            if (event.key === "Tab") {
              setMenu(null);
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
            ).filter((button) => button.closest('[role="menu"]') === event.currentTarget);
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            buttons[
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? buttons.length - 1
                  : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length
            ]?.focus();
          }}
        >
          <button
            role="menuitem"
            onClick={() => {
              setEditing({
                kind: menu.kind,
                id: menu.id,
                name: menuItem.name,
                project: menu.project,
              });
              setMenu(null);
            }}
          >
            {tx("重命名")}
          </button>
          <button
            role="menuitem"
            onClick={() => editMenuItem((item) => ({ ...item, pinned: !item.pinned }))}
          >
            {menuItem.pinned ? tx("取消置顶") : tx("置顶")}
          </button>
          {menu.kind === "project" && menu.allowColorGroup && menuProject && (
            <ProjectColorMenu
              key={`color-group:${menuProject.id}`}
              color={menuProject.colorGroup}
              select={(colorGroup) => {
                if (
                  menuProject.colorGroup === colorGroup ||
                  update((previous) => ({
                    ...previous,
                    projects: previous.projects.map((project) =>
                      project.id === menuProject.id ? { ...project, colorGroup } : project,
                    ),
                  }))
                )
                  setMenu(null);
              }}
            />
          )}
          {menu.kind !== "project" && (
            <>
              <button role="menuitem" onClick={() => moveMenuItem(-1)}>
                {tx("上移")}
              </button>
              <button role="menuitem" onClick={() => moveMenuItem(1)}>
                {tx("下移")}
              </button>
            </>
          )}
          {menuDirectory && (
            <button
              role="menuitem"
              disabled={menuWorktree?.missing}
              onClick={() => {
                const directory = menuDirectory;
                setMenu(null);
                void invoke("directory_open", { directory, target: "reveal" }).catch((reason) =>
                  setError(String(reason)),
                );
              }}
            >
              {tx("在文件管理器中打开")}
            </button>
          )}
          {menu.kind === "project" && menuProject && !menuProjectDirectoryOwned && (
            <button
              role="menuitem"
              disabled={menuProject.sessions.length > 0}
              title={
                menuProject.sessions.length
                  ? tx("请先关闭项目中的所有会话")
                  : tx("从列表移除，保留本地文件")
              }
              onClick={() => {
                const id = menu.id;
                setMenu(null);
                const remove = () => {
                  update((previous) => removeProject(previous, id));
                };
                void editor.closeDirectory(menuProject.directory, remove);
              }}
            >
              {tx("移除项目")}
            </button>
          )}
          {menu.kind === "session" && menuRoster && (
            <>
              {splitGroup(menuRoster, menu.id) && (
                <button
                  role="menuitem"
                  onClick={() => {
                    setZoomedGroup(null);
                    update((previous) => ungroupSession(previous, menu.id));
                    setMenu(null);
                  }}
                >
                  {tx("取消分组")}
                </button>
              )}
              {(workspace ? groupableSessions(workspace, menu.id) : []).map((session) => (
                <button
                  key={session.id}
                  role="menuitem"
                  onClick={() => {
                    setZoomedGroup(null);
                    update((previous) => groupSessions(previous, menu.id, session.id));
                    setMenu(null);
                  }}
                >
                  {tx("与 {p0} 分组", { p0: session.name })}
                </button>
              ))}
            </>
          )}
          {menu.kind === "session" && (
            <button
              role="menuitem"
              onClick={() => {
                void navigator.clipboard
                  .writeText(sessionLink(menu.id))
                  .catch((reason) => setError(String(reason)));
                setMenu(null);
              }}
            >
              {tx("复制会话链接")}
            </button>
          )}
          {menu.kind === "session" && (
            <button
              role="menuitem"
              onClick={() => {
                setCloseRequest((previous) => ({
                  id: menu.id,
                  sequence: (previous?.sequence ?? 0) + 1,
                }));
                setMenu(null);
              }}
            >
              {tx("关闭会话")}
            </button>
          )}
          {menu.kind === "worktree" && (
            <>
              <button
                role="menuitem"
                disabled={menuWorktree?.missing}
                onClick={() => {
                  addSession(undefined, { project: menu.project, worktree: menu.id });
                  setMenu(null);
                }}
              >
                {tx("新建会话")}
              </button>
              <button
                role="menuitem"
                disabled={menuWorktreeHasSessions}
                title={
                  menuWorktreeHasSessions
                    ? tx("请先关闭此 Worktree 中的所有会话")
                    : menuWorktree?.missing
                      ? tx("清理失效的 Worktree 登记，保留本地分支")
                      : tx("删除 Worktree 及其文件夹")
                }
                onClick={() => {
                  if (menuProject && menuWorktree) void deleteWorktree(menuProject, menuWorktree);
                }}
              >
                {tx("删除 Worktree")}
              </button>
            </>
          )}
          {menu.kind === "project" && menuProject && (
            <ProjectMenuActions
              key={menuProject.id}
              directory={menuProject.directory}
              workspaces={
                menuProjectDirectoryOwned
                  ? undefined
                  : (workspace?.groups ?? []).filter(
                      (group) => group.id !== menuProject.workspaceId && !group.directoryRoot,
                    )
              }
              copy={
                hasOtherDirectoryWorkspace && !menuProject.directoryMissing
                  ? () => requestDirectoryCopy(menuProject)
                  : undefined
              }
              creatingWorktree={creatingWorktree}
              createWorktree={() => void createWorktree(menuProject)}
              move={(target) => update((previous) => moveProject(previous, menu.id, target))}
              close={() => setMenu(null)}
              onError={setError}
            />
          )}
          {menu.kind === "worktree" &&
            menuProject &&
            menuWorktree &&
            !menuWorktree.missing &&
            hasOtherDirectoryWorkspace && (
              <button
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  requestDirectoryCopy(menuProject, menuWorktree);
                }}
              >
                {tx("复制到目录工作区…")}
              </button>
            )}
        </div>
      )}
      {agentOpen && runtime && (
        <AgentPanel
          runtime={runtime}
          close={() => setAgentOpen(false)}
          reload={async () => setRuntime(await getRuntimeInfo())}
        />
      )}
      <dialog
        ref={projectDialog}
        className="name-dialog"
        aria-labelledby="project-dialog-title"
        onCancel={(event) => {
          if (adding || selectingDirectory) event.preventDefault();
          else setShowProjectDialog(false);
        }}
      >
        {showProjectDialog && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void addProject();
            }}
          >
            <h2 id="project-dialog-title">
              {batchDirectories === null ? tx("添加项目") : tx("批量添加项目")}
            </h2>
            {batchDirectories !== null ? (
              <label>
                {tx("项目目录（每行一个绝对路径）")}
                <textarea
                  className="project-paths"
                  autoFocus
                  rows={7}
                  disabled={adding}
                  spellCheck={false}
                  value={batchDirectories}
                  onChange={(e) => setBatchDirectories(e.target.value)}
                />
              </label>
            ) : (
              <>
                <label>
                  {tx("项目目录")}
                  <input
                    autoFocus
                    value={directory}
                    disabled={adding || selectingDirectory}
                    onChange={(event) => {
                      setDirectory(event.target.value);
                      setProjectDirectoriesToAdd([]);
                    }}
                    placeholder={tx("输入项目绝对路径")}
                  />
                </label>
                <button
                  className="project-directory-picker"
                  type="button"
                  disabled={!runtime || adding || selectingDirectory}
                  onClick={() => void selectProjectDirectory()}
                >
                  {selectingDirectory ? tx("正在选择…") : tx("选择文件夹…")}
                </button>
                {projectDirectoriesToAdd.length > 0 && (
                  <ul style={{ maxHeight: 200, overflow: "auto", overflowWrap: "anywhere" }}>
                    {projectDirectoriesToAdd.map((path) => (
                      <li key={path}>{path}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="project-path-error">
                {localizeMessage(error)}
              </p>
            )}
            <div>
              <button
                type="button"
                disabled={adding || selectingDirectory}
                onClick={() => setShowProjectDialog(false)}
              >
                {tx("取消")}
              </button>
              <button
                disabled={
                  !runtime ||
                  !workspace ||
                  adding ||
                  selectingDirectory ||
                  !(batchDirectories ?? directory).trim()
                }
              >
                {adding ? tx("正在添加") : tx("添加")}
              </button>
            </div>
          </form>
        )}
      </dialog>
      {directoryScan && (
        <DirectoryWorkspaceDialog
          scan={directoryScan}
          confirm={addDirectoryWorkspace}
          close={() => setDirectoryScan(undefined)}
        />
      )}
      {directoryCopy && (
        <DirectoryCopyDialog
          {...directoryCopy}
          targets={(workspace?.groups ?? []).filter(
            (group) => group.directoryRoot && group.id !== directoryCopy.workspaceId,
          )}
          refresh={directoryWorkspaces.refreshAfterCopy}
          open={(id, directory) => {
            const project = currentWorkspace.current?.projects.find(
              (item) =>
                item.workspaceId === id && localPathKey(item.directory) === localPathKey(directory),
            );
            if (project) {
              setDirectoryCopy(undefined);
              selectSidebarProject(project.id);
            }
          }}
          close={() => setDirectoryCopy(undefined)}
        />
      )}
      <dialog
        ref={nameDialog}
        className="name-dialog"
        aria-labelledby="name-dialog-title"
        onCancel={() => setEditing(null)}
      >
        {editing && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              saveName();
            }}
          >
            <h2 id="name-dialog-title">
              {editing.kind === "new" ? tx("新建工作区") : tx("重命名")}
            </h2>
            <input
              autoFocus
              aria-label={tx("名称")}
              maxLength={120}
              value={editing.name}
              onChange={(event) => setEditing({ ...editing, name: event.target.value })}
            />
            <div>
              <button type="button" onClick={() => setEditing(null)}>
                {tx("取消")}
              </button>
              <button disabled={!editing.name.trim()}>
                {editing.kind === "new" ? tx("创建") : tx("保存")}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
  return <DualWorkbench host={host}>{development}</DualWorkbench>;
}
import { TransientError } from "./components/TransientError";
