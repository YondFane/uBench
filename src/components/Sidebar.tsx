import { NotesList } from "./NotesList";
import type { AgentConfig } from "../lib/useAgentConfig";
import type { Notes } from "../lib/useNotes";
import {
  isProjectLaunch,
  taskLanguage,
  runLabel as languageLabel,
  type RunLanguage,
} from "../lib/run-tabs";
import { RunTaskRow } from "./RunTaskRow";
import type { JavaTask } from "../lib/java-build";
import {
  databaseEnvironmentLabel,
  type DatabaseConfig,
  type DatabaseStatus,
} from "../lib/database";
import type { RedisConfig, RedisStatus } from "../lib/redis";
import { availableAgents, shortcutLabel, workspaceNumberBinding } from "../lib/settings";
import type { DirectoryStatus } from "../lib/useDirectoryWorkspaces";
import { localizeMessage } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { tx } from "../lib/i18n";
import { matchesSsh } from "../lib/ssh";
import { displayLocalPath } from "../lib/file-target";
import { projectColorLabel, projectColors, type ProjectColor } from "../lib/project-colors";
import { useProjectGitChanges } from "../lib/useProjectGitChanges";
import {
  projectRunRootKey,
  runningProjectRoots,
  runTaskDirectory,
} from "../lib/useProjectRunSummary";
import type { ProjectRunStatus } from "../lib/useProjectRunSummary";
import { useSettings } from "../lib/SettingsContext";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ordered,
  reorderProject,
  selectProject,
  selectSession,
  sessionRosters,
  splitGroup,
  switchWorkspace,
} from "../lib/workspace";
import type {
  Project,
  SessionConfig,
  SessionRoster,
  Workspace,
  Worktree,
  SshConnection,
} from "../lib/workspace";
import type { RuntimeInfo } from "../lib/desktop";
import {
  AgentStatusIndicator,
  agentNames,
  SessionIcon,
  SidebarIcon,
  ToolbarIcon,
} from "./SidebarIcon";

export interface SidebarMenu {
  kind: "project" | "worktree" | "session";
  id: string;
  project: string;
  x: number;
  y: number;
  allowColorGroup?: boolean;
}
type ConnectionRemoval = { workspaceId: string } & (
  | { kind: "ssh"; connection: SshConnection }
  | { kind: "redis"; connection: RedisConfig }
  | { kind: "database"; connection: DatabaseConfig }
);
export type SidebarView = "all" | "projects" | "ssh" | "redis" | "database";

function revealSelectedFolder(row: HTMLDivElement | null) {
  const list = row?.closest<HTMLElement>(".project-list");
  if (!list || !row) return;
  let lastHeight = 0;
  const reveal = () => {
    const previous = lastHeight;
    lastHeight = list.clientHeight;
    if (!lastHeight || lastHeight === previous) return;
    const { top, bottom } = list.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    // Leave the scroll position alone when the user has browsed away from the selection.
    // 用户已滚动到选中行以外的位置时，保留当前浏览位置。
    if (previous && (item.bottom <= top || item.top >= top + previous)) return;
    if (item.bottom > bottom) list.scrollTop += Math.ceil(item.bottom - bottom);
    else if (item.top < top) list.scrollTop -= Math.ceil(top - item.top);
  };
  reveal();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(reveal);
  observer.observe(list);
  return () => observer.disconnect();
}

