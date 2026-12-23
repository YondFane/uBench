import { memo, useEffect, useState } from "react";
import { tx } from "../../lib/i18n";
import {
  activeStep,
  duration,
  groupSteps,
  stepFiles,
  type Step,
} from "../../lib/workbench/timeline";
import type { Turn } from "../../lib/workbench/threads";
import { useActions } from "./Common";
import { Icon, type SymbolName } from "./Icons";

const symbols: Record<Step["kind"], SymbolName> = {
  command: "terminal",
  files: "edit",
  read: "file",
  tool: "tools",
  retry: "refresh",
  plan: "review",
  message: "sparkle",
};

export function Elapsed({ turn }: { turn: Turn }) {
  const [now, setNow] = useState(Date.now);
  const start = turn.startedAt;
  useEffect(() => {
    if (!start) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [start]);
  const ms = turn.elapsedMs ?? (start ? Math.max(0, now - start) : undefined);
  return ms === undefined ? null : (
    <span className="tw-time">{tx("已工作 {time}", { time: duration(ms) })}</span>
  );
}

function groupName(kind: Step["kind"], n: number, live: boolean) {
  switch (kind) {
    case "command":
      return live ? tx("正在运行 {n} 条命令", { n }) : tx("执行了 {n} 条命令", { n });
    case "files":
      return live ? tx("正在修改文件") : tx("文件修改 · {n} 次", { n });
    case "read":
      return live ? tx("正在读取文件") : tx("文件读取 · {n} 次", { n });
    case "plan":
      return tx("计划已更新");
    case "retry":
      return tx("请求重试");
    default:
      return live ? tx("正在调用工具") : tx("工具调用 · {n} 次", { n });
  }
}

export function liveLabel(turn: Turn) {
  const active = activeStep(turn.steps ?? []);
  if (active?.kind === "retry") return tx("正在重试请求");
  if (active?.kind === "message") return tx("正在回复");
  if (active?.kind === "command") return tx("正在执行命令");
  if (active?.kind === "plan") return tx("正在制定计划");
  if (active) return groupName(active.kind, 1, true);
  return turn.events.at(-1) === "thinking" ? tx("思考中") : tx("正在回复");
}

const StepLine = memo(function StepLine({ step: s }: { step: Step }) {
  const [open, toggle] = useState(false);
  const [all, expand] = useState(false);
  const { copy } = useActions();
  const running = s.state === "running";
  const failed = s.state === "failed";
  const long = s.output.length > 2600;
  const title = s.kind === "read" && s.input ? s.input : s.title || groupName(s.kind, 1, running);
  const status = [
    s.exitCode !== null
      ? tx("退出码 {code}", { code: s.exitCode })
      : failed
        ? tx("执行失败")
        : running
          ? tx("执行中")
          : s.state === "stopped"
            ? tx("已停止")
            : "",
    s.durationMs !== null ? duration(s.durationMs) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const detailTitle =
    s.title && (s.title !== title || s.title.length > 56 || s.title.includes("\n"));
  return (
    <div className="tw-step" data-state={s.state}>
      <button
        className="tw-step-title"
        aria-expanded={open}
        title={s.title || title}
        onClick={() => toggle(!open)}
      >
        {running ? <i className="tw-spin" /> : <Icon name={symbols[s.kind]} size={14} />}
        <span>{title}</span>
        <small>{status}</small>
        <Icon name={open ? "down" : "next"} size={13} />
      </button>
      {open && (
        <div className="tw-detail">
          {stepFiles(s).map(({ path, line }, i) => (
            <button
              className="tw-step-file"
              key={i}
              title={path}
              data-thread-path={path}
              data-line={line}
            >
              <Icon name="file" size={14} />
              <span>
                {path}
                {line && ":" + line}
              </span>
              <Icon name="open" size={13} />
            </button>
          ))}
          {detailTitle && (
            <div className="tw-command">
              <code>{s.title}</code>
              <button title={tx("复制")} onClick={() => void copy(s.title)}>
                <Icon name="copy" size={14} />
              </button>
            </div>
          )}
          {s.kind === "tool" && s.input && <pre tabIndex={0}>{s.input}</pre>}
          {s.output ? (
            <pre tabIndex={0}>{long && !all ? s.output.slice(0, 2600) + "…" : s.output}</pre>
          ) : (
            (s.kind === "read" || s.kind === "command") && (
              <span>{running ? tx("等待响应") : tx("没有终端输出")}</span>
            )
          )}
          <div className="tw-tools">
            {long && (
              <button onClick={() => expand(!all)}>
                {all ? tx("收起输出") : s.truncated ? tx("显示保留的输出") : tx("显示完整输出")}
              </button>
            )}
            {s.title && !detailTitle && (
              <button onClick={() => void copy(s.title)}>
                <Icon name="copy" size={13} />
                {s.kind === "command" || s.kind === "read" ? tx("复制命令") : tx("复制")}
              </button>
            )}
            {s.output && (
              <button onClick={() => void copy(s.output)}>
                <Icon name="copy" size={13} />
                {tx("复制输出")}
              </button>
            )}
          </div>
          {s.truncated && <span>{tx("输出已截断")}</span>}
        </div>
      )}
    </div>
  );
});

function Group({ steps, running }: { steps: Step[]; running: boolean }) {
  const [expanded, set] = useState<boolean>();
  const last = steps.at(-1)!;
  const live = steps.some((s) => s.state === "running");
  const failures = steps.filter((s) => s.state === "failed").length;
  const open = expanded ?? (running || steps.some((s) => s.state !== "done"));
  const preview = last.kind === "read" && last.input ? last.input : last.title;
  return (
    <div className="tw-group">
      <button className="tw-group-title" aria-expanded={open} onClick={() => set(!open)}>
        <Icon name={symbols[last.kind]} size={14} />
        <span>{groupName(last.kind, steps.length, live)}</span>
        {failures > 0 && <small>{tx("{n} 项失败", { n: failures })}</small>}
        {!open && <em title={preview}>{preview}</em>}
        <Icon name={open ? "down" : "next"} size={13} />
      </button>
      {open && (
        <div className="tw-branch">
          {steps.map((s) => (
            <StepLine key={s.id} step={s} />
          ))}
        </div>
      )}
    </div>
  );
}

export function TurnActivity({
  steps,
  running,
  render,
}: {
  steps: Step[];
  running: boolean;
  render: (text: string) => React.ReactNode;
}) {
  return groupSteps(steps).map((group) => {
    const first = group[0];
    return first.kind === "message" ? (
      <div key={first.id} className="tw-note">
        {first.state === "running" ? first.output : render(first.output)}
        {first.truncated && <small>{tx("输出已截断")}</small>}
      </div>
    ) : group.length === 1 && first.kind !== "plan" && first.kind !== "retry" ? (
      <StepLine key={first.id} step={first} />
    ) : (
      <Group key={first.id} steps={group} running={running} />
    );
  });
}
