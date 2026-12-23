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
export type Turn = {
  id: string;
  prompt: string;
  references: string[];
  answer: string;
  log: string;
  events: ActivityKind[];
  status: "waiting" | "running" | "stopping" | "complete" | "failed" | "stopped";
  error?: string;
  files: Patch[];
  partial?: boolean;
  truncated?: boolean;
};
type Input = { text: string; attachments: Attachment[] };
export type Thread = {
  id: string;
  title: string;
  at: number;
  agent: string;
  directory: string;
  branch: string;
  settings: CodexSettings;
  readOnly: boolean;
  done: boolean;
  unread: boolean;
  draft: string;
  attachments: Attachment[];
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
  readOnly: boolean;
  model?: string;
  codex?: CodexSettings;
  resume?: string;
};
export type Reply = Outcome & {
  resumable: boolean;
  branch: string | null;
  changes: { files: Patch[]; partial: boolean };
};
export interface ThreadIO {
  read(directory: string): Promise<Snapshot>;
  save(directory: string, revision: string, data: string): Promise<string>;
  run(job: ThreadJob, onFrame: (frame: Frame) => void): Promise<Reply>;
  cancel(id: string): Promise<void>;
}
type Book = { version: 1; active: string; threads: Thread[] };
type View = Book & { ready: boolean; saveError: string; error: string };
export const busy = (t: Thread) =>
  ["waiting", "running", "stopping"].includes(t.turns.at(-1)?.status ?? "");
