import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { displayLocalPath } from "../lib/file-target";
import { tx } from "../lib/i18n";
import { capturePanel, needsPanelGuide } from "../lib/workbench/panel-check";
import type { JavaTask } from "../lib/java-build";
import {
  isProjectLaunch,
  runLanguages,
  runLabel,
  taskLanguage,
  type RunLanguage,
} from "../lib/run-tabs";
import {
  findRunProject,
  projectRunRootKey,
  runTaskDirectory,
  relativeRunDirectory,
} from "../lib/useProjectRunSummary";
import { useUiLanguage } from "../lib/useUiLanguage";
import type { Workspace } from "../lib/workspace";
import { DialogHeader } from "./DialogHeader";
import { RunTaskRow } from "./RunTaskRow";
import { ToolbarIcon } from "./SidebarIcon";

const requestedHeight = "--run-dock-requested-height";

export function RunDock({
  shell,
  visible,
  expanded,
  collapsed = false,
  label,
  children,
  taskList,
}: {
  shell: RefObject<HTMLDivElement | null>;
  visible: boolean;
  expanded: boolean;
  collapsed?: boolean;
  label?: string;
  children: ReactNode;
  taskList?: ReactNode;
}) {
  useUiLanguage();
  const dock = useRef<HTMLElement>(null);
  const divider = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    pointer: number;
    y: number;
    height: number;
    previous: string;
    preview: boolean;
    maximum: number;
  } | null>(null);

  function finishDrag(cancel: boolean) {
    if (!drag.current) return;
    if (cancel && !drag.current.preview)
      shell.current?.style.setProperty(requestedHeight, drag.current.previous);
    divider.current?.style.removeProperty("transform");
    divider.current?.removeAttribute("data-preview");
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
  }, [visible, expanded, collapsed, shell]);

  useEffect(() => {
    if (!visible || expanded || collapsed) finishDrag(true);
  }, [visible, expanded, collapsed]);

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
      aria-label={label ?? tx("运行面板")}
    >
      {visible && !expanded && !collapsed && (
        <div
          ref={divider}
          className="run-dock-divider"
          role="separator"
          tabIndex={0}
          aria-label={label ? tx("调整用法面板高度") : tx("调整运行面板高度")}
          aria-orientation="horizontal"
          aria-controls="workspace-run-dock"
          title={
            label
              ? tx("拖动调整用法面板高度，双击恢复默认高度")
              : tx("拖动调整运行面板高度，双击恢复默认高度")
          }
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current || !dock.current || !shell.current) return;
            event.preventDefault();
            capturePanel(event.currentTarget, event.nativeEvent);
            const root = shell.current;
            const preview = needsPanelGuide(root);
            drag.current = {
              pointer: event.pointerId,
              preview,
              maximum: Math.max(156, root.clientHeight - 144),
              y: event.clientY,
              height: dock.current.offsetHeight,
              previous: shell.current.style.getPropertyValue(requestedHeight),
            };
            // The guide leaves the layout unchanged. Avoid freezing and remeasuring the entire diff.
            // 参考线移动不会改变布局，无须冻结并重新测量整个对比区域。
            if (preview) event.currentTarget.setAttribute("data-preview", "");
            else shell.current.setAttribute("data-resizing-run-dock", "");
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || start.pointer !== event.pointerId) return;
            const height = start.height + start.y - event.clientY;
            if (start.preview) {
              const next = Math.min(
                start.maximum,
                Math.max(Math.min(156, window.innerHeight * 0.4), height),
              );
              event.currentTarget.style.transform = `translate3d(0,${start.height - next}px,0)`;
            } else resize(height);
          }}
          onPointerUp={(event) => {
            if (!drag.current || drag.current.pointer !== event.pointerId) return;
            resize(drag.current.height + drag.current.y - event.clientY);
            finishDrag(false);
          }}
          onPointerCancel={(event) => {
            if (drag.current?.pointer === event.pointerId) finishDrag(true);
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.pointer === event.pointerId) finishDrag(true);
          }}
          onDoubleClick={() => shell.current?.style.removeProperty(requestedHeight)}
          onKeyDown={(event) => {
            if (!dock.current || !shell.current) return;
            if (drag.current) {
              if (event.key === "Escape") {
                event.preventDefault();
                finishDrag(true);
              }
              return;
            }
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
      <div className="run-dock-content">
        {taskList}
        {children}
      </div>
    </section>
  );
}

