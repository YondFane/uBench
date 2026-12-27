import { tx } from "../i18n.ts";
import { clipText, redact } from "./context.ts";
import { isPicture } from "./thread-images.ts";
import { switchedToBranch } from "./timeline.ts";
import type { Input, Thread, Turn, Reply, ThreadJob } from "./threads.ts";

export type Submission = boolean | "retry" | "continue";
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
          const q = clipText(question, Math.min(6000, Math.floor(remaining / 3)));
          const budget = Math.max(0, remaining - q.length - 80);
          const answer =
            turn.answer.length > budget
              ? clipText(turn.answer, Math.floor(budget / 2)) +
                "\n…\n" +
                clipText(turn.answer, -Math.floor(budget / 2))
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
export function returnQueue(t: Thread) {
  return {
    queue: [],
    draft: [...t.queue.map((q) => q.text), t.draft].filter(Boolean).join("\n"),
    attachments: [...t.queue.flatMap((q) => q.attachments), ...t.attachments],
  };
}
export const branchWarning = () => tx("工作目录的分支已改变，请确认当前分支后继续。");

export function prepareTurn(
  thread: Thread,
  item: Input,
  queued: Submission,
  branch: string,
  run: string,
  waiting: boolean,
) {
  const { id, directory, agent, readOnly, settings } = thread;
  const continuation = queued === "continue";
  const pictures = item.attachments.filter(isPicture);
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
    branch: thread.branch || branch,
    title:
      thread.title || clipText((item.text || pictures[0]?.title || "").replace(/\s+/g, " "), 58),
    done: false,
    at: Date.now(),
    turns: [...thread.turns, turn],
    ...(queued === "retry" || continuation
      ? {}
      : queued
        ? { queue: thread.queue.slice(1) }
        : { draft: "", attachments: [] }),
  };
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

  return { turn, next, pictures, job };
}

export function finishTurn({
  current: t,
  next,
  item,
  queued,
  result: finish,
  out,
  started,
  unknown,
  saveError,
  unread,
}: {
  current: Thread;
  next: Thread;
  item: Input;
  queued: Submission;
  result: Turn;
  out?: Reply;
  started: boolean;
  unknown: boolean;
  saveError: boolean;
  unread: boolean;
}) {
  const { status, error, id: run } = finish;
  const continuation = queued === "continue";
  const lockDenied = !out && error === tx("该目录已有会话正在写入，请稍后重试或选择其他工作目录。");
  const branchChanged = !out && error === branchWarning();
  const notStarted = !started || branchChanged;
  const resume =
    status === "unconfirmed"
      ? undefined
      : out?.resumable
        ? run
        : notStarted || lockDenied
          ? next.resume
          : undefined;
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
    !saveError;
  const head = out?.branch || next.branch;
  const moved = !!next.branch && head !== next.branch;
  const follow =
    moved &&
    !next.readOnly &&
    status === "complete" &&
    !stopping &&
    switchedToBranch(finish.steps ?? [], head);
  // Even a confirmed checkout does not authorize replaying the old branch's queue.
  // 即使确认本轮切换了分支，也不自动在新分支发送旧队列。
  const proceed = !moved && ((status === "complete" && !stopping && !saveError) || resumeFull);
  const settled =
    switching && !proceed && !error
      ? { ...finish, error: tx("未能确认本轮已安全中断，未自动续做。请核对执行记录。") }
      : finish;
  const unsent =
    notStarted && !stopping && queued !== "retry" && !continuation ? [item, ...t.queue] : t.queue;
  const patch: Partial<Thread> = {
    at: Date.now(),
    branch: moved && !follow ? next.branch : head,
    resume,
    ...(switching && proceed ? { access: "full", readOnly: false } : {}),
    unread,
    turns: [...t.turns.slice(0, -1), settled],
    ...(!proceed && unsent.length ? returnQueue({ ...t, queue: unsent }) : {}),
  };
  return { patch, moved, head, proceed, resumeFull };
}
