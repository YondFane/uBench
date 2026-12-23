import type { GitChange } from "../git-snapshot.ts";

export const devPages = [
  "terminal",
  "sessions",
  "files",
  "search",
  "git",
  "branches",
  "conflicts",
  "hosting",
  "ssh",
  "redis",
  "database",
  "api",
  "run",
  "services",
  "logs",
  "notes",
  "config",
  "agents",
  "settings",
  "workspace",
] as const;
export const aiPages = [
  "tasks",
  "parallel",
  "checks",
  "diagnosis",
  "tools",
  "memory",
  "review",
  "delivery",
] as const;
export type DevPage = (typeof devPages)[number];
export type AiPage = (typeof aiPages)[number];
export type Page = DevPage | AiPage;
export const allPages: readonly Page[] = [...devPages, ...aiPages];
export function isAi(page: Page): page is AiPage {
  return (aiPages as readonly Page[]).includes(page);
}
export type Policy = "ask" | "readOnly" | "deny";
export type AgentInfo = { id: string; name: string };
export type Phase =
  | "draft"
  | "creating"
  | "running"
  | "stopping"
  | "paused"
  | "failed"
  | "review"
  | "checking"
  | "passed"
  | "approved"
  | "integrated"
  | "rolledBack"
  | "done";
export type Step = { at: number; phase: Phase; note: string };
export interface Attachment {
  page: Page;
  title: string;
  text: string;
  path?: string;
  line?: number;
}
export type CodexSettings = { model: string; effort: string; fast?: boolean };
export type Catalog = {
  models: {
    slug: string;
    name?: string;
    default_effort?: string;
    fast?: boolean;
    efforts: { effort: string }[];
  }[];
  warning: "timeout" | "auth" | "network" | "unavailable" | null;
};
export type AgentLog = {
  at: number;
  stage: "plan" | "develop" | "review";
  text: string;
  truncated: boolean;
  code: number | null;
  elapsedMs: number;
};
export interface Seed {
  codex?: CodexSettings;
  goal: string;
  agent: string;
  branch: string;
  context: string;
  origin: Page;
  group?: string;
  parent?: string;
}
export type SummarySource = { agent: string; memories: { id: string; version: number }[] };
export type TaskResult = {
  token: string;
  expected: string;
  summary: string;
  review: string;
  message: string;
  check: string;
  conflicts: number;
  postReport?: string;
  status: "clear" | "blocked" | "unchanged" | "merged" | "verified" | "regression";
};
export type Proposal = {
  tree: string;
  merged: string;
  patch: string;
  conflicts: { path: string; target: string; task: string }[];
};
export interface Task extends Seed {
  events?: Activity[];
  execution?: { id: string; start: number; end?: number; allowResume: boolean };
  plan?: string;
  failureLog?: AgentLog;
  needsPlan?: boolean;
  result?: TaskResult;
  id: string;
  created: number;
  updated: number;
  phase: Phase;
  base: string;
  path: string;
  target: string;
  summary: string;
  summarySource?: SummarySource;
  steps: Step[];
  approved: string;
  merging?: string;
}
export type CheckoutProgress =
  | { stage: "checking" | "verifying" | "recovering" }
  | { stage: "checkout"; percent: number | null };
export interface GitReview {
  recovered?: boolean;
  proposal?: Proposal;
  integratedHead?: string;
  checkout: {
    id: string;
    path: string;
    branch: string;
    sourceBranch: string;
    base: string;
    source: string;
  } | null;
  head: string;
  branch: string;
  base: string;
  tip: string;
  token: string;
  files: GitChange[];
  pending: GitChange[];
  detached: boolean;
  merge: boolean;
  integration?: { target: string; pending: boolean; included: boolean };
}
export type GitAction =
  | { action: "review"; id: string | null }
  | {
      action: "create";
      retry: boolean;
      id: string;
      branch: string;
      base: string;
      sourceBranch: string;
    }
  | { action: "commit"; id: string; token: string; message: string }
  | { action: "rollback" | "restore"; id: string; token: string }
  | {
      action: "prepare";
      id: string;
      token: string;
      expected: string;
      resolutions: string[];
      manual?: boolean;
    }
  | {
      action: "accept";
      manual?: boolean;
      id: string;
      token: string;
      expected: string;
      resolutions: string[];
      merged: string;
      message: string;
    }
  | { action: "integrate"; id: string; token: string; target: string; expected: string };
