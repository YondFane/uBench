import { useEffect, useRef, useState } from "react";
import { tx } from "../lib/i18n";
import type { JavaTask } from "../lib/java-build";
import {
  type Service,
  type Phase,
  type ServiceGroup,
  serviceError,
  serviceOrder,
} from "../lib/service-groups";
import { serviceProbe } from "../lib/service-runtime";
import { ToolbarIcon } from "./SidebarIcon";
import { UsageColumns, UsageCells, useTaskUsage } from "./TaskUsage";

export type StageEntry = { at: number; service: string; phase: Phase };
type Status = { tone: string; label: string };
type ProbeStatus = { generation: string; status: Status };
type Props = {
  active: boolean;
  group: ServiceGroup;
  busy: boolean;
  current: (item: Service) => JavaTask | undefined;
  selected?: string;
  select: (id: string) => void;
  status: (item: Service) => Status;
  history: StageEntry[];
  label: (phase: Phase) => string;
  stop: (item: Service) => void;
  logs: (item: Service) => void;
  openUrl: (url: string) => void;
};

export function ServiceMonitor({
  active,
  group,
  current,
  selected,
  select,
  status,
  history,
  label,
  logs,
  openUrl,
  stop,
  busy,
}: Props) {
  const [probe, setProbe] = useState<Map<string, ProbeStatus>>(new Map());
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; generation: string }>();
  const lock = useRef(false);
  const services = group.services;
  const running = services.filter((s) => current(s)?.running);
  const targets = running.filter((s) => s.port > 0);
  const stats = useTaskUsage(active && running.length > 0);
  let ordered = services;
  try {
    ordered = serviceOrder(group);
  } catch {
    // Incomplete drafts stay editable until Save validates their dependencies.
    // 未完成的草稿仍可编辑，保存时再校验依赖。
  }
  useEffect(() => {
    if (!active) setConfirm(undefined);
  }, [active]);
  async function refresh() {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    const values = new Map<string, ProbeStatus>();
    try {
      await Promise.all(
        targets.map(async (s) => {
          const generation = current(s)!.generation;
          try {
            const response = await serviceProbe(s, false, 1800);
            values.set(s.id, {
              generation,
              status: {
                tone: response.ready ? "ok" : "error",
                label:
                  (response.ready ? tx("健康") : tx("未就绪")) +
                  (response.status ? " · " + response.status : ""),
              },
            });
          } catch (err) {
            values.set(s.id, { generation, status: { tone: "error", label: serviceError(err) } });
          }
        }),
      );
      setProbe(values);
    } finally {
      setPending(false);
      lock.current = false;
    }
  }
  const stopping = running.find(
    (s) => s.id === confirm?.id && current(s)?.generation === confirm?.generation,
  );
  const dependents = stopping
    ? running.filter((service) => service.dependsOn.includes(stopping.id))
    : [];
  return (
    <section className="service-monitor">
      <header>
        <b>{tx("启动顺序")}</b>
        <span>{group.strategy === "parallel" ? tx("并行启动") : tx("依次启动")}</span>
      </header>
      <div className="service-topology">
        {ordered.map((s, i) => (
          <div key={s.id}>
            {i > 0 && (
              <span aria-hidden>
                {group.strategy === "parallel" && !s.dependsOn.length ? "+" : "→"}
              </span>
            )}
            <button type="button" aria-pressed={s.id === selected} onClick={() => select(s.id)}>
              <b>
                <ToolbarIcon name={s.language} />
                {s.name}
                <i data-status={status(s).tone} />
              </b>
              <small>
                {s.port ? ":" + s.port : tx("进程")} · {s.timeout + " s"}
              </small>
              <small
                title={s.dependsOn
                  .map((id) => services.find((item) => item.id === id)?.name)
                  .join(", ")}
              >
                {s.dependsOn.length
                  ? tx("依赖 {name}", {
                      name: s.dependsOn
                        .map((id) => services.find((item) => item.id === id)?.name)
                        .join(", "),
                    })
                  : tx("无依赖")}
              </small>
            </button>
          </div>
        ))}
      </div>
      <header>
        <b>{tx("服务状态")}</b>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy || pending || !targets.length}
          title={tx("只检查已设置端口并正在运行的服务。")}
        >
          <ToolbarIcon name="restart" />
          {pending ? tx("检查中") : tx("检查健康状态")}
        </button>
      </header>
      {stopping && (
        <div className="flow-line service-confirm" role="alert">
          {tx("停止服务 {name}？", { name: stopping.name })}
          {dependents.length > 0 &&
            tx("以下依赖方仍会运行：{names}", { names: dependents.map((s) => s.name).join(", ") })}
          <button type="button" onClick={() => setConfirm(undefined)}>
            {tx("取消")}
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => {
              setConfirm(undefined);
              stop(stopping);
            }}
          >
            {tx("停止")}
          </button>
        </div>
      )}
      <div className="service-metrics">
        <div>
          <span>{tx("服务")}</span>
          <span>{tx("健康检查")}</span>
          <UsageColumns />
          <span>{tx("操作")}</span>
        </div>
        {services.map((s) => {
          const row = probe.get(s.id),
            task = current(s);
          const state =
            row && task?.running && row.generation === task.generation && !busy
              ? row.status
              : status(s);
          return (
            <div key={s.id}>
              <span title={s.name}>{s.name}</span>
              <span className="flow-pill" data-status={state.tone} title={state.label}>
                {state.label}
              </span>
              <UsageCells task={task} stats={stats} />
              <div>
                <button
                  type="button"
                  disabled={!task?.running || busy}
                  title={tx("停止")}
                  aria-label={tx("停止服务 {name}", { name: s.name })}
                  onClick={() => task && setConfirm({ id: s.id, generation: task.generation })}
                >
                  <ToolbarIcon name="stop" />
                </button>
                <button
                  type="button"
                  disabled={!task}
                  title={tx("此服务日志")}
                  aria-label={tx("查看 {name} 日志", { name: s.name })}
                  onClick={() => logs(s)}
                >
                  <ToolbarIcon name="logs" />
                </button>
                <button
                  type="button"
                  disabled={
                    !Number.isInteger(s.port) ||
                    s.port < 1 ||
                    s.port > 65535 ||
                    (!!s.path && !/^\/(?!\/)[^\s\\#\0]*$/.test(s.path))
                  }
                  title={tx("在 API 调试中打开")}
                  aria-label={tx("在 API 调试中打开 {name}", { name: s.name })}
                  onClick={() => openUrl(`http://127.0.0.1:${s.port}${s.path || "/"}`)}
                >
                  <ToolbarIcon name="api" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {stats.error && (
        <p className="flow-error">
          {tx("运行状态暂不可用")} · {stats.error}
        </p>
      )}
      {history.length > 0 && (
        <div className="service-activity" aria-label={tx("运行记录")}>
          {history
            .slice(-30)
            .reverse()
            .map(({ at, service, phase }, i) => (
              <div key={i}>
                <time>{new Date(at).toTimeString().slice(0, 8)}</time>
                <span data-phase={phase}>{label(phase)}</span>
                <span>{service}</span>
              </div>
            ))}
        </div>
      )}
    </section>
  );
}