export function Sidebar({
  resizeHandle,
  headerHost,
  notes,
  agentConfig,
  visible,
  toggleVisibility,
  closeSession,
  workspace,
  runtime,
  update,
  focus,
  menu,
  addProject,
  addProjects,
  newWorkspace,
  renameWorkspace,
  addDirectoryWorkspace,
  manageWorkspaces,
  refreshDirectoryWorkspace,
  revealDirectoryRoot,
  directoryStatuses,
  addLoose,
  newSessionShell,
  addSession,
  agentStates,
  detectedAgents,
  unreadCompletedSessions,
  onSessionViewed,
  onActivitySession,
  onSelectProject,
  onSwitchWorkspace,
  activeSessionId,
  activityDisabled = false,
  runActions,
  onManageAgents,
  codeStructure,
  view,
  onViewChange,
  addSsh,
  quickSsh,
  editSsh,
  selectSsh,
  newSshTerminal,
  removeSsh,
  canRemoveSsh,
  canEditSsh,
  addRedis,
  editRedis,
  selectRedis,
  removeRedis,
  redisStatuses = {},
  selectedRedisId,
  addDatabase,
  editDatabase,
  selectDatabase,
  removeDatabase,
  databaseStatuses = {},
  selectedDatabaseId,
  runTasks = [],
  activeRunTask,
  onOpenRun,
  onStopRun,
  onRestartRun,
  projectRuns,
  repositoryRevision = 0,
}: {
  notes?: Notes;
  agentConfig?: Pick<AgentConfig, "active" | "setVisible" | "busy">;
  runTasks?: JavaTask[];
  activeRunTask?: string;
  onOpenRun?: (task: JavaTask) => void;
  onStopRun?: (task: JavaTask) => void;
  onRestartRun?: (task: JavaTask) => void;
  projectRuns?: ProjectRunStatus;
  repositoryRevision?: number;
  addDatabase?: () => void;
  editDatabase?: (connection: DatabaseConfig) => void;
  selectDatabase?: (connection: DatabaseConfig) => void;
  removeDatabase?: (connection: DatabaseConfig) => void;
  databaseStatuses?: Record<string, DatabaseStatus>;
  selectedDatabaseId?: string | null;
  addRedis?: () => void;
  editRedis?: (connection: RedisConfig) => void;
  selectRedis?: (connection: RedisConfig) => void;
  removeRedis?: (connection: RedisConfig) => void;
  redisStatuses?: Record<string, RedisStatus>;
  selectedRedisId?: string | null;
  addSsh?: () => void;
  quickSsh?: () => void;
  editSsh?: (connection: SshConnection) => void;
  selectSsh?: (connection: SshConnection) => void;
  newSshTerminal?: (connection: SshConnection) => void;
  removeSsh?: (connection: SshConnection) => void;
  canRemoveSsh?: (connection: SshConnection) => boolean;
  canEditSsh?: (connection: SshConnection) => boolean;
  resizeHandle?: ReactNode;
  headerHost?: HTMLElement | null;
  closeSession: (id: string) => void;
  visible: boolean;
  toggleVisibility: () => void;
  runActions?: ReactNode;
  onManageAgents?: () => void;
  codeStructure?: {
    active: boolean;
    disabled: boolean;
    content: ReactNode;
    onOpen: () => void;
    onClose: () => void;
  };
  view?: SidebarView;
  onViewChange?: (view: SidebarView) => void;
  agentStates: Record<string, string>;
  detectedAgents: Record<string, string>;
  unreadCompletedSessions: ReadonlySet<string>;
  onSessionViewed: (id: string) => void;
  onActivitySession: (id: string) => void;
  onSelectProject?: (id: string, worktreeId?: string) => void;
  onSwitchWorkspace?: (id: string) => void;
  activeSessionId?: string | null;
  activityDisabled?: boolean;
  workspace: Workspace | null;
  runtime: RuntimeInfo | null;
  update: (change: (state: Workspace) => Workspace) => boolean | void;
  focus: () => void;
  menu: (menu: SidebarMenu) => void;
  addProject: () => void;
  addProjects?: () => void;
  newWorkspace: () => void;
  renameWorkspace: () => void;
  addDirectoryWorkspace?: () => void;
  manageWorkspaces?: () => void;
  refreshDirectoryWorkspace?: (id: string) => void;
  revealDirectoryRoot?: (root: string) => void;
  directoryStatuses?: Record<string, DirectoryStatus>;
  addLoose: (kind: "terminals" | "chats", agent?: SessionConfig["agent"]) => void;
  newSessionShell?: {
    value: SessionConfig["shell"];
    select: (value: SessionConfig["shell"]) => void;
  };
  addSession: (project: string, worktree?: string, agent?: SessionConfig["agent"]) => void;
}) {
  const [sshQuery, setSshQuery] = useState("");
  const english = useUiLanguage() === "en";
  const { runningTasksByRoot, launchedRoots } = useMemo(() => {
    const roots = new Map<string, JavaTask[]>();
    const launchedRoots = new Set<string>();
    for (const task of runTasks) {
      if (!task.running) continue;
      const root = projectRunRootKey(runTaskDirectory(workspace, task));
      if (isProjectLaunch(task)) {
        launchedRoots.add(root);
        continue;
      }
      const tasks = roots.get(root);
      if (tasks) tasks.push(task);
      else roots.set(root, [task]);
    }
    return { runningTasksByRoot: roots, launchedRoots };
  }, [runTasks, workspace]);
  const activeProjectIds = useMemo(() => {
    const ids = new Set<string>();
    for (const project of workspace?.projects ?? []) {
      if (
        project.sessions.length ||
        runningTasksByRoot.has(projectRunRootKey(project.directory)) ||
        project.worktrees?.some((worktree) =>
          runningTasksByRoot.has(projectRunRootKey(worktree.path)),
        )
      )
        ids.add(project.id);
    }
    return ids;
  }, [workspace?.projects, runningTasksByRoot]);
  const runningProjectIds = useMemo(() => {
    const ids = new Set<string>();
    for (const project of workspace?.projects ?? []) {
      if (
        launchedRoots.has(projectRunRootKey(project.directory)) ||
        project.worktrees?.some((worktree) => launchedRoots.has(projectRunRootKey(worktree.path)))
      )
        ids.add(project.id);
    }
    return ids;
  }, [workspace?.projects, launchedRoots]);
  const runRoots = useMemo(() => {
    const roots = new Map<string, RunLanguage>(runningProjectRoots(projectRuns?.summary));
    for (const task of runTasks)
      if (task.running && taskLanguage(task) === "frontend")
        roots.set(projectRunRootKey(runTaskDirectory(workspace, task)), "frontend");
    return roots;
  }, [projectRuns?.summary, runTasks, workspace]);

  const { settings, save } = useSettings();
  const [localView, setLocalView] = useState<SidebarView>("all");
  const sidebarView = view ?? localView;
  const setSidebarView = onViewChange ?? setLocalView;
  const allNavigation = useRef<HTMLButtonElement>(null);
  const projectScope = useRef<"all" | "projects">("projects");
  const floatingActions = useRef<HTMLDivElement | null>(null);
  const viewAvailable = {
    all: true,
    projects: true,
    ssh: !!addSsh,
    redis: !!addRedis,
    database: !!addDatabase,
  };
  const shownView = viewAvailable[sidebarView] ? sidebarView : "all";
  useEffect(() => {
    if (shownView !== sidebarView) setSidebarView(shownView);
    if (shownView === "all" || shownView === "projects") projectScope.current = shownView;
  }, [shownView, sidebarView, setSidebarView]);
  const showProjects = shownView === "all" || shownView === "projects";
  const draggedProject = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const suppressProjectClick = useRef(false);
  const [projectDrop, setProjectDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [dragError, setDragError] = useState("");
  const [popover, setPopover] = useState<"workspace" | "add" | null>(null);
  const [connectionMenu, setConnectionMenu] = useState<{
    kind: "ssh" | "redis" | "database" | "project" | "worktree";
    id: string;
    workspaceId: string;
    trigger: HTMLButtonElement;
    x: number;
    y: number;
  } | null>(null);
  const connectionMenuRef = useRef<HTMLDivElement>(null);
  const [activeFolded, setActiveFolded] = useState<Record<string, boolean>>({});
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [foldedWorkspaces, setFoldedWorkspaces] = useState<ReadonlySet<string>>(new Set());
  const [removal, setRemoval] = useState<ConnectionRemoval | null>(null);
  const removalDialog = useRef<HTMLDialogElement>(null);
  const cancelRemoval = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  function hideQuickActions() {
    const actions = floatingActions.current;
    if (!actions) return;
    if (actions.contains(document.activeElement))
      actions.parentElement?.querySelector<HTMLButtonElement>(".row-label")?.focus();
    floatingActions.current = null;
    if (actions.matches(":popover-open")) actions.hidePopover();
    actions.removeAttribute("popover");
    actions.style.removeProperty("left");
    actions.style.removeProperty("top");
  }
  function showQuickActions(row: HTMLDivElement) {
    const actions = row.querySelector<HTMLDivElement>(".row-actions");
    if (!actions?.showPopover || actions === floatingActions.current) return;
    hideQuickActions();
    const name = row.querySelector<HTMLElement>(".sidebar-row-name");
    if (actions.offsetWidth && name && name.scrollWidth <= name.clientWidth) return;
    floatingActions.current = actions;
    actions.setAttribute("popover", "manual");
    actions.showPopover();
    const bounds = actions.getBoundingClientRect();
    const anchor = row.getBoundingClientRect();
    // The top layer keeps quick actions clear of narrow labels and the scrolling list's clip.
    // 顶层显示让快捷操作避开窄行标签，同时不受滚动列表裁剪。
    actions.style.left = `${Math.max(8, Math.min(anchor.right - 4, window.innerWidth - bounds.width - 8))}px`;
    actions.style.top = `${Math.max(8, Math.min(anchor.top + (anchor.height - bounds.height) / 2, window.innerHeight - bounds.height - 8))}px`;
  }
  useEffect(() => {
    hideQuickActions();
    const dismiss = (event: Event) => {
      const actions = floatingActions.current;
      if (!actions) return;
      if (event.type === "keydown" && (event as KeyboardEvent).key !== "Escape") return;
      if (event.type === "pointerdown" && actions.parentElement?.contains(event.target as Node))
        return;
      if (event.type === "scroll" && actions.contains(event.target as Node)) return;
      hideQuickActions();
    };
    window.addEventListener("resize", dismiss);
    document.addEventListener("scroll", dismiss, true);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      hideQuickActions();
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("scroll", dismiss, true);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, [visible, workspace?.selectedWorkspace]);
  useEffect(() => {
    if (!visible && !headerHost && popover === "workspace") setPopover(null);
  }, [visible, headerHost, popover]);
  useEffect(() => {
    setPopover((value) => (value === "workspace" ? null : value));
  }, [workspace?.selectedWorkspace, activityDisabled]);
  useEffect(() => {
    setConnectionMenu(null);
    setRemoval(null);
  }, [workspace?.selectedWorkspace]);
  useLayoutEffect(() => {
    if (!popover || !popoverRef.current || !triggerRef.current) return;
    const popup = popoverRef.current;
    const bounds = popup.getBoundingClientRect();
    const anchor = triggerRef.current.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - bounds.width - 8))}px`;
    const top = anchor.bottom + 4;
    popup.style.top = `${Math.max(8, Math.min(top, window.innerHeight - bounds.height - 8))}px`;
  });
  useEffect(() => {
    if (!popover) return;
    popoverRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (
        !popoverRef.current?.contains(event.target as Node) &&
        !triggerRef.current?.contains(event.target as Node)
      )
        setPopover(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPopover(null);
        triggerRef.current?.focus();
      }
    };
    const moved = (event: Event) => {
      if (event.type !== "scroll" || !popoverRef.current?.contains(event.target as Node))
        setPopover(null);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", escape);
    document.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", escape);
      document.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", moved);
    };
  }, [popover]);
  const activeKey = (project: Project, worktree?: Worktree) =>
    JSON.stringify([project.id, worktree?.id ?? null]);
  useEffect(() => {
    const keys = new Set(
      (workspace?.projects ?? [])
        .filter((project) => activeProjectIds.has(project.id))
        .flatMap((project) => [
          activeKey(project),
          ...(project.worktrees ?? []).map((worktree) => activeKey(project, worktree)),
        ]),
    );
    setActiveFolded((previous) => {
      const entries = Object.entries(previous).filter(([key]) => keys.has(key));
      return entries.length === Object.keys(previous).length
        ? previous
        : Object.fromEntries(entries);
    });
  }, [workspace?.projects, activeProjectIds]);
  function folderCollapsed(project: Project, worktree?: Worktree) {
    if (!activeProjectIds.has(project.id)) return !!(worktree ?? project).collapsed;
    return (
      activeFolded[activeKey(project, worktree)] ??
      (worktree &&
      !project.sessions.some((session) => session.worktreeId === worktree.id) &&
      !runningTasksByRoot.has(projectRunRootKey(worktree.path))
        ? !!worktree.collapsed
        : false)
    );
  }
  const group = workspace?.groups?.find((group) => group.id === workspace.selectedWorkspace);
  const sshConnections = (workspace?.groups ?? []).flatMap((owner) =>
    (owner.sshConnections ?? []).map((connection) => ({ connection, workspaceId: owner.id })),
  );
  const redisConnections = (workspace?.groups ?? []).flatMap((owner) =>
    (owner.redisConnections ?? []).map((connection) => ({ connection, workspaceId: owner.id })),
  );
  const databaseConnections = (workspace?.groups ?? []).flatMap((owner) =>
    (owner.databaseConnections ?? []).map((connection) => ({ connection, workspaceId: owner.id })),
  );
  const menuOwner = workspace?.groups?.find((item) => item.id === connectionMenu?.workspaceId);
  const menuSsh =
    connectionMenu?.kind === "ssh"
      ? menuOwner?.sshConnections?.find((connection) => connection.id === connectionMenu.id)
      : undefined;
  const menuRedis =
    connectionMenu?.kind === "redis"
      ? menuOwner?.redisConnections?.find((connection) => connection.id === connectionMenu.id)
      : undefined;
  const menuDatabase =
    connectionMenu?.kind === "database"
      ? menuOwner?.databaseConnections?.find((connection) => connection.id === connectionMenu.id)
      : undefined;
  const quickProject =
    connectionMenu?.kind === "project" || connectionMenu?.kind === "worktree"
      ? workspace?.projects.find(
          (project) =>
            project.workspaceId === connectionMenu.workspaceId &&
            (connectionMenu.kind === "project"
              ? project.id === connectionMenu.id
              : project.worktrees?.some((worktree) => worktree.id === connectionMenu.id)),
        )
      : undefined;
  const quickWorktree =
    connectionMenu?.kind === "worktree"
      ? quickProject?.worktrees?.find((worktree) => worktree.id === connectionMenu.id)
      : undefined;
  const connectionMenuVisible = !!(
    visible &&
    ((menuSsh && shownView === "ssh" && !collapsed.ssh) ||
      (menuRedis && shownView === "redis" && !collapsed.redis) ||
      (menuDatabase && shownView === "database" && !collapsed.database) ||
      (quickProject &&
        (shownView === "all"
          ? activeProjectIds.has(quickProject.id)
            ? !collapsed.active
            : !foldedWorkspaces.has(quickProject.workspaceId ?? "local")
          : shownView === "projects" && quickProject.workspaceId === group?.id)))
  );
  const redisRetained = menuRedis && redisStatuses[menuRedis.id];
  const databaseRetained = menuDatabase && databaseStatuses[menuDatabase.id];
  const connectionActions = menuSsh
    ? [
        {
          label: tx("新建 SSH 终端"),
          disabled: activityDisabled || !newSshTerminal,
          run: () => newSshTerminal?.(menuSsh),
        },
        {
          label: tx("编辑 SSH 连接"),
          disabled: canEditSsh?.(menuSsh) === false || !editSsh,
          run: () => editSsh?.(menuSsh),
        },
      ]
    : menuRedis
      ? [
          {
            label: tx("编辑 Redis 连接"),
            disabled:
              !!(redisRetained?.connected || redisRetained?.dirty || redisRetained?.opening) ||
              !editRedis,
            run: () => editRedis?.(menuRedis),
          },
        ]
      : menuDatabase
        ? [
            {
              label: tx("编辑数据库连接"),
              disabled:
                !!(
                  databaseRetained?.connected ||
                  databaseRetained?.busy ||
                  databaseRetained?.dirty
                ) || !editDatabase,
              run: () => editDatabase?.(menuDatabase),
            },
          ]
        : quickProject
          ? [
              {
                label: tx("新建终端"),
                disabled: !!quickWorktree?.missing,
                run: () => addSession(quickProject.id, quickWorktree?.id),
              },
              ...availableAgents(settings, runtime?.agents ?? []).map((agent) => ({
                label: tx("新建 {p0} 会话", {
                  p0:
                    runtime?.agent_definitions.find((item) => item.id === agent)?.name ??
                    agentNames[agent] ??
                    agent,
                }),
                disabled: !!quickWorktree?.missing,
                run: () => addSession(quickProject.id, quickWorktree?.id, agent),
              })),
            ]
          : [];
  useLayoutEffect(() => {
    if (!connectionMenuVisible || !connectionMenu || !connectionMenuRef.current) return;
    const popup = connectionMenuRef.current;
    const bounds = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(connectionMenu.x, window.innerWidth - bounds.width - 8))}px`;
    popup.style.top = `${Math.max(8, Math.min(connectionMenu.y, window.innerHeight - bounds.height - 8))}px`;
  });
  useEffect(() => {
    if (!connectionMenu) return;
    if (!connectionMenuVisible) {
      setConnectionMenu(null);
      return;
    }
    const popup = connectionMenuRef.current;
    (popup?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? popup)?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!connectionMenuRef.current?.contains(event.target as Node)) setConnectionMenu(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setConnectionMenu(null);
      connectionMenu.trigger.focus();
    };
    const moved = (event: Event) => {
      if (event.type !== "scroll" || !connectionMenuRef.current?.contains(event.target as Node))
        setConnectionMenu(null);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", escape, true);
    document.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    window.addEventListener("blur", moved);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", moved);
      window.removeEventListener("blur", moved);
    };
  }, [connectionMenu, connectionMenuVisible]);
  function openConnectionMenu(
    event: MouseEvent<HTMLDivElement> | ReactKeyboardEvent<HTMLDivElement>,
    kind: "ssh" | "redis" | "database" | "project" | "worktree",
    id: string,
    workspaceId: string,
  ) {
    if ("key" in event && event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
      return;
    const trigger = event.currentTarget.querySelector<HTMLButtonElement>(".row-label");
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = trigger.getBoundingClientRect();
    setPopover(null);
    setConnectionMenu({
      kind,
      id,
      workspaceId,
      trigger,
      x: "key" in event ? bounds.left : event.clientX,
      y: "key" in event ? bounds.bottom : event.clientY,
    });
  }
  const removalOwner = workspace?.groups?.find((item) => item.id === removal?.workspaceId);
  const removalAllowed =
    !!removal &&
    visible &&
    !!removalOwner &&
    (removal.kind === "ssh"
      ? removalOwner.sshConnections?.includes(removal.connection) &&
        !!removeSsh &&
        !!canRemoveSsh?.(removal.connection)
      : removal.kind === "redis"
        ? removalOwner.redisConnections?.includes(removal.connection) &&
          !!removeRedis &&
          !redisStatuses[removal.connection.id]?.connected &&
          !redisStatuses[removal.connection.id]?.opening &&
          !redisStatuses[removal.connection.id]?.dirty
        : removalOwner.databaseConnections?.includes(removal.connection) &&
          !!removeDatabase &&
          !databaseStatuses[removal.connection.id]?.connected &&
          !databaseStatuses[removal.connection.id]?.busy &&
          !databaseStatuses[removal.connection.id]?.dirty);
  useEffect(() => {
    if (!removal) return;
    if (!removalAllowed) {
      setRemoval(null);
      return;
    }
    const dialog = removalDialog.current;
    const origin = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    cancelRemoval.current?.focus();
    return () => {
      dialog?.close();
      origin?.focus();
    };
  }, [removal, removalAllowed]);
  function confirmRemoval() {
    if (!removal || !removalAllowed) return;
    setRemoval(null);
    if (removal.kind === "ssh") removeSsh?.(removal.connection);
    else if (removal.kind === "redis") removeRedis?.(removal.connection);
    else removeDatabase?.(removal.connection);
  }
  const allProjects = useMemo(() => {
    const projects = ordered(workspace?.projects ?? []);
    if (settings.projectOrder === "name")
      projects.sort(
        (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.name.localeCompare(b.name),
      );
    return projects;
  }, [workspace?.projects, settings.projectOrder]);
  const projectsByWorkspace = useMemo(() => {
    const result = new Map<string, Project[]>();
    for (const project of allProjects) {
      const id = project.workspaceId ?? "local";
      const projects = result.get(id);
      if (projects) projects.push(project);
      else result.set(id, [project]);
    }
    return result;
  }, [allProjects]);
  const projects = projectsByWorkspace.get(workspace?.selectedWorkspace ?? "local") ?? [];
  const selectedProject = projects.find((project) => project.id === workspace?.selectedProject);
  const selectedWorktree = selectedProject?.worktrees?.find(
    (worktree) => worktree.id === workspace?.selectedWorktree,
  );
  const gitChanges = useProjectGitChanges(
    allProjects,
    !!runtime && visible && shownView === "all" && !notes?.active && !agentConfig?.active,
    repositoryRevision,
    selectedWorktree?.path ?? selectedProject?.directory,
  );
  const projectById = useMemo(
    () => new Map(allProjects.map((project) => [project.id, project])),
    [allProjects],
  );
  const allRosters = workspace ? sessionRosters(workspace) : [];
  const rosters = allRosters.filter(
    (roster) => roster.workspaceId === workspace?.selectedWorkspace,
  );
  const rosterById = new Map<string, SessionRoster>();
  // Project IDs may share names with generated rosters; retain the original first-match precedence.
  // 项目标识可能与自动生成的会话分组重名，保留原来首项优先的查找顺序。
  for (const roster of allRosters) {
    if (!rosterById.has(roster.id)) rosterById.set(roster.id, roster);
  }
  const openMenu = (event: MouseEvent, kind: SidebarMenu["kind"], id: string, project: string) => {
    event.preventDefault();
    setPopover(null);
    setConnectionMenu(null);
    menu({
      kind,
      id,
      project,
      x: event.clientX,
      y: event.clientY,
      ...(kind === "project" && shownView === "all" ? { allowColorGroup: true } : {}),
    });
  };
  function quickActions(project: Project, worktree?: Worktree) {
    return (
      <>
        <div className="row-actions">
          <button
            className="icon-button"
            disabled={worktree?.missing}
            aria-label={tx("在{p0}中新建终端", { p0: worktree?.name ?? project.name })}
            title={tx("新建终端")}
            onClick={() => addSession(project.id, worktree?.id)}
          >
            <SessionIcon />
          </button>
          {availableAgents(settings, runtime?.agents ?? []).map((agent) => (
            <button
              key={agent}
              className="icon-button"
              disabled={worktree?.missing}
              aria-label={tx("在{p0}中新建 {p1} 会话", {
                p0: worktree?.name ?? project.name,
                p1:
                  runtime?.agent_definitions.find((item) => item.id === agent)?.name ??
                  agentNames[agent] ??
                  agent,
              })}
              title={tx("新建 {p0} 会话", {
                p0:
                  runtime?.agent_definitions.find((item) => item.id === agent)?.name ??
                  agentNames[agent] ??
                  agent,
              })}
              onClick={() => addSession(project.id, worktree?.id, agent)}
            >
              <SessionIcon agent={agent} />
            </button>
          ))}
        </div>
        <button
          className="icon-button row-more"
          aria-label={tx("更多操作：{p0}", { p0: worktree?.name ?? project.name })}
          title={tx("更多操作：{p0}", { p0: worktree?.name ?? project.name })}
          aria-haspopup="menu"
          aria-expanded={
            connectionMenu?.kind === (worktree ? "worktree" : "project") &&
            connectionMenu.id === (worktree?.id ?? project.id)
          }
          onClick={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            setPopover(null);
            setConnectionMenu({
              kind: worktree ? "worktree" : "project",
              id: worktree?.id ?? project.id,
              workspaceId: project.workspaceId!,
              trigger: event.currentTarget,
              x: bounds.right,
              y: bounds.top,
            });
          }}
        >
          <SidebarIcon name="more" />
        </button>
      </>
    );
  }
  function sessionRow(
    session: SessionConfig,
    roster: SessionRoster,
    depth = 0,
    breadcrumb?: string,
    active = false,
  ) {
    const completedUnread = unreadCompletedSessions.has(session.id);
    const selectedId = activeSessionId === undefined ? workspace?.selectedSession : activeSessionId;
    const selected = session.id === selectedId;
    return (
      <div
        key={session.id}
        className={`sidebar-row session-row${selected ? " selected" : ""}${completedUnread ? " completion-unread" : ""}`}
        style={{ "--depth": depth } as React.CSSProperties}
        onMouseDown={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
        onAuxClick={(event) => {
          if (event.button !== 1) return;
          event.preventDefault();
          event.stopPropagation();
          closeSession(session.id);
        }}
        onContextMenu={(event) => openMenu(event, "session", session.id, roster.id)}
      >
        <button
          className="row-label"
          disabled={active && activityDisabled}
          data-pane-drag-session={session.id}
          title={breadcrumb ? `${breadcrumb} / ${session.name}` : session.name}
          aria-current={selected ? "true" : undefined}
          onClick={() => {
            if (active) {
              onActivitySession(session.id);
              return;
            }
            update((previous) => selectSession(previous, session.id));
            onSessionViewed(session.id);
            focus();
          }}
        >
          <span className="session-icon-frame">
            <SessionIcon agent={session.agent ?? detectedAgents[session.id]} />
          </span>
          <span className="sidebar-row-name">{session.name}</span>
          {(session.agent || agentStates[session.id]) && (
            <AgentStatusIndicator state={agentStates[session.id]} />
          )}
          {splitGroup(roster, session.id) && (
            <span className="group-mark" title={tx("已分组")}>
              Ⅱ
            </span>
          )}
        </button>
        <button
          className="icon-button session-close row-close"
          aria-label={tx("关闭会话：{p0}", { p0: session.name })}
          title={tx("关闭会话")}
          onClick={() => closeSession(session.id)}
        >
          <ToolbarIcon name="close" />
        </button>
      </div>
    );
  }
  function projectChange(project: Project, change: (value: Project) => Project) {
    update((previous) => ({
      ...previous,
      projects: previous.projects.map((item) => (item.id === project.id ? change(item) : item)),
    }));
  }
  function projectTarget(sourceId: string, x: number, y: number) {
    const source = projectById.get(sourceId);
    if (!source) return null;
    for (const row of document.querySelectorAll<HTMLElement>(".folder-row[data-project-id]")) {
      const target = projectById.get(row.dataset.projectId ?? "");
      const box = row.getBoundingClientRect();
      if (
        target &&
        target.id !== sourceId &&
        target.workspaceId === source.workspaceId &&
        !!target.pinned === !!source.pinned &&
        activeProjectIds.has(target.id) === activeProjectIds.has(source.id) &&
        x >= box.left &&
        x <= box.right &&
        y >= box.top &&
        y <= box.bottom
      )
        return { id: target.id, after: y > box.top + box.height / 2 };
    }
    return null;
  }
  function selectFolder(project: Project, worktree?: Worktree) {
    if (onSelectProject) onSelectProject(project.id, worktree?.id);
    else {
      update((previous) =>
        selectProject(
          switchWorkspace(previous, project.workspaceId ?? "local"),
          project.id,
          worktree?.id,
        ),
      );
      focus();
    }
  }
  function openActiveProject(project: Project, worktree?: Worktree) {
    const sessions = worktree
      ? project.sessions.filter((session) => session.worktreeId === worktree.id)
      : project.sessions;
    const session = sessions.find((item) => item.id === workspace?.selectedSession) ?? sessions[0];
    if (session) onActivitySession(session.id);
    else selectFolder(project, worktree);
  }
  function projectColorMark(project: Project, worktree?: Worktree) {
    if (shownView !== "all" || worktree || !project.colorGroup) return null;
    const label = tx("项目颜色：{color}", { color: projectColorLabel(project.colorGroup) });
    return (
      <span
        className="project-color-dot"
        data-color={project.colorGroup}
        role="img"
        aria-label={label}
        title={label}
      />
    );
  }
  function folderRow(project: Project, depth: number, worktree?: Worktree) {
    const item = worktree ?? project;
    const runLanguage = runRoots.get(projectRunRootKey(worktree?.path ?? project.directory));
    const runLabel = runLanguage
      ? `${languageLabel(runLanguage)} · ${tx("运行中")}${projectRuns?.stale ? ` · ${tx("运行状态暂不可用")}` : ""}`
      : undefined;
    const active = activeProjectIds.has(project.id);
    const hasOpenSessions = worktree
      ? project.sessions.some((session) => session.worktreeId === worktree.id)
      : project.sessions.length > 0;
    const folded = folderCollapsed(project, worktree);
    const selected =
      workspace?.selectedProject === project.id &&
      (workspace.selectedWorktree ?? undefined) === worktree?.id &&
      !workspace.selectedSession;
    return (
      <div
        className={`sidebar-row folder-row${selected ? " selected" : ""}${!worktree && projectDrop?.id === project.id ? (projectDrop.after ? " project-drop-after" : " project-drop-before") : ""}`}
        ref={selected ? revealSelectedFolder : undefined}
        data-project-id={worktree ? undefined : project.id}
        style={{ "--depth": depth } as React.CSSProperties}
        onPointerEnter={(event) => showQuickActions(event.currentTarget)}
        onPointerLeave={(event) => {
          if (!event.currentTarget.contains(document.activeElement)) hideQuickActions();
        }}
        onFocusCapture={(event) => {
          if (!(event.target as HTMLElement).closest(".row-more"))
            showQuickActions(event.currentTarget);
        }}
        onBlurCapture={(event) => {
          if (
            !event.currentTarget.contains(event.relatedTarget as Node | null) &&
            !event.currentTarget.matches(":hover")
          )
            hideQuickActions();
        }}
        onContextMenu={(event) =>
          openMenu(event, worktree ? "worktree" : "project", item.id, project.id)
        }
      >
        <button
          className="row-label"
          disabled={activityDisabled}
          aria-expanded={!folded}
          aria-description={hasOpenSessions ? tx("有未关闭的会话") : undefined}
          onPointerDown={
            worktree
              ? undefined
              : (event) => {
                  if (event.button !== 0) return;
                  suppressProjectClick.current = false;
                  draggedProject.current = {
                    id: project.id,
                    x: event.clientX,
                    y: event.clientY,
                    moved: false,
                  };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }
          }
          onPointerMove={
            worktree
              ? undefined
              : (event) => {
                  const drag = draggedProject.current;
                  if (!drag) return;
                  if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5 && !drag.moved)
                    return;
                  drag.moved = true;
                  suppressProjectClick.current = true;
                  setProjectDrop(projectTarget(drag.id, event.clientX, event.clientY));
                }
          }
          onPointerUp={
            worktree
              ? undefined
              : (event) => {
                  const drag = draggedProject.current;
                  const target = drag?.moved
                    ? projectTarget(drag.id, event.clientX, event.clientY)
                    : null;
                  draggedProject.current = null;
                  setProjectDrop(null);
                  if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  if (!drag || !target) return;
                  try {
                    if (settings.projectOrder !== "manual")
                      save({ ...settings, projectOrder: "manual" }, runtime?.platform === "macos");
                    update((previous) => {
                      if (settings.projectOrder === "manual")
                        return reorderProject(
                          previous,
                          drag.id,
                          target.id,
                          target.after,
                          activeProjectIds,
                        );
                      // Preserve the visible order when switching from alphabetical to manual sorting.
                      // 从按名称排序切换为手动排序时保留已显示的顺序。
                      const owner = projectById.get(drag.id)?.workspaceId;
                      const visible =
                        shownView === "all"
                          ? allProjects
                          : (projectsByWorkspace.get(owner ?? "local") ?? []);
                      const current = new Map(previous.projects.map((item) => [item.id, item]));
                      const visibleIds = new Set(visible.map((item) => item.id));
                      const ordered = visible.flatMap((item) =>
                        current.has(item.id) ? [current.get(item.id)!] : [],
                      );
                      let index = 0;
                      const baseline = {
                        ...previous,
                        projects: previous.projects.map((item) =>
                          visibleIds.has(item.id) ? ordered[index++] : item,
                        ),
                      };
                      return reorderProject(
                        baseline,
                        drag.id,
                        target.id,
                        target.after,
                        activeProjectIds,
                      );
                    });
                    setDragError("");
                  } catch (reason) {
                    setDragError(String(reason));
                  }
                }
          }
          onLostPointerCapture={() => {
            draggedProject.current = null;
            setProjectDrop(null);
          }}
          onPointerCancel={() => {
            draggedProject.current = null;
            setProjectDrop(null);
          }}
          title={
            worktree
              ? `${worktree.name} — ${displayLocalPath(worktree.path)}${worktree.missing ? tx(" — 目录不可用") : ""}`
              : `${project.name} — ${displayLocalPath(project.directory)}${project.directoryMissing ? tx(" — 目录不可用") : ""}`
          }
          aria-label={runLabel ? `${item.name} · ${runLabel}` : undefined}
          onClick={() => {
            if (!worktree && suppressProjectClick.current) {
              suppressProjectClick.current = false;
              return;
            }
            if (active) {
              setActiveFolded((previous) => ({
                ...previous,
                [activeKey(project, worktree)]: !folded,
              }));
            } else {
              projectChange(project, (value) =>
                worktree
                  ? {
                      ...value,
                      worktrees: value.worktrees?.map((entry) =>
                        entry.id === worktree.id ? { ...entry, collapsed: !folded } : entry,
                      ),
                    }
                  : { ...value, collapsed: !folded },
              );
            }
            openActiveProject(project, worktree);
          }}
        >
          <span
            className="sidebar-resource-icon"
            title={runLabel}
            data-resource-active={(worktree ? hasOpenSessions : active) || undefined}
            aria-hidden="true"
          >
            {runLanguage ? (
              <ToolbarIcon name={runLanguage} running />
            ) : (
              <SidebarIcon name={folded ? "folderClosed" : "folder"} />
            )}
          </span>
          <span className="sidebar-row-name">{item.name}</span>
          {projectColorMark(project, worktree)}
          {worktree && (
            <span className="worktree-mark">
              <SidebarIcon name="branch" />
            </span>
          )}
          {(worktree?.missing || (!worktree && project.directoryMissing)) && (
            <span className="missing-mark" title={tx("目录不可用")}>
              !
            </span>
          )}
        </button>
        {quickActions(project, worktree)}
      </div>
    );
  }
  function runRows(directory: string, depth: number) {
    return runningTasksByRoot
      .get(projectRunRootKey(directory))
      ?.map((task) => (
        <RunTaskRow
          key={task.spec.id}
          task={task}
          depth={depth}
          active={activeRunTask === task.spec.id}
          onOpen={() => onOpenRun?.(task)}
          onStop={() => onStopRun?.(task)}
          onRestart={() => onRestartRun?.(task)}
        />
      ));
  }
  function worktreeBlock(project: Project, worktree: Worktree, pinnedParent = false, depth = 0) {
    const roster = rosterById.get(project.id);
    if (!roster) return null;
    return (
      <div key={worktree.id}>
        {folderRow(project, depth, worktree)}
        {!folderCollapsed(project, worktree) && runRows(worktree.path, depth + 1)}
        {!folderCollapsed(project, worktree) &&
          ordered(
            project.sessions.filter(
              (session) =>
                session.worktreeId === worktree.id &&
                (project.sessions.length > 0 || pinnedParent || worktree.pinned || !session.pinned),
            ),
          ).map((session) =>
            sessionRow(
              session,
              roster,
              depth + 1,
              `${project.name}/${worktree.name}`,
              project.sessions.length > 0,
            ),
          )}
      </div>
    );
  }
  function projectBlock(project: Project) {
    const roster = rosterById.get(project.id);
    if (!roster) return null;
    return (
      <div key={project.id}>
        {folderRow(project, 0)}
        {!folderCollapsed(project) && (
          <>
            {runRows(project.directory, 1)}
            {ordered(project.sessions.filter((session) => !session.worktreeId)).map((session) =>
              sessionRow(session, roster, 1, project.name, project.sessions.length > 0),
            )}
            {ordered(
              (project.worktrees ?? []).filter(
                (worktree) =>
                  shownView === "all" ||
                  activeProjectIds.has(project.id) ||
                  project.pinned ||
                  !worktree.pinned,
              ),
            ).map((worktree) =>
              worktreeBlock(project, worktree, project.pinned || shownView === "all", 1),
            )}
          </>
        )}
      </div>
    );
  }
  function projectShortcut(project: Project, worktree?: Worktree) {
    const name = worktree ? `${project.name} / ${worktree.name}` : project.name;
    const path = displayLocalPath(worktree?.path ?? project.directory);
    return (
      <div
        key={worktree?.id ?? project.id}
        className="sidebar-row"
        onContextMenu={(event) =>
          openMenu(event, worktree ? "worktree" : "project", worktree?.id ?? project.id, project.id)
        }
      >
        <button
          className="row-label"
          disabled={activityDisabled}
          title={`${name} — ${path}`}
          onClick={() => selectFolder(project, worktree)}
        >
          <span className="sidebar-resource-icon">
            <SidebarIcon name={worktree ? "branch" : "folderClosed"} />
          </span>
          <span className="sidebar-row-name">{name}</span>
          {projectColorMark(project, worktree)}
          {worktree?.missing && (
            <span className="missing-mark" title={tx("目录不可用")}>
              !
            </span>
          )}
        </button>
      </div>
    );
  }
  const inWorkspaceList = (project: Project) =>
    !activeProjectIds.has(project.id) && !runningProjectIds.has(project.id);
  const inactiveProjects = projects.filter(inWorkspaceList);
  const activeProjects = (shownView === "all" ? allProjects : projects).filter((project) =>
    activeProjectIds.has(project.id),
  );
  const pinned: ReactNode[] = inactiveProjects
    .filter((project) => project.pinned)
    .map(projectBlock);
  for (const project of inactiveProjects.filter((project) => !project.pinned)) {
    pinned.push(
      ...ordered(project.worktrees ?? [])
        .filter((worktree) => worktree.pinned)
        .map((worktree) => worktreeBlock(project, worktree)),
    );
  }
  const pinnedLoose: ReactNode[] = [];
  for (const roster of rosters) {
    const project = roster.projectId === null ? undefined : projectById.get(roster.projectId);
    if (roster.kind === "ssh" || project?.pinned || project?.sessions.length) continue;
    for (const session of roster.sessions.filter(
      (session) =>
        session.pinned &&
        !project?.worktrees?.find((worktree) => worktree.id === session.worktreeId)?.pinned,
    )) {
      (roster.projectId === null ? pinnedLoose : pinned).push(
        sessionRow(
          session,
          roster,
          0,
          project?.name ?? (roster.kind === "chats" ? tx("聊天") : tx("终端")),
        ),
      );
    }
  }
  const allPinned: ReactNode[] = [];
  const allChanged: ReactNode[] = [];
  const projectsByColor = new Map<ProjectColor, ReactNode[]>();
  if (shownView === "all") {
    for (const project of allProjects) {
      const worktrees = ordered(project.worktrees ?? []);
      if (project.colorGroup) {
        const rows = projectsByColor.get(project.colorGroup);
        if (rows) rows.push(projectShortcut(project));
        else projectsByColor.set(project.colorGroup, [projectShortcut(project)]);
      }
      if (project.pinned) allPinned.push(projectShortcut(project));
      for (const worktree of worktrees)
        if (worktree.pinned) allPinned.push(projectShortcut(project, worktree));
      if (gitChanges?.paths.has(project.directory)) allChanged.push(projectShortcut(project));
      for (const worktree of worktrees)
        if (gitChanges?.paths.has(worktree.path))
          allChanged.push(projectShortcut(project, worktree));
    }
    allPinned.push(...pinnedLoose);
  }
  function setSectionCollapsed(section: "active" | "pinned" | "projects", folded: boolean) {
    if (section === "active") {
      setActiveFolded((previous) => ({
        ...previous,
        ...Object.fromEntries(
          activeProjects.flatMap((project) => [
            [activeKey(project), folded],
            ...(project.worktrees ?? []).map((worktree) => [activeKey(project, worktree), folded]),
          ]),
        ),
      }));
      return;
    }
    update((previous) => ({
      ...previous,
      projects: previous.projects.map((project) => {
        if (project.workspaceId !== previous.selectedWorkspace || activeProjectIds.has(project.id))
          return project;
        const inSection = !!project.pinned === (section === "pinned");
        return {
          ...project,
          collapsed: inSection ? folded : project.collapsed,
          // Pinned worktrees of unpinned projects belong to the pinned section.
          // 未置顶项目中的置顶 Worktree 属于已固定区域。
          worktrees: project.worktrees?.map((worktree) =>
            (project.pinned || worktree.pinned ? "pinned" : "projects") === section
              ? { ...worktree, collapsed: folded }
              : worktree,
          ),
        };
      }),
    }));
  }
  function sectionFolders(section: "active" | "pinned" | "projects") {
    if (section === "active")
      return activeProjects.flatMap((project) => [
        { collapsed: folderCollapsed(project) },
        ...(project.worktrees ?? []).map((worktree) => ({
          collapsed: folderCollapsed(project, worktree),
        })),
      ]);
    const roots = inactiveProjects.filter((project) => !!project.pinned === (section === "pinned"));
    const pinnedWorktrees =
      section === "pinned"
        ? inactiveProjects
            .filter((project) => !project.pinned)
            .flatMap((project) => (project.worktrees ?? []).filter((worktree) => worktree.pinned))
        : [];
    return [...roots, ...pinnedWorktrees];
  }
  function sectionHeader(
    name: string,
    isCollapsed: boolean,
    toggle: () => void,
    section?: "active" | "pinned" | "projects",
    actions?: ReactNode,
    marker?: ReactNode,
  ) {
    const folders = section ? sectionFolders(section) : [];
    const allFoldersCollapsed = folders.length > 0 && folders.every((folder) => folder.collapsed);
    return (
      <div className="section-header">
        <button
          className="section-toggle"
          title={name}
          aria-expanded={!isCollapsed}
          onClick={toggle}
        >
          {marker}
          <span className="section-name">{name}</span>
          <span className={isCollapsed ? "" : "expanded"}>
            <SidebarIcon name="chevron" />
          </span>
        </button>
        {section && folders.length > 0 && (
          <button
            className="icon-button section-action"
            aria-label={tx("{p0}：{p1}项目会话", {
              p0: name,
              p1: allFoldersCollapsed ? tx("全部展开") : tx("全部折叠"),
            })}
            title={allFoldersCollapsed ? tx("全部展开项目会话") : tx("全部折叠项目会话")}
            aria-expanded={!allFoldersCollapsed}
            onClick={() => setSectionCollapsed(section, !allFoldersCollapsed)}
          >
            <ToolbarIcon name={allFoldersCollapsed ? "expandAll" : "collapseAll"} />
          </button>
        )}
        {actions && <div className="section-header-actions">{actions}</div>}
      </div>
    );
  }
  function overviewSection(
    name: string,
    section: "pinned" | "git" | `color-${ProjectColor}`,
    rows: ReactNode[],
    color?: ProjectColor,
  ) {
    if (!rows.length) return null;
    const clearLabel = color && tx("清除{color}分组的全部标记", { color: name });
    return (
      <section key={section} className="sidebar-section" aria-label={name} data-color-group={color}>
        {sectionHeader(
          name,
          !!collapsed[section],
          () => setCollapsed((value) => ({ ...value, [section]: !value[section] })),
          undefined,
          color && (
            <button
              type="button"
              className="icon-button section-action color-group-clear"
              aria-label={clearLabel}
              title={clearLabel}
              onClick={(event) => {
                const saved = update((previous) => ({
                  ...previous,
                  projects: previous.projects.map((project) =>
                    project.colorGroup === color ? { ...project, colorGroup: undefined } : project,
                  ),
                }));
                if (saved !== false && document.activeElement === event.currentTarget)
                  allNavigation.current?.focus({ preventScroll: true });
              }}
            >
              <ToolbarIcon name="close" plain />
            </button>
          ),
          color && <span className="project-color-dot" data-color={color} aria-hidden="true" />,
        )}
        {!collapsed[section] && rows}
      </section>
    );
  }
  function activeSection() {
    if (!activeProjects.length) return null;
    return (
      <section className="sidebar-section" aria-label={tx("活动")}>
        {sectionHeader(
          tx("活动"),
          !!collapsed.active,
          () => setCollapsed((value) => ({ ...value, active: !value.active })),
          "active",
        )}
        {!collapsed.active && activeProjects.map(projectBlock)}
      </section>
    );
  }
  function looseSection(kind: "terminals" | "chats") {
    const roster = rosters.find((roster) => roster.kind === kind);
    if (!group || !roster || !roster.sessions.some((session) => !session.pinned)) return null;
    const folded = kind === "terminals" ? group.terminalsCollapsed : group.chatsCollapsed;
    return (
      <section
        className="sidebar-section"
        aria-label={kind === "terminals" ? tx("独立终端") : tx("聊天")}
      >
        {sectionHeader(kind === "terminals" ? tx("终端") : tx("聊天"), !!folded, () =>
          update((previous) => ({
            ...previous,
            groups: previous.groups?.map((item) =>
              item.id !== group.id
                ? item
                : kind === "terminals"
                  ? { ...item, terminalsCollapsed: !folded }
                  : { ...item, chatsCollapsed: !folded },
            ),
          })),
        )}
        {!folded &&
          roster.sessions
            .filter((session) => !session.pinned)
            .map((session) => sessionRow(session, roster))}
      </section>
    );
  }
  function togglePopover(event: MouseEvent<HTMLButtonElement>, value: "workspace" | "add") {
    setConnectionMenu(null);
    triggerRef.current = event.currentTarget;
    setPopover((previous) => (previous === value ? null : value));
  }
  function act(action: () => void) {
    setPopover(null);
    action();
  }
  const activeView = agentConfig?.active
    ? "agent-config"
    : notes?.active
      ? "notes"
      : codeStructure?.active
        ? "structure"
        : shownView;
  function navigationButton(
    view: Exclude<SidebarView, "all"> | "notes" | "agent-config" | "structure",
    name: string,
    caption: string,
    icon: ReactNode,
  ) {
    const selected = view === activeView || (view === "projects" && activeView === "all");
    return (
      <button
        type="button"
        data-caption={caption}
        className={`sidebar-rail-button${view === "structure" ? " code-structure-launcher" : ""}`}
        aria-label={name}
        title={name}
        aria-pressed={selected}
        aria-expanded={view === "agent-config" ? undefined : selected && visible}
        aria-controls={
          view === "agent-config"
            ? agentConfig?.active
              ? "agent-config"
              : undefined
            : "sidebar-main"
        }
        disabled={
          (view === "structure" && codeStructure?.disabled) ||
          ((view === "notes" || view === "agent-config") && !runtime) ||
          notes?.busy ||
          agentConfig?.busy
        }
        onClick={async () => {
          setPopover(null);
          setConnectionMenu(null);
          if (selected && view !== "agent-config") {
            toggleVisibility();
            return;
          }
          if (notes && !(await notes.setVisible(view === "notes"))) return;
          if (view === "structure") {
            codeStructure?.onOpen();
            return;
          }
          codeStructure?.onClose();
          if (view === "agent-config") {
            await agentConfig?.setVisible(true);
            return;
          }
          if (agentConfig?.active) await agentConfig.setVisible(false);
          if (view !== "notes") setSidebarView(view === "projects" ? projectScope.current : view);
          if (!visible) toggleVisibility();
        }}
      >
        {icon}
      </button>
    );
  }
  const addButton = (
    <button
      className="sidebar-add toolbar-icon-button"
      disabled={!runtime || !workspace}
      aria-label={tx("添加项目或会话")}
      title={tx("添加项目或会话")}
      aria-haspopup="menu"
      aria-expanded={popover === "add"}
      onClick={(event) => togglePopover(event, "add")}
    >
      <SidebarIcon name="plus" />
    </button>
  );
  const addAction = <div className="sidebar-top-actions">{addButton}</div>;
  const directoryRoot = group?.directoryRoot;
  const directoryStatus = group && directoryStatuses?.[group.id];
  const directoryRootControls = group && directoryRoot && (
    <div className="sidebar-directory-root">
      <div className="sidebar-directory-root-heading">
        <span title={displayLocalPath(directoryRoot)}>{displayLocalPath(directoryRoot)}</span>
        <button
          className="toolbar-icon-button"
          title={tx("刷新目录")}
          aria-label={tx("刷新目录")}
          disabled={directoryStatus?.scanning}
          onClick={() => refreshDirectoryWorkspace?.(group.id)}
        >
          <span aria-hidden="true">↻</span>
        </button>
        <button
          className="toolbar-icon-button"
          title={tx("打开根目录")}
          aria-label={tx("打开根目录")}
          onClick={() => revealDirectoryRoot?.(directoryRoot)}
        >
          <SidebarIcon name="folder" />
        </button>
      </div>
      {directoryStatus?.error && (
        <p
          role="status"
          className="sidebar-workspace-empty"
          title={localizeMessage(directoryStatus.error)}
        >
          {tx("目录不可用")}
        </p>
      )}
    </div>
  );
  const header = (
    <div className="sidebar-header" data-tauri-drag-region>
      <button
        className="workspace-switcher"
        disabled={!workspace}
        aria-label={tx("切换工作区")}
        aria-haspopup="menu"
        aria-expanded={popover === "workspace"}
        title={group?.name}
        onClick={(event) => togglePopover(event, "workspace")}
      >
        <span>{group?.name ?? tx("工作区")}</span>
      </button>
      {addAction}
    </div>
  );
  return (
    <aside
      id="workspace-sidebar"
      className="sidebar"
      data-sidebar-style="navigation"
      data-sidebar-collapsed={!visible || undefined}
      aria-label={tx("工作区")}
    >
      {headerHost && createPortal(header, headerHost)}
      {resizeHandle}
      <nav className="sidebar-rail" aria-label={tx("侧栏导航")}>
        {!visible && headerHost === undefined && addAction}
        <div className="sidebar-rail-items">
          {navigationButton(
            "projects",
            tx("项目与会话"),
            english ? "Project" : tx("项目"),
            <SidebarIcon name="folder" />,
          )}
          {codeStructure &&
            navigationButton(
              "structure",
              tx("文件结构"),
              english ? "Outline" : tx("结构"),
              <SidebarIcon name="structure" />,
            )}
          {(viewAvailable.ssh ||
            viewAvailable.redis ||
            viewAvailable.database ||
            notes ||
            agentConfig) && <div className="sidebar-rail-divider" aria-hidden="true" />}
          {viewAvailable.ssh &&
            navigationButton("ssh", tx("SSH 连接"), "SSH", <SidebarIcon name="terminal" />)}
          {viewAvailable.database &&
            navigationButton(
              "database",
              tx("数据库连接"),
              english ? "DB" : tx("数据库"),
              <SidebarIcon name="sqlDatabase" />,
            )}
          {viewAvailable.redis &&
            navigationButton("redis", tx("Redis 连接"), "Redis", <SidebarIcon name="database" />)}
          {notes &&
            navigationButton(
              "notes",
              tx("记事本"),
              english ? tx("笔记") : tx("记事本"),
              <SidebarIcon name="notebook" />,
            )}
          {agentConfig &&
            navigationButton(
              "agent-config",
              tx("全局配置"),
              english ? "Config" : tx("配置"),
              <SidebarIcon name="agentConfig" />,
            )}
          {onManageAgents && (
            <button
              type="button"
              className="sidebar-rail-button"
              data-caption="Agent"
              aria-label={tx("Agent 管理")}
              title={tx("Agent 管理")}
              aria-haspopup="dialog"
              onClick={onManageAgents}
            >
              <ToolbarIcon name="agent" />
            </button>
          )}
        </div>
        {runActions && <div className="sidebar-rail-footer">{runActions}</div>}
      </nav>
      <div id="sidebar-main" className="sidebar-main" hidden={!visible}>
        {headerHost === undefined && visible && header}
        {notes?.active ? (
          <div id="sidebar-sections" className="notes-sidebar-container">
            {visible && <NotesList notes={notes} />}
          </div>
        ) : null}
        {visible && codeStructure?.active && codeStructure.content}
        {(activeView === "all" || activeView === "projects") && (
          <div className="sidebar-project-scope" role="group" aria-label={tx("项目范围")}>
            <button
              ref={allNavigation}
              type="button"
              aria-pressed={shownView === "all"}
              title={tx("全部工作区")}
              onClick={() => setSidebarView("all")}
            >
              {tx("全部")}
            </button>
            <button
              type="button"
              aria-pressed={shownView === "projects"}
              title={tx("当前工作区")}
              onClick={() => setSidebarView("projects")}
            >
              {tx("当前")}
            </button>
          </div>
        )}
        <nav
          id={notes?.active ? undefined : "sidebar-sections"}
          hidden={!!notes?.active || !!codeStructure?.active}
          className="project-list"
          aria-label={tx("项目与会话")}
        >
          {shownView === "all" && (
            <>
              {projectColors.map((color) =>
                overviewSection(
                  projectColorLabel(color),
                  `color-${color}`,
                  projectsByColor.get(color) ?? [],
                  color,
                ),
              )}
              {overviewSection(tx("已固定"), "pinned", allPinned)}
              {activeSection()}
              {overviewSection(tx("Git 改动"), "git", allChanged)}
            </>
          )}
          {shownView === "projects" && activeSection()}
          {shownView === "projects" && pinned.length + pinnedLoose.length > 0 && (
            <section className="sidebar-section" aria-label={tx("已固定")}>
              {sectionHeader(
                tx("已固定"),
                !!collapsed.pinned,
                () => setCollapsed((value) => ({ ...value, pinned: !value.pinned })),
                "pinned",
              )}
              {!collapsed.pinned && [...pinned, ...pinnedLoose]}
            </section>
          )}
          {shownView === "projects" && directoryRootControls}
          {shownView === "all" &&
            workspace?.groups?.map((owner) => {
              const folded = foldedWorkspaces.has(owner.id);
              const owned = (projectsByWorkspace.get(owner.id) ?? []).filter(inWorkspaceList);
              return (
                <section
                  key={owner.id}
                  className="sidebar-section sidebar-workspace-group"
                  data-workspace-group={owner.id}
                  aria-label={owner.name}
                >
                  {sectionHeader(owner.name, folded, () =>
                    setFoldedWorkspaces((previous) => {
                      const next = new Set(previous);
                      if (next.has(owner.id)) next.delete(owner.id);
                      else next.add(owner.id);
                      return next;
                    }),
                  )}
                  {!folded && owner.id === group?.id && directoryRootControls}
                  {!folded &&
                    (owned.length ? (
                      owned.map(projectBlock)
                    ) : (
                      <p className="sidebar-workspace-empty">{tx("暂无项目")}</p>
                    ))}
                </section>
              );
            })}
          {shownView === "all" && !!gitChanges?.failures && (
            <p className="sidebar-workspace-empty" role="status">
              {tx("无法读取 {count} 个目录的 Git 状态。", { count: gitChanges.failures })}
            </p>
          )}
          {dragError && <p role="alert">{localizeMessage(dragError)}</p>}
          {shownView === "ssh" && addSsh && (
            <section className="sidebar-section" aria-label={tx("SSH")}>
              {sectionHeader(
                tx("SSH"),
                !!collapsed.ssh,
                () => setCollapsed((value) => ({ ...value, ssh: !value.ssh })),
                undefined,
                <button
                  className="icon-button"
                  aria-label={tx("添加 SSH 连接")}
                  title={tx("添加 SSH 连接")}
                  disabled={!runtime}
                  onClick={addSsh}
                >
                  <SidebarIcon name="plus" />
                </button>,
              )}
              {!collapsed.ssh && (
                <div className="ssh-sidebar-tools">
                  {quickSsh && (
                    <button disabled={!runtime || activityDisabled} onClick={quickSsh}>
                      {tx("快速 SSH 连接")}
                    </button>
                  )}
                  <input
                    type="search"
                    aria-label={tx("搜索 SSH 主机")}
                    placeholder={tx("搜索 SSH 主机")}
                    value={sshQuery}
                    onChange={(event) => setSshQuery(event.target.value)}
                  />
                  {sshQuery.trim() &&
                    !sshConnections.some(({ connection }) => matchesSsh(connection, sshQuery)) && (
                      <p className="muted">{tx("没有匹配的 SSH 主机")}</p>
                    )}
                </div>
              )}
              {!collapsed.ssh &&
                sshConnections
                  .filter(({ connection }) => matchesSsh(connection, sshQuery))
                  .map(({ connection, workspaceId }) => {
                    const roster = rosterById.get(`ssh:${connection.id}`)!;
                    return (
                      <div key={connection.id} className="ssh-connection">
                        <div
                          className="sidebar-row"
                          onContextMenu={(event) =>
                            openConnectionMenu(event, "ssh", connection.id, workspaceId)
                          }
                          onKeyDown={(event) =>
                            openConnectionMenu(event, "ssh", connection.id, workspaceId)
                          }
                        >
                          <button
                            className="row-label"
                            title={`${connection.name} — ${connection.host} · ${connection.root || tx("服务端登录目录")}`}
                            aria-description={
                              connection.sessions.length ? tx("有未关闭的会话") : undefined
                            }
                            disabled={activityDisabled}
                            onClick={() => selectSsh?.(connection)}
                          >
                            <span
                              className="sidebar-resource-icon"
                              data-resource-active={connection.sessions.length > 0 || undefined}
                              aria-hidden="true"
                            >
                              <SessionIcon />
                            </span>
                            <span className="sidebar-row-name">
                              {connection.name}
                              {connection.temporary ? " · " + tx("临时") : ""}
                            </span>
                          </button>
                          <button
                            className="icon-button row-close"
                            aria-label={tx("移除 SSH 连接：{p0}", { p0: connection.name })}
                            title={tx("移除 SSH 连接")}
                            disabled={!canRemoveSsh?.(connection)}
                            onClick={() => setRemoval({ kind: "ssh", connection, workspaceId })}
                          >
                            <ToolbarIcon name="close" />
                          </button>
                        </div>
                        {ordered(connection.sessions).map((session) =>
                          sessionRow(session, roster, 1, connection.name, true),
                        )}
                      </div>
                    );
                  })}
            </section>
          )}
          {shownView === "redis" && addRedis && (
            <section className="sidebar-section" aria-label={tx("Redis")}>
              {sectionHeader(
                tx("Redis"),
                !!collapsed.redis,
                () => setCollapsed((value) => ({ ...value, redis: !value.redis })),
                undefined,
                <button
                  className="icon-button"
                  aria-label={tx("添加 Redis 连接")}
                  title={tx("添加 Redis 连接")}
                  disabled={!runtime}
                  onClick={addRedis}
                >
                  <SidebarIcon name="plus" />
                </button>,
              )}
              {!collapsed.redis &&
                redisConnections.map(({ connection, workspaceId }) => {
                  const status = redisStatuses[connection.id];
                  const retained = status?.connected || status?.dirty || status?.opening;
                  return (
                    <div
                      className={`sidebar-row${selectedRedisId === connection.id ? " selected" : ""}`}
                      key={connection.id}
                      onContextMenu={(event) =>
                        openConnectionMenu(event, "redis", connection.id, workspaceId)
                      }
                      onKeyDown={(event) =>
                        openConnectionMenu(event, "redis", connection.id, workspaceId)
                      }
                    >
                      <button
                        className="row-label"
                        title={`${connection.name} — ${connection.host}:${connection.port}`}
                        aria-description={status?.connected ? tx("已连接") : undefined}
                        disabled={activityDisabled}
                        onClick={() => selectRedis?.(connection)}
                      >
                        <span
                          className="sidebar-resource-icon"
                          data-resource-active={status?.connected || undefined}
                          aria-hidden="true"
                        >
                          <span
                            className="redis-sidebar-icon"
                            data-connected={status?.connected || undefined}
                          >
                            {"R"}
                          </span>
                        </span>
                        <span className="sidebar-row-name">
                          {connection.name}
                          {status?.dirty ? " *" : ""}
                        </span>
                      </button>
                      <button
                        className="icon-button row-close"
                        title={tx("移除 Redis 连接")}
                        aria-label={tx("移除 Redis 连接：{name}", { name: connection.name })}
                        disabled={!!retained}
                        onClick={() => setRemoval({ kind: "redis", connection, workspaceId })}
                      >
                        <ToolbarIcon name="close" />
                      </button>
                    </div>
                  );
                })}
            </section>
          )}
          {shownView === "database" && addDatabase && (
            <section className="sidebar-section" aria-label={tx("数据库")}>
              {sectionHeader(
                tx("数据库"),
                !!collapsed.database,
                () => setCollapsed((value) => ({ ...value, database: !value.database })),
                undefined,
                <button
                  className="icon-button"
                  aria-label={tx("添加数据库连接")}
                  title={tx("添加数据库连接")}
                  disabled={!runtime}
                  onClick={addDatabase}
                >
                  <SidebarIcon name="plus" />
                </button>,
              )}
              {!collapsed.database &&
                databaseConnections.map(({ connection, workspaceId }) => {
                  const status = databaseStatuses[connection.id];
                  const retained = status?.connected || status?.busy || status?.dirty;
                  return (
                    <div
                      className={`sidebar-row${selectedDatabaseId === connection.id ? " selected" : ""}`}
                      key={connection.id}
                      onContextMenu={(event) =>
                        openConnectionMenu(event, "database", connection.id, workspaceId)
                      }
                      onKeyDown={(event) =>
                        openConnectionMenu(event, "database", connection.id, workspaceId)
                      }
                    >
                      <button
                        className="row-label"
                        title={`${databaseEnvironmentLabel(connection.environment)} · ${connection.name} — ${connection.host}:${connection.port}`}
                        aria-description={status?.connected ? tx("已连接") : undefined}
                        disabled={activityDisabled}
                        onClick={() => selectDatabase?.(connection)}
                      >
                        <span
                          className="sidebar-resource-icon"
                          data-resource-active={status?.connected || undefined}
                          aria-hidden="true"
                        >
                          <SidebarIcon name="sqlDatabase" />
                        </span>
                        <span
                          className="db-environment"
                          data-environment={connection.environment ?? "development"}
                        >
                          {databaseEnvironmentLabel(connection.environment)}
                        </span>
                        <span className="sidebar-row-name">
                          {connection.name}
                          {status?.dirty ? " *" : ""}
                        </span>
                      </button>
                      <button
                        className="icon-button row-close"
                        title={tx("移除数据库连接")}
                        aria-label={tx("移除数据库连接：{name}", { name: connection.name })}
                        disabled={!!retained}
                        onClick={() => setRemoval({ kind: "database", connection, workspaceId })}
                      >
                        <ToolbarIcon name="close" />
                      </button>
                    </div>
                  );
                })}
            </section>
          )}
          {showProjects && looseSection("terminals")}
          {showProjects && looseSection("chats")}
          {shownView === "projects" && (
            <section className="sidebar-section" aria-label={tx("项目")}>
              {sectionHeader(
                tx("项目"),
                !!collapsed.projects,
                () => setCollapsed((value) => ({ ...value, projects: !value.projects })),
                "projects",
              )}
              {!collapsed.projects &&
                inactiveProjects.filter((project) => !project.pinned).map(projectBlock)}
              {!projects.length && !group?.directoryRoot && (
                <button className="sidebar-empty" disabled={!runtime} onClick={addProject}>
                  {tx("添加项目…")}
                </button>
              )}
            </section>
          )}
        </nav>
      </div>
      {removal && (
        <dialog
          ref={removalDialog}
          className="name-dialog connection-removal-dialog"
          aria-labelledby="connection-removal-title"
          aria-describedby="connection-removal-description"
          onCancel={(event) => {
            event.preventDefault();
            setRemoval(null);
          }}
        >
          <h2 id="connection-removal-title">
            {removal.kind === "ssh"
              ? tx("移除 SSH 连接")
              : removal.kind === "redis"
                ? tx("移除 Redis 连接")
                : tx("移除数据库连接")}
          </h2>
          <p id="connection-removal-description">
            {tx("确定移除连接“{name}”？此操作会删除保存的连接配置及其已记住的密码。", {
              name: removal.connection.name,
            })}
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              confirmRemoval();
            }}
          >
            <div>
              <button ref={cancelRemoval} type="button" onClick={() => setRemoval(null)}>
                {tx("取消")}
              </button>
              <button className="danger" type="submit" disabled={!removalAllowed}>
                {tx("确认移除")}
              </button>
            </div>
          </form>
        </dialog>
      )}
      {connectionMenuVisible &&
        createPortal(
          <div
            ref={connectionMenuRef}
            role="menu"
            aria-label={tx("侧栏操作")}
            className="context-menu"
            style={{ maxWidth: "calc(100vw - 16px)" }}
            tabIndex={-1}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (event.key === "Tab") {
                setConnectionMenu(null);
                connectionMenu?.trigger.focus();
                return;
              }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const buttons = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
              );
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              buttons[
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                      buttons.length
              ]?.focus();
            }}
          >
            {connectionActions.map((action) => (
              <button
                key={action.label}
                role="menuitem"
                disabled={action.disabled}
                onClick={() => {
                  setConnectionMenu(null);
                  action.run();
                }}
              >
                {action.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
      {popover &&
        createPortal(
          <div
            ref={popoverRef}
            role="menu"
            aria-label={popover === "workspace" ? tx("工作区菜单") : tx("添加菜单")}
            className={`sidebar-popover context-menu ${popover}`}
            onKeyDown={(event) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(event.key)) return;
              if (event.key === "Tab") {
                setPopover(null);
                return;
              }
              event.preventDefault();
              const buttons = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
              );
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              buttons[
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                      buttons.length
              ]?.focus();
            }}
          >
            {popover === "workspace" ? (
              <>
                {[false, true].map((isDirectory) => {
                  const entries =
                    workspace?.groups
                      ?.map((item, index) => ({ item, index }))
                      .filter(({ item }) => !!item.directoryRoot === isDirectory) ?? [];
                  if (!entries.length) return null;
                  const label = isDirectory ? tx("目录工作区") : tx("逻辑工作区");
                  return (
                    <div key={label} role="group" aria-label={label}>
                      <div className="sidebar-shell-label" aria-hidden="true">
                        {label}
                      </div>
                      {entries.map(({ item, index }) => {
                        const mac = runtime?.platform === "macos";
                        const shortcut = workspaceNumberBinding(settings, index, mac);
                        return (
                          <button
                            key={item.id}
                            role="menuitemradio"
                            aria-checked={item.id === group?.id}
                            title={
                              item.directoryRoot ? displayLocalPath(item.directoryRoot) : item.name
                            }
                            aria-keyshortcuts={
                              shortcut ? `${mac ? "Meta" : "Control"}+${index + 1}` : undefined
                            }
                            onClick={() =>
                              act(() => {
                                if (onSwitchWorkspace) onSwitchWorkspace(item.id);
                                else update((previous) => switchWorkspace(previous, item.id));
                              })
                            }
                          >
                            <span className="menu-check">{item.id === group?.id ? "✓" : ""}</span>
                            <span className="workspace-menu-name">
                              <span>{item.name}</span>
                              {item.directoryRoot && (
                                <small>{displayLocalPath(item.directoryRoot)}</small>
                              )}
                            </span>
                            {shortcut && (
                              <kbd className="workspace-menu-shortcut">
                                {shortcutLabel(shortcut, mac)}
                              </kbd>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
                <hr />
                <button role="menuitem" onClick={() => act(newWorkspace)}>
                  {tx("新建逻辑工作区…")}
                </button>
                {addDirectoryWorkspace && (
                  <button
                    role="menuitem"
                    disabled={!runtime}
                    onClick={() => act(addDirectoryWorkspace)}
                  >
                    {tx("添加目录工作区…")}
                  </button>
                )}
                <button role="menuitem" onClick={() => act(renameWorkspace)}>
                  {tx("重命名工作区…")}
                </button>
                {manageWorkspaces && (
                  <button role="menuitem" disabled={!runtime} onClick={() => act(manageWorkspaces)}>
                    {tx("管理工作区")}
                  </button>
                )}
                {(workspace?.groups?.length ?? 0) > 1 &&
                  !group?.directoryRoot &&
                  !projects.length &&
                  !group?.sshConnections?.length &&
                  !group?.redisConnections?.length &&
                  !group?.databaseConnections?.length &&
                  !rosters.some((roster) => roster.sessions.length) && (
                    <button
                      role="menuitem"
                      onClick={() =>
                        act(() =>
                          update((previous) => {
                            const target = previous.groups?.find(
                              (item) => item.id !== previous.selectedWorkspace,
                            );
                            if (!target) return previous;
                            const next = switchWorkspace(previous, target.id);
                            return {
                              ...next,
                              groups: next.groups?.filter(
                                (item) => item.id !== previous.selectedWorkspace,
                              ),
                            };
                          }),
                        )
                      }
                    >
                      {tx("移除工作区")}
                    </button>
                  )}
              </>
            ) : (
              <>
                <button role="menuitem" onClick={() => act(() => addLoose("terminals"))}>
                  <SessionIcon />
                  {tx("新建终端")}
                </button>
                {newSessionShell && (
                  <div
                    className="sidebar-shell-options"
                    role="group"
                    aria-label={tx("新会话 Shell")}
                  >
                    <div className="sidebar-shell-label" aria-hidden="true">
                      {tx("新会话 Shell")}
                    </div>
                    {(
                      [
                        ["default", "PowerShell"],
                        ["cmd", tx("命令提示符")],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        role="menuitemradio"
                        aria-checked={newSessionShell.value === value}
                        onClick={() => newSessionShell.select(value)}
                      >
                        <span className="menu-check" aria-hidden="true">
                          {newSessionShell.value === value ? "✓" : ""}
                        </span>
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <button role="menuitem" onClick={() => act(addProject)}>
                  <SidebarIcon name="folder" />
                  {group?.directoryRoot ? tx("打开根目录") : tx("添加项目…")}
                </button>
                {addProjects && !group?.directoryRoot && (
                  <button role="menuitem" onClick={() => act(addProjects)}>
                    <SidebarIcon name="folder" />
                    {tx("批量添加项目")}
                  </button>
                )}
                {availableAgents(settings, runtime?.agents ?? []).map((agent) => (
                  <button
                    key={agent}
                    role="menuitem"
                    onClick={() => act(() => addLoose("chats", agent))}
                  >
                    <SessionIcon agent={agent} />
                    {tx("新建 {p0} 聊天", {
                      p0:
                        runtime?.agent_definitions.find((item) => item.id === agent)?.name ??
                        agentNames[agent] ??
                        agent,
                    })}
                  </button>
                ))}
                {addSsh && (
                  <button role="menuitem" onClick={() => act(addSsh)}>
                    <SessionIcon />
                    {tx("添加 SSH 连接")}
                  </button>
                )}
                {addRedis && (
                  <button role="menuitem" onClick={() => act(addRedis)}>
                    <SidebarIcon name="database" />
                    {tx("添加 Redis 连接")}
                  </button>
                )}
                {addDatabase && (
                  <button role="menuitem" onClick={() => act(addDatabase)}>
                    <SidebarIcon name="sqlDatabase" />
                    {tx("添加数据库连接")}
                  </button>
                )}
              </>
            )}
          </div>,
          document.body,
        )}
    </aside>
  );
}
