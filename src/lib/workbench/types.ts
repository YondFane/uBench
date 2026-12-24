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
export type DevPage = (typeof devPages)[number];
export type Page = DevPage;
export type AgentInfo = { id: string; name: string };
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
export type Job = {
  id: string;
  command: { kind: "consult"; agent: string; prompt: string };
  timeoutSeconds: number;
};
export type Advice = {
  id: string;
  at: number;
  agent: string;
  title: string;
  page: Page;
  body: string;
};
export type Book = { version: 1; advice: Advice[] };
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
  codexModels?: (id: string) => Promise<Catalog>;
  read: (directory: string) => Promise<Snapshot>;
  save: (directory: string, revision: string, data: string) => Promise<string>;
  run: (job: Job, onFrame: (frame: Frame) => void) => Promise<Outcome>;
  cancel: (id: string) => Promise<void>;
}
