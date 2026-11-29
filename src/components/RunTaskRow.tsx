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
}: {
  task: JavaTask;
  depth: number;
  active: boolean;
  onOpen?: () => void;
  onStop?: () => void;
  onRestart?: () => void;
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
          aria-current={active || undefined}
          title={`${task.task.name} · ${tx("运行中")}`}
          onClick={onOpen}
          onKeyDown={(event) => {
            if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
              event.preventDefault();
              const bounds = event.currentTarget.getBoundingClientRect();
              openMenu(bounds.left, bounds.bottom);
            }
          }}
        >
          <ToolbarIcon name={taskLanguage(task)} running />
          <span className="sidebar-row-name">
            {runLabel(taskLanguage(task))} · {task.task.name}
          </span>
          <span className="run-status" aria-label={tx("运行中")}>
            ●
          </span>
        </button>
        <button className="icon-button" title={tx("停止")} aria-label={tx("停止")} onClick={onStop}>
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
              onClick={() => {
                setMenu(null);
                onStop?.();
              }}
            >
              {tx("停止")}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
