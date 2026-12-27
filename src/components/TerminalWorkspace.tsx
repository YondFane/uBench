import { useUiLanguage } from "../lib/useUiLanguage";
import { tx } from "../lib/i18n";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type {
  ComponentProps,
  CSSProperties,
  RefObject,
  PointerEvent as ReactPointerEvent,
} from "react";
import { TerminalView, type SessionControls } from "./TerminalView";
import {
  clampRatio,
  fullFrame,
  paneLayout,
  resizeSplit,
  splitGroup,
  selectedRoster,
  sessionEntries,
  selectSession,
  moveSessionPane,
} from "../lib/workspace";
import type { Divider, PaneFrame, Workspace } from "../lib/workspace";
import type { TerminalStatus } from "../lib/ssh";
import type { AgentActivityEvent } from "../lib/terminal-frame";

const frameStyle = (frame: PaneFrame): CSSProperties => ({
  left: `${frame.x * 100}%`,
  top: `${frame.y * 100}%`,
  width: `${frame.width * 100}%`,
  height: `${frame.height * 100}%`,
});

type WorkspaceProps = {
  contentVisible?: boolean;
  controls?: SessionControls;
  sshLaunches?: ReadonlySet<string>;
  onSshRestart?: (id: string) => void;
  onTerminalStatus?: (id: string, status: TerminalStatus | null) => void;
  agentStates: Record<string, string>;
  onAgentState: (id: string, state: string, initial: boolean, eventDriven?: boolean) => void;
  onAgentEvent?: (id: string, event: AgentActivityEvent) => void;
  onDetectedAgent: (id: string, agent: string | null) => void;
  onSessionViewed: (id: string) => void;
  workspace: Workspace;
  zoomed: boolean;
  focusRequest: number;
  closeRequest: { id: string; sequence: number } | null;
  update: (change: (value: Workspace) => Workspace) => void;
  onClosed: (id: string, replacement?: string) => void;
};

type PaneActions = Pick<
  WorkspaceProps,
  | "workspace"
  | "update"
  | "onSshRestart"
  | "onTerminalStatus"
  | "onDetectedAgent"
  | "onSessionViewed"
  | "onAgentState"
  | "onAgentEvent"
  | "onClosed"
> & {
  startDrag: (id: string, event: ReactPointerEvent<HTMLElement>) => void;
};
type SessionPaneProps = Omit<
  ComponentProps<typeof TerminalView>,
  | "onSshRestart"
  | "onStatus"
  | "onPaneDragStart"
  | "onDetectedAgent"
  | "onFocus"
  | "onAgentState"
  | "onAgentEvent"
  | "onClosed"
> & {
  actions: RefObject<PaneActions>;
};
const SessionPane = memo(function SessionPane({ actions, ...props }: SessionPaneProps) {
  const id = props.session.id;
  return (
    <TerminalView
      {...props}
      onSshRestart={() => actions.current.onSshRestart?.(id)}
      onStatus={(status) => actions.current.onTerminalStatus?.(id, status)}
      onPaneDragStart={(event) => actions.current.startDrag(id, event)}
      onDetectedAgent={(agent) => actions.current.onDetectedAgent(id, agent)}
      onFocus={() => {
        if (actions.current.workspace.selectedSession !== id)
          actions.current.update((previous) => selectSession(previous, id));
        actions.current.onSessionViewed(id);
      }}
      onAgentState={(state, initial, eventDriven) =>
        actions.current.onAgentState(id, state, initial, eventDriven)
      }
      onAgentEvent={(event) => actions.current.onAgentEvent?.(id, event)}
      onClosed={(replacement) => actions.current.onClosed(id, replacement)}
    />
  );
});

