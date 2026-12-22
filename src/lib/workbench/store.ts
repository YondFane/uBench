import { localizeMessage, tx } from "../i18n.ts";
import { emptyBook, readBook, validBook } from "./book.ts";
import {
  checkedPrompt,
  isBusy,
  isFinished,
  isMergingTask,
  prepareSeed,
  parseCheck,
  redact,
  scopedContext,
  taskPrompt,
} from "./context.ts";
import {
  checkPresets,
  defaultFlow,
  mergeTarget,
  prepareMerge,
  unchanged,
  type FlowOptions,
  type ReadyMerge,
} from "./task-flow.ts";
import {
  AgentFailure,
  agentWarnings,
  catalogStatus,
  consultResult,
  validSettings,
} from "./agent-diagnostics.ts";
import type { AgentLog, CodexSettings, Catalog } from "./types.ts";
import { compactFrames, addReport } from "./reports.ts";
import { canResume, probeTask, quietState } from "./lifecycle.ts";
import type {
  Advice,
  Activity,
  Probe,
  Book,
  Command,
  CheckoutProgress,
  Frame,
  GitAction,
  GitReview,
  Outcome,
  Phase,
  RunReport,
  Seed,
  Task,
  TaskResult,
  Transport,
  Verification,
} from "./types.ts";

type State = {
  book: Book;
  ready: boolean;
  loading: boolean;
  error: string;
  dirty: boolean;
  saving: boolean;
  notice: string;
};
export type RunState = {
  operation?: Command["kind"];
  events?: Activity[];
  lastEvent?: number;
  actualStart?: number;
  health?: Probe["state"];
  probeAt?: number;
  stopAt?: number;
  id: string;
  label: string;
  task: string | null;
  start: number;
  frames: Frame[];
  stopping: boolean;
  checkout?: CheckoutProgress;
};
export type ReviewOperation = Exclude<
  GitAction,
  { action: "create" | "review" | "prepare" | "accept" }
>;
const failure = (reason: unknown) => redact(localizeMessage(reason) || tx("操作失败，请重试。"));
const currentTime = () => Date.now();
const bookLimit = 12 * 1024 * 1024;
const encodedBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const capacityNotice = () =>
  tx("工作台记录和运行结果预留空间将超过 12 MiB。请在任务中心导出并归档已结束任务，或精简内容。");
// Allow for JSON escaping of summaries, task paths, status changes and interrupted runs.
// 为摘要的 JSON 转义、任务路径、状态变更和中断恢复留出空间。
const taskBudget = 144 * 1024;
const reportBudget = 192 * 1024;
const cancelledOutcome = (elapsedMs = 0): Outcome => ({
  success: false,
  cancelled: true,
  code: null,
  timedOut: false,
  truncated: false,
  elapsedMs,
  stdout: "",
  stderr: "",
});