const blank = (location: Location, agent: string): Thread => ({
  ...location,
  id: crypto.randomUUID(),
  title: "",
  at: Date.now(),
  agent,
  settings: { model: "", effort: "" },
  readOnly: false,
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
    validSettings(t.settings) &&
    (t.resume === undefined || validId(t.resume)) &&
    Array.isArray(t.queue) &&
    t.queue.every((q) => q && strings(q.text)) &&
    Array.isArray(t.turns) &&
    t.turns.every(
      (m) =>
        m &&
        validId(m.id) &&
        strings(m.prompt, m.answer, m.log, m.error ?? "") &&
        Array.isArray(m.references) &&
        strings(...m.references) &&
        Array.isArray(m.events) &&
        m.events.every((v) => activities.includes(v)) &&
        ["waiting", "running", "stopping", "complete", "failed", "stopped"].includes(m.status) &&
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
export function encodeThreads(s: Book) {
  const book: Book = {
    version: 1,
    active: s.active,
    threads: s.threads.map((t) => ({
      ...t,
      draft: redact(t.draft),
      turns: busy(t)
        ? t.turns.map((turn, i) =>
            i === t.turns.length - 1 ? { ...turn, answer: "", log: "" } : turn,
          )
        : t.turns,
      attachments: [],
      queue: t.queue.map((q) => ({ text: q.text, attachments: [] })),
    })),
  };
  return JSON.stringify(book);
}
export function decodeThreads(raw: string): Book {
  const s: Book = JSON.parse(raw);
  if (
    s?.version !== 1 ||
    !Array.isArray(s.threads) ||
    !s.threads.every(validate) ||
    new Set(s.threads.map((t) => t.id)).size !== s.threads.length ||
    !s.threads.some((t) => t.id === s.active)
  )
    throw Error(tx("会话记录格式无效，已保留原文件。"));
  for (const t of s.threads) {
    t.attachments = [];
    if (busy(t)) {
      const turn = t.turns.at(-1)!;
      turn.status = "failed";
      turn.error = tx("上次请求中断，请检查工作目录后再试。");
      delete t.resume;
    }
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
      const text = [tx("用户"), turn.prompt, tx("助手"), turn.answer].join("\n");
      if (text.length > remaining) break;
      rows.unshift(text);
      remaining -= text.length;
    }
  }
  if (rows.length) rows.unshift(tx("近期对话"));
  for (const a of input.attachments) rows.push(tx("本次附件"), a.title, a.text);
  rows.push(tx("本次问题"), input.text);
  return redact(rows.join("\n\n"));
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
  private listeners = new Set<() => void>();
  private saving = Promise.resolve();
  private delay?: ReturnType<typeof setTimeout>;
  private loading = false;
  private dirty = false;
  private sending = new Set<string>();
  private writers = new Map<string, Map<string, () => void>>();
  private retries = new Map<string, Input>();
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
      this.dirty = false;
      this.revision = snapshot.revision;
      this.set({ ...book, ready: true, error: "", saveError: "" });
      this.show(this.visible);
    } catch (err) {
      this.error(err);
    } finally {
      this.loading = false;
    }
  }
  configure(locations: Location[], agents: string[]) {
    this.locations = locations;
    this.agents = agents;
  }
  show(visible: boolean) {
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
        const next = encodeThreads(this.state);
        this.revision = await this.io.save(this.root, this.revision, next);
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
  edit(patch: Partial<Pick<Thread, "draft" | "attachments" | "readOnly" | "settings">>) {
    this.replace(
      this.state.active,
      patch.readOnly !== undefined && this.active?.readOnly !== patch.readOnly
        ? { ...patch, resume: undefined }
        : patch,
    );
  }
  select(id: string) {
    if (!this.thread(id)) return;
    this.set({ error: "" });
    this.update({
      active: id,
      threads: this.state.threads.map((t) => (t.id === id ? { ...t, unread: false } : t)),
    });
  }
  create(loc: Location, agent: string, force = false) {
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
      if (reuse.branch !== loc.branch) this.replace(reuse.id, { branch: loc.branch });
      this.select(reuse.id);
      return;
    }
    this.add(blank(loc, agent));
  }
  private add(t: Thread) {
    const threads = this.state.threads.filter(
      (x) => x.turns.length || x.draft || x.attachments.length,
    );
    this.set({ error: "" });
    this.update({ active: t.id, threads: [t, ...threads] });
  }
  choose(agent: string, loc: Location) {
    const t = this.active;
    if (!t) return;
    if (t.turns.length) this.create(loc, agent, true);
    else
      this.replace(t.id, {
        agent,
        ...loc,
        settings: { model: "", effort: "" },
        readOnly: t.readOnly && readAgents.has(agent),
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
      turns: t.turns.slice(0, index + 1),
    });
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
    for (const turn of old.turns) this.retries.delete(turn.id);
    this.positions.delete(id);
    this.update({
      threads,
      active:
        this.state.active === id
          ? (threads.find((t) => !t.done) ?? threads[0]).id
          : this.state.active,
    });
    void this.flush();
  }
  attach(a: Attachment) {
    const t = this.active;
    if (!t) return;
    if (t.attachments.length >= 8) throw Error(tx("每条消息最多附加 8 项。"));
    const attachments = [...t.attachments, safeAttachment(a)];
    if (attachments.reduce((n, v) => n + v.text.length, 0) > 24000)
      throw Error(tx("附件内容合计不能超过 24000 个字符。"));
    this.edit({ attachments });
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
    const t = this.active;
    if (!t || !t.draft.trim() || this.state.saveError) return;
    const item = {
      text: redact(t.draft.trim()),
      attachments: t.attachments.map((a) => safeAttachment(a)),
    };
    if (
      item.text.length > 16000 ||
      item.attachments.length > 8 ||
      item.attachments.reduce((n, a) => n + a.text.length, 0) > 24000
    )
      return this.error(tx("消息或附件过长，请拆分后发送。"));
    if (busy(t)) {
      if (t.queue.length >= 8) return this.error(tx("最多排队 8 条消息。"));
      this.replace(t.id, { queue: [...t.queue, item], draft: "", attachments: [] });
      return;
    }
    await this.start(t, item, false);
  }
  private turn(id: string, run: string, patch: Partial<Turn>, live = false) {
    const t = this.thread(id);
    if (!t || t.turns.at(-1)?.id !== run || !busy(t)) return;
    this.replace(id, { turns: [...t.turns.slice(0, -1), { ...t.turns.at(-1)!, ...patch }] }, live);
  }
  async stop(id: string) {
    const t = this.thread(id);
    if (!t || !busy(t)) return;
    const run = t.turns.at(-1)!.id;
    this.turn(id, run, { status: "stopping" });
    this.writers.get(t.directory)?.get(run)?.();
    if (this.sending.has(run)) {
      try {
        await this.io.cancel(run);
      } catch (err) {
        this.error(err);
      }
    }
  }
  canRetry(turn: Turn) {
    return (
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
  private async start(thread: Thread, item: Input, queued: boolean | "retry"): Promise<void> {
    const { id, directory, agent, settings, readOnly } = thread;
    const location = this.locations.find((l) => l.directory === directory);
    const fail = (reason: string) => {
      if (queued === true) this.replace(id, returnQueue(thread));
      this.error(reason);
    };
    if (!location) return fail(tx("工作目录已失效，请选择其他目录新建会话。"));
    if (!this.agents.includes(agent)) return fail(tx("请在 Agent 管理中启用此 Agent。"));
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
    const turn: Turn = {
      id: run,
      prompt: item.text,
      references: item.attachments.map((a) => a.title),
      answer: "",
      log: "",
      events: [],
      status: waiting ? "waiting" : "running",
      files: [],
    };
    const next: Thread = {
      ...thread,
      branch: thread.branch || location.branch,
      title: thread.title || item.text.replace(/\s+/g, " ").slice(0, 58),
      done: false,
      at: Date.now(),
      turns: [...thread.turns, turn],
      ...(queued === "retry"
        ? {}
        : queued
          ? { queue: thread.queue.slice(1) }
          : { draft: "", attachments: [] }),
    };
    this.set({ error: "" });
    this.update({ threads: [next, ...this.state.threads.filter((t) => t.id !== id)] });
    const job: ThreadJob = {
      id: run,
      thread: id,
      directory,
      branch: next.branch || undefined,
      agent,
      readOnly,
      prompt: promptFor(thread, item),
      resume: thread.resume,
      ...(agent === "codex" ? { codex: settings } : { model: settings.model }),
    };
    const prompt = job.prompt.replaceAll("\r\n", "\n");
    const clean = (text: string) =>
      redact(
        text
          .replaceAll("\r\n", "\n")
          .replaceAll(prompt, "")
          .replace(/^session id:.*$/gim, "session id: […]"),
      );
    const events: ActivityKind[] = [];
    let log = "",
      answer = "",
      timer: ReturnType<typeof setTimeout> | undefined;
    const report = (f: Frame) => {
      if (!this.sending.has(run)) return;
      if (f.activity === "started" && this.thread(id)?.turns.at(-1)?.status === "stopping")
        void this.stop(id);
      if (f.activity) {
        events.push(f.activity);
        if (events.length > 80) events.shift();
      }
      if (f.text) {
        if (f.stream === "stderr") log = (log + f.text).slice(-24000);
        else answer = (answer + f.text).slice(-64000);
      }
      timer ??= setTimeout(() => {
        this.turn(id, run, { log: clean(log), answer: clean(answer), events: [...events] }, true);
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
        if (waiting) {
          if (!this.locations.some((l) => l.directory === directory))
            throw Error(tx("工作目录已失效，请选择其他目录新建会话。"));
          if (!this.agents.includes(agent)) throw Error(tx("请在 Agent 管理中启用此 Agent。"));
          this.turn(id, run, { status: "running" });
        }
        this.sending.add(run);
        out = await this.io.run(job, report);
        out = { ...out, stdout: clean(out.stdout), stderr: clean(out.stderr) };
        if (out.cancelled) status = "stopped";
        else if (!out.success || !out.stdout.trim()) throw new AgentFailure("develop", out);
        else status = "complete";
      }
    } catch (err) {
      error =
        thread.resume && localizeMessage(err) === tx("原会话不可用，请取消恢复选项后新建会话。")
          ? tx("无法恢复原生会话。重新发送将引用本地的近期对话。")
          : clean(localizeMessage(err)) || interrupt();
    } finally {
      clearTimeout(timer);
      this.sending.delete(run);
      if (writers) {
        const first = writers.keys().next().value === run;
        writers.delete(run);
        if (!writers.size) this.writers.delete(directory);
        else if (first) writers.values().next().value?.();
      }
    }
    const t = this.thread(id);
    if (!t || t.turns.at(-1)?.id !== run) return;
    const files =
      out?.changes.files
        .filter((f) => !sensitivePath(f.path))
        .map((f) => ({ ...f, patch: redact(f.patch) })) ?? [];
    const finish: Turn = {
      ...turn,
      status,
      error,
      answer: (out?.stdout ?? clean(answer)).slice(-64000),
      log: (out?.stderr ?? clean(log)).slice(-24000),
      truncated:
        out?.truncated || (out?.stdout.length ?? 0) > 64000 || (out?.stderr.length ?? 0) > 24000,
      events,
      files,
      partial: out?.changes.partial || files.length !== (out?.changes.files.length ?? 0),
    };
    const resume = status === "complete" && out?.resumable ? run : undefined;
    if (status !== "complete" && item.attachments.length) this.retries.set(run, item);
    const proceed = status === "complete" && t.turns.at(-1)?.status !== "stopping";
    this.replace(id, {
      at: Date.now(),
      branch: out?.branch ?? t.branch,
      resume,
      unread: !this.visible || this.state.active !== id,
      turns: [...t.turns.slice(0, -1), finish],
      ...(!proceed && t.queue.length ? returnQueue(t) : {}),
    });
    const current = this.thread(id);
    if (
      proceed &&
      !this.state.saveError &&
      current?.turns.at(-1)?.id === run &&
      current.queue.length
    )
      return this.start(current, current.queue[0], true);
    await this.flush();
  }
}