export function TerminalWorkspace({
  contentVisible = true,
  controls,
  workspace,
  sshLaunches,
  onSshRestart,
  onTerminalStatus,
  zoomed,
  focusRequest,
  closeRequest,
  update,
  onClosed,
  onAgentState,
  onAgentEvent,
  onDetectedAgent,
  onSessionViewed,
  agentStates,
}: WorkspaceProps) {
  useUiLanguage();

  const container = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ project: string; branch: string; ratio: number } | null>(null);
  const [drop, setDrop] = useState<{
    id: string;
    edge: "left" | "right" | "top" | "bottom";
  } | null>(null);
  const moving = useRef<{
    id: string;
    pointerId: number;
    x: number;
    y: number;
    sidebar?: HTMLButtonElement;
  } | null>(null);
  const suppressClick = useRef<HTMLButtonElement | null>(null);
  const selected = useMemo(
    () => selectedRoster(workspace),
    [
      workspace.projects,
      workspace.groups,
      workspace.selectedWorkspace,
      workspace.selectedProject,
      workspace.selectedSession,
    ],
  );
  // Selection and activity changes keep the same session sources; invalidate on immutable edits.
  // 选择和任务状态变化时会话来源不变，仅在不可变数据更新时重新生成列表。
  const entries = useMemo(() => sessionEntries(workspace), [workspace.projects, workspace.groups]);
  const effective = drag
    ? resizeSplit(workspace, drag.project, drag.branch, drag.ratio)
    : workspace;
  const project = drag ? selectedRoster(effective) : selected;
  const root =
    project && workspace.selectedSession
      ? splitGroup(project, workspace.selectedSession)
      : undefined;
  const singleSession = root && !zoomed ? null : workspace.selectedSession;
  const layout = useMemo(
    () =>
      root && !zoomed
        ? paneLayout(root)
        : {
            panes: singleSession ? { [singleSession]: fullFrame } : {},
            dividers: [],
          },
    [root, zoomed, singleSession],
  );

  function pointerRatio(event: React.PointerEvent, divider: Divider) {
    const bounds = container.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return divider.node.ratio;
    return clampRatio(
      divider.node.axis === "horizontal"
        ? ((event.clientX - bounds.left) / bounds.width - divider.frame.x) / divider.frame.width
        : ((event.clientY - bounds.top) / bounds.height - divider.frame.y) / divider.frame.height,
    );
  }

  function pointerTarget(x: number, y: number) {
    for (const pane of container.current?.querySelectorAll<HTMLElement>(".session-panel.visible") ??
      []) {
      const box = pane.getBoundingClientRect();
      const id = pane.dataset.sessionId;
      if (
        !id ||
        x < box.left ||
        x > box.right ||
        y < box.top ||
        y > box.bottom ||
        id === moving.current?.id
      )
        continue;
      const horizontal = (x - box.left) / box.width,
        vertical = (y - box.top) / box.height;
      const edge =
        Math.min(horizontal, 1 - horizontal) < Math.min(vertical, 1 - vertical)
          ? horizontal < 0.5
            ? "left"
            : "right"
          : vertical < 0.5
            ? "top"
            : "bottom";
      return { id, edge } as const;
    }
    return null;
  }

  const pointerActions = useRef({ pointerTarget, update });
  pointerActions.current = { pointerTarget, update };
  useEffect(() => {
    function startSidebarDrag(event: PointerEvent) {
      suppressClick.current = null;
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.pointerType !== "mouse" ||
        moving.current
      )
        return;
      const sidebar = (event.target as Element | null)?.closest<HTMLButtonElement>(
        "button[data-pane-drag-session]:not(:disabled)",
      );
      if (!sidebar) return;
      moving.current = {
        id: sidebar.dataset.paneDragSession!,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        sidebar,
      };
      sidebar.setPointerCapture(event.pointerId);
    }
    function dragTarget(event: PointerEvent) {
      const source = moving.current;
      if (!source || source.pointerId !== event.pointerId) return;
      const dragged = Math.hypot(event.clientX - source.x, event.clientY - source.y) >= 6;
      return {
        source,
        dragged,
        target: dragged ? pointerActions.current.pointerTarget(event.clientX, event.clientY) : null,
      };
    }
    function move(event: PointerEvent) {
      const drag = dragTarget(event);
      if (drag) setDrop(drag.target);
    }
    function cancel(event: PointerEvent) {
      if (moving.current?.pointerId !== event.pointerId) return;
      moving.current = null;
      setDrop(null);
    }
    function finish(event: PointerEvent) {
      const drag = dragTarget(event);
      if (!drag) return;
      const { source, target, dragged } = drag;
      cancel(event);
      if (dragged && source.sidebar) suppressClick.current = source.sidebar;
      if (target)
        pointerActions.current.update((previous) =>
          moveSessionPane(previous, source.id, target.id, target.edge),
        );
    }
    function preventDragClick(event: MouseEvent) {
      if (event.detail && suppressClick.current?.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
      }
      suppressClick.current = null;
    }
    window.addEventListener("pointerdown", startSidebarDrag);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("lostpointercapture", cancel);
    window.addEventListener("click", preventDragClick, true);
    return () => {
      window.removeEventListener("pointerdown", startSidebarDrag);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("lostpointercapture", cancel);
      window.removeEventListener("click", preventDragClick, true);
    };
  }, []);

  const paneActions = useRef<PaneActions>(null!);
  // Read current actions from stable refs; memoized panes must never retain stale callbacks.
  // 通过稳定引用读取最新操作，避免已记忆的窗格使用过期回调。
  paneActions.current = {
    workspace,
    update,
    onSshRestart,
    onTerminalStatus,
    onDetectedAgent,
    onSessionViewed,
    onAgentState,
    onAgentEvent,
    onClosed,
    startDrag(id, event) {
      if (event.button !== 0 || moving.current) return;
      event.preventDefault();
      moving.current = { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      container.current?.setPointerCapture(event.pointerId);
    },
  };

  return (
    <div ref={container} className="terminal-workspace">
      {/* Keep session IDs stable so switching and regrouping preserve the PTY and terminal buffer.
          保持会话 ID 稳定，让切换和重新分组保留 PTY 与终端缓冲区。 */}
      {entries.map(({ session, directory }) => (
        <SessionPane
          key={session.id}
          actions={paneActions}
          controls={controls}
          directory={directory}
          session={session}
          allowSshCreate={sshLaunches?.has(session.id)}
          agentState={agentStates[session.id]}
          closeRequest={closeRequest?.id === session.id ? closeRequest.sequence : 0}
          active={contentVisible && session.id === workspace.selectedSession}
          focusRequest={
            session.id === workspace.selectedSession
              ? `${focusRequest}/${root?.kind === "split" ? root.id : "single"}/${zoomed}`
              : ""
          }
          visible={contentVisible && !!layout.panes[session.id]}
          frame={layout.panes[session.id]}
          dropEdge={drop?.id === session.id ? drop.edge : undefined}
        />
      ))}
      {layout.dividers.map((divider) => {
        const { node, frame } = divider;
        const horizontal = node.axis === "horizontal";
        const position = horizontal
          ? { ...frame, x: frame.x + frame.width * node.ratio, width: 0 }
          : { ...frame, y: frame.y + frame.height * node.ratio, height: 0 };
        const save = (ratio: number) => {
          if (selected) update((previous) => resizeSplit(previous, selected.id, node.id, ratio));
        };
        return (
          <div
            key={node.id}
            role="separator"
            tabIndex={0}
            aria-label={horizontal ? tx("调整左右窗格") : tx("调整上下窗格")}
            aria-orientation={horizontal ? "vertical" : "horizontal"}
            aria-valuemin={15}
            aria-valuemax={85}
            aria-valuenow={Math.round(node.ratio * 100)}
            className={`pane-divider ${horizontal ? "horizontal" : "vertical"}`}
            style={frameStyle(position)}
            onPointerDown={(event) => {
              if (event.button !== 0 || !selected) return;
              event.preventDefault();
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ project: selected.id, branch: node.id, ratio: node.ratio });
            }}
            onPointerMove={(event) => {
              if (drag?.branch === node.id)
                setDrag({ ...drag, ratio: pointerRatio(event, divider) });
            }}
            onPointerUp={(event) => {
              if (drag?.branch !== node.id) return;
              save(pointerRatio(event, divider));
              setDrag(null);
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={() => setDrag(null)}
            onLostPointerCapture={() => setDrag(null)}
            onDoubleClick={() => save(0.5)}
            onKeyDown={(event) => {
              const backward = horizontal ? "ArrowLeft" : "ArrowUp",
                forward = horizontal ? "ArrowRight" : "ArrowDown";
              if (![backward, forward, "Home", "End", "Enter"].includes(event.key)) return;
              event.preventDefault();
              save(
                event.key === "Home"
                  ? 0.15
                  : event.key === "End"
                    ? 0.85
                    : event.key === "Enter"
                      ? 0.5
                      : node.ratio + (event.key === backward ? -0.05 : 0.05),
              );
            }}
          />
        );
      })}
    </div>
  );
}
