import {
  isPicture,
  imageBytes,
  maxImageBytes,
  readPicture,
  withoutImageData,
  type ThreadAttachment,
  type Picture,
} from "./thread-images.ts";
import { cleanStep, switchedToBranch, validSteps, type Step } from "./timeline.ts";
import { localizeMessage, tx } from "../i18n.ts";
import { AgentFailure, validSettings } from "./agent-diagnostics.ts";
import { redact, safeAttachment, sensitivePath } from "./context.ts";
import {
  activities,
  type ActivityKind,
  type Attachment,
  type CodexSettings,
  type Frame,
  type Outcome,
  type Snapshot,
} from "./types.ts";

export type Location = { directory: string; branch: string };
export type Patch = { path: string; added: number; removed: number; patch: string };
export type Question = { question: string; options: string[] };
export type Access = "ask" | "auto" | "full";
export type Usage = { used: number; window: number };
export function contextUsage(t: Thread) {
  if (t.agent !== "codex" || (!busy(t) && !t.resume)) return;
  const latest = t.turns.at(-1);
  const last =
    t.resume && latest && busy(t) && latest.usage === undefined ? t.turns.at(-2) : latest;
  if (
    !last?.usage ||
    last.requestedModel !== t.settings.model ||
    (latest?.model && latest.model !== last.model)
  )
    return;
  const { used, window } = last.usage;
  if (Number.isSafeInteger(used) && used > 0 && Number.isSafeInteger(window) && window > 0)
    return { used, window, percent: Math.min(100, Math.round((100 * used) / window)) };
}
function reviewDetail(detail: string) {
  try {
    const action = JSON.parse(detail);
    if (typeof action?.cwd !== "string") return detail;
    if (action.type === "command" && typeof action.command === "string")
      return [action.command, action.cwd].join("\n");
    if (
      action.type === "applyPatch" &&
      Array.isArray(action.files) &&
      action.files.every((f: unknown) => typeof f === "string")
    )
      return [tx("允许修改这些文件？"), action.cwd, ...action.files].join("\n");
  } catch {
    // Older or clipped actions use the original redacted representation.
    // 旧记录或被截断的操作保留原有的脱敏显示。
  }
  return detail;
}
export type Approval = {
  kind: "prompt";
  token: number;
  submitting?: boolean;
  action: "review" | "command" | "files" | "permissions" | "question";
  detail: string;
  reason: string;
  questions: Question[];
};
export type Signal =
  | Approval
  | { kind: "usage"; used: number; window: number | null }
  | { kind: "denial"; reason: string; detail: string }
  | { kind: "live"; model: string; reused: boolean }
  | { kind: "resolved"; token: number }
  | { kind: "writerWait" }
  | { kind: "retryEnd" }
  | { kind: "unconfirmed" }
  | { kind: "recovering" };
type Control =
  | { kind: "steer"; text: string; images?: string[] }
  | { kind: "reply"; token: number; answers: string[]; allow: boolean };
export const pageSize = 12;
export type Turn = {
  archived?: boolean;
  author?: string;
  requestedModel?: string;
  runningAccess?: Access;
  switchingAccess?: boolean;
  continuation?: boolean;
  usage?: Usage | null;
  denials?: string[];
  live?: boolean;
  recovering?: boolean;
  reconnecting?: number;
  checking?: boolean;
  pendingSteer?: string;
  steerUnconfirmed?: boolean;
  writerWait?: boolean;
  model?: string;
  prompts?: Approval[];
  additions?: string[];
  localContext?: boolean;
  id: string;
  prompt: string;
  references: string[];
  answer: string;
  log: string;
  events: ActivityKind[];
  steps?: Step[];
  startedAt?: number;
  elapsedMs?: number;
  historyClipped?: boolean;
  status: "unconfirmed" | "waiting" | "running" | "stopping" | "complete" | "failed" | "stopped";
  error?: string;
  files: Patch[];
  partial?: boolean;
  truncated?: boolean;
};
type Input = { id?: string; text: string; attachments: ThreadAttachment[] };
export type Thread = {
  id: string;
  title: string;
  at: number;
  agent: string;
  directory: string;
  branch: string;
  settings: CodexSettings;
  readOnly: boolean;
  access?: Access;
  done: boolean;
  unread: boolean;
  draft: string;
  attachments: ThreadAttachment[];
  queue: Input[];
  turns: Turn[];
  resume?: string;
};
export type ThreadJob = {
  id: string;
  thread: string;
  agent: string;
  directory: string;
  branch?: string;
  prompt: string;
  images?: string[];
  readOnly: boolean;
  access?: Access;
  model?: string;
  codex?: CodexSettings;
  resume?: string;
};
export type Reply = Outcome & {
  interruptionConfirmed?: boolean;
  resumeError?: "busy" | "interrupted" | "policy";
  steps?: Step[];
  resumable: boolean;
  branch: string | null;
  changes: { files: Patch[]; partial: boolean };
};
export type CheckedResult = {
  status: "complete" | "failed" | "stopped";
  answer: string;
  error: string;
  elapsedMs?: number;
  truncated?: boolean;
};
export interface ThreadIO {
  check?(thread: string, run: string, directory: string): Promise<CheckedResult | null>;
  read(directory: string): Promise<Snapshot>;
  save(directory: string, revision: string, data: string, pages?: Turn[]): Promise<string>;
  page?(directory: string, keys: string[]): Promise<Turn[]>;
  search?(directory: string, keys: string[], query: string): Promise<string[]>;
  control?(id: string, action: Control): Promise<void>;
  run(job: ThreadJob, onFrame: (frame: Frame) => void): Promise<Reply>;
  cancel(id: string): Promise<void>;
}
type Book = { version: 1; active: string; threads: Thread[] };
type View = Book & { ready: boolean; saveError: string; error: string };
export const busy = (t: Thread) =>
  ["waiting", "running", "stopping"].includes(t.turns.at(-1)?.status ?? "");
export function draftReady(t: Thread) {
  const pictures = t.attachments.filter(isPicture);
  return (t.draft.trim().length > 0 || pictures.length > 0) && pictures.every((p) => !!p.image);
}

export function steerBlocked(t: Thread, item?: Input) {
  const turn = t.turns.at(-1);
  if (t.agent !== "codex") return tx("此 Agent 仅支持排队。");
  if (turn?.switchingAccess) return tx("正在切换为完全访问…");
  const attachments = item?.attachments ?? t.attachments;
  if (attachments.some((a) => !isPicture(a)))
    return tx("含文件、选区或终端输出的消息只能排队发送。");
  if (attachments.some((a) => isPicture(a) && !a.image)) return tx("正在读取图片，请稍候。");
  if (attachments.length > 8) return tx("每条消息最多附加 8 项。");
  if (imageBytes(attachments) > maxImageBytes) return tx("每条消息的图片合计不能超过 8 MiB。");
  if (turn?.prompts?.length) return tx("请先处理本轮请求，再追加消息。");
  if (turn?.pendingSteer !== undefined) return tx("正在等待追加回执。");
  if (turn?.reconnecting !== undefined) return tx("重连期间无法追加。");
  if (turn?.status !== "running" || !turn.live || turn.recovering)
    return tx("本轮尚未连接，暂时无法追加。");
  return "";
}
const blank = (location: Location, agent: string): Thread => ({
  ...location,
  id: crypto.randomUUID(),
  title: "",
  at: Date.now(),
  agent,
  settings: { model: "", effort: "" },
  readOnly: false,
  access: agent === "codex" ? "ask" : undefined,
  done: false,
  unread: false,
  draft: "",
  attachments: [],
  queue: [],
  turns: [],
});
const strings = (...values: unknown[]) => values.every((v) => typeof v === "string");
const validId = (s: string) =>
  typeof s === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
