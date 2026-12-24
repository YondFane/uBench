import { useEffect, useId, useRef, type ReactNode, type ButtonHTMLAttributes } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getUiLanguage, tx } from "../../lib/i18n";
import { SessionIcon, agentNames } from "../SidebarIcon";
import { useDesk } from "./Bridge";
import type { Page } from "../../lib/workbench/types";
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
export function time(at: number, date = false) {
  return new Date(at).toLocaleString(getUiLanguage(), {
    ...(date ? { month: "short", day: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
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
    exportFile: async (format: "http" | "response" | "draft", data: string) => {
      try {
        if (isTauri()) {
          const saved = await invoke<boolean>("workbench_export", { format, data });
          if (saved) store.tell(tx("已导出"));
          return saved;
        } else {
          const link = document.createElement("a");
          link.href = URL.createObjectURL(new Blob([data], { type: "text/plain;charset=utf-8" }));
          link.download = `ubench-${format}.${format === "http" ? "http" : format === "response" ? "txt" : "json"}`;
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