export function RunDockTaskList({
  language,
  selectLanguage,
  tasks,
  workspace,
  activeTask,
  openTools,
  onOpen,
  onRestart,
  onStop,
}: {
  language: RunLanguage;
  selectLanguage: (language: RunLanguage) => void;
  tasks: JavaTask[];
  workspace: Workspace | null;
  activeTask?: string;
  openTools?: (page: "services" | "logs") => void;
  onOpen: (task: JavaTask) => void;
  onRestart: (task: JavaTask) => void;
  onStop: (task: JavaTask) => Promise<void>;
}) {
  const [stopping, setStopping] = useState(false);
  const groups = useMemo(() => {
    const byRoot = new Map<string, { path: string; label: string; tasks: JavaTask[] }>();
    for (const task of tasks) {
      if (!task.running || !isProjectLaunch(task)) continue;
      if (taskLanguage(task) !== language) continue;
      const root = task.task.root;
      const key = projectRunRootKey(root);
      const group = byRoot.get(key);
      if (group) {
        group.tasks.push(task);
      } else {
        const base = runTaskDirectory(workspace, task);
        const relative = relativeRunDirectory(base, root);
        const target = workspace && findRunProject(workspace, base);
        const path = displayLocalPath(root);
        const label = target?.worktree
          ? `${target.project.name} / ${target.worktree.name}`
          : (target?.project.name ?? path.split(/[\\/]/).filter(Boolean).at(-1) ?? path);
        byRoot.set(key, {
          path,
          label: relative && relative !== "." ? `${label} / ${relative}` : label,
          tasks: [task],
        });
      }
    }
    return [...byRoot.values()];
  }, [tasks, workspace, language]);
  return (
    <aside className="run-dock-task-list" aria-label={tx("运行列表")}>
      <div className="run-dock-list-header" role="group" aria-label={tx("运行类型")}>
        {runLanguages.map((type) => (
          <button
            key={type}
            type="button"
            className="toolbar-icon-button"
            aria-label={runLabel(type)}
            title={runLabel(type)}
            aria-pressed={language === type}
            onClick={() => {
              if (type !== language) selectLanguage(type);
            }}
          >
            <ToolbarIcon name={type} />
          </button>
        ))}
        <button
          type="button"
          className="toolbar-icon-button run-stop-all"
          aria-label={tx("停止当前列表中的所有服务")}
          title={tx("停止当前列表中的所有服务")}
          disabled={stopping || groups.length === 0}
          onClick={async () => {
            setStopping(true);
            try {
              await Promise.all(groups.flatMap((group) => group.tasks.map(onStop)));
            } finally {
              setStopping(false);
            }
          }}
        >
          <ToolbarIcon name="stop" />
        </button>
      </div>
      {openTools && (
        <div className="service-launchers">
          <button type="button" onClick={() => openTools("services")} aria-haspopup="dialog">
            {tx("服务组")}
          </button>
          <button type="button" onClick={() => openTools("logs")} aria-haspopup="dialog">
            {tx("聚合日志")}
          </button>
        </div>
      )}
      <div className="run-dock-task-groups">
        {groups.length === 0 && <p>{tx("暂无运行项目")}</p>}
        {groups.map(({ path, label, tasks }) => (
          <section key={path} aria-label={label}>
            <h3 title={path}>{label}</h3>
            {tasks.map((task) => (
              <RunTaskRow
                key={task.spec.id}
                task={task}
                depth={0}
                active={activeTask === task.spec.id}
                onOpen={() => onOpen(task)}
                onRestart={() => onRestart(task)}
                onStop={() => onStop(task)}
              />
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}

export interface RunDockControls {
  projectActionsDisabled?: boolean;
  expanded: boolean;
  toggleExpanded: () => void;
  close: () => void;
}

export function useRunConfiguration(visible: boolean) {
  const id = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!visible) setOpen(false);
  }, [visible]);
  return { id, open: visible && open, visible, setOpen };
}

export function RunConfiguration({
  dock,
  configuration,
  title,
  directory,
  busy,
  className = "",
  children,
  runAction,
}: {
  dock?: RunDockControls;
  configuration: ReturnType<typeof useRunConfiguration>;
  title: string;
  directory: string;
  busy: boolean;
  className?: string;
  children: ReactNode;
  runAction?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { id, open, visible, setOpen } = configuration;
  const docked = !!dock;
  useEffect(() => {
    const modal = dialog.current;
    return () => {
      if (modal?.open) modal.close();
    };
  }, [docked]);
  useEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    if (open && !modal.open) {
      modal.showModal();
    } else if (!open && modal.open) {
      modal.close();
      if (visible) document.getElementById(`${id}-trigger`)?.focus();
    }
  }, [id, open, visible]);
  if (!dock)
    return (
      <details id={id} className={`java-run-configuration ${className}`} open>
        <summary>{tx("运行配置")}</summary>
        {children}
      </details>
    );
  const close = () => {
    if (!busy) setOpen(false);
  };
  return createPortal(
    <dialog
      id={id}
      ref={dialog}
      className="run-configuration-dialog"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <DialogHeader id={`${id}-title`} close={close} disabled={busy}>
        {title} · {tx("配置")}
      </DialogHeader>
      <div className={`run-configuration-body ${className}`}>
        <p className="run-configuration-path">{displayLocalPath(directory)}</p>
        {children}
      </div>
      {runAction && <footer className="run-configuration-footer">{runAction}</footer>}
    </dialog>,
    document.body,
  );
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
        id={`${id}-trigger`}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={configurationOpen}
        aria-controls={id}
        disabled={dock.projectActionsDisabled}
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