export const activities = [
  "started",
  "session",
  "turn",
  "thinking",
  "input",
  "plan",
  "command",
  "commandDone",
  "files",
  "filesDone",
  "tool",
  "toolDone",
  "message",
  "itemFailed",
  "failed",
  "warning",
  "complete",
] as const;
export type ActivityKind = (typeof activities)[number];
export type Activity = { kind: ActivityKind; at: number };
export type Probe = {
  state: "starting" | "running" | "stopping" | "idle" | "unknown";
  run: string | null;
  development?: string | null;
  resumable: boolean;
};
export type Frame = {
  signal?: import("./threads.ts").Signal;
  step?: import("./timeline.ts").Step;
  elapsedMs: number;
  stream: "stdout" | "stderr";
  text: string;
  activity?: ActivityKind;
};
export type Outcome = {
  success: boolean;
  code: number | null;
  cancelled: boolean;
  timedOut: boolean;
  stdoutIncomplete?: boolean;
  truncated: boolean;
  elapsedMs: number;
  stdout: string;
  stderr: string;
};
export type Verification = { kind: "check"; program: string; arguments: string[] };
export type Command =
  | Verification
  | { kind: "agent" | "consult"; agent: string; prompt: string; codex?: CodexSettings };
export type Job = {
  resume?: string;
  id: string;
  directory: string;
  task: string | null;
  owner?: string;
  timeoutSeconds: number;
  command: Command;
};
export type RunReport = {
  id: string;
  source?: "local" | "import";
  task: string | null;
  label: string;
  at: number;
  platform: string;
  frames: Frame[];
  outcome: Outcome;
  command?: Verification;
  token?: string;
};
export type DragStep = {
  panel: string;
  start: number;
  end: number;
  from: number;
  to: number;
  settle: number;
  frames: number[];
  axis?: "x" | "y";
  points?: [number, number][];
};
export type DragReport = {
  id: string;
  at: number;
  platform: string;
  task: string | null;
  title: string;
  steps: DragStep[];
  duration: number;
  source: "local" | "import";
  automatic?: boolean;
};
export type Memory = {
  id: string;
  at: number;
  version: number;
  title: string;
  body: string;
  category: string;
  source: Page;
  reference?: string;
  shared: boolean;
  agents: string[];
};
export type ToolServer = { id: string; name: string } & (
  | { endpoint: string; program?: never; arguments?: never }
  | { endpoint?: never; program: string; arguments: string[] }
);
export type Tool = {
  name: string;
  description: string;
  readOnly: boolean;
  inputSchema: Record<string, unknown>;
  signature: string;
};
export type ToolResponse = { server: string; version: string; tools: Tool[]; result: unknown };
export type Call = {
  at: number;
  agent: string;
  server: string;
  name: string;
  allowed: boolean;
  success: boolean;
  elapsed: number;
};
export type Advice = {
  id: string;
  at: number;
  agent: string;
  title: string;
  page: Page;
  body: string;
};
export type Book = {
  version: 1;
  tasks: Task[];
  memories: Memory[];
  reports: RunReport[];
  drags: DragReport[];
  servers: ToolServer[];
  policies: Record<string, Policy>;
  calls: Call[];
  advice: Advice[];
};
export type LogSample = {
  at: number;
  source: string;
  level: string;
  message: string;
  path?: string;
  line?: number;
  ms?: number;
};
export type Incident = {
  request?: number;
  page: Page;
  title: string;
  body: string;
  trace: string;
  at: number;
  logs: LogSample[];
  duration?: number;
  status?: number;
  path?: string;
  line?: number;
};
export type Snapshot = { data: string | null; revision: string };
export interface Transport {
  codexModels?: (id: string, task?: string | null) => Promise<Catalog>;
  read: (directory: string) => Promise<Snapshot>;
  save: (directory: string, revision: string, data: string, cleanup?: string[]) => Promise<string>;
  git: (
    directory: string,
    operation: GitAction,
    progress?: (update: CheckoutProgress) => void,
  ) => Promise<GitReview>;
  run: (job: Job, onFrame: (frame: Frame) => void) => Promise<Outcome>;
  cancel: (id: string) => Promise<void>;
  taskActive?: (task: string, run?: string) => Promise<boolean>;
  probe?: (task: string, run?: string) => Promise<Probe>;
  interrupt?: (task: string, run: string) => Promise<void>;
}
