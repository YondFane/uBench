import { tx } from "../i18n.ts";
import { clipText, redact, sensitivePath } from "./context.ts";
import { withoutImageData } from "./thread-images.ts";
import { cleanStep, type Step } from "./timeline.ts";
import { AgentFailure } from "./agent-diagnostics.ts";
import type { ActivityKind, Frame } from "./types.ts";
import type { Reply, ThreadJob, Turn } from "./threads.ts";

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

export function createRunStream(
  job: ThreadJob,
  receiver: {
    current(): Turn | undefined;
    update(patch: Partial<Turn>, live: boolean): void;
    stop(): void;
    interruptForAccess(): void;
  },
) {
  let closed = false;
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
  let checkpointDue = false,
    unknown = false,
    historyClipped = false;
  let log = "",
    answer = "",
    timer: ReturnType<typeof setTimeout> | undefined;
  const report = (f: Frame) => {
    if (closed) return;
    if (f.activity === "started" && receiver.current()?.status === "stopping") receiver.stop();
    const signal = f.signal;
    if (signal) {
      const current = receiver.current();
      if (signal.kind === "retryEnd") {
        receiver.update({ reconnecting: undefined }, true);
      } else if (signal.kind === "unconfirmed") {
        unknown = true;
      } else if (signal.kind === "usage") {
        const usage = signal.window ? { used: signal.used, window: signal.window } : null;
        receiver.update({ usage }, true);
        return;
      } else if (signal.kind === "denial") {
        const note = clean([signal.reason, reviewDetail(signal.detail)].filter(Boolean).join("\n"));
        receiver.update({ denials: [...(current?.denials ?? []), note].slice(-8) }, true);
      } else if (signal.kind === "live") {
        receiver.update({ live: true, writerWait: false, model: clean(signal.model) }, true);
        if (current?.switchingAccess && !current.live) receiver.interruptForAccess();
      } else if (signal.kind === "writerWait") receiver.update({ writerWait: true }, true);
      else if (signal.kind === "recovering")
        receiver.update(
          { live: false, recovering: true, reconnecting: undefined, prompts: [] },
          true,
        );
      else {
        const prompts = (current?.prompts ?? []).filter((p) => p.token !== signal.token);
        if (signal.kind === "prompt")
          prompts.push({
            ...signal,
            reason: clean(signal.reason),
            detail: clean(signal.action === "review" ? reviewDetail(signal.detail) : signal.detail),
            questions: signal.questions.map((q) => ({
              question: clean(q.question),
              options: q.options.map(clean),
            })),
          });
        receiver.update({ prompts }, true);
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
        receiver.current()?.status === "running" &&
        !receiver.current()?.recovering
      )
        receiver.update({ reconnecting: step.retryGroup ?? step.id }, true);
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
      if (f.stream === "stderr") log = clipText(log + f.text, -24000);
      else answer = clipText(answer + f.text, -64000);
    }
    timer ??= setTimeout(() => {
      receiver.update(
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

  function classify(out: Reply): Turn["status"] {
    if (out.cancelled) return "stopped";
    else if (unknown) return "unconfirmed";
    else if (out.resumeError === "policy")
      throw Error(tx("无法确认 Codex 的审批模式，已停止发送。请检查 CLI 版本和权限配置。"));
    else if (out.resumeError === "interrupted")
      throw Error(tx("恢复 Codex 会话时连接中断。本轮未发送，请重新发送。"));
    else if (out.resumeError === "busy")
      throw Error(tx("Codex 会话仍被占用。本轮未发送，请在其他窗口结束操作后重试。"));
    else if (!out.success || !out.stdout.trim()) throw new AgentFailure(out);
    else return "complete";
  }
  function result(
    turn: Turn,
    latest: Turn,
    status: Turn["status"],
    error: string,
    out?: Reply,
    startedAt?: number,
  ): Turn {
    const files =
      out?.changes.files
        .filter((f) => !sensitivePath(f.path))
        .map((f) => ({ ...f, patch: redact(f.patch) })) ?? [];
    return {
      ...turn,
      runningAccess: undefined,
      additions: latest.additions,
      steerUnconfirmed: latest.steerUnconfirmed,
      historyClipped,
      usage: latest.usage,
      denials: latest.denials,
      model: latest.model,
      status,
      error,
      elapsedMs: out?.elapsedMs ?? (startedAt ? Math.max(0, Date.now() - startedAt) : undefined),
      steps:
        out?.steps?.map(sanitize) ??
        [...steps.values()].map((s) =>
          s.state === "running" ? { ...s, state: "stopped" as const } : s,
        ),
      answer: clipText(out?.stdout ?? clean(answer), -64000),
      log: clipText(out?.stderr ?? clean(log), -24000),
      truncated:
        out?.truncated || (out?.stdout.length ?? 0) > 64000 || (out?.stderr.length ?? 0) > 24000,
      events,
      files,
      partial: out?.changes.partial || files.length !== (out?.changes.files.length ?? 0),
    };
  }
  return {
    report,
    clean,
    classify,
    result,
    get unknown() {
      return unknown;
    },
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
