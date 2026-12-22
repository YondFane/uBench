import { useEffect, useState } from "react";
import { tx } from "../../lib/i18n";
import { isBusy, isMergingTask } from "../../lib/workbench/context";
import { activityLabel, quietState } from "../../lib/workbench/lifecycle";
import type { RunState } from "../../lib/workbench/store";
import type { Task } from "../../lib/workbench/types";
import { useDesk, useLive } from "./Bridge";
import { Btn, Elapsed, Sheet } from "./Common";

function useClock() {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function describe(task: Task, run: RunState | undefined, now: number) {
  if (isMergingTask(task)) return tx("正在合入");
  if (run?.stopping || task.phase === "stopping") return tx("正在停止");
  if (!run) return tx("正在核对状态");
  if (run.health === "unknown") return tx("状态未知");
  if (run.health === "idle") return tx("正在接收结果");
  const last = run.events?.at(-1);
  if (last?.kind === "input") return activityLabel(last.kind);
  const quiet = quietState((now - (run.lastEvent ?? run.start)) / 1000);
  if (quiet === "quiet") return tx("长时间无新事件");
  if (quiet !== "recent") return tx("等待响应");
  if (run.operation === "consult" && (!last || ["started", "session", "turn"].includes(last.kind)))
    return run.label;
  if (last) return activityLabel(last.kind);
  if (!run.operation) return run.label;
  return run.actualStart || run.health === "running" || run.lastEvent
    ? tx("执行中")
    : tx("正在启动");
}

export function CurrentActivity({ task }: { task: Task }) {
  const now = useClock();
  const run = useLive().find((r) => r.task === task.id);
  const label = describe(task, run, now);
  return (
    <span className="wb-truncate wb-current" title={label}>
      {label}
    </span>
  );
}

export function TaskTime({ task }: { task: Task }) {
  const live = useLive().find((r) => r.task === task.id);
  const start = live?.actualStart ?? live?.start ?? task.execution?.start;
  return start ? (
    <Elapsed
      start={start}
      end={isBusy(task) ? undefined : Math.max(start, task.execution?.end ?? task.updated)}
    />
  ) : (
    <span>—</span>
  );
}

export function TaskMonitor({ task }: { task: Task }) {
  const run = useLive().find((r) => r.task === task.id);
  const { store } = useDesk();
  const now = useClock();
  const [confirm, setConfirm] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [forcing, setForcing] = useState(false);
  if (isMergingTask(task)) return null;
  const age = Math.max(
    0,
    Math.floor((now - (run?.lastEvent ?? run?.start ?? task.updated)) / 1000),
  );
  const overdue = quietState(age) === "quiet";
  const health =
    run?.health === "unknown" || !run
      ? tx("状态未知")
      : run.health === "running"
        ? tx("进程运行中")
        : run.health === "idle"
          ? tx("进程已退出")
          : "";
  const check = async () => {
    setChecking(true);
    try {
      await store.checkRun(task.id, run?.id);
    } catch (e) {
      store.showError(e);
    } finally {
      setChecking(false);
    }
  };
  const force = async (id: string) => {
    setForcing(true);
    try {
      await store.forceStop(task.id, id);
    } catch (e) {
      store.showError(e);
    } finally {
      setForcing(false);
      setConfirm(undefined);
    }
  };
  if (run ? !run.operation : store.ownsTask(task.id)) return null;
  const forceAvailable = run?.stopping && now - (run.stopAt ?? now) >= 4000;
  return (
    <div className="wb-monitor" data-alert={overdue || !run || run.health === "unknown"}>
      <div>
        <strong>{describe(task, run, now)}</strong>
        <small>
          {health && health + " · "}
          {tx("{n} 秒前有活动", { n: age })}
        </small>
        {run?.events?.at(-1)?.kind === "input" && (
          <small>{tx("请查看终端输出。当前任务无法在此输入。")}</small>
        )}
        {!run && <small>{tx("未连接到本次执行。请检查原窗口，确认进程退出后再继续。")}</small>}
      </div>
      <div className="wb-row wb-wrap">
        <Btn tone="bare" icon="refresh" onClick={() => void check()} disabled={checking}>
          {checking ? tx("检查中…") : tx("检查状态")}
        </Btn>
        {forceAvailable && (
          <Btn tone="danger" icon="stop" onClick={() => setConfirm(run.id)}>
            {tx("强制停止")}
          </Btn>
        )}
      </div>
      {confirm && confirm === run?.id && forceAvailable && (
        <Sheet
          title={tx("强制停止")}
          busy={forcing}
          close={() => setConfirm(undefined)}
          footer={
            <>
              <Btn data-autofocus disabled={forcing} onClick={() => setConfirm(undefined)}>
                {tx("取消")}
              </Btn>
              <Btn tone="danger" disabled={forcing} onClick={() => void force(confirm)}>
                {tx("强制停止")}
              </Btn>
            </>
          }
        >
          <strong>{task.goal.split("\n")[0]}</strong>
          <p>{tx("将终止本次执行及其子进程。正在写入的文件可能不完整，分支和工作目录会保留。")}</p>
        </Sheet>
      )}
    </div>
  );
}
