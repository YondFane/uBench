import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { displayLocalPath } from "../lib/file-target";
import type { JavaTask } from "../lib/java-build";
import { isProjectLaunch } from "../lib/run-tabs";
import { ToolbarIcon } from "./SidebarIcon";

export function ProjectRunButton({
  title,
  running,
  pressed,
  disabled = false,
  disabledReason,
  runTasks,
  onClick,
  onSelect,
}: {
  title: string;
  running: boolean;
  pressed: boolean;
  disabled?: boolean;
  disabledReason?: string;
  runTasks: { tasks: JavaTask[]; ready: boolean; error: string; refresh: () => void };
  onClick: () => void;
  onSelect: (task: JavaTask) => void;
}) {
  useUiLanguage();
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const open = !!position;
  const { refresh } = runTasks;
  const launches = runTasks.tasks.filter((task) => task.running && isProjectLaunch(task));
  const tasks = open ? launches.sort((a, b) => b.task.created - a.task.created) : [];
  useEffect(() => {
    if (!open) return;
    refresh();
    const outside = (event: PointerEvent) => {
      if (
        !menu.current?.contains(event.target as Node) &&
        !button.current?.contains(event.target as Node)
      )
        setPosition(null);
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setPosition(null);
        button.current?.focus();
      }
    };
    menu.current?.focus();
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [open, refresh]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="wb-project-run"
        data-running={running || undefined}
        aria-label={disabled && disabledReason ? `${title} · ${disabledReason}` : title}
        title={disabled && disabledReason ? `${title} · ${disabledReason}` : title}
        disabled={disabled}
        aria-pressed={pressed}
        aria-controls="workspace-run-dock"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setPosition(null);
          onClick();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          if (disabled) return;
          setPosition({ x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu") {
            event.preventDefault();
            if (disabled) return;
            const rect = event.currentTarget.getBoundingClientRect();
            setPosition({ x: rect.left, y: rect.bottom });
          }
        }}
      >
        <ToolbarIcon name="play" running={running} />
        <span>{title}</span>
        {launches.length > 0 && <b>{launches.length}</b>}
      </button>
      {position &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            tabIndex={-1}
            aria-label={tx("运行列表")}
            className="context-menu project-run-menu"
            style={{
              left: Math.max(8, Math.min(position.x, window.innerWidth - 368)),
              top: Math.max(8, Math.min(position.y, window.innerHeight - 308)),
            }}
            onKeyDown={(event) => {
              if (event.key === "Tab") {
                setPosition(null);
                return;
              }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const buttons = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
              );
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              buttons[
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : index < 0
                      ? event.key === "ArrowUp"
                        ? buttons.length - 1
                        : 0
                      : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                        buttons.length
              ]?.focus();
            }}
          >
            <p className="project-run-menu-heading">{tx("运行列表")}</p>
            {runTasks.error ? (
              <p role="alert">{tx("无法读取启动列表，请稍后重试。")}</p>
            ) : !runTasks.ready ? (
              <p role="status">{tx("正在读取…")}</p>
            ) : !tasks.length ? (
              <p role="status">{tx("暂无运行项目")}</p>
            ) : null}
            {tasks.map((task) => (
              <button
                key={task.spec.id}
                role="menuitem"
                title={displayLocalPath(task.task.root)}
                onClick={() => {
                  setPosition(null);
                  onSelect(task);
                }}
              >
                <span className="project-run-menu-name">
                  <span className="status-dot" aria-hidden="true" />
                  {task.task.name}
                </span>
                <small>{displayLocalPath(task.task.root)}</small>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
