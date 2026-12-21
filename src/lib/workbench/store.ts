import { localizeMessage, tx } from "../i18n.ts";
import { emptyBook, readBook, validBook } from "./book.ts";
import { isBusy, isFinished, prepareSeed, redact, sharedContext, taskPrompt } from "./context.ts";
import { compactFrames, addReport } from "./reports.ts";
import type {
  Advice,
  Book,
  Command,
  Frame,
  GitAction,
  GitReview,
  Outcome,
  Phase,
  RunReport,
  Seed,
  Task,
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
type RunState = {
  id: string;
  label: string;
  task: string | null;
  start: number;
  frames: Frame[];
  stopping: boolean;
};
export type ReviewOperation = Exclude<GitAction, { action: "create" | "review" }>;
const failure = (reason: unknown) => redact(localizeMessage(reason) || tx("操作失败，请重试。"));
const currentTime = () => Date.now();

export class ProjectStore {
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
  private writer: Promise<boolean> | null = null;
  private live: RunState[] = [];
  private controllers = new Map<string, () => Promise<void>>();
  private held = new Set<string>();
  private preparing = new Map<string, AbortController>();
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
    if (this.live.length || this.held.size) {
      this.tell(tx("请等待当前操作结束。"));
      return;
    }
    this.signal({ loading: true, ready: false, error: "" });
    try {
      const { data, revision } = await this.api.read(this.directory);
      let recovered = false,
        notice = "";
      const book = readBook(data, () => {
        recovered = true;
      });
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
            tree.base !== task.base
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
      this.signal({ book, dirty: recovered, ready: true, loading: false, notice });
      if (recovered) await this.flush();
    } catch (err) {
      this.signal({ loading: false, error: failure(err) });
    }
  }
  private async persist() {
    this.signal({ saving: true });
    try {
      while (this.state.dirty) {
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
  change = (update: (book: Book) => Book) => {
    if (!this.state.ready) {
      this.tell(tx("工作台数据尚未载入。"));
      return false;
    }
    const book = update(this.state.book);
    if (!validBook(book)) {
      this.tell(tx("工作台数据格式无法识别。原文件已保留。"));
      return false;
    }
    this.signal({ book, dirty: true });
    if (!this.state.error) void this.flush();
    return true;
  };
  private async requireSaved() {
    if (!(await this.flush())) throw Error(this.state.error || tx("请先保存工作台数据。"));
  }
  task(id: string) {
    const current = this.state.book.tasks.find((task) => task.id === id);
    if (!current) throw Error(tx("任务已不存在。"));
    return current;
  }
  private step(id: string, phase: Phase, note: string, values: Partial<Task> = {}) {
    const at = currentTime();
    this.change((book) => ({
      ...book,
      tasks: book.tasks.map((task) =>
        task.id !== id
          ? task
          : {
              ...task,
              ...values,
              phase,
              updated: at,
              steps: [...task.steps.slice(-99), { phase, at, note: redact(note).slice(0, 800) }],
            },
      ),
    }));
  }
  draft(seed: Seed) {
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
    if (!task.goal || !this.change((book) => ({ ...book, tasks: [task, ...book.tasks] })))
      throw Error(tx("请填写任务目标。"));
    return task;
  }
  revise(id: string, seed: Seed) {
    const task = this.task(id);
    if (
      task.merging ||
      this.held.has(id) ||
      isBusy(task) ||
      isFinished(task) ||
      !seed.goal.trim() ||
      task.phase === "rolledBack"
    )
      return false;
    this.step(id, task.path ? "paused" : "draft", tx("已更新任务计划。"), {
      ...prepareSeed(seed),
      branch: task.path ? task.branch : seed.branch,
      parent: task.parent,
      group: task.group,
      origin: task.origin,
      approved: "",
    });
    return true;
  }
  forget(id: string) {
    const task = this.task(id);
    if (this.held.has(id) || isBusy(task) || task.path) return false;
    return this.change((book) => ({ ...book, tasks: book.tasks.filter((t) => t.id !== id) }));
  }
  prompt(seed: Seed, withMemory: boolean, previous = "") {
    const { text } = sharedContext(this.state.book.memories, seed.agent);
    return taskPrompt(seed, withMemory ? text : "", previous);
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
  async execute(
    command: Command,
    task: string | null,
    label: string,
    timeoutSeconds: number,
    jobId: string = crypto.randomUUID(),
  ) {
    const start = currentTime();
    const id = jobId;
    const build = (values: Partial<RunState>) =>
      this.stream(this.live.map((r) => (r.id === id ? { ...r, ...values } : r)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frames: Frame[] = [];
    const partial = new Set<Frame["stream"]>();
    let frameSize = 0;
    const output = (frame: Frame) => {
      if (!this.controllers.has(id)) return;
      frames.push(frame);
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
          build({ frames: compactFrames(frames, 16000, partial) });
        }, 100);
    };
    if (this.controllers.has(id)) throw Error(tx("请等待当前操作结束。"));
    this.controllers.set(id, async () => {
      build({ stopping: true });
      try {
        await this.api.cancel(id);
        if (task && this.controllers.has(id) && this.held.has(task))
          this.step(task, "stopping", tx("正在停止进程，保留工作目录。"));
      } catch (err) {
        build({ stopping: false });
        throw err;
      }
    });
    this.stream([{ id, label, start, task, frames: [], stopping: false }, ...this.live]);
    try {
      const result = await this.api.run(
        { id, command, task, timeoutSeconds, directory: this.directory },
        output,
      );
      const errorText =
        command.kind === "check" ? result.stderr : result.stderr.replaceAll(command.prompt, "");
      const outcome: Outcome = {
        ...result,
        stdout: redact(result.stdout),
        stderr: redact(errorText),
      };
      return { id, at: start, outcome, frames: compactFrames(frames, 12000, partial) };
    } finally {
      clearTimeout(timer);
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
    expectedHead: string,
    timeout = 1800,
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
    if (approvedPrompt !== this.prompt(task, withMemory, task.summary))
      throw Error(tx("上下文已改变。请重新确认。"));
    this.held.add(id);
    const preparation = new AbortController();
    this.preparing.set(id, preparation);
    const stopped = (): Outcome => {
      this.step(id, "paused", tx("已暂停，未启动 Agent。"));
      return {
        success: false,
        cancelled: true,
        code: null,
        timedOut: false,
        truncated: false,
        elapsedMs: 0,
        stdout: "",
        stderr: "",
      };
    };
    try {
      await this.requireSaved();
      if (preparation.signal.aborted) return stopped();
      if (!task.path) {
        this.step(id, "creating", tx("正在创建独立工作目录。"), { base: expectedHead });
        await this.requireSaved();
        if (preparation.signal.aborted) return stopped();
        const reviewed = await this.api.git(this.directory, {
          action: "create",
          id,
          branch: task.branch,
          base: expectedHead,
        });
        if (!reviewed.checkout) throw Error(tx("任务工作目录已失效，无法执行此操作。"));
        this.step(
          id,
          preparation.signal.aborted ? "stopping" : "running",
          tx("已创建独立工作目录。"),
          {
            path: reviewed.checkout.path,
            target: reviewed.checkout.sourceBranch,
            base: reviewed.base,
          },
        );
      } else {
        const snapshot = await this.inspectTask(task);
        if (snapshot.token !== expectedHead)
          throw Error(tx("任务目录或分支已改变。请刷新后重新检查。"));
      }
      if (preparation.signal.aborted) return stopped();
      this.step(id, "running", tx("已交给 {agent} 执行。", { agent: task.agent }), {
        approved: "",
      });
      await this.requireSaved();
      if (preparation.signal.aborted) return stopped();
      if (approvedPrompt !== this.prompt(task, withMemory, task.summary))
        throw Error(tx("上下文已改变。请重新确认。"));
      this.preparing.delete(id);
      const { outcome } = await this.execute(
        { kind: "agent", agent: task.agent, prompt: approvedPrompt },
        id,
        task.goal.split("\n")[0],
        timeout,
      );
      // Some CLIs echo the full prompt, including shared memory, on stderr. Keep it out of handoffs.
      // 部分 CLI 会将含共享记忆的完整提示词回显到标准错误流，交接摘要应排除这些内容。
      const summary = (
        outcome.success
          ? outcome.stdout
          : [outcome.stdout, outcome.stderr]
              .filter(Boolean)
              .join("\n")
              .replaceAll(approvedPrompt, "")
      )
        .trim()
        .slice(-14000);
      const phase = outcome.cancelled ? "paused" : outcome.success ? "review" : "failed";
      this.step(id, phase, outcomeLabel(outcome), { summary });
      if (outcome.success) this.tell(this.reviewMessage?.() || tx("任务已结束，请审查变更。"));
      return outcome;
    } catch (err) {
      this.step(id, "failed", failure(err));
      this.showError(err);
      throw err;
    } finally {
      this.preparing.delete(id);
      this.held.delete(id);
    }
  }
  async consult(
    jobId: string,
    title: string,
    agent: string,
    prompt: string,
    page?: Advice["page"],
  ) {
    const { outcome } = await this.execute(
      { kind: "consult", agent, prompt: redact(prompt) },
      null,
      title,
      600,
      jobId,
    );
    if (!outcome.success)
      throw Error(outcomeLabel(outcome) + "\n" + (outcome.stderr || outcome.stdout).slice(-3000));
    const body = outcome.stdout.trim();
    if (!body) throw Error(tx("Agent 没有输出，请检查命令行配置。"));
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
    if (task) this.held.add(task);
    try {
      await this.requireSaved();
      const token = before ? (await this.inspectTask(before)).token : undefined;
      if (task) this.step(task, "checking", label, { approved: "" });
      const report: RunReport = {
        ...(await this.execute(command, task, label, timeout)),
        label,
        task,
        command,
        platform,
        token,
      };
      const result = report.outcome;
      report.outcome = {
        ...result,
        stdout: result.stdout.slice(-18000),
        stderr: result.stderr.slice(-12000),
        truncated: result.truncated || result.stdout.length > 18000 || result.stderr.length > 12000,
      };
      this.change((b) => ({ ...b, reports: addReport(b.reports, report) }));
      if (task) {
        const after = await this.api.git(this.directory, { action: "review", id: task });
        this.step(
          task,
          token !== after.token
            ? "review"
            : result.cancelled
              ? "paused"
              : result.success
                ? "passed"
                : "failed",
          token !== after.token ? tx("检查期间文件已变化，请重新验收。") : outcomeLabel(result),
        );
      }
      this.tell(outcomeLabel(result));
      return report;
    } catch (err) {
      if (task) this.step(task, "failed", failure(err));
      this.showError(err);
      throw err;
    } finally {
      if (task) this.held.delete(task);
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
