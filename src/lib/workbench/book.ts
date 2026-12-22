import { validSettings } from "./agent-diagnostics.ts";
import { localizeMessage, tx } from "../i18n.ts";
import { activities, allPages, type Book, type Task, type Phase, type RunReport } from "./types.ts";
import { isBusy } from "./context.ts";
import { validDrag } from "./reports.ts";

export function emptyBook(): Book {
  return {
    version: 1,
    tasks: [],
    memories: [],
    reports: [],
    drags: [],
    servers: [],
    policies: {},
    calls: [],
    advice: [],
  };
}
const labels: Phase[] = [
  "draft",
  "creating",
  "running",
  "stopping",
  "paused",
  "failed",
  "review",
  "checking",
  "passed",
  "approved",
  "integrated",
  "rolledBack",
  "done",
];
const strings = (...values: unknown[]) => values.every((v) => typeof v === "string");
const date = (n: number) => Number.isSafeInteger(n) && n >= 0 && n < 8640000000000000;
function unique(items: { id: string }[]) {
  return (
    Array.isArray(items) &&
    items.every((item) => item && typeof item.id === "string" && item.id.length) &&
    new Set(items.map((i) => i.id)).size === items.length
  );
}
function validTask(t: Task) {
  if (
    t.execution !== undefined &&
    (!t.execution ||
      !strings(t.execution.id) ||
      !date(t.execution.start) ||
      (t.execution.end !== undefined && !date(t.execution.end)) ||
      typeof t.execution.allowResume !== "boolean")
  )
    return false;
  if (
    t.events !== undefined &&
    (!Array.isArray(t.events) ||
      t.events.length > 40 ||
      !t.events.every((e) => e && activities.includes(e.kind) && date(e.at)))
  )
    return false;
  const log = t.failureLog;
  if (t.codex !== undefined && (t.agent !== "codex" || !validSettings(t.codex))) return false;
  if (t.needsPlan !== undefined && typeof t.needsPlan !== "boolean") return false;
  if (
    log !== undefined &&
    (!log ||
      !date(log.at) ||
      !["plan", "develop", "review"].includes(log.stage) ||
      typeof log.text !== "string" ||
      typeof log.truncated !== "boolean" ||
      !(log.code === null || Number.isSafeInteger(log.code)) ||
      !Number.isFinite(log.elapsedMs))
  )
    return false;
  const result = t.result;
  if (t.plan !== undefined && typeof t.plan !== "string") return false;
  if (
    result !== undefined &&
    (!result ||
      !strings(
        result.token,
        result.expected,
        result.summary,
        result.review,
        result.message,
        result.check,
      ) ||
      (result.postReport !== undefined && typeof result.postReport !== "string") ||
      !Number.isSafeInteger(result.conflicts) ||
      result.conflicts < 0 ||
      !["clear", "blocked", "unchanged", "merged", "verified", "regression"].includes(
        result.status,
      ))
  )
    return false;
  const source = t.summarySource;
  return (
    (source === undefined ||
      (!!source &&
        typeof source.agent === "string" &&
        unique(source.memories) &&
        source.memories.every((m) => Number.isSafeInteger(m.version)))) &&
    strings(
      t.goal,
      t.agent,
      t.branch,
      t.context,
      t.base,
      t.path,
      t.target,
      t.summary,
      t.approved,
      t.merging ?? "",
      t.group ?? "",
      t.parent ?? "",
    ) &&
    date(t.created) &&
    date(t.updated) &&
    allPages.includes(t.origin) &&
    labels.includes(t.phase) &&
    Array.isArray(t.steps) &&
    t.steps.every((s) => s && date(s.at) && labels.includes(s.phase) && strings(s.note))
  );
}
function validReport(r: RunReport) {
  return (
    r.outcome &&
    (r.source === undefined ||
      r.source === "local" ||
      (r.source === "import" && !r.command && !r.token)) &&
    strings(r.task ?? "", r.label, r.platform, r.outcome.stdout, r.outcome.stderr, r.token ?? "") &&
    date(r.at) &&
    typeof r.outcome.success === "boolean" &&
    Number.isFinite(r.outcome.elapsedMs) &&
    Array.isArray(r.frames) &&
    r.frames.every((f) => f && strings(f.text, f.stream) && Number.isFinite(f.elapsedMs)) &&
    (r.command === undefined ||
      (r.command?.kind === "check" &&
        strings(r.command.program) &&
        Array.isArray(r.command.arguments) &&
        r.command.arguments.every((s) => strings(s))))
  );
}
export function localToolEndpoint(text: unknown): text is string {
  if (typeof text !== "string" || text.length > 2048) return false;
  const match =
    /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?(?:\/[a-zA-Z0-9._~/-]*)?$/.exec(
      text,
    );
  return (
    match !== null &&
    (!match[1] || Number(match[1]) <= 65535) &&
    !text.split("/").some((part) => part === "." || part === "..")
  );
}