function validate(t: Thread) {
  return (
    t &&
    validId(t.id) &&
    strings(t.title, t.directory, t.branch, t.agent, t.draft) &&
    Number.isFinite(t.at) &&
    [t.readOnly, t.done, t.unread].every((v) => typeof v === "boolean") &&
    (t.access === undefined ||
      (t.agent === "codex" && !t.readOnly && ["ask", "auto", "full"].includes(t.access))) &&
    validSettings(t.settings) &&
    (t.resume === undefined || validId(t.resume)) &&
    Array.isArray(t.queue) &&
    t.queue.every((q) => q && strings(q.text)) &&
    Array.isArray(t.turns) &&
    t.turns.every(
      (m) =>
        m &&
        validId(m.id) &&
        (m.archived === undefined ||
          (m.archived === true && ["complete", "failed", "stopped"].includes(m.status))) &&
        (m.denials === undefined ||
          (Array.isArray(m.denials) && m.denials.every((d) => typeof d === "string"))) &&
        (m.model === undefined || typeof m.model === "string") &&
        (m.author === undefined || typeof m.author === "string") &&
        (m.additions === undefined || (Array.isArray(m.additions) && strings(...m.additions))) &&
        strings(m.prompt, m.answer, m.log, m.error ?? "") &&
        Array.isArray(m.references) &&
        strings(...m.references) &&
        (m.steps === undefined || validSteps(m.steps)) &&
        (m.elapsedMs === undefined || (Number.isSafeInteger(m.elapsedMs) && m.elapsedMs >= 0)) &&
        (m.startedAt === undefined || Number.isSafeInteger(m.startedAt)) &&
        Array.isArray(m.events) &&
        m.events.every((v) => activities.includes(v)) &&
        (m.pendingSteer === undefined || typeof m.pendingSteer === "string") &&
        (m.continuation === undefined || typeof m.continuation === "boolean") &&
        ["waiting", "running", "stopping", "complete", "failed", "stopped", "unconfirmed"].includes(
          m.status,
        ) &&
        Array.isArray(m.files) &&
        m.files.every(
          (f) =>
            f &&
            strings(f.path, f.patch) &&
            Number.isSafeInteger(f.added) &&
            Number.isSafeInteger(f.removed),
        ),
    )
  );
}
function header(turn: Turn): Turn {
  return {
    id: turn.id,
    author: turn.author,
    status: turn.status,
    continuation: turn.continuation,
    prompt: turn.prompt.slice(0, 70),
    archived: true,
    log: "",
    answer: "",
    events: [],
    files: [],
    references: [],
  };
}
// A crash checkpoint retains completed operations, never command bodies or streamed replies.
// 中断快照只保留已结束操作的摘要，不保存命令正文或流式回复。
function checkpoint(turn: Turn) {
  const steps = turn.steps
    ?.filter((s) => s.state !== "running" && s.kind !== "message" && s.kind !== "plan")
    .map((s) => ({
      ...s,
      title:
        s.kind === "retry"
          ? ""
          : s.kind === "command"
            ? tx("执行命令")
            : s.kind === "read"
              ? tx("读取文件")
              : s.title.slice(0, 120),
      summaryOnly: s.kind !== "retry",
      input: "",
      paths: undefined,
      action: undefined,
      output: s.kind === "retry" ? s.output.slice(0, 512) : "",
      truncated:
        s.truncated || !!s.input || !!s.title || s.output.length > (s.kind === "retry" ? 512 : 0),
    }));
  return steps?.length ? steps : undefined;
}
export function encodeThreads(
  s: Book,
  incremental?: { known: Set<string>; pending: Map<string, Turn> },
) {
  const book: Book = {
    version: 1,
    active: s.active,
    threads: s.threads.map((t) => ({
      ...t,
      access: t.access === "full" ? "ask" : t.access,
      draft: redact(t.draft),
      turns: t.turns.map((turn, i) => {
        if (turn.status === "unconfirmed")
          return {
            ...turn,
            checking: undefined,
            steps: checkpoint(turn),
            answer: "",
            log: "",
            files: [],
          };
        if (i === t.turns.length - 1 && busy(t))
          return {
            ...turn,
            answer: "",
            log: "",
            steps: checkpoint(turn),
            writerWait: undefined,
            reconnecting: undefined,
            prompts: undefined,
            runningAccess: undefined,
            switchingAccess: undefined,
            recovering: undefined,
            live: undefined,
          };
        if (!incremental || turn.archived) return turn;
        if (!incremental.known.has(turn.id)) incremental.pending.set(turn.id, turn);
        return header(turn);
      }),
      attachments: [],
      queue: t.queue.map((q) => ({ text: q.text, attachments: [] })),
    })),
  };
  if (incremental) return JSON.stringify({ ...book, version: 2 });
  // Reclaim older tool details first. Never evict prompts, replies or unsent drafts.
  // 优先回收旧的工具详情，始终保留提问、回复和待发草稿。
  let raw = JSON.stringify(book);
  const bytes = new TextEncoder();
  let size = bytes.encode(raw).length;
  if (size <= 12 * 1024 * 1024) return raw;
  for (const t of [...book.threads].reverse()) {
    t.turns = t.turns.map((turn) => {
      if (size <= 11 * 1024 * 1024 || !turn.steps?.length) return turn;
      size -= bytes.encode(JSON.stringify(turn.steps)).length;
      return { ...turn, steps: undefined, historyClipped: true };
    });
  }
  raw = JSON.stringify(book);
  return raw;
}
export function decodeThreads(raw: string): Book {
  const s: Book = JSON.parse(raw);
  if ((s as { version: number })?.version === 2) s.version = 1;
  if (
    s?.version !== 1 ||
    !Array.isArray(s.threads) ||
    !s.threads.every(validate) ||
    new Set(s.threads.map((t) => t.id)).size !== s.threads.length ||
    !s.threads.some((t) => t.id === s.active)
  )
    throw Error(tx("会话记录格式无效，已保留原文件。"));
  for (const t of s.threads) {
    if (t.access === "full") t.access = "ask";
    t.attachments = [];
    for (const turn of t.turns) {
      delete turn.prompts;
      delete turn.live;
      delete turn.recovering;
      delete turn.checking;
      delete turn.reconnecting;
      delete turn.runningAccess;
      delete turn.switchingAccess;
      delete turn.writerWait;
      if (turn.pendingSteer !== undefined) {
        t.draft = [turn.pendingSteer, t.draft].filter(Boolean).join("\n");
        turn.steerUnconfirmed = true;
        delete turn.pendingSteer;
      }
    }
    if (busy(t)) {
      const turn = t.turns.at(-1)!;
      if (turn.status === "waiting") {
        t.draft = [turn.continuation ? "" : turn.prompt, ...t.queue.map((q) => q.text), t.draft]
          .filter(Boolean)
          .join("\n");
        t.queue = [];
        turn.status = "stopped";
      } else if (t.agent === "codex") {
        turn.status = "unconfirmed";
        turn.steps = turn.steps?.filter((s) => s.state !== "running");
      } else {
        turn.status = "failed";
        turn.error = tx("上次请求中断，请检查工作目录后再试。");
      }
      delete turn.startedAt;
      delete t.resume;
    }
    if (t.turns.at(-1)?.status === "unconfirmed") delete t.resume;
    if (t.queue.length) {
      t.draft = [...t.queue.map((q) => q.text), t.draft].filter(Boolean).join("\n");
      t.queue = [];
    }
  }
  return s;
}
export function promptFor(t: Thread, input: Input) {
  const rows: string[] = [];
  if (!t.resume) {
    let remaining = 24000;
    for (const turn of t.turns.slice(-12).reverse()) {
      if (turn.status !== "complete") continue;
      const question = [turn.prompt, ...(turn.additions ?? [])].join("\n");
      let text = [tx("用户"), question, tx("助手"), turn.answer].join("\n");
      if (text.length > remaining) {
        if (remaining >= 512) {
          const q = question.slice(0, Math.min(6000, Math.floor(remaining / 3)));
          const budget = Math.max(0, remaining - q.length - 80);
          const answer =
            turn.answer.length > budget
              ? turn.answer.slice(0, Math.floor(budget / 2)) +
                "\n…\n" +
                turn.answer.slice(-Math.floor(budget / 2))
              : turn.answer;
          text = [tx("用户"), q + (q.length < question.length ? "…" : ""), tx("助手"), answer].join(
            "\n",
          );
          rows.unshift(text);
        }
        break;
      }
      rows.unshift(text);
      remaining -= text.length;
    }
  }
  if (rows.length) rows.unshift(tx("近期对话"));
  for (const a of input.attachments) {
    rows.push(tx("本次附件"), a.title);
    if (!isPicture(a)) rows.push(a.text);
  }
  if (input.text) rows.push(tx("本次问题"), input.text);
  return redact(rows.join("\n\n"));
}
export function matchingThreads(threads: Thread[], needle: string, historyHits: Set<string>) {
  return threads
    .filter(
      (t) =>
        (t.turns.length || t.draft.trim() || t.attachments.length) &&
        (!needle ||
          t.turns.some((m) => historyHits.has(m.id)) ||
          [
            t.title,
            t.agent,
            t.branch,
            t.draft,
            ...t.turns.flatMap((m) => [m.prompt, m.answer, ...(m.additions ?? [])]),
          ].some((s) => s.toLowerCase().includes(needle))),
    )
    .sort((a, b) => b.at - a.at);
}

