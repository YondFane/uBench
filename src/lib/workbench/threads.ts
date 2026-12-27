import {
  isPicture,
  imageBytes,
  maxImageBytes,
  readPicture,
  withoutImageData,
  type ThreadAttachment,
  type Picture,
} from "./thread-images.ts";
import { type Step } from "./timeline.ts";
import { localizeMessage, tx } from "../i18n.ts";
import { validSettings } from "./agent-diagnostics.ts";
import { clipText, redact, safeAttachment } from "./context.ts";
import {
  type ActivityKind,
  type Attachment,
  type CodexSettings,
  type Frame,
  type Outcome,
  type Snapshot,
} from "./types.ts";

import { busy, decodeThreads, encodeThreads, header, validate, type Book } from "./thread-book.ts";
import {
  prepareTurn,
  finishTurn,
  returnQueue,
  branchWarning,
  type Submission,
} from "./thread-turn.ts";
import { createRunStream } from "./thread-stream.ts";
export {
  busy,
  decodeThreads,
  encodeThreads,
  matchingThreads,
  searchProject,
} from "./thread-book.ts";
export { promptFor } from "./thread-turn.ts";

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
export type Input = { id?: string; text: string; attachments: ThreadAttachment[] };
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
  read(directory: string, knownRevision?: string): Promise<Snapshot>;
  save(directory: string, revision: string, data: string, pages?: Turn[]): Promise<string>;
  page?(directory: string, keys: string[]): Promise<Turn[]>;
  search?(
    directory: string,
    keys: string[],
    query: string,
    signal?: AbortSignal,
  ): Promise<string[]>;
  control?(id: string, action: Control): Promise<void>;
  run(job: ThreadJob, onFrame: (frame: Frame) => void): Promise<Reply>;
  cancel(id: string): Promise<void>;
}
type View = Book & { ready: boolean; saveError: string; error: string };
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
export const modelAgents = new Set(["codex", "claude", "opencode", "gemini", "pi"]);
export const readAgents = new Set(["codex", "claude"]);
const interrupt = () => tx("上次请求中断，请检查工作目录后再试。");
// Keep recently used projects warm without evicting background jobs or unsaved local input.
// 仅缓存最近使用的项目，不淘汰后台任务或尚未保存的本地输入。
export class ThreadLibrary extends Map<string, ThreadStore> {
  private idleLimit: number;
  private io: ThreadIO;
  constructor(io: ThreadIO, idleLimit = 3) {
    super();
    this.io = io;
    this.idleLimit = idleLimit;
  }
  open(root: string) {
    const store = this.get(root) ?? new ThreadStore(root, this.io, () => this.trim());
    this.delete(root);
    this.set(root, store);
    return store;
  }
  trim() {
    if (this.size <= this.idleLimit) return;
    let remaining = this.idleLimit;
    for (const [root, store] of [...this].reverse()) {
      if (store.evictable && --remaining < 0) this.delete(root);
    }
  }
}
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
  private edits = 0;
  private writing = false;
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
  private settled?: () => void;
  constructor(root: string, io: ThreadIO, settled?: () => void) {
    this.settled = settled;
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
  private get protectedState() {
    return (
      this.dirty ||
      this.writing ||
      !!this.state.saveError ||
      this.state.threads.some(
        (t) => busy(t) || t.attachments.length > 0 || t.turns.some((m) => m.checking),
      )
    );
  }
  get evictable() {
    return !this.visible && !this.listeners.size && !this.loading && !this.protectedState;
  }
  async load(location: Location, agent: string, force = false) {
    if (!this.root || this.loading || this.state.threads.some(busy)) return;
    this.loading = true;
    const edits = this.edits;
    const revalidate = this.state.ready && !force;
    try {
      if (force) {
        clearTimeout(this.delay);
        await this.saving;
      } else if (revalidate) {
        await this.flush();
        if (this.state.saveError) return;
      }
      const revision = this.revision;
      const snapshot = await this.io.read(this.root, revalidate ? revision : undefined);
      if (revalidate && snapshot.revision === revision) return;
      // Consent to discard a draft only covers edits made before the user confirmed reload.
      // 确认重新载入只允许丢弃确认前的草稿，读取期间的编辑必须保留。
      if (edits !== this.edits || revision !== this.revision || this.state.threads.some(busy)) {
        this.error(tx("读取期间会话已更改，已保留本地内容。请核对后再重新载入。"));
        return;
      }
      if (revalidate && this.protectedState) {
        this.set({ saveError: tx("工作台数据已在其他窗口更改，未覆盖。请导出草稿再重新载入。") });
        return;
      }
      const first = blank(location, agent);
      const book =
        snapshot.data === null
          ? { active: first.id, threads: [first] }
          : decodeThreads(snapshot.data);
      this.generation++;
      this.positions.clear();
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
      this.settled?.();
    }
  }
  async checkResult(id: string, run?: string) {
    const thread = this.thread(id);
    const turn = run === undefined ? thread?.turns.at(-1) : thread?.turns.find((m) => m.id === run);
    if (
      !thread ||
      thread.agent !== "codex" ||
      busy(thread) ||
      turn?.status !== "unconfirmed" ||
      thread.turns.some((m) => m.checking) ||
      !this.io.check ||
      !this.agents.includes("codex") ||
      !this.locations.some((l) => l.directory === thread.directory)
    )
      return;
    const generation = this.generation;
    this.replace(
      id,
      { turns: thread.turns.map((m) => (m === turn ? { ...turn, checking: true } : m)) },
      true,
    );
    let result: CheckedResult | null = null;
    try {
      result = await this.io.check(id, turn.id, thread.directory);
    } catch {
      // Missing records, locked directories and older providers cannot prove a failure.
      // 缺失记录、目录占用或旧版服务都不能证明本轮失败。
    }
    const current = this.thread(id);
    const pending = current?.turns.find((m) => m.id === turn.id);
    if (
      generation !== this.generation ||
      !current ||
      !pending?.checking ||
      pending.status !== "unconfirmed"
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
        {
          turns: current.turns.map((m) =>
            m === pending ? { ...pending, checking: undefined } : m,
          ),
        },
        true,
      );
      return;
    }
    const restored: Turn = {
      ...pending,
      checking: undefined,
      status: result.status,
      answer: clipText(redact(withoutImageData(result.answer)), -64000),
      error: clipText(redact(withoutImageData(result.error)), 4096),
      elapsedMs: result.elapsedMs ?? pending.elapsedMs,
      truncated: pending.truncated || result.truncated || result.answer.length > 64000,
    };
    // Historical checks only fill in the matching turn, never move the live session backwards.
    // 核对旧记录只补全对应轮次，不能将当前续聊位置退回到旧轮次。
    this.replace(id, {
      ...(pending === current.turns.at(-1) ? { resume: turn.id } : {}),
      turns: current.turns.map((m) => (m === pending ? restored : m)),
    });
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
  async searchHistory(needle: string, thread?: string, signal?: AbortSignal) {
    if (!needle || !this.io.search || signal?.aborted) return [];
    const keys = [
      ...new Set(
        this.state.threads
          .filter((t) => !thread || thread === t.id)
          .flatMap((t) => t.turns.filter((m) => m.archived).map((m) => m.id)),
      ),
    ];
    return keys.length ? this.io.search(this.root, keys, needle, signal) : [];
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
    if (!t || t.id !== id || busy(t) || t.turns.some((m) => m.checking) || this.state.saveError)
      return;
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
      this.writing = true;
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
      } finally {
        this.writing = false;
      }
    };
    this.saving = this.saving.then(save).finally(this.settled);
    return this.saving;
  };
  retrySave() {
    this.set({ saveError: "" });
    void this.flush();
  }
  private update(patch: Partial<Book>) {
    this.edits++;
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
    if (title.trim()) this.replace(id, { title: clipText(redact(title.trim()), 100) });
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
      t.turns.some((m) => m.checking) ||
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
    if (t.turns.some((m) => m.checking) || t.turns.at(-1)?.status === "stopping") return;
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
    if (
      !t ||
      t.turns.at(-1) !== turn ||
      t.turns.some((m) => m.checking) ||
      !this.canRetry(turn) ||
      this.state.saveError
    )
      return;
    const item = this.retries.get(turn.id) ?? { text: turn.prompt, attachments: [] };
    await this.start(t, item, "retry");
  }
  private async start(thread: Thread, item: Input, queued: Submission): Promise<void> {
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
    const { turn, next, job, pictures } = prepareTurn(
      thread,
      item,
      queued,
      location?.branch ?? "",
      run,
      !!waiting,
    );
    this.rememberPictures(run, pictures);
    this.pendingRuns.set(run, item);
    this.set({ error: "" });
    this.update({ threads: [next, ...this.state.threads.filter((t) => t.id !== id)] });
    const stream = createRunStream(job, {
      current: () => this.thread(id)?.turns.at(-1),
      update: (patch, live) => this.turn(id, run, patch, live),
      stop: () => void this.stop(id),
      interruptForAccess: () => void this.interruptForAccess(id, run),
    });
    let startedAt: number | undefined;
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
        out = await this.io.run(job, stream.report);
        out = { ...out, stdout: stream.clean(out.stdout), stderr: stream.clean(out.stderr) };
        status = stream.classify(out);
      }
    } catch (err) {
      error =
        thread.resume && localizeMessage(err) === tx("原会话不可用，请取消恢复选项后新建会话。")
          ? tx("无法恢复原生会话。重新发送将引用本地的近期对话。")
          : stream.clean(localizeMessage(err)) || interrupt();
    } finally {
      stream.close();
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
    if (
      status !== "complete" &&
      item.attachments.length &&
      (!pictures.length || this.pictures.has(run))
    )
      this.retries.set(run, item);
    const { patch, moved, head, proceed, resumeFull } = finishTurn({
      current: t,
      next,
      item,
      queued,
      result: stream.result(turn, t.turns.at(-1)!, status, error, out, startedAt),
      out,
      started: startedAt !== undefined,
      unknown: stream.unknown,
      saveError: !!this.state.saveError,
      unread: !this.visible || this.state.active !== id,
    });
    if (moved)
      this.locations = this.locations.map((l) =>
        l.directory === directory ? { ...l, branch: head } : l,
      );
    this.replace(id, patch);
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