export function validBook(b: Book) {
  return (
    b &&
    b.version === 1 &&
    unique(b.tasks) &&
    b.tasks.every(validTask) &&
    unique(b.memories) &&
    b.memories.every(
      (m) =>
        date(m.at) &&
        Number.isSafeInteger(m.version) &&
        strings(m.title, m.body, m.category, m.reference ?? "") &&
        allPages.includes(m.source) &&
        typeof m.shared === "boolean" &&
        Array.isArray(m.agents) &&
        m.agents.every((v) => strings(v)),
    ) &&
    unique(b.servers) &&
    b.servers.every(
      (s) =>
        strings(s.name) &&
        (s.endpoint !== undefined
          ? localToolEndpoint(s.endpoint) && s.program === undefined && s.arguments === undefined
          : strings(s.program) &&
            Array.isArray(s.arguments) &&
            s.arguments.every((arg) => strings(arg))),
    ) &&
    b.policies &&
    typeof b.policies === "object" &&
    !Array.isArray(b.policies) &&
    Object.values(b.policies).every((v) => ["readOnly", "ask", "deny"].includes(v)) &&
    Array.isArray(b.calls) &&
    b.calls.every(
      (c) =>
        c &&
        date(c.at) &&
        strings(c.server, c.agent, c.name) &&
        typeof c.allowed === "boolean" &&
        typeof c.success === "boolean" &&
        Number.isFinite(c.elapsed),
    ) &&
    unique(b.advice) &&
    b.advice.every(
      (a) => date(a.at) && strings(a.agent, a.title, a.body) && allPages.includes(a.page),
    ) &&
    unique(b.reports) &&
    b.reports.every(validReport) &&
    unique(b.drags) &&
    b.drags.every(validDrag)
  );
}
export function readBook(
  text: string | null,
  onInterrupted?: (task: Task) => void,
  keepActive?: ReadonlySet<string>,
): Book {
  if (text === null) return emptyBook();
  const book = JSON.parse(text) as Book;
  if (!validBook(book)) throw Error(tx("工作台数据格式无法识别。原文件已保留。"));
  // A renderer restart cannot attach to a one-shot job. Keep its worktree for inspection.
  // 渲染进程重启后无法附加到一次性任务。保留工作目录供检查。
  for (const task of book.tasks) {
    // Older snapshots only recorded the planning stage in the activity timeline.
    // 旧版快照只在执行记录中标记计划生成阶段。
    if (
      task.phase === "failed" &&
      !task.plan &&
      task.needsPlan === undefined &&
      localizeMessage(task.steps.at(-2)?.note ?? "") === tx("AI 正在制定开发计划。")
    )
      task.needsPlan = true;
    if (isBusy(task) && !keepActive?.has(task.id)) {
      onInterrupted?.(task);
      task.phase = "paused";
      task.updated = Date.now();
      task.approved = "";
      task.steps = task.steps.slice(-99);
      task.steps.push({
        at: task.updated,
        phase: "paused",
        note: tx("运行已中断，请检查工作目录后再继续。"),
      });
    }
  }
  return book;
}