export async function searchProject(io: ThreadIO, root: string, needle: string, loaded?: Thread[]) {
  const raw = loaded ? null : (await io.read(root)).data;
  const threads = loaded ?? (raw ? decodeThreads(raw).threads : []);
  const keys = [
    ...new Set(threads.flatMap((t) => t.turns.filter((m) => m.archived).map((m) => m.id))),
  ];
  const hits = keys.length && io.search ? await io.search(root, keys, needle) : [];
  return matchingThreads(threads, needle, new Set(hits)).map(({ id, title, draft, branch }) => ({
    id,
    title: title || draft.slice(0, 42),
    branch,
  }));
}

export const modelAgents = new Set(["codex", "claude", "opencode", "gemini", "pi"]);
export const readAgents = new Set(["codex", "claude"]);
function returnQueue(t: Thread) {
  return {
    queue: [],
    draft: [...t.queue.map((q) => q.text), t.draft].filter(Boolean).join("\n"),
    attachments: [...t.queue.flatMap((q) => q.attachments), ...t.attachments],
  };
}
const interrupt = () => tx("上次请求中断，请检查工作目录后再试。");
const branchWarning = () => tx("工作目录的分支已改变，请确认当前分支后继续。");
export class ThreadStore {
  readonly root: string;
  private io: ThreadIO;
  private state: View = {
    version: 1,
    active: "",
    threads: [],
    ready: false,
    error: "",
    saveError: "",
  };
  private revision = "";
  private savedTurns = new Set<string>();
  private generation = 0;
  private expanded = new Set<string>();
  private steering = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  private saving = Promise.resolve();
  private delay?: ReturnType<typeof setTimeout>;
  private loading = false;
  private dirty = false;
  private preparing?: symbol;
  private pendingRuns = new Map<string, Input>();
  private sending = new Set<string>();
  private writers = new Map<string, Map<string, () => void>>();
  private retries = new Map<string, Input>();
  // Keep recent previews outside the serialized book and its archived pages.
  // 最近的图片预览只在内存中保留，不进入会话索引或历史分页。
  private pictures = new Map<string, Picture[]>();
  private openTabs = new Set<string>();
  private panels = new Set<string>();
  setPanels(tabs: string[], visible: string[]) {
    this.openTabs = new Set(tabs);
    const previous = this.panels;
    this.panels = new Set(visible);
    for (const id of previous) {
      if (!this.panels.has(id)) this.expanded.delete(id);
    }
    for (const id of visible) {
      if (!previous.has(id) && id !== this.state.active) void this.hydrate(id);
    }
  }
  sentPictures(run: string, addition?: number) {
    return this.pictures.get(addition === undefined ? run : `${run}:${addition}`);
  }
  private rememberPictures(run: string, pictures: Picture[]) {
    if (!pictures.length) return;
    this.pictures.set(run, pictures);
    let size = 0;
    for (const [id, items] of [...this.pictures].reverse()) {
      size += imageBytes(items);
      if (size > 4 * maxImageBytes) {
        this.pictures.delete(id);
        this.retries.delete(id);
      }
    }
  }
  readonly positions = new Map<string, { top: number; limit: number }>();
  private visible = false;
  private locations: Location[] = [];
  private agents: string[] = [];
  constructor(root: string, io: ThreadIO) {
    this.root = root;
    this.io = io;
  }
  get = () => this.state;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
  private set(patch: Partial<View>) {
    if (patch.active !== undefined && patch.active !== this.state.active)
      this.preparing = undefined;
    this.state = { ...this.state, ...patch };
    for (const cb of this.listeners) cb();
  }
  error = (err: unknown) => this.set({ error: localizeMessage(err) });
  get active() {
    return this.thread(this.state.active);
  }
  private thread(id: string) {
    return this.state.threads.find((t) => t.id === id);
  }
  async load(location: Location, agent: string, force = false) {
    if (!this.root || this.loading || (!force && this.state.ready) || this.state.threads.some(busy))
      return;
    this.loading = true;
    try {
      if (force) {
        clearTimeout(this.delay);
        await this.saving;
      }
      const snapshot = await this.io.read(this.root);
      const first = blank(location, agent);
      const book =
        snapshot.data === null
          ? { active: first.id, threads: [first] }
          : decodeThreads(snapshot.data);
      this.generation++;
      this.pictures.clear();
      this.retries.clear();
      this.expanded.clear();
      this.savedTurns = new Set(
        book.threads.flatMap((t) => t.turns.filter((m) => m.archived).map((m) => m.id)),
      );
      this.dirty = false;
      this.revision = snapshot.revision;
      this.set({ ...book, ready: true, error: "", saveError: "" });
      this.show(this.visible);
      await Promise.all([this.hydrate(book.active), this.checkResult(book.active)]);
    } catch (err) {
      this.error(err);
    } finally {
      this.loading = false;
    }
  }
  async checkResult(id: string) {
    const thread = this.thread(id);
    const turn = thread?.turns.at(-1);
    if (
      !thread ||
      thread.agent !== "codex" ||
      turn?.status !== "unconfirmed" ||
      turn.checking ||
      !this.io.check ||
      !this.agents.includes("codex") ||
      !this.locations.some((l) => l.directory === thread.directory)
    )
      return;
    const generation = this.generation;
    this.replace(id, { turns: [...thread.turns.slice(0, -1), { ...turn, checking: true }] }, true);
    let result: CheckedResult | null = null;
    try {
      result = await this.io.check(id, turn.id, thread.directory);
    } catch {
      // Missing records, locked directories and older providers cannot prove a failure.
      // 缺失记录、目录占用或旧版服务都不能证明本轮失败。
    }
    const current = this.thread(id);
    const latest = current?.turns.at(-1);
    if (
      generation !== this.generation ||
      !current ||
      latest?.id !== turn.id ||
      latest.status !== "unconfirmed"
    )
      return;
    if (
      !result ||
      !["complete", "failed", "stopped"].includes(result.status) ||
      !this.locations.some((l) => l.directory === current.directory) ||
      !this.agents.includes("codex")
    ) {
      this.replace(
        id,
        { turns: [...current.turns.slice(0, -1), { ...latest, checking: undefined }] },
        true,
      );
      return;
    }
    const restored: Turn = {
      ...latest,
      checking: undefined,
      status: result.status,
      answer: redact(withoutImageData(result.answer)).slice(-64000),
      error: redact(withoutImageData(result.error)).slice(0, 4096),
      elapsedMs: result.elapsedMs ?? latest.elapsedMs,
      truncated: latest.truncated || result.truncated || result.answer.length > 64000,
    };
    this.replace(id, { resume: turn.id, turns: [...current.turns.slice(0, -1), restored] });
    await this.flush();
  }
  private async pageBodies(t: Thread, headers: Turn[]) {
    const bodies = new Map<string, Turn>();
    if (!headers.length || !this.io.page) return bodies;
    const rows = await this.io.page(
      this.root,
      headers.map((m) => m.id),
    );
    if (
      rows.length !== headers.length ||
      !validate({ ...t, turns: rows }) ||
      rows.some(
        (m, i) =>
          m.id !== headers[i].id ||
          m.archived ||
          !["complete", "failed", "stopped"].includes(m.status),
      )
    )
      throw Error(tx("会话详情不完整，未覆盖原记录。"));
    rows.forEach((body, i) => {
      // A shared page may predate a handoff. Retain the author from this conversation's index.
      // 共享分页可能早于交接，保留本会话索引中记录的原回复者。
      const author = headers[i].author;
      bodies.set(body.id, author ? { ...body, author } : body);
    });
    return bodies;
  }
  async searchPage(id: string, start: number) {
    const t = this.thread(id);
    if (!t || start < 0 || start >= t.turns.length) return;
    const generation = this.generation;
    const headers = t.turns.slice(start, start + pageSize).filter((turn) => turn.archived);
    const bodies = await this.pageBodies(t, headers);
    if (generation === this.generation && this.thread(id)) return bodies;
  }
  async hydrate(id: string, older = false): Promise<boolean> {
    const t = this.thread(id);
    const generation = this.generation;
    if (!t || !this.io.page) return true;
    const headers = (older ? t.turns : t.turns.slice(-pageSize))
      .filter((m) => m.archived)
      .slice(-pageSize);
    if (!headers.length) return true;
    try {
      const loaded = await this.pageBodies(t, headers);
      const now = this.thread(id);
      if (!now || generation !== this.generation) return false;
      if (older) this.expanded.add(id);
      this.replace(
        id,
        {
          turns: now.turns.map((m) => (m.archived ? (loaded.get(m.id) ?? m) : m)),
        },
        true,
      );
      return true;
    } catch (e) {
      this.error(e);
      return false;
    }
  }
  async searchHistory(needle: string, thread?: string) {
    if (!needle || !this.io.search) return [];
    const keys = [
      ...new Set(
        this.state.threads
          .filter((t) => !thread || thread === t.id)
          .flatMap((t) => t.turns.filter((m) => m.archived).map((m) => m.id)),
      ),
    ];
    return keys.length ? this.io.search(this.root, keys, needle) : [];
  }
  private compact() {
    if (!this.io.page) return;
    let changed = false;
    const threads = this.state.threads.map((t) => {
      if (this.expanded.has(t.id)) return t;
      const keep = t.id === this.state.active || this.panels.has(t.id) || busy(t) ? pageSize : 0;
      const turns = t.turns.map((m, i) => {
        if (m.archived || i >= t.turns.length - keep || !this.savedTurns.has(m.id)) return m;
        changed = true;
        return header(m);
      });
      return { ...t, turns };
    });
    if (changed) this.set({ threads });
  }
  configure(locations: Location[], agents: string[]) {
    this.locations = locations;
    this.agents = agents;
    const t = this.active;
    if (!t || t.turns.length || (t.branch && (t.draft || t.attachments.length))) return;
    const current = locations.find((l) => l.directory === t.directory);
    if (current?.branch && current.branch !== t.branch)
      this.replace(t.id, { branch: current.branch });
  }
  continueOnBranch(id: string, branch: string) {
    const t = this.active;
    if (!t || t.id !== id || busy(t) || t.turns.at(-1)?.checking || this.state.saveError) return;
    const current = this.locations.find((l) => l.directory === t.directory);
    if (!branch || current?.branch !== branch) return this.error(branchWarning());
    this.preparing = undefined;
    if (this.state.error === branchWarning()) this.set({ error: "" });
    this.replace(id, { branch });
  }
  show(visible: boolean) {
    if (!visible) this.preparing = undefined;
    this.visible = visible;
    if (visible && this.active?.unread) this.replace(this.state.active, { unread: false });
  }
  flush = async () => {
    clearTimeout(this.delay);
    if (!this.state.ready) return;
    const save = async () => {
      if (this.state.saveError || !this.dirty) return;
      this.dirty = false;
      try {
        const pending = new Map<string, Turn>();
        const next = encodeThreads(
          this.state,
          this.io.page ? { known: this.savedTurns, pending } : undefined,
        );
        const keys = this.io.page
          ? this.state.threads.flatMap((t) =>
              t.turns
                .filter((m) => m.archived || pending.has(m.id) || this.savedTurns.has(m.id))
                .map((m) => m.id),
            )
          : [];
        this.revision = await this.io.save(
          this.root,
          this.revision,
          next,
          this.io.page ? [...pending.values()] : undefined,
        );
        if (this.io.page) {
          this.savedTurns = new Set(keys);
          this.compact();
        }
      } catch (err) {
        this.dirty = true;
        this.set({ saveError: localizeMessage(err) });
      }
    };
    this.saving = this.saving.then(save);
    return this.saving;
  };
  retrySave() {
    this.set({ saveError: "" });
    void this.flush();
  }
  private update(patch: Partial<Book>) {
    this.dirty = true;
    this.set(patch);
    clearTimeout(this.delay);
    this.delay = setTimeout(() => void this.flush(), 250);
  }
  private replace(id: string, patch: Partial<Thread>, live = false) {
    const threads = this.state.threads.map((t) => (t.id === id ? { ...t, ...patch } : t));
    if (live) this.set({ threads });
    else this.update({ threads });
  }
  setAccess(access: Access) {
    const t = this.active;
    if (!t || t.agent !== "codex" || t.access === access) return;
    // A writer may still be saving or waiting for its directory, before the first IPC call.
    // 在首次调用桌面端之前，写入请求可能仍在保存或等待目录锁。
    const turn = t.turns.at(-1);
    if (turn?.switchingAccess || turn?.status === "stopping") return;
    const pending = turn && this.pendingRuns.get(turn.id);
    if (access === "full" && turn && busy(t)) {
      if (
        this.state.saveError ||
        turn.recovering ||
        turn.pendingSteer !== undefined ||
        turn.prompts?.some((p) => p.submitting)
      )
        return this.error(tx("请等待当前请求处理完毕，再启用完全访问。"));
      if (turn.runningAccess === "full" || (pending && !t.readOnly)) {
        this.replace(t.id, {
          access,
          turns: [...t.turns.slice(0, -1), { ...turn, runningAccess: access }],
        });
        return;
      }
      this.turn(t.id, turn.id, { switchingAccess: true });
      if (turn.live) void this.interruptForAccess(t.id, turn.id);
      return;
    }
    const queue = pending && !turn?.continuation ? [pending, ...t.queue] : t.queue;
    if (pending && turn) {
      this.pendingRuns.delete(turn.id);
      void this.stop(t.id);
    }
    this.replace(t.id, {
      access,
      readOnly: false,
      ...(queue.length ? returnQueue({ ...t, queue }) : {}),
    });
    if (queue.length) this.error(tx("权限已更改，排队消息已放回草稿。"));
  }
  private async interruptForAccess(id: string, run: string) {
    try {
      await this.io.cancel(run);
    } catch (err) {
      this.turn(id, run, { switchingAccess: undefined });
      this.error(err);
    }
  }
  edit(patch: Partial<Pick<Thread, "draft" | "attachments" | "readOnly" | "settings">>) {
    if (patch.readOnly !== undefined && this.active && busy(this.active)) return;
    this.replace(
      this.state.active,
      patch.readOnly !== undefined && this.active?.readOnly !== patch.readOnly
        ? { ...patch, access: undefined, resume: undefined }
        : patch,
    );
  }
  select(id: string) {
    if (!this.thread(id)) return;
    this.set({ error: "" });
    if (!this.panels.has(this.state.active)) this.expanded.delete(this.state.active);
    this.update({
      active: id,
      threads: this.state.threads.map((t) => (t.id === id ? { ...t, unread: false } : t)),
    });
    void this.hydrate(id);
    void this.checkResult(id);
  }
  create(requested: Location, agent: string, force = false) {
    const loc = this.locations.find((l) => l.directory === requested.directory) ?? requested;
    const reuse =
      !force &&
      this.state.threads.find(
        (t) =>
          !t.turns.length &&
          !t.draft &&
          !t.attachments.length &&
          t.agent === agent &&
          t.directory === loc.directory,
      );
    if (reuse) {
      if (
        reuse.branch !== loc.branch ||
        (agent === "codex" && !reuse.readOnly && reuse.access !== "ask")
      )
        this.replace(reuse.id, {
          branch: loc.branch,
          access: agent === "codex" && !reuse.readOnly ? "ask" : undefined,
        });
      this.select(reuse.id);
      return;
    }
    this.add(blank(loc, agent));
  }
  private add(t: Thread) {
    if (!this.panels.has(this.state.active)) this.expanded.delete(this.state.active);
    const threads = this.state.threads.filter(
      (x) => this.openTabs.has(x.id) || x.turns.length || x.draft || x.attachments.length,
    );
    this.set({ error: "" });
    this.update({ active: t.id, threads: [t, ...threads] });
  }
  handoff(source: string, agent: string) {
    const t = this.thread(source);
    if (
      !t ||
      t.agent === agent ||
      (t.readOnly && !readAgents.has(agent)) ||
      !this.agents.includes(agent) ||
      !t.turns.some((turn) => turn.status === "complete")
    )
      return;
    this.add({
      ...blank({ directory: t.directory, branch: t.branch }, agent),
      readOnly: t.readOnly,
      access: agent === "codex" && !t.readOnly ? "ask" : undefined,
      title: tx("继续 · {name}", { name: t.title }),
      turns: t.turns
        .filter((turn) => turn.status === "complete")
        .map((turn) => ({ ...turn, author: turn.author ?? t.agent })),
    });
    void this.hydrate(this.state.active);
  }
  choose(agent: string, loc: Location) {
    const t = this.active;
    if (!t) return;
    const readOnly = t.readOnly && readAgents.has(agent);
    const access = agent === "codex" && !readOnly ? "ask" : undefined;
    if (t.turns.length) this.add({ ...blank(loc, agent), readOnly, access });
    else
      this.replace(t.id, {
        agent,
        ...loc,
        settings: { model: "", effort: "" },
        readOnly,
        access: t.directory === loc.directory && agent === t.agent ? t.access : access,
        attachments: t.directory === loc.directory ? t.attachments : [],
      });
  }
  fork(index: number) {
    const t = this.active;
    if (!t || t.turns[index]?.status !== "complete") return;
    this.add({
      ...blank({ directory: t.directory, branch: t.branch }, t.agent),
      title: tx("继续 · {name}", { name: t.title }),
      settings: t.settings,
      readOnly: t.readOnly,
      access: t.agent === "codex" && !t.readOnly ? "ask" : undefined,
      turns: t.turns.slice(0, index + 1),
    });
    void this.hydrate(this.state.active);
  }
  rename(id: string, title: string) {
    if (title.trim()) this.replace(id, { title: redact(title.trim()).slice(0, 100) });
  }
  done(id: string) {
    const t = this.thread(id);
    if (!t || busy(t)) return;
    this.replace(id, { done: !t.done });
    if (!t.done && this.active?.id === id) {
      const next = this.state.threads.find((x) => !x.done);
      if (next) this.select(next.id);
      else this.create({ directory: t.directory, branch: t.branch }, t.agent);
    }
  }
  remove(id: string, loc: Location, agent: string) {
    const old = this.thread(id);
    if (!old || busy(old)) return;
    const threads = this.state.threads.filter((t) => t.id !== id);
    if (!threads.length) threads.push(blank(loc, agent));
    const removed = new Set(old.turns.map((turn) => turn.id));
    // Forks and handoffs share immutable turns, including their transient image previews.
    // 分支和交接会话共享不可变的轮次及其临时图片预览。
    for (const thread of threads) for (const turn of thread.turns) removed.delete(turn.id);
    for (const run of removed) this.retries.delete(run);
    for (const key of this.pictures.keys())
      if (removed.has(key.split(":")[0])) this.pictures.delete(key);
    this.expanded.delete(id);
    this.positions.delete(id);
    const switchThread = this.state.active === id;
    const active = switchThread
      ? (threads.find((t) => !t.done) ?? threads[0]).id
      : this.state.active;
    this.update({ threads, active });
    if (switchThread) void this.hydrate(active);
    void this.flush();
  }
  async pasteImages(files: File[], read = readPicture) {
    const t = this.active;
    if (!t || !files.length) return;
    if (t.agent !== "codex") return this.error(tx("此 Agent 暂不支持图片，请切换到 Codex。"));
    if (t.attachments.length + files.length > 8) return this.error(tx("每条消息最多附加 8 项。"));
    if (imageBytes(t.attachments) + files.reduce((sum, f) => sum + f.size, 0) > maxImageBytes)
      return this.error(tx("每条消息的图片合计不能超过 8 MiB。"));
    const used = new Set(t.attachments.map((a) => a.title));
    let n = 1;
    const pending = files.map((file) => {
      let title = tx("图片 {n}", { n: n++ });
      while (used.has(title)) title = tx("图片 {n}", { n: n++ });
      used.add(title);
      return { title, bytes: file.size, image: "" };
    });
    // Reserve slots synchronously so rapid pastes, removal and conversation switches preserve their targets.
    // 先同步占位，连续粘贴、移除图片和切换会话都不会打乱图片归属。
    this.replace(t.id, { attachments: [...t.attachments, ...pending] }, true);
    const updates = new Map<ThreadAttachment, Picture>();
    let failed = false;
    try {
      const urls = await Promise.all(files.map(async (file) => read(file)));
      pending.forEach((slot, i) => updates.set(slot, { ...slot, image: urls[i] }));
    } catch {
      failed = true;
    }
    const current = this.thread(t.id);
    if (!current || !pending.some((p) => current.attachments.includes(p))) return;
    const attachments = current.attachments
      .filter((a) => !failed || !pending.some((p) => p === a))
      .map((a) => updates.get(a) ?? a);
    this.replace(t.id, { attachments });
    if (failed && this.state.active === t.id)
      this.error(tx("图片无效，请粘贴 PNG、JPEG、WebP 或 GIF 图片。"));
  }
  attach(a: Attachment) {
    const t = this.active;
    if (!t) return;
    if (t.attachments.length >= 8) throw Error(tx("每条消息最多附加 8 项。"));
    const attachments = [...t.attachments, safeAttachment(a)];
    if (attachments.reduce((n, v) => n + (isPicture(v) ? 0 : v.text.length), 0) > 24000)
      throw Error(tx("附件内容合计不能超过 24000 个字符。"));
    this.edit({ attachments });
  }
  moveQueued(item: Input, to: number) {
    const t = this.active;
    if (!t || !Number.isInteger(to) || to < 0 || to >= t.queue.length) return;
    const from = t.queue.indexOf(item);
    if (from < 0 || from === to) return;
    const queue = t.queue.slice();
    queue.splice(from, 1);
    queue.splice(to, 0, item);
    this.replace(t.id, { queue });
  }
  dequeue(index: number, edit: boolean) {
    const t = this.active;
    if (!t || !t.queue[index]) return;
    const queue = t.queue.slice(),
      [item] = queue.splice(index, 1);
    this.replace(t.id, {
      queue,
      ...(edit
        ? {
            draft: [item.text, t.draft].filter(Boolean).join("\n"),
            attachments: [...item.attachments, ...t.attachments],
          }
        : {}),
    });
  }
  async send() {
    let t = this.active;
    if (
      !t ||
      !draftReady(t) ||
      this.state.saveError ||
      t.turns.at(-1)?.checking ||
      t.turns.at(-1)?.status === "stopping"
    )
      return;
    if (this.io.page && t.turns.slice(-pageSize).some((m) => m.archived)) {
      // Loading history must not authorize a different draft or a different access mode.
      // 等待历史记录时，不能将发送操作套用到新草稿或其他权限模式。
      const intent = (this.preparing = Symbol());
      if (!(await this.hydrate(t.id)) || this.preparing !== intent || this.state.saveError) return;
      this.preparing = undefined;
      const current = this.active;
      if (!current || current.id !== t.id) return;
      if (
        current.draft !== t.draft ||
        current.branch !== t.branch ||
        current.attachments !== t.attachments ||
        current.settings !== t.settings ||
        current.access !== t.access ||
        current.readOnly !== t.readOnly ||
        (busy(t) && (!busy(current) || current.turns.at(-1)?.id !== t.turns.at(-1)?.id))
      )
        return this.error(tx("消息或设置已更改，请确认后重新发送。"));
      t = current;
    }
    if (t.turns.at(-1)?.checking || t.turns.at(-1)?.status === "stopping") return;
    if (t.agent !== "codex" && t.attachments.some(isPicture))
      return this.error(tx("此 Agent 暂不支持图片，请切换到 Codex。"));
    if (imageBytes(t.attachments) > maxImageBytes)
      return this.error(tx("每条消息的图片合计不能超过 8 MiB。"));
    const item = {
      text: redact(t.draft.trim()),
      attachments: t.attachments.map((a) => (isPicture(a) ? a : safeAttachment(a))),
    };
    if (
      item.text.length > 16000 ||
      item.attachments.length > 8 ||
      item.attachments.reduce((n, a) => n + (isPicture(a) ? 0 : a.text.length), 0) > 24000
    )
      return this.error(tx("消息或附件过长，请拆分后发送。"));
    if (busy(t)) {
      if (t.queue.length >= 8) return this.error(tx("最多排队 8 条消息。"));
      this.replace(t.id, {
        queue: [...t.queue, { ...item, id: crypto.randomUUID() }],
        draft: "",
        attachments: [],
      });
      return;
    }
    await this.start(t, item, false);
  }
  private turn(id: string, run: string, patch: Partial<Turn>, live = false) {
    const t = this.thread(id);
    if (!t || t.turns.at(-1)?.id !== run || !busy(t)) return;
    this.replace(id, { turns: [...t.turns.slice(0, -1), { ...t.turns.at(-1)!, ...patch }] }, live);
  }
  async steer(item?: Input) {
    const t = this.active,
      turn = t?.turns.at(-1);
    if (
      !t ||
      turn?.status !== "running" ||
      this.state.saveError ||
      (item ? !t.queue.includes(item) : !draftReady(t)) ||
      !this.io.control ||
      this.steering.has(turn.id) ||
      turn.prompts?.length
    )
      return;
    const reason = steerBlocked(t, item);
    if (reason) return this.error(reason);
    const text = item ? item.text : redact(t.draft.trim());
    const pictures = (item?.attachments ?? t.attachments).filter(isPicture);
    if (!text && !pictures.length) return;
    if (text.length > 16000) return this.error(tx("消息或附件过长，请拆分后发送。"));
    let settled!: () => void;
    this.steering.set(
      turn.id,
      new Promise<void>((resolve) => {
        settled = resolve;
      }),
    );
    this.replace(t.id, {
      ...(item ? { queue: t.queue.filter((q) => q !== item) } : { draft: "", attachments: [] }),
      turns: [...t.turns.slice(0, -1), { ...turn, pendingSteer: text }],
    });
    try {
      void this.flush();
      await this.io.control(turn.id, {
        kind: "steer",
        text,
        ...(pictures.length ? { images: pictures.map((p) => p.image) } : {}),
      });
      const current = this.thread(t.id)?.turns.at(-1);
      if (current?.id === turn.id) {
        const additions = current.additions ?? [];
        this.rememberPictures(`${turn.id}:${additions.length}`, pictures);
        const label = pictures.map((p) => `[${p.title}]`).join(" ");
        this.turn(t.id, turn.id, {
          pendingSteer: undefined,
          additions: [...additions, [label, text].filter(Boolean).join(" ")],
        });
      }
    } catch (e) {
      const current = this.thread(t.id);
      // An unacknowledged steer must never return to the auto-sending queue.
      // 未确认送达的引导不能重新进入自动发送队列。
      if (current)
        this.replace(t.id, {
          draft: [item?.text ?? t.draft, current.draft].filter(Boolean).join("\n"),
          attachments: [...pictures, ...current.attachments],
        });
      this.turn(t.id, turn.id, { pendingSteer: undefined, steerUnconfirmed: true });
      this.error(e);
    } finally {
      this.steering.delete(turn.id);
      settled();
    }
  }
  async reply(id: string, token: number, allow: boolean, answers: string[]) {
    const t = this.active,
      turn = t?.turns.at(-1);
    const request = turn?.prompts?.find((p) => p.token === token);
    if (
      !t ||
      !turn ||
      turn.id !== id ||
      turn.status !== "running" ||
      turn.switchingAccess ||
      !request ||
      request.submitting ||
      !this.io.control
    )
      return;
    // Switching conversations unmounts the prompt, so keep its pending decision with the turn.
    // 切换会话会卸载审批界面，等待回执的状态必须保存在本轮请求中。
    const submitting = (value: boolean) =>
      this.turn(
        t.id,
        id,
        {
          prompts: this.thread(t.id)
            ?.turns.at(-1)
            ?.prompts?.map((p) => (p.token === token ? { ...p, submitting: value } : p)),
        },
        true,
      );
    submitting(true);
    try {
      await this.io.control(id, {
        kind: "reply",
        token,
        allow,
        answers: answers.map((v) => redact(v.trim())),
      });
    } catch (e) {
      this.error(e);
      // A missing acknowledgement does not prove that a one-time grant was unused.
      // 未收到回执不代表单次批准未生效，不能重复发送。
      if (!allow || request.action !== "review") return submitting(false);
    }
    this.turn(
      t.id,
      id,
      {
        prompts: this.thread(t.id)
          ?.turns.at(-1)
          ?.prompts?.filter((p) => p.token !== token),
      },
      true,
    );
  }
  async stop(id: string) {
    const t = this.thread(id);
    if (!t || !busy(t)) return;
    const run = t.turns.at(-1)!.id;
    this.turn(id, run, { status: "stopping", switchingAccess: undefined, reconnecting: undefined });
    this.writers.get(t.directory)?.get(run)?.();
    if (this.sending.has(run)) {
      try {
        await this.io.cancel(run);
      } catch (err) {
        this.error(err);
      }
    }
  }
  restoreInput(turn: Turn) {
    const t = this.active;
    if (!t || !t.turns.includes(turn)) return;
    const saved = this.retries.get(turn.id)?.attachments ?? this.sentPictures(turn.id) ?? [];
    const attachments = [...t.attachments, ...saved.filter((a) => !t.attachments.includes(a))];
    if (attachments.length > 8) return this.error(tx("每条消息最多附加 8 项。"));
    if (imageBytes(attachments) > maxImageBytes)
      return this.error(tx("每条消息的图片合计不能超过 8 MiB。"));
    this.edit({
      attachments,
      draft: t.draft === turn.prompt ? t.draft : [t.draft, turn.prompt].filter(Boolean).join("\n"),
    });
  }
  canRetry(turn: Turn) {
    return (
      !turn.archived &&
      (turn.status === "failed" || turn.status === "stopped") &&
      (!turn.references.length || this.retries.has(turn.id))
    );
  }
  async retry(turn: Turn) {
    const t = this.active;
    if (!t || t.turns.at(-1) !== turn || !this.canRetry(turn) || this.state.saveError) return;
    const item = this.retries.get(turn.id) ?? { text: turn.prompt, attachments: [] };
    await this.start(t, item, "retry");
  }
  private async start(
    thread: Thread,
    item: Input,
    queued: boolean | "retry" | "continue",
  ): Promise<void> {
    const { id, directory, agent, settings, readOnly } = thread;
    const continuation = queued === "continue";
    const location = this.locations.find((l) => l.directory === directory);
    const fail = (reason: string) => {
      if (queued === true || continuation) this.replace(id, returnQueue(thread));
      this.error(reason);
    };
    const checkTarget = (target: Location | undefined, branch: string) => {
      if (!target) return tx("工作目录已失效，请选择其他目录新建会话。");
      if (branch && target.branch && target.branch !== branch) return branchWarning();
      if (!this.agents.includes(agent)) return tx("请在 Agent 管理中启用此 Agent。");
    };
    const issue = checkTarget(location, thread.branch);
    if (issue) return fail(issue);
    if (!validSettings(settings)) return fail(tx("请检查模型名称。"));
    const run = crypto.randomUUID();
    // Serialize writes per directory. The desktop lock also protects other windows.
    // 每个目录的写入依次执行，桌面端文件锁同时保护其他窗口。
    const writers = readOnly
      ? undefined
      : (this.writers.get(directory) ?? new Map<string, () => void>());
    const waiting = writers?.size
      ? new Promise<void>((resolve) => writers.set(run, resolve))
      : undefined;
    if (writers) {
      if (!waiting) writers.set(run, () => {});
      this.writers.set(directory, writers);
    }
    this.retries.delete(thread.turns.at(-1)?.id ?? "");
    const pictures = item.attachments.filter(isPicture);
    this.rememberPictures(run, pictures);
    const turn: Turn = {
      id: run,
      prompt: item.text,
      references: item.attachments.map((a) => a.title),
      answer: "",
      log: "",
      events: [],
      requestedModel: settings.model,
      runningAccess: thread.access,
      continuation: continuation || undefined,
      localContext: !thread.resume && thread.turns.some((m) => m.status === "complete"),
      status: waiting ? "waiting" : "running",
      files: [],
    };
    const next: Thread = {
      ...thread,
      branch: thread.branch || location?.branch || "",
      title:
        thread.title || (item.text || pictures[0]?.title || "").replace(/\s+/g, " ").slice(0, 58),
      done: false,
      at: Date.now(),
      turns: [...thread.turns, turn],
      ...(queued === "retry" || continuation
        ? {}
        : queued
          ? { queue: thread.queue.slice(1) }
          : { draft: "", attachments: [] }),
    };
    this.pendingRuns.set(run, item);
    this.set({ error: "" });
    this.update({ threads: [next, ...this.state.threads.filter((t) => t.id !== id)] });
    const job: ThreadJob = {
      id: run,
      thread: id,
      directory,
      branch: next.branch || undefined,
      agent,
      readOnly,
      access: thread.access,
      prompt: promptFor(thread, item),
      ...(pictures.length ? { images: pictures.map((p) => p.image) } : {}),
      resume: thread.resume,
      ...(agent === "codex" ? { codex: settings } : { model: settings.model }),
    };
    const prompt = job.prompt.replaceAll("\r\n", "\n");
    const clean = (text: string) =>
      redact(
        withoutImageData(text)
          .replaceAll("\r\n", "\n")
          .replaceAll(prompt, "")
          .replace(/^session id:.*$/gim, "session id: […]"),
      );
    const events: ActivityKind[] = [];
    const steps = new Map<number, Step>();
    const sanitize = (s: Step) => cleanStep(s, clean);
    let startedAt: number | undefined;
    let checkpointDue = false,
      unknown = false,
      historyClipped = false;
    let log = "",
      answer = "",
      timer: ReturnType<typeof setTimeout> | undefined;
    const report = (f: Frame) => {
      if (!this.sending.has(run)) return;
      if (f.activity === "started" && this.thread(id)?.turns.at(-1)?.status === "stopping")
        void this.stop(id);
      const signal = f.signal;
      if (signal) {
        const current = this.thread(id)?.turns.at(-1);
        if (signal.kind === "retryEnd") {
          this.turn(id, run, { reconnecting: undefined }, true);
        } else if (signal.kind === "unconfirmed") {
          unknown = true;
        } else if (signal.kind === "usage") {
          const usage = signal.window ? { used: signal.used, window: signal.window } : null;
          this.turn(id, run, { usage }, true);
          return;
        } else if (signal.kind === "denial") {
          const note = clean(
            [signal.reason, reviewDetail(signal.detail)].filter(Boolean).join("\n"),
          );
          this.turn(id, run, { denials: [...(current?.denials ?? []), note].slice(-8) }, true);
        } else if (signal.kind === "live") {
          this.turn(id, run, { live: true, writerWait: false, model: clean(signal.model) }, true);
          if (current?.switchingAccess && !current.live) void this.interruptForAccess(id, run);
        } else if (signal.kind === "writerWait") this.turn(id, run, { writerWait: true }, true);
        else if (signal.kind === "recovering")
          this.turn(
            id,
            run,
            { live: false, recovering: true, reconnecting: undefined, prompts: [] },
            true,
          );
        else {
          const prompts = (current?.prompts ?? []).filter((p) => p.token !== signal.token);
          if (signal.kind === "prompt")
            prompts.push({
              ...signal,
              reason: clean(signal.reason),
              detail: clean(
                signal.action === "review" ? reviewDetail(signal.detail) : signal.detail,
              ),
              questions: signal.questions.map((q) => ({
                question: clean(q.question),
                options: q.options.map(clean),
              })),
            });
          this.turn(id, run, { prompts }, true);
        }
      }
      if (f.step) {
        const step = sanitize(f.step);
        if (
          step.state !== "running" &&
          !["message", "plan"].includes(step.kind) &&
          steps.get(step.id)?.state !== step.state
        )
          checkpointDue = true;
        if (
          step.kind === "retry" &&
          !steps.has(step.id) &&
          this.thread(id)?.turns.at(-1)?.status === "running" &&
          !this.thread(id)?.turns.at(-1)?.recovering
        )
          this.turn(id, run, { reconnecting: step.retryGroup ?? step.id }, true);
        steps.set(step.id, step);
        if (steps.size > 160) {
          historyClipped = true;
          steps.delete(steps.keys().next().value!);
        }
      }
      if (f.activity) {
        events.push(f.activity);
        if (events.length > 80) events.shift();
      }
      if (f.text) {
        if (f.stream === "stderr") log = (log + f.text).slice(-24000);
        else answer = (answer + f.text).slice(-64000);
      }
      timer ??= setTimeout(() => {
        this.turn(
          id,
          run,
          {
            log: clean(log),
            answer: clean(answer),
            steps: [...steps.values()],
            events: [...events],
            historyClipped,
          },
          !checkpointDue,
        );
        checkpointDue = false;
        timer = undefined;
      }, 85);
    };
    let out: Reply | undefined,
      error = "",
      status: Turn["status"] = "failed";
    try {
      await this.flush();
      if (waiting && !this.state.saveError) await waiting;
      if (this.state.saveError) throw Error(this.state.saveError);
      if (this.thread(id)?.turns.at(-1)?.status === "stopping") status = "stopped";
      else {
        const issue = checkTarget(
          this.locations.find((l) => l.directory === directory),
          next.branch,
        );
        if (issue) throw Error(issue);
        startedAt = Date.now();
        // A confirmed upgrade may have arrived while saving or waiting for the writer lock.
        // 保存或等待目录写锁期间，用户可能已经确认升级权限。
        job.access = this.thread(id)?.turns.at(-1)?.runningAccess;
        this.pendingRuns.delete(run);
        this.sending.add(run);
        this.turn(id, run, { status: "running", startedAt });
        out = await this.io.run(job, report);
        out = { ...out, stdout: clean(out.stdout), stderr: clean(out.stderr) };
        if (out.cancelled) status = "stopped";
        else if (unknown) status = "unconfirmed";
        else if (out.resumeError === "policy")
          throw Error(tx("无法确认 Codex 的审批模式，已停止发送。请检查 CLI 版本和权限配置。"));
        else if (out.resumeError === "interrupted")
          throw Error(tx("恢复 Codex 会话时连接中断。本轮未发送，请重新发送。"));
        else if (out.resumeError === "busy")
          throw Error(tx("Codex 会话仍被占用。本轮未发送，请在其他窗口结束操作后重试。"));
        else if (!out.success || !out.stdout.trim()) throw new AgentFailure(out);
        else status = "complete";
      }
    } catch (err) {
      error =
        thread.resume && localizeMessage(err) === tx("原会话不可用，请取消恢复选项后新建会话。")
          ? tx("无法恢复原生会话。重新发送将引用本地的近期对话。")
          : clean(localizeMessage(err)) || interrupt();
    } finally {
      clearTimeout(timer);
      this.pendingRuns.delete(run);
      this.sending.delete(run);
      if (writers) {
        const first = writers.keys().next().value === run;
        writers.delete(run);
        if (!writers.size) this.writers.delete(directory);
        else if (first) writers.values().next().value?.();
      }
    }
    // The turn and steer replies use separate IPC calls. Seal history only after both settle.
    // 轮次结果与追加回执通过不同的 IPC 调用返回，两者都结束后再封存本轮历史。
    const pending = this.steering.get(run);
    if (pending) await pending;
    const t = this.thread(id);
    if (!t || t.turns.at(-1)?.id !== run) return;
    const files =
      out?.changes.files
        .filter((f) => !sensitivePath(f.path))
        .map((f) => ({ ...f, patch: redact(f.patch) })) ?? [];
    const finish: Turn = {
      ...turn,
      runningAccess: undefined,
      additions: t.turns.at(-1)?.additions,
      steerUnconfirmed: t.turns.at(-1)?.steerUnconfirmed,
      historyClipped,
      usage: t.turns.at(-1)?.usage,
      denials: t.turns.at(-1)?.denials,
      model: t.turns.at(-1)?.model,
      status,
      error,
      elapsedMs: out?.elapsedMs ?? (startedAt ? Math.max(0, Date.now() - startedAt) : undefined),
      steps:
        out?.steps?.map(sanitize) ??
        [...steps.values()].map((s) =>
          s.state === "running" ? { ...s, state: "stopped" as const } : s,
        ),
      answer: (out?.stdout ?? clean(answer)).slice(-64000),
      log: (out?.stderr ?? clean(log)).slice(-24000),
      truncated:
        out?.truncated || (out?.stdout.length ?? 0) > 64000 || (out?.stderr.length ?? 0) > 24000,
      events,
      files,
      partial: out?.changes.partial || files.length !== (out?.changes.files.length ?? 0),
    };
    const lockDenied =
      !out && error === tx("该目录已有会话正在写入，请稍后重试或选择其他工作目录。");
    const branchChanged = !out && error === branchWarning();
    const notStarted = !startedAt || branchChanged;
    const resume =
      status === "unconfirmed"
        ? undefined
        : out?.resumable
          ? run
          : notStarted || lockDenied
            ? thread.resume
            : undefined;
    if (
      status !== "complete" &&
      item.attachments.length &&
      (!pictures.length || this.pictures.has(run))
    )
      this.retries.set(run, item);
    const latest = t.turns.at(-1)!;
    const stopping = latest.status === "stopping";
    const switching = latest.switchingAccess && !stopping;
    // Resume only the confirmed native interruption. Never replay the original prompt.
    // 只有原生会话确认中断才续做，绝不重发原始提问。
    const resumeFull =
      switching &&
      status === "stopped" &&
      out?.interruptionConfirmed &&
      resume === run &&
      !unknown &&
      !this.state.saveError;
    const head = out?.branch || next.branch;
    const moved = !!next.branch && head !== next.branch;
    const follow =
      moved &&
      !readOnly &&
      status === "complete" &&
      !stopping &&
      switchedToBranch(finish.steps ?? [], head);
    if (moved)
      this.locations = this.locations.map((l) =>
        l.directory === directory ? { ...l, branch: head } : l,
      );
    // Even a confirmed checkout does not authorize replaying the old branch's queue.
    // 即使确认本轮切换了分支，也不自动在新分支发送旧队列。
    const proceed =
      !moved && ((status === "complete" && !stopping && !this.state.saveError) || resumeFull);
    if (switching && !proceed && !error)
      finish.error = tx("未能确认本轮已安全中断，未自动续做。请核对执行记录。");
    const unsent =
      notStarted && !stopping && queued !== "retry" && !continuation ? [item, ...t.queue] : t.queue;
    this.replace(id, {
      at: Date.now(),
      branch: moved && !follow ? next.branch : head,
      resume,
      ...(switching && proceed ? { access: "full", readOnly: false } : {}),
      unread: !this.visible || this.state.active !== id,
      turns: [...t.turns.slice(0, -1), finish],
      ...(!proceed && unsent.length ? returnQueue({ ...t, queue: unsent }) : {}),
    });
    const current = this.thread(id);
    if (proceed && current?.turns.at(-1)?.id === run) {
      if (resumeFull)
        return this.start(
          current,
          {
            text: tx("请核对已完成的操作，从中断处继续当前任务，避免重复执行。"),
            attachments: [],
          },
          "continue",
        );
      if (current.queue.length) return this.start(current, current.queue[0], true);
    }
    await this.flush();
  }
}
