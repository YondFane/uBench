import type { DevPage } from "./types.ts";
import type { CommandId } from "../settings.ts";
import { sessionRosters, nextSessionToClose, type Workspace } from "../workspace.ts";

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

type Panel = { active: boolean; busy: boolean };
interface CommandContext {
  workspace: Workspace;
  agentConfig: Panel;
  notes: Panel;
  runFocused: boolean;
  fontAvailable: () => boolean;
  activeRedis: boolean;
  activeDatabase: boolean;
  opened: boolean;
  activeSessionId: boolean;
  activeGroup: boolean;
  activeSsh: boolean;
  showProjectTools: boolean;
  hasPath: boolean;
  selected: boolean;
  showToolRail: boolean;
  fileDirectory: boolean;
  chatAgent: boolean;
}
export function commandEnabled(
  id: CommandId,
  {
    workspace,
    agentConfig,
    notes,
    runFocused,
    fontAvailable,
    activeRedis,
    activeDatabase,
    opened,
    activeSessionId,
    activeGroup,
    activeSsh,
    showProjectTools,
    hasPath,
    selected,
    showToolRail,
    fileDirectory,
    chatAgent,
  }: CommandContext,
): boolean {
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
  if (runFocused) {
    if (id === "close" || id === "terminalSearch") return true;
    // While the run panel has focus, navigation must not switch the workspace terminal.
    // 运行面板有焦点时，导航命令不能切换工作区终端。
    if (javaPanelNavigationCommands.has(id)) return false;
  }
  if (id === "nextWorkspace" || id === "previousWorkspace")
    return (workspace.groups?.length ?? 0) > 1;
  if (id === "fontDecrease" || id === "fontIncrease") return fontAvailable();
  if (
    (activeRedis || activeDatabase) &&
    !["palette", "settings", "agents", "project", "terminal", "close", "toggleSidebar"].includes(id)
  )
    return false;
  if ((activeRedis || activeDatabase) && id === "close") return true;
  if (id === "next" || id === "previous")
    return !opened && sessionRosters(workspace).some((roster) => roster.sessions.length > 0);
  if (["splitRight", "splitDown", "terminalSearch"].includes(id)) return activeSessionId && !opened;
  if (["zoom", "ungroup", "left", "right", "up", "down"].includes(id))
    return activeGroup && !opened;
  if (id === "close") return !!opened || activeSsh || !!nextSessionToClose(workspace);
  if (id === "link") return activeSessionId && !opened;
  if (id === "search") return showProjectTools && hasPath && selected;
  if (["git", "github", "quick"].includes(id) && !showProjectTools) return false;
  if (id === "chat" && activeSsh) return false;
  if (id === "github") return !!selected;
  if (id === "files" || id === "toggleInspector")
    return showToolRail && (fileDirectory || activeSsh);
  if (id === "chat") return chatAgent;
  return true;
}

export function leavesTools(id: CommandId) {
  return [
    "quick",
    "files",
    "search",
    "git",
    "github",
    "terminal",
    "chat",
    "splitRight",
    "splitDown",
  ].includes(id);
}

type Panels =
  | "agentOpen"
  | "settingsOpen"
  | "settingsFromWorkspace"
  | "conflict"
  | "search"
  | "chatOpen"
  | "config"
  | "notes"
  | "database"
  | "redis"
  | "ssh"
  | "gitDockVisible"
  | "activeRunTab"
  | "gitOpen"
  | "gitDiffActive"
  | "githubOpen"
  | "filesOpen"
  | "documentOpen";
type Layout = Partial<Record<Panels, boolean>> & {
  panePage?: DevPage | null;
  toolPage?: DevPage | null;
  session?: "sessions" | "terminal" | null;
};
export function activeDeveloperPage({
  agentOpen,
  settingsOpen,
  settingsFromWorkspace,
  conflict,
  search,
  toolPage,
  chatOpen,
  config,
  notes,
  database,
  redis,
  ssh,
  panePage,
  gitDockVisible,
  activeRunTab,
  gitOpen,
  gitDiffActive,
  githubOpen,
  filesOpen,
  documentOpen,
  session,
}: Layout): DevPage {
  if (agentOpen) return "agents";
  if (settingsOpen) return settingsFromWorkspace ? "workspace" : "settings";
  if (conflict) return "conflicts";
  if (search) return "search";
  if (toolPage && (toolPage !== "sessions" || chatOpen)) return toolPage;
  if (config) return "config";
  if (notes) return "notes";
  if (database) return "database";
  if (redis) return "redis";
  if (ssh) return "ssh";
  // A side panel and a terminal can stay visible together. Navigate from the active pane.
  // 侧栏和终端可同时显示。翻页应跟随当前操作的区域。
  if (panePage === "branches" && gitDockVisible) return "branches";
  if (panePage === "run" && activeRunTab) return "run";
  if (panePage === "git" && (gitOpen || gitDiffActive)) return "git";
  if (panePage === "hosting" && githubOpen) return "hosting";
  if (panePage === "files" && (filesOpen || (documentOpen && !gitDiffActive))) return "files";
  if (gitDiffActive) return "git";
  if (documentOpen) return "files";
  if ((panePage === "sessions" || panePage === "terminal") && session) return session;
  if (gitDockVisible) return "branches";
  if (activeRunTab) return "run";
  if (gitOpen) return "git";
  if (githubOpen) return "hosting";
  return session ?? "terminal";
}