export class ProjectStore {
  flowOptions = defaultFlow;
  readonly directory: string;
  readonly api: Transport;
  private state: State = {
    book: emptyBook(),
    ready: false,
    loading: false,
    error: "",
    dirty: false,
    saving: false,
    notice: "",
  };
  private listeners = new Set<() => void>();
  private liveListeners = new Set<() => void>();
  private revision = "";
  private bookBytes = 0;
  private reservations = new Map<string, number>();
  private writer: Promise<boolean> | null = null;
  private live: RunState[] = [];
  private controllers = new Map<string, () => Promise<void>>();
  private interrupted = new Map<string, () => void>();
  private checking = new Set<string>();
  private lost = new Set<string>();
  private held = new Set<string>();
  private removing = new Set<string>();
  private preparing = new Map<string, AbortController>();
  private proposals = new WeakMap<Task, ReadyMerge>();
  proposal = (task: Task) => this.proposals.get(task);
  private readonly reviewMessage?: () => string;
  constructor(directory: string, api: Transport, reviewMessage?: () => string) {
    this.reviewMessage = reviewMessage;
    this.directory = directory;
    this.api = api;
  }
  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getLive = () => this.live;
  ownsTask = (id: string) => this.held.has(id);
  subscribeLive = (fn: () => void) => {
    this.liveListeners.add(fn);
    return () => {
      this.liveListeners.delete(fn);
    };
  };
  private signal(values: Partial<State>) {
    this.state = { ...this.state, ...values };
    for (const fn of this.listeners) fn();
  }
  private stream(values: RunState[]) {
    this.live = values;
    for (const fn of this.liveListeners) fn();
  }
  tell = (message: string) => this.signal({ notice: message });
  showError = (reason: unknown) => this.tell(failure(reason));
  async load(reload = false) {
    if (!this.directory || this.state.loading || this.writer || (this.state.ready && !reload))
      return;
    if (this.live.length || this.held.size || this.removing.size || this.reservations.size) {
      this.tell(tx("请等待当前操作结束。"));
      return;
    }
    this.signal({ loading: true, ready: false, error: "" });
    try {
      const { data, revision } = await this.api.read(this.directory);
      let notice = "";
      const pending = new Set<string>();
      let book = readBook(data, (task) => pending.add(task.id));
      if (pending.size && this.api.probe) {
        const keep = new Set<string>();
        await Promise.all(
          [...pending].map(async (id) => {
            if ((await probeTask(this.api, id)).state !== "idle") {
              keep.add(id);
              pending.delete(id);
            }
          }),
        );
        if (keep.size) {
          book = readBook(data, undefined, keep);
          notice = tx("部分任务仍在运行或状态未知，请检查原窗口和后台进程。");
        }
      }
      let recovered = pending.size > 0;
      // The app can exit between Git worktree creation and the following project write.
      // 应用可能在 Git 工作目录创建完成后、下一次项目保存前退出。
      for (const task of book.tasks) {
        if (
          task.path ||
          task.phase !== "paused" ||
          !task.base ||
          !task.steps.some((s) => s.phase === "creating")
        )
          continue;
        try {
          const review = await this.api.git(this.directory, { action: "review", id: task.id });
          const tree = review.checkout;
          if (
            !tree ||
            tree.id !== task.id ||
            tree.branch !== task.branch ||
            tree.base !== task.base ||
            (task.target && tree.sourceBranch !== task.target)
          )
            throw Error(tx("任务工作目录已失效，无法执行此操作。"));
          task.path = tree.path;
          task.target = tree.sourceBranch;
          task.steps.push({
            phase: "paused",
            at: Date.now(),
            note: tx("已恢复任务工作目录。请审查后再继续。"),
          });
          recovered = true;
        } catch (reason) {
          notice = failure(reason);
        }
      }
      this.revision = revision;
      this.bookBytes = encodedBytes(book);
      const oversized = this.bookBytes > bookLimit;
      this.signal({
        book,
        dirty: recovered,
        ready: true,
        loading: false,
        notice: oversized ? capacityNotice() : notice,
      });
      if (recovered && !oversized) await this.flush();
    } catch (err) {
      this.signal({ loading: false, error: failure(err) });
    }
  }
  private async persist() {
    this.signal({ saving: true });
    try {
      while (this.state.dirty) {
        if (this.bookBytes > bookLimit) {
          this.tell(capacityNotice());
          return false;
        }
        const saved = this.state.book;
        const data = JSON.stringify(saved);
        this.revision = await this.api.save(this.directory, this.revision, data);
        this.signal({ error: "", dirty: saved !== this.state.book });
      }
      return true;
    } catch (err) {
      this.signal({ error: failure(err) });
      return false;
    } finally {
      this.signal({ saving: false });
    }
  }
  flush = async (): Promise<boolean> => {
    if (!this.state.ready) return false;
    if (!this.writer && this.state.dirty)
      this.writer = this.persist().finally(() => {
        this.writer = null;
      });
    const ok = await (this.writer ?? true);
    if (ok && this.state.dirty) return this.flush();
    return ok;
  };
  private reserved(except?: string) {
    let sum = 0;
    for (const [id, bytes] of this.reservations) if (id !== except) sum += bytes;
    return sum;
  }
  private reserve(id: string, bytes: number) {
    if (this.removing.has(id)) throw Error(tx("请等待当前操作结束。"));
    if (this.bookBytes + this.reserved() + bytes > bookLimit) throw Error(capacityNotice());
    this.reservations.set(id, bytes);
  }
  change = (update: (book: Book) => Book) => this.apply(update);
  private apply(update: (book: Book) => Book, owner?: string, extra = 0) {
    if (!this.state.ready) {
      this.tell(tx("工作台数据尚未载入。"));
      return false;
    }
    const book = update(this.state.book);
    if (!validBook(book)) {
      this.tell(tx("工作台数据格式无法识别。原文件已保留。"));
      return false;
    }
    const bytes = encodedBytes(book);
    if (
      bytes + this.reserved(owner) + extra > bookLimit &&
      (extra > 0 || bytes >= this.bookBytes)
    ) {
      this.tell(capacityNotice());
      return false;
    }
    // Intermediate writes spend only their own job's reservation.
    // 进行中的写入只使用所属任务的预留空间。
    if (owner && this.reservations.has(owner)) {
      const growth = Math.max(0, bytes - this.bookBytes);
      this.reservations.set(owner, Math.max(0, this.reservations.get(owner)! - growth));
    }
    this.bookBytes = bytes;
    this.signal({ book, dirty: true });
    if (!this.state.error) void this.flush();
    return true;
  }
  private async requireSaved() {
    if (!(await this.flush())) throw Error(this.state.error || tx("请先保存工作台数据。"));
  }
  task(id: string) {
    const current = this.state.book.tasks.find((task) => task.id === id);
    if (!current) throw Error(tx("任务已不存在。"));
    return current;
  }
  private logFor(id: string, log: AgentLog) {
    // Preserve the complete sanitized output when space permits, including across restarts.
    // 空间允许时保存完整的脱敏输出，重启后仍可查阅。
    const space = Math.max(
      0,
      bookLimit -
        this.bookBytes -
        this.reserved(id) -
        104 * 1024 +
        encodedBytes(this.task(id).failureLog ?? null),
    );
    let text = log.text;
    while (text && encodedBytes(text) > space) {
      const start = text.indexOf("\n", Math.floor(text.length / 4));
      text = start < 0 ? "" : text.slice(start + 1);
    }
    return { ...log, text, truncated: log.truncated || text !== log.text };
  }
  private step(id: string, phase: Phase, note: string, values: Partial<Task> = {}, extra = 0) {
    const at = currentTime();
    if (
      !this.apply(
        (book) => ({
          ...book,
          tasks: book.tasks.map((task) =>
            task.id !== id
              ? task
              : {
                  ...task,
                  result: undefined,
                  ...values,
                  ...(values.failureLog ? { failureLog: { ...values.failureLog, at } } : {}),
                  phase,
                  updated: at,
                  steps: [...task.steps.slice(-99), { phase, at, note: redact(note).slice(-800) }],
                },
          ),
        }),
        id,
        extra,
      )
    )
      throw Error(this.state.notice);
  }
  draft(seed: Seed) {
    return this.drafts([seed])[0];
  }
  drafts(seeds: Seed[], starting = false) {
    const tasks = seeds.map((seed) => {
      const id = crypto.randomUUID(),
        at = currentTime();
      const task: Task = {
        ...prepareSeed(seed),
        id,
        created: at,
        updated: at,
        phase: "draft",
        base: "",
        path: "",
        target: "",
        approved: "",
        summary: "",
        steps: [{ at, phase: "draft", note: tx("已保存任务计划。") }],
      };
      return task;
    });
    if (
      !this.apply(
        (book) => ({ ...book, tasks: [...tasks].reverse().concat(book.tasks) }),
        undefined,
        starting ? tasks.length * taskBudget : 0,
      )
    )
      throw Error(this.state.notice);
    return tasks;
  }
  revise(id: string, seed: Seed, starting = false) {
    const task = this.task(id);
    if (
      task.merging ||
      this.removing.has(id) ||
      this.held.has(id) ||
      isBusy(task) ||
      isFinished(task) ||
      !seed.goal.trim() ||
      task.phase === "rolledBack"
    )
      return false;
    this.step(
      id,
      task.path ? "paused" : "draft",
      tx("已更新任务计划。"),
      {
        ...prepareSeed(seed),
        plan: task.path && starting ? task.plan : undefined,
        execution: task.agent === seed.agent ? task.execution : undefined,
        branch: task.path ? task.branch : seed.branch,
        parent: task.parent,
        group: task.group,
        origin: task.origin,
        approved: "",
      },
      starting ? taskBudget : 0,
    );
    return true;
  }
  private async waitForRun<T>(id: string, result: Promise<T>) {
    // Let the original caller unwind its own locks if the native result never arrives.
    // 原生结果丢失时，仍由原调用方按正常流程释放占用。
    const interrupted = new Promise<undefined>((resolve) => {
      this.interrupted.set(id, () => resolve(undefined));
    });
    try {
      return await Promise.race([result, interrupted]);
    } finally {
      this.interrupted.delete(id);
    }
  }
  private async stopForRemoval(task: Task) {
    const { id } = task;
    if (!isBusy(task) && task.phase !== "paused") return;
    const unconfirmed = () => Error(tx("无法确认任务已停止。记录已保留，请重试。"));
    const job = this.live.find((run) => run.task === id);
    const cancel = job && this.controllers.get(job.id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Bound the stop request and status checks together, even when IPC never replies.
    // 停止请求和状态检查共用超时限制，避免进程间通信无响应时一直等待。
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(unconfirmed()), 15000);
      if (this.held.has(id)) {
        this.preparing.get(id)?.abort();
        if (cancel) void cancel().catch(reject);
      }
    });
    try {
      if (!this.held.has(id)) {
        if (this.api.taskActive || isBusy(task)) {
          const active = await Promise.race([this.api.taskActive?.(id, job?.id), deadline]);
          if (active)
            throw Error(
              tx(
                "任务仍在后台运行。请在原窗口暂停任务。如果原窗口已关闭，请退出并重新打开 uBench 后重试。",
              ),
            );
          if (active !== false) throw unconfirmed();
          if (isBusy(task) && this.task(id) === task)
            this.step(id, "paused", tx("已暂停，工作目录已保留。"));
        }
        return;
      }
      // Prefer the final output. Only recover a missing reply for the exact stopped run.
      // 优先等待最终输出。仅在确认本次执行已停止时才恢复丢失的回调。
      let probeAt = Date.now() + 750;
      while (this.held.has(id)) {
        await Promise.race([new Promise((resolve) => setTimeout(resolve, 50)), deadline]);
        if (!job || Date.now() < probeAt) continue;
        const finish = this.interrupted.get(job.id);
        if (!finish) continue;
        let idle = false;
        if (job.operation && this.api.probe) {
          const probe = await Promise.race([probeTask(this.api, id, job.id), deadline]);
          idle = probe.state === "idle" && probe.run === job.id;
        } else if (this.api.taskActive) {
          idle = (await Promise.race([this.api.taskActive(id, job.id), deadline])) === false;
        }
        if (idle && this.interrupted.get(job.id) === finish) finish();
        probeAt = Date.now() + 500;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  async removeTasks(tasks: Task[], cleanup = false) {
    const ids = new Set(tasks.map((task) => task.id));
    if (
      !this.state.ready ||
      !ids.size ||
      ids.size !== tasks.length ||
      tasks.some(
        (task) =>
          this.task(task.id) !== task ||
          this.removing.has(task.id) ||
          isMergingTask(task) ||
          (this.held.has(task.id) && !isBusy(task)),
      )
    )
      throw Error(tx("任务状态已改变或正在合入，请稍后重新确认。"));
    for (const id of ids) this.removing.add(id);
    try {
      const stopped = await Promise.allSettled(tasks.map((task) => this.stopForRemoval(task)));
      const failed = stopped.find((item) => item.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
      await this.requireSaved();
      const before = this.state.book;
      if (
        this.writer ||
        tasks.some((task) => {
          const current = this.task(task.id);
          return (
            this.held.has(task.id) ||
            isBusy(current) ||
            isMergingTask(current) ||
            current.branch !== task.branch ||
            (task.path && current.path !== task.path)
          );
        })
      )
        throw Error(tx("任务状态已改变或正在合入，请稍后重新确认。"));
      const trees = cleanup ? tasks.filter((task) => task.path).map((task) => task.id) : [];
      await this.saveRemoval(before, ids, tx("已删除 {n} 项任务。", { n: ids.size }), trees);
    } finally {
      for (const id of ids) this.removing.delete(id);
    }
  }
  async archive(id: string, exportTask: (data: string) => Promise<boolean>) {
    const before = this.state.book;
    const task = this.task(id);
    if (
      !this.state.ready ||
      !isFinished(task) ||
      task.merging ||
      this.held.has(id) ||
      this.removing.has(id)
    )
      throw Error(tx("请检查任务和 Agent 状态。"));
    const snapshot = {
      version: before.version,
      task,
      reports: before.reports.filter((r) => r.task === id),
      drags: before.drags.filter((r) => r.task === id),
    };
    if (!(await exportTask(JSON.stringify(snapshot)))) return false;
    // A native save dialog may stay open while another window or job updates the project.
    // 系统保存对话框打开期间，其他窗口或任务可能更新项目。
    if (this.writer) await this.writer;
    if (this.state.book !== before || !this.state.ready || this.writer)
      throw Error(tx("导出期间记录已更改，未归档。请重新确认。"));
    return this.saveRemoval(before, new Set([id]), tx("已导出并归档任务，分支和工作目录已保留。"));
  }
  private async saveRemoval(before: Book, ids: Set<string>, notice: string, cleanup?: string[]) {
    const withoutTasks = (book: Book): Book => ({
      ...book,
      tasks: book.tasks
        .filter((t) => !ids.has(t.id))
        .map((t) => (t.parent && ids.has(t.parent) ? { ...t, parent: undefined } : t)),
      reports: book.reports.filter((r) => !r.task || !ids.has(r.task)),
      drags: book.drags.filter((r) => !r.task || !ids.has(r.task)),
    });
    const next = withoutTasks(before);
    if (encodedBytes(next) > bookLimit) throw Error(capacityNotice());
    let removed = false;
    let problem = "";
    const write = async () => {
      try {
        this.revision = await this.api.save(
          this.directory,
          this.revision,
          JSON.stringify(next),
          cleanup ?? [],
        );
        const changed = this.state.book !== before;
        // Archive only the exported snapshot. For deletion, preserve concurrent updates to other tasks.
        // 归档仅限已导出的快照。删除时保留其他任务在写入期间的更新。
        if (changed && cleanup === undefined) return this.persist();
        const book = changed ? withoutTasks(this.state.book) : next;
        removed = true;
        this.bookBytes = encodedBytes(book);
        this.signal({ book, dirty: changed, error: "", notice });
        return changed ? this.persist() : true;
      } catch (err) {
        problem = failure(err);
        if (!cleanup?.length) this.signal({ error: problem });
        else if (this.state.dirty) return this.persist();
        return false;
      }
    };
    this.writer = write().finally(() => {
      this.writer = null;
      this.signal({ saving: false });
    });
    this.signal({ saving: true });
    await this.writer;
    if (!removed)
      throw Error(problem || this.state.error || tx("导出期间记录已更改，未归档。请重新确认。"));
    return true;
  }
  private compose(seed: Seed, withMemory: boolean, previous?: Task) {
    const entries = withMemory ? this.state.book.memories : [];
    const { text, summaryOf, source } = scopedContext(entries, seed.agent);
    return { prompt: taskPrompt(seed, text, summaryOf(previous)), source };
  }
  prompt(seed: Seed, withMemory: boolean, previous?: Task) {
    return this.compose(seed, withMemory, previous).prompt;
  }
  cancel = async (id: string) => {
    const cancel = this.controllers.get(id);
    if (cancel)
      try {
        await cancel();
      } catch (err) {
        this.showError(err);
      }
  };
  async pause(id: string) {
    if (isMergingTask(this.task(id))) return;
    const worker = this.live.find((j) => j.task === id);
    if (worker) await this.cancel(worker.id);
    else {
      const pending = this.preparing.get(id);
      if (pending && !pending.signal.aborted) {
        pending.abort();
        this.step(id, "stopping", tx("正在停止进程，保留工作目录。"));
      }
    }
  }
  async checkRun(task: string, run?: string) {
    if (!run) {
      const probe = await probeTask(this.api, task);
      if (probe.state !== "idle") {
        this.tell(tx("部分任务仍在运行或状态未知，请检查原窗口和后台进程。"));
        return;
      }
      if (this.state.dirty || this.writer) await this.requireSaved();
      await this.load(true);
      return;
    }
    const current = () => this.live.find((j) => j.id === run && j.task === task);
    const job = current();
    if (!job || this.checking.has(run) || !job.operation) return;
    this.checking.add(run);
    try {
      const probe = await probeTask(this.api, task, run);
      const latest = current();
      if (!latest || latest.start !== job.start) return;
      const state = probe.run === run ? probe.state : "unknown";
      this.stream(
        this.live.map((j) => (j === latest ? { ...j, health: state, probeAt: Date.now() } : j)),
      );
      // A delayed reply may still be draining. A different run's exit proves nothing about this one.
      // 迟到的结果可能仍在传输。其他执行的退出记录不能证明本轮已经退出。
      if (state === "idle" && Date.now() - (latest.lastEvent ?? latest.start) >= 2000) {
        const finish = this.interrupted.get(run);
        if (finish) {
          if (!latest.stopping) this.lost.add(run);
          finish();
        }
      }
    } finally {
      this.checking.delete(run);
    }
  }
  async forceStop(task: string, run: string) {
    const live = this.live.find((j) => j.id === run && j.task === task);
    if (
      !live?.operation ||
      !live.stopping ||
      !this.controllers.has(run) ||
      isMergingTask(this.task(task))
    )
      throw Error(tx("任务状态已改变或正在合入，请稍后重新确认。"));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.api.cancel(run),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(Error(tx("无法确认任务已停止。记录已保留，请重试。"))),
            5000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async catalog(id: string, task: string | null, signal: AbortController): Promise<Catalog> {
    if (this.controllers.has(id)) throw Error(tx("请等待当前操作结束。"));
    this.controllers.set(id, async () => {
      signal.abort();
      if (task) this.step(task, "stopping", tx("正在停止进程，保留工作目录。"));
      await this.api.cancel(id);
    });
    this.stream([
      {
        id,
        task,
        start: currentTime(),
        label: tx("正在检查 Codex 模型"),
        frames: [],
        stopping: false,
      },
      ...this.live,
    ]);
    try {
      if (this.api.codexModels) {
        const catalog = await this.waitForRun(id, this.api.codexModels(id, task));
        if (catalog) return catalog;
      }
    } catch {
      // Discovery may be missing on older CLIs. Never substitute a different model.
      // 旧版 CLI 可能不支持发现模型。不要自动切换到其他模型。
    } finally {
      this.controllers.delete(id);
      this.stream(this.live.filter((r) => r.id !== id));
    }
    return { models: [], warning: "unavailable" };
  }

  private async preflight(
    id: string,
    signal: AbortController,
    task: string | null,
    options?: CodexSettings,
  ) {
    if (!this.api.codexModels) return;
    if (task) this.step(task, "creating", tx("正在检查 Codex 模型"));
    const catalog = await this.catalog(id, task, signal);
    if (signal.signal.aborted) throw Error(tx("已取消任务。"));
    const warning = catalogStatus(catalog, options);
    if (warning) {
      const message = warning + " " + tx("将按原配置尝试运行。");
      if (task) this.step(task, "creating", message);
      else this.tell(message);
    } else if (task) this.step(task, "creating", tx("已读取 Codex 模型列表。"));
  }

  async execute(
    command: Command,
    task: string | null,
    label: string,
    timeoutSeconds: number,
    jobId: string = crypto.randomUUID(),
    resume?: string,
  ) {
    if (task && this.removing.has(task)) throw Error(tx("已取消任务。"));
    if (command.kind !== "check") checkedPrompt(command.prompt);
    const start = currentTime();
    const id = jobId;
    const build = (values: Partial<RunState>) =>
      this.stream(this.live.map((r) => (r.id === id ? { ...r, ...values } : r)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frames: Frame[] = [];
    const events: Activity[] = [];
    let lastEvent = start;
    let actualStart: number | undefined;
    const partial = new Set<Frame["stream"]>();
    let frameSize = 0;
    const output = (frame: Frame) => {
      if (!this.controllers.has(id)) return;
      lastEvent = currentTime();
      if (frame.activity) {
        if (frame.activity === "started") {
          actualStart = lastEvent;
          if (
            task &&
            command.kind === "agent" &&
            this.task(task).execution?.id === id &&
            this.task(task).phase === "creating" &&
            !this.removing.has(task)
          ) {
            try {
              this.step(task, "running", tx("已交给 {agent} 执行。", { agent: command.agent }));
            } catch (error) {
              this.showError(error);
            }
          }
        }
        events.push({ kind: frame.activity, at: lastEvent });
        if (events.length > 40) events.shift();
      }
      if (frame.text) frames.push(frame);
      frameSize += frame.text.length;
      while (frames.length > 1 && (frames.length > 480 || frameSize > 96000)) {
        const discarded = frames.shift()!;
        frameSize -= discarded.text.length;
        if (discarded.text.endsWith("\n")) partial.delete(discarded.stream);
        else partial.add(discarded.stream);
      }
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined;
          build({
            frames: compactFrames(frames, 16000, partial),
            events: [...events],
            lastEvent,
            actualStart,
            health: actualStart ? "running" : undefined,
          });
        }, 100);
    };
    if (this.controllers.has(id)) throw Error(tx("请等待当前操作结束。"));
    this.controllers.set(id, async () => {
      build({ stopping: true, stopAt: Date.now() });
      try {
        if (task && this.api.interrupt) await this.api.interrupt(task, id);
        else await this.api.cancel(id);
        if (
          task &&
          this.controllers.has(id) &&
          this.held.has(task) &&
          this.task(task).phase !== "stopping"
        )
          this.step(task, "stopping", tx("正在停止进程，保留工作目录。"));
      } catch (err) {
        build({ stopping: false });
        throw err;
      }
    });
    this.stream([
      { id, label, start, task, frames: [], stopping: false, operation: command.kind },
      ...this.live,
    ]);
    const monitor =
      task && this.api.probe
        ? setInterval(() => {
            const live = this.live.find((r) => r.id === id);
            if (!live) return;
            const now = Date.now();
            const silence = quietState((now - lastEvent) / 1000);
            if (
              (live.stopping ||
                silence === "quiet" ||
                silence === "check" ||
                live.health === "idle") &&
              (!live.probeAt ||
                now - live.probeAt >= (live.stopping || live.health === "idle" ? 2000 : 15000))
            )
              void this.checkRun(task, id);
          }, 2000)
        : undefined;
    try {
      const result =
        (await this.waitForRun(
          id,
          this.api.run(
            {
              id,
              command,
              ...(resume ? { resume } : {}),
              task: command.kind === "consult" ? null : task,
              owner: command.kind === "consult" && task ? task : undefined,
              timeoutSeconds,
              directory: this.directory,
            },
            output,
          ),
        )) ?? cancelledOutcome(currentTime() - start);
      if (this.lost.has(id))
        throw Error(tx("进程已退出，但执行结果未送达。请检查工作目录后再继续。"));
      const clean = (value: string) => {
        if (command.kind === "check") return redact(value);
        const prompt = command.prompt.replaceAll("\r\n", "\n");
        return redact(
          value
            .replaceAll("\r\n", "\n")
            .replaceAll(prompt, "")
            .replace(/^session id:.*$/gim, "session id: […]"),
        );
      };
      const outcome: Outcome = {
        ...result,
        stdout: clean(result.stdout),
        stderr: clean(result.stderr),
      };
      return { id, at: start, outcome, frames: compactFrames(frames, 12000, partial), events };
    } finally {
      clearInterval(monitor);
      this.lost.delete(id);
      clearTimeout(timer);
      this.controllers.delete(id);
      this.stream(this.live.filter((r) => r.id !== id));
    }
  }
  private async createCheckout(
    task: Task,
    start: { token: string; branch: string },
    preparation: AbortController,
  ) {
    const id = task.id;
    const initial: RunState = {
      id,
      task: id,
      label: tx("正在创建独立工作目录。"),
      start: currentTime(),
      frames: [],
      stopping: false,
      checkout: { stage: "checking" },
    };
    this.stream([initial, ...this.live]);
    const update = (values: Partial<RunState>) => {
      if (this.preparing.get(id) !== preparation || !this.controllers.has(id)) return;
      this.stream(this.live.map((r) => (r.id === id ? { ...r, ...values } : r)));
    };
    this.controllers.set(id, async () => {
      preparation.abort();
      update({ stopping: true });
      this.step(id, "stopping", tx("正在停止进程，保留工作目录。"));
      await this.api.cancel(id);
    });
    try {
      const review = await this.waitForRun(
        id,
        this.api.git(
          this.directory,
          {
            action: "create",
            id,
            branch: task.branch,
            base: start.token,
            sourceBranch: start.branch,
            retry: !!task.base && !!task.target,
          },
          (checkout) => update({ checkout }),
        ),
      );
      if (!review) throw Error(tx("已取消任务。"));
      return review;
    } finally {
      this.controllers.delete(id);
      this.stream(this.live.filter((r) => r.id !== id));
    }
  }
  async inspectTask(task: Task) {
    const snapshot = await this.api.git(this.directory, { action: "review", id: task.id });
    const saved = snapshot.checkout;
    if (
      !saved ||
      saved.id !== task.id ||
      saved.path !== task.path ||
      saved.branch !== task.branch ||
      saved.base !== task.base ||
      saved.sourceBranch !== task.target ||
      snapshot.branch !== task.branch ||
      snapshot.detached ||
      snapshot.merge ||
      snapshot.integration?.pending
    ) {
      throw Error(tx("任务目录或分支已改变。请刷新后重新检查。"));
    }
    return snapshot;
  }
  async launch(
    id: string,
    approvedPrompt: string,
    withMemory: boolean,
    start: { token: string; branch: string },
    timeout = 1800,
    guided: false | "plan" | "execute" = false,
    resume = false,
  ) {
    const task = this.task(id);
    if (
      task.merging ||
      !task.agent ||
      isBusy(task) ||
      isFinished(task) ||
      this.held.has(id) ||
      task.phase === "rolledBack"
    )
      throw Error(tx("请检查任务和 Agent 状态。"));
    checkedPrompt(approvedPrompt);
    const reviewedPrompt = this.compose(task, withMemory, task);
    if (approvedPrompt !== reviewedPrompt.prompt) throw Error(tx("上下文已改变。请重新确认。"));
    this.reserve(id, taskBudget + encodedBytes(reviewedPrompt.source) + encodedBytes(start));
    this.held.add(id);
    const preparation = new AbortController();
    this.preparing.set(id, preparation);
    const stopped = (
      phase: "paused" | "review" = "paused",
      note = tx("已暂停，未启动 Agent。"),
    ): Outcome => {
      this.step(id, phase, note);
      return cancelledOutcome();
    };
    try {
      if (guided === "plan" && !task.plan)
        this.step(id, "creating", tx("正在准备开发计划。"), { needsPlan: true });
      await this.requireSaved();
      if (preparation.signal.aborted) return stopped();
      if (task.agent === "codex")
        await this.preflight(crypto.randomUUID(), preparation, id, task.codex);
      if (preparation.signal.aborted) return stopped();
      if (!task.path) {
        if (
          (task.base && task.base !== start.token) ||
          (task.target && task.target !== start.branch)
        )
          throw Error(tx("项目分支或起始提交已改变。请核对原分支和提交，或新建任务。"));
        this.step(id, "creating", tx("正在创建独立工作目录。"), {
          base: start.token,
          target: start.branch,
        });
        await this.requireSaved();
        if (preparation.signal.aborted) return stopped();
        const reviewed = await this.createCheckout(task, start, preparation);
        const tree = reviewed.checkout;
        if (
          !tree ||
          !tree.path ||
          tree.id !== id ||
          tree.branch !== task.branch ||
          tree.sourceBranch !== start.branch ||
          tree.base !== start.token ||
          reviewed.base !== tree.base ||
          reviewed.branch !== task.branch ||
          reviewed.detached ||
          reviewed.merge ||
          reviewed.integration?.pending
        )
          throw Error(tx("任务工作目录已失效，无法执行此操作。"));
        this.step(
          id,
          preparation.signal.aborted ? "stopping" : "creating",
          reviewed.recovered ? tx("已恢复独立工作目录。") : tx("已创建独立工作目录。"),
          { path: tree.path, target: tree.sourceBranch, base: tree.base },
        );
        if (reviewed.recovered && !unchanged(reviewed)) {
          return stopped(
            "review",
            tx("已保留工作目录中的改动。请先查看开发结果，再决定是否继续。"),
          );
        }
      } else {
        const snapshot = await this.inspectTask(task);
        if (snapshot.token !== start.token || snapshot.branch !== start.branch)
          throw Error(tx("任务目录或分支已改变。请刷新后重新检查。"));
      }
      if (preparation.signal.aborted) return stopped();
      let plan = guided ? task.plan || "" : "";
      if (guided === "plan" && !plan) {
        this.step(id, "creating", tx("AI 正在制定开发计划。"));
        await this.requireSaved();
        if (preparation.signal.aborted) return stopped();
        const { outcome } = await this.execute(
          {
            kind: "consult",
            agent: task.agent,
            codex: task.codex,
            prompt: checkedPrompt(
              [
                tx("将目标拆成可验收的开发步骤，标出影响范围和风险。仅输出计划，不执行命令。"),
                task.goal,
                task.context,
              ].join("\n\n"),
            ),
          },
          id,
          tx("开发计划"),
          Math.min(timeout, 600),
        );
        if (outcome.cancelled || preparation.signal.aborted) return stopped();
        plan = consultResult("plan", outcome).slice(0, 4000);
        const warning = agentWarnings(outcome.stderr);
        if (warning) this.step(id, "creating", warning);
        this.step(id, "creating", tx("开发计划已生成。"), { plan, needsPlan: false });
        if (task.path) {
          const latest = await this.inspectTask(task);
          if (latest.token !== start.token)
            throw Error(tx("任务目录或分支已改变。请刷新后重新检查。"));
        }
      }
      if (resume && !canResume(task, await probeTask(this.api, id)))
        throw Error(tx("原会话不可用，请取消恢复选项后新建会话。"));
      const execution = {
        id: crypto.randomUUID(),
        start: Date.now(),
        allowResume: task.agent === "codex" && !reviewedPrompt.source.memories.length,
      };
      this.step(id, "creating", tx("正在启动 {agent}。", { agent: task.agent }), {
        execution,
        events: [],
        approved: "",
        needsPlan: false,
      });
      await this.requireSaved();
      if (preparation.signal.aborted) return stopped();
      const invocation = this.compose(task, withMemory, task);
      if (approvedPrompt !== invocation.prompt) throw Error(tx("上下文已改变。请重新确认。"));
      this.preparing.delete(id);
      const { outcome, events } = await this.execute(
        {
          kind: "agent",
          agent: task.agent,
          codex: task.codex,
          prompt: plan
            ? checkedPrompt(
                [approvedPrompt, tx("以下计划仅供参考，以用户目标和执行限制为准。"), plan].join(
                  "\n\n",
                ),
              )
            : approvedPrompt,
        },
        id,
        task.goal.split("\n")[0],
        timeout,
        execution.id,
        resume ? task.execution?.id : undefined,
      );
      // Only the agent's own output may be reused as context, never its diagnostic stream.
      // 仅允许将 Agent 的实际输出作为后续上下文，不传入诊断日志。
      const phase = outcome.cancelled ? "paused" : outcome.success ? "review" : "failed";
      const problem = phase === "failed" ? new AgentFailure("develop", outcome) : undefined;
      const summary = (outcome.stdout.trim() || problem?.message || "").slice(-14000);
      const warning = outcome.success && agentWarnings(outcome.stderr);
      if (warning) this.step(id, "running", warning);
      this.step(id, phase, problem?.message || outcomeLabel(outcome), {
        events,
        execution: { ...execution, end: Date.now() },
        ...(problem ? { failureLog: this.logFor(id, problem.log) } : {}),
        summary,
        summarySource:
          summary && outcome.stdout.trim() && !outcome.truncated ? invocation.source : undefined,
      });
      if (outcome.success && !guided)
        this.tell(this.reviewMessage?.() || tx("任务已结束，请审查变更。"));
      return outcome;
    } catch (err) {
      if (preparation.signal.aborted) return stopped();
      this.step(
        id,
        "failed",
        failure(err),
        err instanceof AgentFailure ? { failureLog: this.logFor(id, err.log) } : {},
      );
      this.showError(err);
      throw err;
    } finally {
      this.preparing.delete(id);
      this.held.delete(id);
      this.reservations.delete(id);
    }
  }
  async consult(
    jobId: string,
    title: string,
    agent: string,
    prompt: string,
    page?: Advice["page"],
    codex?: CodexSettings,
  ) {
    checkedPrompt(prompt);
    if (codex && !validSettings(codex)) throw Error(tx("请检查 Codex 模型名称和推理强度。"));
    if (page === "tasks" && agent === "codex")
      await this.preflight(jobId, new AbortController(), null, codex);
    const { outcome } = await this.execute(
      {
        kind: "consult",
        agent,
        codex: agent === "codex" ? codex : undefined,
        prompt: redact(prompt),
      },
      null,
      title,
      600,
      jobId,
    );
    const body = consultResult("plan", outcome);
    const warning = agentWarnings(outcome.stderr);
    if (warning) this.tell(warning);
    if (page && this.state.ready)
      this.change((b) => ({
        ...b,
        advice: [
          {
            id: jobId,
            title: redact(title),
            at: Date.now(),
            page,
            agent,
            body: body.slice(0, 18000),
          },
          ...b.advice,
        ].slice(0, 18),
      }));
    return body;
  }

  async check(
    task: string | null,
    command: Verification,
    label: string,
    platform: string,
    timeout: number,
    expectedToken?: string,
  ) {
    if (
      redact(label) !== label ||
      redact([command.program, ...command.arguments].join(" ")) !==
        [command.program, ...command.arguments].join(" ")
    )
      throw Error(tx("检查命令中可能包含凭据，请移除后重试。"));
    const before = task ? this.task(task) : null;
    if (
      task &&
      (!before?.path ||
        !!before.merging ||
        isBusy(before) ||
        this.held.has(task) ||
        before.phase === "rolledBack" ||
        isFinished(before))
    )
      throw Error(tx("请检查任务和 Agent 状态。"));
    const owner = task ?? crypto.randomUUID();
    const budget = reportBudget + encodedBytes({ label, task, command, platform });
    this.reserve(owner, budget);
    if (task) this.held.add(task);
    try {
      await this.requireSaved();
      const localToken = async () => {
        try {
          const snapshot = await this.api.git(this.directory, { action: "review", id: null });
          return snapshot.merge ? undefined : snapshot.token;
        } catch {
          // Non-Git directories still support checks, without a revision badge.
          // 非 Git 目录也能执行检查，记录不绑定版本。
          return undefined;
        }
      };
      const token = before ? (await this.inspectTask(before)).token : await localToken();
      if (expectedToken && expectedToken !== token) throw Error(tx("变更已更新，请重新审查。"));
      if (task) this.step(task, "checking", label, { approved: "" });
      const report: RunReport = {
        ...(await this.execute(command, task, label, timeout)),
        label,
        task,
        command,
        platform,
      };
      const result = report.outcome;
      const after = before
        ? await this.inspectTask(before).then(
            (s) => s.token,
            () => undefined,
          )
        : token && (await localToken());
      const matched = !!token && token === after;
      if (matched) report.token = token;
      const message = matched
        ? outcomeLabel(result)
        : token && after
          ? tx("检查期间文件已变化，请重新验收。")
          : tx("无法确认版本，此次检查仅保留为历史记录。");
      report.outcome = {
        ...result,
        stdout: result.stdout.slice(-18000),
        stderr: result.stderr.slice(-12000),
        truncated: result.truncated || result.stdout.length > 18000 || result.stderr.length > 12000,
      };
      // Very escape-heavy transcripts can exceed the budget even after character limits.
      // 转义字符密集时，按字符截断的回放仍可能超过字节预算。
      if (encodedBytes(report) > budget - 8192) {
        report.frames = [];
        report.outcome.truncated = true;
      }
      if (!this.apply((b) => ({ ...b, reports: addReport(b.reports, report) }), owner))
        throw Error(this.state.notice);
      if (task) {
        this.step(
          task,
          !matched ? "review" : result.cancelled ? "paused" : result.success ? "passed" : "failed",
          message,
        );
      }
      this.tell(message);
      return report;
    } catch (err) {
      if (task) this.step(task, "failed", failure(err));
      this.showError(err);
      throw err;
    } finally {
      if (task) this.held.delete(task);
      this.reservations.delete(owner);
    }
  }
  async assess(
    id: string,
    options: FlowOptions,
    platform: string,
    allowed: () => boolean = () => true,
  ) {
    const initial = this.task(id);
    if (
      !initial.path ||
      isBusy(initial) ||
      isFinished(initial) ||
      initial.merging ||
      this.held.has(id) ||
      options.mode === "manual"
    )
      throw Error(tx("请检查任务和 Agent 状态。"));
    const snapshot = await this.inspectTask(initial);
    if (this.removing.has(id) || this.task(id) !== initial)
      throw Error(tx("上下文已改变。请重新确认。"));
    if (unchanged(snapshot)) {
      this.step(id, "review", tx("没有文件变更，确认结果即可完成。"), {
        result: {
          token: snapshot.token,
          status: "unchanged",
          expected: "",
          check: "",
          summary: "",
          review: "",
          message: "",
          conflicts: 0,
        },
      });
      return;
    }
    const report = await this.check(
      id,
      parseCheck(options.check),
      options.check,
      platform,
      options.minutes * 60,
      snapshot.token,
    );
    if (
      options.mode === "confirm" ||
      this.removing.has(id) ||
      !report.outcome.success ||
      !report.token ||
      report.token !== snapshot.token ||
      this.task(id).phase !== "passed"
    )
      return;
    const signal = new AbortController();
    this.reserve(id, taskBudget);
    this.preparing.set(id, signal);
    this.held.add(id);
    const current = () => {
      if (signal.signal.aborted || !allowed()) throw Error(tx("上下文已改变。请重新确认。"));
    };
    try {
      this.step(id, "checking", tx("正在预检合入并审查代码。"));
      await this.requireSaved();
      current();
      const prepared = await prepareMerge(
        this.api,
        this.directory,
        initial,
        snapshot,
        options,
        async (prompt) => {
          current();
          this.step(id, "checking", tx("正在等待 AI 审查结果。"));
          const { outcome } = await this.execute(
            {
              kind: "consult",
              agent: initial.agent,
              codex: initial.codex,
              prompt: checkedPrompt(prompt),
            },
            id,
            tx("AI 审查"),
            Math.min(options.minutes * 60, 600),
          );
          if (outcome.cancelled) signal.abort();
          current();
          const body = consultResult("review", outcome);
          const warning = agentWarnings(outcome.stderr);
          if (warning) this.step(id, "checking", warning);
          return body;
        },
      );
      const latest = await this.inspectTask(initial);
      const target = await this.api.git(this.directory, { action: "review", id: null });
      current();
      if (
        latest.token !== snapshot.token ||
        target.head !== prepared.result.expected ||
        target.branch !== initial.target ||
        target.pending.length ||
        target.merge
      )
        throw Error(tx("变更已更新，请重新审查。"));
      const ready = prepared.result.status === "clear";
      this.step(
        id,
        "review",
        ready ? tx("合入预检完成，请确认结果。") : tx("AI 审查存在待处理项。"),
        { result: prepared.result },
      );
      const task = this.task(id);
      if (ready) this.proposals.set(task, prepared);
      await this.requireSaved();
      this.tell(task.steps.at(-1)!.note);
      return prepared;
    } catch (reason) {
      const note = signal.signal.aborted ? tx("已暂停，工作目录已保留。") : failure(reason);
      this.step(
        id,
        signal.signal.aborted ? "paused" : "review",
        note,
        reason instanceof AgentFailure ? { failureLog: this.logFor(id, reason.log) } : {},
      );
      this.tell(note);
    } finally {
      this.preparing.delete(id);
      this.held.delete(id);
      this.reservations.delete(id);
    }
  }

  private async deliverySnapshot(task: Task, token: string) {
    const { id } = task;
    if (
      !task.path ||
      !token ||
      isBusy(task) ||
      isFinished(task) ||
      task.merging ||
      task.phase === "rolledBack" ||
      this.held.has(id) ||
      this.removing.has(id) ||
      this.task(id) !== task
    )
      throw Error(tx("变更已更新，请重新审查。"));
    const current = await this.inspectTask(task);
    if (
      current.token !== token ||
      this.task(id) !== task ||
      this.held.has(id) ||
      this.removing.has(id)
    )
      throw Error(tx("变更已更新，请重新审查。"));
    return current;
  }

  async finishOnly(task: Task, token: string, message: string) {
    const { id } = task;
    const snapshot = await this.deliverySnapshot(task, token);
    if (snapshot.pending.length && !message.trim()) throw Error(tx("请填写提交信息。"));
    const saved = snapshot.pending.length
      ? await this.act({ action: "commit", id, token, message: message.trim() })
      : snapshot;
    if (saved.pending.length || saved.checkout?.id !== id || saved.branch !== task.branch)
      throw Error(tx("变更已更新，请重新审查。"));
    await this.act({ action: "finish", id, token: saved.token });
    await this.requireSaved();
  }

  private passedCheck(id: string, token: string, label: string) {
    const last = this.state.book.reports.find((r) => r.task === id && r.source !== "import");
    const command = parseCheck(label);
    return (
      !!last?.outcome.success &&
      last.token === token &&
      last.label === label &&
      last.command?.program === command.program &&
      JSON.stringify(last.command.arguments) === JSON.stringify(command.arguments)
    );
  }

  async previewManual(task: Task, token: string, options: FlowOptions) {
    const { id } = task;
    const { check, minutes } = options;
    const timeout = minutes * 60;
    if (!checkPresets.includes(check) || !Number.isInteger(minutes) || minutes < 1 || minutes > 120)
      throw Error(tx("请输入单条检查命令。"));
    const snapshot = await this.deliverySnapshot(task, token);
    if (unchanged(snapshot)) throw Error(tx("没有待审查的变更"));
    const expected = await mergeTarget(this.api, this.directory, task);
    // Human approval is bound to a fresh local preview, never a model's conflict resolution.
    // 人工确认只绑定本次本地预览，不沿用模型生成的冲突解决方案。
    const prepared = await this.api.git(this.directory, {
      action: "prepare",
      manual: true,
      id,
      token,
      expected,
      resolutions: [],
    });
    const proposal = prepared.proposal;
    if (
      this.task(id) !== task ||
      prepared.checkout?.id !== id ||
      prepared.token !== token ||
      !proposal
    )
      throw Error(tx("变更已更新，请重新审查。"));
    if (proposal.conflicts.length || !proposal.merged) throw Error(tx("冲突需要人工选择。"));
    if (!proposal.patch.trim()) throw Error(tx("没有待审查的变更"));
    const passed = this.passedCheck(id, token, check);
    const confirm = async (message: string, platform: string) => {
      if (!message.trim() || message.includes("\0") || message.length > 480)
        throw Error(tx("请填写提交信息。"));
      await this.deliverySnapshot(task, token);
      if (
        (await mergeTarget(this.api, this.directory, task)) !== expected ||
        this.task(id) !== task
      )
        throw Error(tx("变更已更新，请重新审查。"));
      if (!passed) {
        const report = await this.check(id, parseCheck(check), check, platform, timeout, token);
        if (!report.outcome.success || report.token !== token || this.task(id).phase !== "passed")
          throw Error(tx("验收未通过或文件已变化，未合入。"));
      }
      const reviewed = this.task(id);
      const plan: ReadyMerge = {
        auto: false,
        timeout,
        merged: proposal.merged,
        patch: proposal.patch,
        resolutions: [],
        result: {
          token,
          expected,
          check,
          message: message.trim(),
          conflicts: 0,
          summary: "",
          review: "",
          status: "clear",
        },
      };
      // Acquire the editor guard only after the potentially long pre-merge check.
      // 耗时的合入前验收结束后再获取编辑器变更保护。
      return () => this.applyMerge(reviewed, plan, platform, "manual");
    };
    return { expected, patch: proposal.patch, check, passed, confirm };
  }

  async acceptResult(task: Task, platform: string, automatic = false) {
    const plan = this.proposals.get(task);
    if (!plan || task.phase !== "review" || (automatic && !plan.auto))
      throw Error(tx("变更已更新，请重新审查。"));
    return this.applyMerge(task, plan, platform, automatic ? "auto" : "smart");
  }

  private async applyMerge(
    task: Task,
    plan: ReadyMerge,
    platform: string,
    mode: "smart" | "auto" | "manual",
  ) {
    const { id } = task;
    if (
      this.task(id) !== task ||
      this.held.has(id) ||
      this.removing.has(id) ||
      task.merging ||
      isBusy(task) ||
      isFinished(task) ||
      plan.result.status !== "clear"
    )
      throw Error(tx("变更已更新，请重新审查。"));
    const { token, expected, check, message } = plan.result;
    if (!this.passedCheck(id, token, check)) throw Error(tx("请重新验收。"));
    this.reserve(id, taskBudget);
    this.held.add(id);
    let merged = false;
    const result: TaskResult = { ...plan.result, status: "merged" };
    try {
      await this.requireSaved();
      this.step(
        id,
        "checking",
        mode === "auto" ? tx("已按本次授权自动批准合入。") : tx("已确认结果，正在合入本地分支。"),
        { approved: token },
      );
      await this.requireSaved();
      const applied = await this.api.git(this.directory, {
        action: "accept",
        ...(mode === "manual" ? { manual: true } : {}),
        id,
        token,
        expected,
        resolutions: plan.resolutions,
        merged: plan.merged,
        message,
      });
      if (
        applied.checkout?.id !== id ||
        applied.checkout.sourceBranch !== task.target ||
        applied.integration?.target !== task.target ||
        applied.integration.pending ||
        !applied.integration.included ||
        applied.merge ||
        applied.detached
      )
        throw Error(tx("任务分支发生变化，请核对合并结果。"));
      merged = true;
      this.step(id, "integrated", tx("已合入本地分支。"), { result, approved: applied.token });
      await this.requireSaved();
      // Release the editor mutation guard before waiting on potentially long project tests.
      // 项目测试可能耗时较长，先释放编辑器的变更保护。
      const verify = async () => {
        try {
          const local = await this.api.git(this.directory, { action: "review", id: null });
          if (
            local.branch !== task.target ||
            local.merge ||
            local.pending.length ||
            local.head !== applied.integratedHead
          )
            throw Error(tx("变更已更新，请重新审查。"));
          const post = await this.check(null, parseCheck(check), check, platform, plan.timeout);
          const verified = post.outcome.success && !!post.token && post.token === local.token;
          this.step(
            id,
            "integrated",
            verified ? tx("合入后验证通过。") : tx("已合入，回归验证未通过。"),
            {
              result: {
                ...result,
                postReport: post.id,
                status: verified ? "verified" : "regression",
              },
            },
          );
          this.tell(this.task(id).steps.at(-1)!.note);
        } catch (reason) {
          const note = tx("已合入，回归验证未通过。") + " " + failure(reason);
          this.step(id, "integrated", note, { result: { ...result, status: "regression" } });
          this.tell(note);
        } finally {
          this.held.delete(id);
          this.reservations.delete(id);
        }
      };
      return { verification: verify() };
    } catch (reason) {
      const note = (merged ? tx("已合入，回归验证未通过。") + " " : "") + failure(reason);
      this.step(
        id,
        merged ? "integrated" : "review",
        note,
        merged ? { result: { ...result, status: "regression" } } : { approved: "" },
      );
      this.held.delete(id);
      this.reservations.delete(id);
      throw Error(note);
    }
  }

  reconcileMerge(id: string, snapshot: GitReview) {
    const task = this.state.book.tasks.find((t) => t.id === id);
    const state = snapshot.integration;
    if (!task?.merging || snapshot.checkout?.id !== id || this.held.has(id)) return;
    if (state?.pending || (state && state.target !== task.merging)) return;
    if (!state || task.approved !== snapshot.token) {
      this.step(id, "review", tx("任务分支发生变化，请核对合并结果。"), {
        merging: undefined,
        approved: "",
      });
    } else if (state.included) {
      this.step(id, "integrated", tx("已合入本地分支。"), { merging: undefined });
    } else {
      this.step(id, "approved", tx("合并未完成，可以重新合入。"), { merging: undefined });
    }
  }
  async refreshMerges() {
    for (const task of this.state.book.tasks.filter((t) => t.merging)) {
      try {
        const value = await this.api.git(this.directory, { action: "review", id: task.id });
        if (task === this.state.book.tasks.find((t) => t.id === task.id))
          this.reconcileMerge(task.id, value);
      } catch (reason) {
        this.showError(reason);
      }
    }
  }
  async act(
    operation:
      | ReviewOperation
      | { action: "approve"; id: string; token: string }
      | { action: "finish"; id: string; token: string },
  ): Promise<GitReview> {
    const { id, token, action } = operation;
    const task = this.task(id);
    if (task.merging || !task.path || isBusy(task) || this.held.has(id) || isFinished(task))
      throw Error(tx("请等待当前操作结束。"));
    this.reserve(id, 8192 + encodedBytes(operation));
    this.held.add(id);
    try {
      await this.requireSaved();
      if (action === "approve" || action === "finish") {
        const reviewed = await this.api.git(this.directory, { action: "review", id });
        if (
          reviewed.checkout?.id !== id ||
          reviewed.token !== token ||
          reviewed.integration?.pending ||
          reviewed.detached ||
          reviewed.merge ||
          (action === "finish" && reviewed.pending.length)
        )
          throw Error(tx("任务目录或分支已改变。请刷新后重新检查。"));
        this.step(
          id,
          action === "approve" ? "approved" : "done",
          action === "approve" ? tx("已通过人工审查。") : tx("已结束任务，保留任务分支。"),
          { approved: token },
        );
        return reviewed;
      }
      if (action === "integrate" && task.approved !== token) throw Error(tx("请先完成人工审查。"));
      const reviewed = await this.api.git(this.directory, operation);
      if (action === "commit")
        this.step(id, "review", tx("已创建检查点 {sha}。", { sha: reviewed.head.slice(0, 8) }), {
          approved: "",
        });
      if (action === "restore") this.step(id, "review", tx("已恢复任务分支。"), { approved: "" });
      if (action === "rollback")
        this.step(id, "rolledBack", tx("已回到起点，原任务分支保持不变。"), { approved: "" });
      if (action === "integrate") {
        const state = reviewed.integration;
        if (
          !state ||
          state.target !== operation.target ||
          state.pending === state.included ||
          reviewed.checkout?.id !== id ||
          reviewed.token !== token ||
          reviewed.detached ||
          reviewed.merge
        ) {
          this.step(id, "review", tx("任务分支发生变化，请核对合并结果。"), { approved: "" });
          throw Error(tx("任务分支发生变化，请核对合并结果。"));
        }
        if (state.pending) {
          this.step(
            id,
            "review",
            tx("合入 {branch} 时遇到冲突，请先解决或中止合并。", { branch: operation.target }),
            { merging: operation.target },
          );
        } else this.step(id, "integrated", tx("已合入本地分支。"));
      }
      return reviewed;
    } finally {
      this.held.delete(id);
      this.reservations.delete(id);
    }
  }
}
export function outcomeLabel(outcome: Outcome) {
  const seconds = (outcome.elapsedMs / 1000).toFixed(1);
  if (outcome.timedOut) return tx("运行超时，用时 {seconds} 秒。", { seconds });
  if (outcome.cancelled) return tx("已停止，用时 {seconds} 秒。", { seconds });
  if (outcome.success) return tx("执行成功，用时 {seconds} 秒。", { seconds });
  return tx("运行失败，退出码 {code}。", { code: outcome.code ?? "—" });
}
