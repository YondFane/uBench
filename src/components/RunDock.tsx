import { useEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { ToolbarIcon } from "./SidebarIcon";

const requestedHeight = "--run-dock-requested-height";

export function RunDock({
  shell,
  visible,
  expanded,
  children,
}: {
  shell: RefObject<HTMLDivElement | null>;
  visible: boolean;
  expanded: boolean;
  children: ReactNode;
}) {
  useUiLanguage();
  const dock = useRef<HTMLElement>(null);
  const divider = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; height: number; previous: string } | null>(null);

  function finishDrag(cancel: boolean) {
    if (!drag.current) return;
    if (cancel) shell.current?.style.setProperty(requestedHeight, drag.current.previous);
    drag.current = null;
    shell.current?.removeAttribute("data-resizing-run-dock");
  }

  useEffect(() => {
    const element = dock.current;
    const handle = divider.current;
    if (!visible || !element || !handle || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const root = shell.current;
      if (!root?.clientHeight) return;
      handle.setAttribute(
        "aria-valuenow",
        String(Math.round((element.offsetHeight * 100) / root.clientHeight)),
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible, expanded, shell]);

  useEffect(() => {
    if (!visible || expanded) finishDrag(true);
  }, [visible, expanded]);

  function resize(height: number) {
    // Update the grid track directly so dragging does not rerender the open editors and terminals.
    // 直接更新网格行高，避免拖动时重新渲染已打开的编辑器和终端。
    shell.current?.style.setProperty(requestedHeight, `${height}px`);
  }

  return (
    <section
      id="workspace-run-dock"
      className="run-dock"
      ref={dock}
      hidden={!visible}
      aria-label={tx("运行面板")}
    >
      {visible && !expanded && (
        <div
          ref={divider}
          className="run-dock-divider"
          role="separator"
          tabIndex={0}
          aria-label={tx("调整运行面板高度")}
          aria-orientation="horizontal"
          aria-controls="workspace-run-dock"
          title={tx("拖动调整运行面板高度，双击恢复默认高度")}
          onPointerDown={(event) => {
            if (event.button !== 0 || !dock.current || !shell.current) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              y: event.clientY,
              height: dock.current.offsetHeight,
              previous: shell.current.style.getPropertyValue(requestedHeight),
            };
            shell.current.setAttribute("data-resizing-run-dock", "");
          }}
          onPointerMove={(event) => {
            if (drag.current) resize(drag.current.height + drag.current.y - event.clientY);
          }}
          onPointerUp={(event) => {
            if (drag.current) resize(drag.current.height + drag.current.y - event.clientY);
            finishDrag(false);
          }}
          onPointerCancel={() => finishDrag(true)}
          onLostPointerCapture={() => finishDrag(true)}
          onDoubleClick={() => shell.current?.style.removeProperty(requestedHeight)}
          onKeyDown={(event) => {
            if (!dock.current || !shell.current) return;
            const height = dock.current.offsetHeight;
            const next =
              event.key === "ArrowUp"
                ? height + 24
                : event.key === "ArrowDown"
                  ? height - 24
                  : event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? shell.current.clientHeight
                      : null;
            if (next === null) return;
            event.preventDefault();
            resize(next);
          }}
        />
      )}
      {children}
    </section>
  );
}

export interface RunDockControls {
  expanded: boolean;
  toggleExpanded: () => void;
  close: () => void;
}

export function RunDockHeaderActions({
  dock,
  id,
  configurationOpen,
  toggleConfiguration,
  closeDisabled,
  children,
}: {
  dock: RunDockControls;
  id: string;
  configurationOpen: boolean;
  toggleConfiguration: () => void;
  closeDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="run-dock-header-actions">
      <button
        type="button"
        aria-expanded={configurationOpen}
        aria-controls={id}
        onClick={toggleConfiguration}
      >
        <ToolbarIcon name="settings" />
        {tx("配置")}
      </button>
      {children}
      <button
        type="button"
        className="toolbar-icon-button"
        aria-label={dock.expanded ? tx("还原运行面板") : tx("展开运行面板")}
        title={dock.expanded ? tx("还原运行面板") : tx("展开运行面板")}
        onClick={dock.toggleExpanded}
      >
        <ToolbarIcon name={dock.expanded ? "restore" : "maximize"} />
      </button>
      <button
        type="button"
        className="toolbar-icon-button"
        aria-label={tx("隐藏运行面板")}
        title={tx("隐藏运行面板")}
        disabled={closeDisabled}
        onClick={dock.close}
      >
        <ToolbarIcon name="close" />
      </button>
    </div>
  );
}
