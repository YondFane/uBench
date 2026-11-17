import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import type { JavaTask } from "../lib/java-build";
import { runLabel, taskLanguage } from "../lib/run-tabs";
import { ToolbarIcon } from "./SidebarIcon";
export function RunTaskRow({
  task,
  depth,
  active,
  onOpen,
  onStop,
  onRestart,
  onRemove,
}: {
  task: JavaTask;
  depth: number;
  active: boolean;
  onOpen?: () => void;
  onStop?: () => void;
  onRestart?: () => void;
  onRemove?: () => void;
}) {
  useUiLanguage();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const popup = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    popup.current?.querySelector("button")?.focus();
    const dismiss = (event: Event) => {
      if (!popup.current?.contains(event.target as Node)) setMenu(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(null);
        trigger.current?.focus();
      }
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", dismiss);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", dismiss);
    };
  }, [menu]);
  const openMenu = (x: number, y: number) =>
    setMenu({
      x: Math.max(8, Math.min(x, window.innerWidth - 200)),
      y: Math.max(8, Math.min(y, window.innerHeight - 170)),
    });
  return (
    <>
      <div
        className={`sidebar-row session-row${active ? " selected" : ""}`}
        style={{ "--depth": depth } as CSSProperties}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          openMenu(event.clientX, event.clientY);
        }}
      >
        <button
          ref={trigger}
          className="row-label"
          title={`${task.task.name} · ${task.running ? tx("运行中") : tx("已退出，退出码 {code}", { code: task.code ?? tx("未知") })}`}
          onClick={onOpen}
          onKeyDown={(event) => {
            if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
              event.preventDefault();
              const bounds = event.currentTarget.getBoundingClientRect();
              openMenu(bounds.left, bounds.bottom);
            }
          }}
        >
          <ToolbarIcon name={taskLanguage(task)} running={task.running} />
          <span className="sidebar-row-name">
            {runLabel(taskLanguage(task))} · {task.task.name}
          </span>
          <span
            className="run-status"
            data-running={task.running}
            aria-label={task.running ? tx("运行中") : tx("已退出")}
          >
            {task.running ? "●" : task.code === 0 ? "✓" : "!"}
          </span>
        </button>
        <button
          className="icon-button"
          title={task.running ? tx("停止") : tx("移除")}
          aria-label={task.running ? tx("停止") : tx("移除")}
          onClick={task.running ? onStop : onRemove}
        >
          <ToolbarIcon name="close" />
        </button>
      </div>
      {menu &&
        createPortal(
          <div
            ref={popup}
            className="context-menu"
            role="menu"
            aria-label={tx("运行任务")}
            style={{ left: menu.x, top: menu.y }}
            onKeyDown={(event) => {
              const buttons = [
                ...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
              ];
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              const next =
                event.key === "ArrowDown"
                  ? (index + 1) % buttons.length
                  : event.key === "ArrowUp"
                    ? (index + buttons.length - 1) % buttons.length
                    : -1;
              if (next >= 0) {
                event.preventDefault();
                buttons[next]?.focus();
              }
              if (event.key === "Tab") setMenu(null);
            }}
          >
            <button
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onOpen?.();
              }}
            >
              {tx("打开")}
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onRestart?.();
              }}
            >
              {tx("重启")}
            </button>
            <button
              role="menuitem"
              disabled={!task.running}
              onClick={() => {
                setMenu(null);
                onStop?.();
              }}
            >
              {tx("停止")}
            </button>
            <button
              role="menuitem"
              disabled={task.running}
              onClick={() => {
                setMenu(null);
                onRemove?.();
              }}
            >
              {tx("移除")}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
