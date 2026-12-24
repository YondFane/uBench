import { memo, useState, useSyncExternalStore } from "react";
import { tx } from "../../lib/i18n";
import {
  activeStep,
  commandDiagnostic,
  commandTitle,
  pnpmCopyInstall,
  pnpmReadError,
  retryProgress,
  summarizeSteps,
  duration,
  groupSteps,
  stepFiles,
  stepOutcome,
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

const listeners = new Set<() => void>();
let clock = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
function tick() {
  clock = Date.now();
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  if (!listeners.size) {
    clock = Date.now();
    timer = setInterval(tick, 1000);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) clearInterval(timer);
  };
}
const idle = () => () => {};
const currentTime = () => clock;
const zero = () => 0;
function useElapsed(start?: number) {
  const now = useSyncExternalStore(start ? subscribe : idle, start ? currentTime : zero, zero);
  return start ? Math.max(0, now - start) : undefined;
}

export function Elapsed({ turn }: { turn: Turn }) {
  const elapsed = useElapsed(turn.elapsedMs === undefined ? turn.startedAt : undefined);
  const ms = turn.elapsedMs ?? elapsed;
  return ms === undefined ? null : (
    <span className="tw-time">{tx("已工作 {time}", { time: duration(ms) })}</span>
  );
}

function groupName(kind: Step["kind"], n: number, live: boolean) {
  switch (kind) {
    case "command":
      return tx("共 {n} 条", { n });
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
  if (turn.reconnecting !== undefined) return tx("正在重连");
  if (active?.kind === "message") return tx("正在回复");
  if (active?.kind === "command") return tx("正在执行命令");
  if (active?.kind === "plan") return tx("正在制定计划");
  if (active) return groupName(active.kind, 1, true);
  return turn.events.at(-1) === "thinking" ? tx("思考中") : tx("正在回复");
}

const StepLine = memo(function StepLine({ step: s, start }: { step: Step; start?: number }) {
  const [open, toggle] = useState(false);
  const [all, expand] = useState(false);
  const { copy } = useActions();
  const outcome = stepOutcome(s);
  const running = outcome === "running";
  const failed = outcome === "failed";
  const diagnostic = commandDiagnostic(s, outcome);
  const long = s.output.length > 2600;
  const title =
    commandTitle(s) || (s.kind === "command" ? tx("执行命令") : groupName(s.kind, 1, running));
  const elapsed = useElapsed(running && start ? start + s.startedMs : undefined);
  const status = [
    outcome === "stopped" ? tx("已停止") : "",
    s.exitCode !== null
      ? tx("退出码 {code}", { code: s.exitCode })
      : failed && !diagnostic
        ? tx("执行失败")
        : running
          ? tx("执行中")
          : "",
    elapsed !== undefined ? duration(elapsed) : s.durationMs !== null ? duration(s.durationMs) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const detailTitle =
    s.title &&
    (s.kind === "command" ||
      s.kind === "read" ||
      s.title !== title ||
      s.title.length > 56 ||
      s.title.includes("\n"));
  return (
    <div className="tw-step" data-state={outcome}>
      <button
        className="tw-step-title"
        aria-expanded={open}
        title={[s.title || title, diagnostic, status].filter(Boolean).join("\n")}
        onClick={() => toggle(!open)}
      >
        {running ? <i className="tw-spin" /> : <Icon name={symbols[s.kind]} size={14} />}
        <span>{title}</span>
        {!open && diagnostic && <small className="tw-diagnostic">{diagnostic}</small>}
        {status && <small>{status}</small>}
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
          {s.summaryOnly && <span>{tx("仅保留了此步骤的摘要。")}</span>}
          {diagnostic && <div className="tw-reason">{diagnostic}</div>}
          {pnpmReadError(s) && (
            <div className="tw-pnpm-help">
              {tx(
                "请检查依赖文件的读取权限和占用情况。若使用临时仓库，可在新的干净副本中复制安装依赖，再重试原检查。",
              )}
              <div className="tw-command">
                <code>{pnpmCopyInstall}</code>
                <button title={tx("复制安装命令")} onClick={() => void copy(pnpmCopyInstall)}>
                  <Icon name="copy" size={14} />
                  {tx("复制安装命令")}
                </button>
              </div>
            </div>
          )}
          {!s.summaryOnly && detailTitle && (
            <div className="tw-command">
              <code>{s.title}</code>
              <button title={tx("复制")} onClick={() => void copy(s.title)}>
                <Icon name="copy" size={14} />
              </button>
            </div>
          )}
          {s.kind === "tool" && s.input && <pre tabIndex={0}>{s.input}</pre>}
          {s.output ? (
            <pre tabIndex={0}>
              {long && !all
                ? failed
                  ? s.output.slice(0, 1000) + "\n…\n" + s.output.slice(-1600)
                  : s.output.slice(0, 2600) + "…"
                : s.output}
            </pre>
          ) : (
            !s.summaryOnly &&
            (s.kind === "read" || s.kind === "command") && (
              <span>
                {running
                  ? tx("等待响应")
                  : failed && !diagnostic
                    ? tx("命令没有返回错误说明，请检查命令参数和工作目录。")
                    : tx("没有终端输出")}
              </span>
            )
          )}
          <div className="tw-tools">
            {long && (
              <button onClick={() => expand(!all)}>
                {all ? tx("收起输出") : s.truncated ? tx("显示保留的输出") : tx("显示完整输出")}
              </button>
            )}
            {!s.summaryOnly && s.title && !detailTitle && (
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
          {!s.summaryOnly && s.truncated && <span>{tx("输出已截断")}</span>}
        </div>
      )}
    </div>
  );
});

function Retry({ steps, active }: { steps: Step[]; active: boolean }) {
  const [open, set] = useState(false);
  const progress = retryProgress(steps.at(-1)!);
  return (
    <div className="tw-group tw-retry">
      <button className="tw-group-title" aria-expanded={open} onClick={() => set(!open)}>
        {active ? <i className="tw-spin" /> : <Icon name="refresh" size={14} />}
        <span>
          {active
            ? [tx("正在重连"), progress].filter(Boolean).join(" ")
            : tx("重连记录 · {n} 条", { n: steps.length })}
        </span>
        <Icon name={open ? "down" : "next"} size={13} />
      </button>
      {open && (
        <div className="tw-branch">
          {steps.map((s) => (
            <div key={s.id}>
              {s.output || tx("未提供原因")}
              {s.truncated && tx("输出已截断")}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Group({ steps, running, start }: { steps: Step[]; running: boolean; start?: number }) {
  const [expanded, set] = useState<boolean>();
  const last = steps.at(-1)!;
  const counts = summarizeSteps(steps);
  const live = counts.running > 0;
  const open =
    expanded ?? (running || live || counts.failed + counts.declined + counts.stopped > 0);
  const preview = commandTitle(
    activeStep(steps) ?? steps.find((s) => stepOutcome(s) === "failed") ?? last,
  );
  const command = last.kind === "command" || last.kind === "read";
  return (
    <div className="tw-group">
      <button className="tw-group-title" aria-expanded={open} onClick={() => set(!open)}>
        <Icon name={symbols[last.kind]} size={14} />
        <span className="tw-counts">
          <span>{groupName(last.kind, counts.total, live)}</span>
          {command && live && <span>{tx("{n} 条运行中", { n: counts.running })}</span>}
          {command && counts.done > 0 && <span>{tx("{n} 条成功", { n: counts.done })}</span>}
          {counts.noMatch > 0 && <span>{tx("{n} 条未匹配", { n: counts.noMatch })}</span>}
          {counts.different > 0 && <span>{tx("{n} 条有差异", { n: counts.different })}</span>}
          {counts.declined > 0 && <span>{tx("{n} 条被拒绝", { n: counts.declined })}</span>}
          {counts.failed > 0 && (
            <small>
              {command
                ? tx("{n} 条失败", { n: counts.failed })
                : tx("{n} 项失败", { n: counts.failed })}
            </small>
          )}
          {command && counts.stopped > 0 && (
            <span>{tx("{n} 条已停止", { n: counts.stopped })}</span>
          )}
        </span>
        {!open && <em title={preview}>{preview}</em>}
        <Icon name={open ? "down" : "next"} size={13} />
      </button>
      {open && (
        <div className="tw-branch">
          {steps.map((s) => (
            <StepLine key={s.id} step={s} start={start} />
          ))}
        </div>
      )}
    </div>
  );
}

export function TurnActivity({
  steps,
  running,
  startedAt,
  reconnecting,
  render,
}: {
  steps: Step[];
  running: boolean;
  startedAt?: number;
  reconnecting?: number;
  render: (text: string) => React.ReactNode;
}) {
  return groupSteps(steps).map((group) => {
    const first = group[0];
    if (first.kind === "retry") {
      const active = running && reconnecting === (first.retryGroup ?? first.id);
      return <Retry key={first.id + "-" + active} steps={group} active={active} />;
    }
    return first.kind === "message" ? (
      <div key={first.id} className="tw-note">
        {first.state === "running" ? first.output : render(first.output)}
        {first.truncated && <small>{tx("输出已截断")}</small>}
      </div>
    ) : group.length === 1 && first.kind !== "plan" ? (
      <StepLine key={first.id} step={first} start={startedAt} />
    ) : (
      <Group key={first.id} steps={group} running={running} start={startedAt} />
    );
  });
}
