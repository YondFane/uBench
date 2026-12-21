import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { localizeMessage, tx } from "../lib/i18n";
import type { JavaTask } from "../lib/java-build";
import {
  compareSamples,
  taskTime,
  readingFor,
  type Reading,
  type Samples,
} from "../lib/task-usage";
import { keyOf, logSources, otherWorkspaceRuns, type Source } from "../lib/log-center";
import { readServiceBook, serviceBookPrefix } from "../lib/service-groups";
import type { Workspace } from "../lib/workspace";
import { isProjectLaunch, taskLanguage } from "../lib/run-tabs";
import { relativeRunDirectory } from "../lib/useProjectRunSummary";
import { ToolbarIcon } from "./SidebarIcon";
import { useOptionalDesk } from "./workbench/Bridge";
import "./task-usage.css";

export function useTaskUsage(visible: boolean) {
  const active = useOptionalDesk()?.host.active;
  const [stats, set] = useState(() => ({
    values: new Map<string, Reading>(),
    now: Date.now(),
    error: "",
  }));
  useEffect(() => {
    if (active || !visible) return;
    let disposed = false,
      busy = false;
    let previous: Samples | undefined;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      clearTimeout(timer);
      if (document.hidden) {
        previous = undefined;
        return;
      }
      if (disposed || busy) return;
      busy = true;
      try {
        const values = await invoke<Samples["values"]>("project_task_resources");
        if (disposed || document.hidden) return;
        const next = { values, time: performance.now() };
        set({ values: compareSamples(next, previous), now: Date.now(), error: "" });
        previous = next;
      } catch (reason) {
        previous = undefined;
        if (!disposed) set({ values: new Map(), now: Date.now(), error: localizeMessage(reason) });
      } finally {
        busy = false;
        if (!disposed && !document.hidden) timer = setTimeout(read, 2000);
      }
    }
    void read();
    document.addEventListener("visibilitychange", read);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [visible, active]);
  return stats;
}

export function UsageColumns() {
  return (
    <>
      <span title={tx("进程树占用的 CPU，单核满载为 100%")}>{"CPU"}</span>
      <span title={tx("进程树的常驻内存合计，可能包含共享内存")}>{tx("内存")}</span>
      <span>{tx("运行时长")}</span>
    </>
  );
}
export function UsageCells({
  task,
  stats,
}: {
  task?: JavaTask;
  stats: ReturnType<typeof useTaskUsage>;
}) {
  const row = readingFor(stats.values, task);
  const fallback = task?.running ? stats.error || tx("采样中或本机宿主暂不支持") : tx("未运行");
  return (
    <>
      <span className="task-cpu" title={row?.cpu == null ? fallback : undefined}>
        {row?.cpu == null ? "—" : row.cpu.toFixed(1) + "%"}
      </span>
      <span className="task-rss" title={!row ? fallback : undefined}>
        {row ? (row.memory / 1048576).toFixed(1) + " MiB" : "—"}
      </span>
      <time>{task?.running ? taskTime(task.task.created, stats.now) : "—"}</time>
    </>
  );
}
export function RunningTasks({
  directory,
  workspace,
  tasks,
  open,
  logs,
}: {
  directory: string;
  workspace: Workspace | null;
  tasks: JavaTask[];
  open: (task: JavaTask) => void;
  logs: (source?: Source) => void;
}) {
  const [folded, fold] = useState(false);
  const [revision, refresh] = useState(0);
  const active = tasks.some((t) => t.running && isProjectLaunch(t));
  useEffect(() => {
    if (!active) return;
    const update = () => refresh((n) => n + 1);
    function reload(e: StorageEvent) {
      if (!e.key || e.key.startsWith(serviceBookPrefix)) update();
    }
    window.addEventListener("storage", reload);
    window.addEventListener("ubench-services-changed", update);
    return () => {
      window.removeEventListener("storage", reload);
      window.removeEventListener("ubench-services-changed", update);
    };
  }, [active]);
  // Resolve names and log targets with the same ownership and workspace checks as the log center.
  // 服务名称和日志入口使用与聚合日志相同的运行归属及工作区检查。
  const records = useMemo(() => {
    if (!active) return;
    const load = (id: string) => readServiceBook(localStorage.getItem(serviceBookPrefix + id));
    try {
      return {
        book: load(workspace?.selectedWorkspace ?? "local"),
        foreign: otherWorkspaceRuns(workspace, load),
      };
    } catch {
      return null;
    }
  }, [active, workspace, revision]);
  const running = useMemo(() => {
    if (!records) return [];
    const jobs = tasks.filter((t) => t.running);
    const matches = new Map(
      jobs.map((task) => [keyOf({ id: task.spec.id, generation: task.generation }), task]),
    );
    const here = (source: Source) => Number(relativeRunDirectory(directory, source.root) !== null);
    return logSources(jobs, workspace, records.book, records.foreign)
      .sort((a, b) => here(b) - here(a))
      .map((source) => ({ source, task: matches.get(source.key)! }));
  }, [tasks, records, workspace, directory]);
  const stats = useTaskUsage(!folded && running.length > 0);
  if (records === null)
    return (
      <p role="status" className="java-help">
        {tx("服务组配置无法读取，原数据已保留。")}
      </p>
    );
  if (!running.length) return null;
  return (
    <section className="task-overview" aria-label={tx("正在运行的服务")}>
      <header>
        <button type="button" aria-expanded={!folded} onClick={() => fold((v) => !v)}>
          <span aria-hidden>{folded ? "▸" : "▾"}</span>
          {tx("正在运行")}
          <b>{running.length}</b>
        </button>
        <button type="button" onClick={() => logs()}>
          <ToolbarIcon name="logs" />
          {tx("聚合日志")}
        </button>
        <button type="button" onClick={() => open(running[0].task)}>
          {tx("运行面板")} ↗
        </button>
      </header>
      {!folded && (
        <div className="task-usage-list">
          <div className="task-usage-line">
            <span>{tx("服务")}</span>
            <span className="task-state">{tx("状态")}</span>
            <span>{tx("端口")}</span>
            <UsageColumns />
            <span>{tx("日志")}</span>
          </div>
          {running.map(({ task, source }) => (
            <div key={source.key} className="task-usage-line task-usage-row">
              <button
                type="button"
                title={source.title + " · " + source.root}
                onClick={() => open(task)}
              >
                <ToolbarIcon name={taskLanguage(task)} />
                <span>{source.title}</span>
              </button>
              <span className="task-state">{tx("运行中")}</span>
              <span className="task-port">{source.port ?? "—"}</span>
              <UsageCells task={task} stats={stats} />
              <button
                type="button"
                title={tx("此服务日志")}
                aria-label={tx("查看 {name} 日志", { name: source.title })}
                onClick={() => logs(source)}
              >
                <ToolbarIcon name="logs" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
