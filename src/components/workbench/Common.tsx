import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getUiLanguage, tx } from "../../lib/i18n";
import { isBusy, isFinished } from "../../lib/workbench/context";
import type { Task, Phase, Page } from "../../lib/workbench/types";
import { SessionIcon, agentNames } from "../SidebarIcon";
import { useBook, useDesk } from "./Bridge";
import { Icon, pageName, type SymbolName } from "./Icons";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: SymbolName;
  tone?: "primary" | "soft" | "danger" | "bare" | "blue";
};
export function Btn({ icon, tone, children, className = "", ...props }: ButtonProps) {
  return (
    <button type="button" className={`wb-btn ${className}`} data-tone={tone} {...props}>
      {icon && <Icon name={icon} size={15} />}
      {children}
    </button>
  );
}
export function Head({
  page,
  detail,
  children,
}: {
  page: Page;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="wb-head">
      <h2>{pageName(page)}</h2>
      {detail && <div className="wb-detail">{detail}</div>}
      <span className="wb-fill" />
      {children}
    </div>
  );
}
export function CardTitle({
  title,
  actions,
  icon,
}: {
  title: ReactNode;
  actions?: ReactNode;
  icon?: SymbolName;
}) {
  return (
    <div className="wb-card-title">
      {icon && <Icon name={icon} />}
      <h3>{title}</h3>
      {actions}
    </div>
  );
}
export function Empty({
  icon,
  title,
  children,
}: {
  icon: SymbolName;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="wb-empty">
      <span>
        <Icon name={icon} size={25} />
      </span>
      <strong>{title}</strong>
      {children}
    </div>
  );
}
export function Picker<T extends string>({
  values,
  value,
  choose,
  label,
}: {
  values: readonly (readonly [T, ReactNode])[];
  value: T;
  choose: (v: T) => void;
  label: string;
}) {
  return (
    <div className="wb-picker" role="group" aria-label={label}>
      {values.map(([v, name]) => (
        <button type="button" key={v} aria-pressed={value === v} onClick={() => choose(v)}>
          {name}
        </button>
      ))}
    </div>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="wb-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Sheet({
  title,
  subtitle,
  close,
  children,
  footer,
  wide,
  busy = false,
}: {
  title: string;
  subtitle?: string;
  close: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (!node.open) node.showModal();
    node.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="wb-panel wb-sheet"
      data-wide={wide || undefined}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          const box = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            close();
        }
      }}
    >
      <div className="wb-modal-heading">
        <div>
          <h2 id={id}>{title}</h2>
          {subtitle && <small>{subtitle}</small>}
        </div>
        <Btn tone="bare" icon="close" aria-label={tx("关闭")} disabled={busy} onClick={close} />
      </div>
      <div className="wb-modal-body">{children}</div>
      {footer && <div className="wb-modal-actions">{footer}</div>}
    </dialog>
  );
}

export function Agent({ id }: { id: string }) {
  const { host } = useDesk();
  return (
    <span className="wb-agent">
      <SessionIcon agent={id || undefined} />
      <span>
        {host.agents.find((agent) => agent.id === id)?.name ??
          agentNames[id] ??
          (id || tx("未选择"))}
      </span>
    </span>
  );
}
export function AgentPicker({
  value,
  onChange,
  required = false,
}: {
  value: string;
  onChange: (agent: string) => void;
  required?: boolean;
}) {
  const { host, go } = useDesk();
  if (!host.agents.length)
    return (
      <Btn icon="agents" tone="soft" onClick={() => go("agents")}>
        {tx("启用 Agent")}
      </Btn>
    );
  return (
    <label className="wb-agent-select">
      <SessionIcon agent={value || undefined} />
      <select
        aria-label={tx("选择 Agent")}
        value={value}
        required={required}
        onChange={(e) => onChange(e.target.value)}
      >
        {!host.agents.some((a) => a.id === value) && <option value="">{tx("选择 Agent")}</option>}
        {host.agents.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
}
export function TaskSelect({
  withRoot = true,
  taskOnly = false,
}: {
  withRoot?: boolean;
  taskOnly?: boolean;
}) {
  const { selected, select, host } = useDesk();
  const { tasks } = useBook();
  const all = tasks.filter((t) => !taskOnly || !!t.path);
  return (
    <select
      className="wb-task-select"
      aria-label={tx("选择任务")}
      value={selected ?? ""}
      onChange={(e) => select(e.target.value || null)}
    >
      {withRoot && (
        <option value="">
          {tx("当前项目")} · {host.project}
        </option>
      )}
      {all.map((t) => (
        <option key={t.id} value={t.id}>
          {t.id.slice(0, 6)} · {t.goal.split("\n")[0].slice(0, 56)}
        </option>
      ))}
    </select>
  );
}
export function phaseName(phase: Phase) {
  return {
    draft: tx("计划中"),
    creating: tx("准备中"),
    running: tx("开发中"),
    stopping: tx("正在停止"),
    paused: tx("已暂停"),
    failed: tx("执行失败"),
    review: tx("待审查"),
    checking: tx("验收中"),
    passed: tx("验收通过"),
    approved: tx("已审查"),
    integrated: tx("已合入"),
    rolledBack: tx("已回滚"),
    done: tx("已完成"),
  }[phase];
}
export function Status({ task }: { task: Task }) {
  return (
    <span
      className="wb-status"
      data-status={
        task.result?.status === "regression"
          ? "bad"
          : isBusy(task)
            ? "live"
            : isFinished(task) || task.phase === "passed" || task.phase === "approved"
              ? "ok"
              : task.phase === "failed"
                ? "bad"
                : task.phase === "draft"
                  ? "draft"
                  : "warn"
      }
    >
      <i />
      {task.result?.status === "regression"
        ? tx("回归未通过")
        : task.phase === "review" && task.result
          ? task.result.status === "blocked"
            ? tx("待处理")
            : tx("待确认")
          : phaseName(task.phase)}
    </span>
  );
}
export function time(at: number, date = false) {
  return new Date(at).toLocaleString(getUiLanguage(), {
    ...(date ? { month: "short", day: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}
export function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds > 3599
    ? `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`
    : `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
export function Elapsed({ start, end }: { start: number; end?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (end !== undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [end]);
  return <span className="wb-mono">{duration((end ?? now) - start)}</span>;
}
export function useActions() {
  const { store } = useDesk();
  return {
    copy: async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        store.tell(tx("已复制"));
      } catch (err) {
        store.showError(err);
      }
    },
    exportFile: async (
      format:
        | "http"
        | "response"
        | "handoff"
        | "memory"
        | "check"
        | "drag"
        | "csv"
        | "draft"
        | "task"
        | "release",
      data: string,
    ) => {
      try {
        if (isTauri()) {
          const saved = await invoke<boolean>("workbench_export", { format, data });
          if (saved) store.tell(tx("已导出"));
          return saved;
        } else {
          if (format === "task") throw Error(tx("请在桌面应用中导出并归档任务。"));
          const link = document.createElement("a");
          link.href = URL.createObjectURL(new Blob([data], { type: "text/plain;charset=utf-8" }));
          link.download = `ubench-${format}.${format === "csv" ? "csv" : format === "http" ? "http" : format === "response" ? "txt" : ["check", "drag", "draft"].includes(format) ? "json" : "md"}`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          return true;
        }
      } catch (err) {
        store.showError(err);
        return false;
      }
    },
  };
}
