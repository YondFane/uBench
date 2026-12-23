import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ProjectStore } from "../../lib/workbench/store";
import type {
  AgentInfo,
  AiPage,
  Attachment,
  DevPage,
  Incident,
  LogSample,
  Memory,
  Page,
  Seed,
  SummarySource,
  Task,
} from "../../lib/workbench/types";
import type { Project, WorkspaceGroup } from "../../lib/workspace";
import { Icon } from "./Icons";

export interface Host {
  directory: string;
  version: string;
  workspace: string;
  branch: string;
  current: DevPage;
  label: string;
  project: string;
  projects: Project[];
  selectWorkspace: (id: string) => void;
  workspaceGroups: Pick<WorkspaceGroup, "id" | "name">[];
  workspaceId: string;
  projectId?: string;
  worktreeId?: string;
  selectProject: (project: string, tree?: string) => void;
  addProject: () => void;
  open: (page: DevPage) => void;
  openRelated: (target: { trace: string } | { url: string }) => void;
  openFile: (path: string, line?: number, directory?: string) => void;
  goToTree: (path: string) => Promise<void>;
  changed: () => void;
  protect: (operation: () => Promise<void | (() => void)>) => void;
  platform: string;
  mac: boolean;
  windows: boolean;
  controls?: ReactNode;
  workspacePicker?: ReactNode;
  workspaceActions?: ReactNode;
  viewTitle?: string;
  copyDirectory?: () => void;
  fileDrop?: boolean;
  branchPicker?: ReactNode;
  agents: AgentInfo[];
  agent: string;
  selectAgent: (id: string) => void;
  active: boolean;
  setActive: (active: boolean) => void;
  attachment: () => Attachment | null;
  onCommand: () => void;
  customKey: (event: KeyboardEvent) => boolean;
  busy: boolean;
  runButton?: ReactNode;
  closeHistory?: () => void;
  sessionNotices: { session: string; agent: string; text: string; at: number }[];
  reviewMessage: string;
  gitRevision: number;
  focusSession: (id: string) => void;
}
export type ResourceKey =
  | "api"
  | "logs"
  | "services"
  | "database"
  | "redis"
  | "ssh"
  | "git"
  | "comparison"
  | "run"
  | "terminal"
  | "conversation"
  | "notes"
  | "files"
  | "search"
  | "hosting";
export type ReplayTarget = {
  title: string;
  timeout: number;
  execute: () => Promise<Incident | undefined>;
  cancel: () => Promise<void>;
};
export type Resource = {
  localReplay?: (original: Incident) => ReplayTarget | undefined;
  attachment: () => Attachment | null;
  detail?: () => Record<string, unknown>;
  logs?: () => LogSample[];
  fetchLogs?: () => Promise<LogSample[]>;
  reopen?: (request: number) => boolean;
  trace?: (trace: string) => void;
  incident?: () => Incident | null;
};
export interface AskRequest {
  title: string;
  instruction: string;
  source: Attachment;
  apply?: (result: string) => void;
  action?: string;
  plain?: boolean;
  scope?: SummarySource;
}
export type Editor =
  | { kind: "ask"; request: AskRequest }
  | { kind: "task"; seed: Seed; edit?: Task; parallel?: boolean }
  | { kind: "memory"; memory: Memory }
  | { kind: "terminalLinks"; item: Incident }
  | { kind: "profile" }
  | { kind: "history" }
  | { kind: "notifications" }
  | { kind: "features" }
  | { kind: "projects" }
  | { kind: "search" };
export type Bridge = {
  host: Host;
  store: ProjectStore;
  page: AiPage;
  selected: string | null;
  select: (id: string | null) => void;
  go: (page: Page, id?: string | null) => void;
  back: () => void;
  edit: (editor: Editor | null) => void;
  agent: string;
  chooseAgent: (id: string) => void;
  resources: Map<ResourceKey, Resource>;
  ask: (request: AskRequest) => void;
  assign: (attachment?: Attachment | null, goal?: string) => void;
  diagnose: (incident?: Incident | null) => void;
  issue: Incident | null;
  remember: (attachment: Attachment) => void;
  read: (page?: ResourceKey) => Attachment | null;
  guide: () => void;
  recent: Page[];
};
export const ResourceContext = createContext<Map<ResourceKey, Resource> | undefined>(undefined);
export const DeskContext = createContext<Bridge | null>(null);
export function useDesk() {
  const ctx = useContext(DeskContext);
  if (!ctx) throw Error("Missing workbench provider");
  return ctx;
}
export const useOptionalDesk = () => useContext(DeskContext);
export function useBook() {
  const { store } = useDesk();
  return useSyncExternalStore(store.subscribe, store.get).book;
}
export function useLive() {
  const { store } = useDesk();
  return useSyncExternalStore(store.subscribeLive, store.getLive);
}
export function useResource(name: ResourceKey, enabled: boolean, resource: Resource) {
  const map = useContext(ResourceContext);
  const latest = useRef(resource);
  latest.current = resource;
  useEffect(() => {
    if (!map || !enabled) return;
    const entry: Resource = {
      attachment: () => latest.current.attachment(),
      detail: () => latest.current.detail?.() ?? {},
      logs: () => latest.current.logs?.() ?? [],
      fetchLogs: () => latest.current.fetchLogs?.() ?? Promise.resolve([]),
      localReplay: (original) => latest.current.localReplay?.(original),
      reopen: (n) => latest.current.reopen?.(n) ?? false,
      trace: (id) => latest.current.trace?.(id),
      incident: () => latest.current.incident?.() ?? null,
    };
    map.set(name, entry);
    return () => {
      if (map.get(name) === entry) map.delete(name);
    };
  }, [map, name, enabled]);
}
export function Assist({
  title,
  request,
  disabled = false,
}: {
  title: string;
  request: () => AskRequest;
  disabled?: boolean;
}) {
  const desk = useOptionalDesk();
  if (!desk) return null;
  return (
    <button
      type="button"
      className="wb-assist"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={() => desk.ask(request())}
    >
      <Icon name="sparkle" size={14} />
      <span>{title}</span>
    </button>
  );
}
