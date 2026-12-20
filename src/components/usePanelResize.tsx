import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  defaultInspectorRatio,
  inspectorLayout,
  inspectorDragLayout,
} from "../lib/inspector-layout";
import { sidebarLayout, workspaceBarSize, workspaceColumns } from "../lib/sidebar-layout";
import { tx } from "../lib/i18n";

const defaultSidebarWidth = 248;

export function usePanelResize({
  shellElement,
  toolbarElement,
  sidebarVisible,
  setSidebarVisible,
  gitOpen,
  inspectorVisible,
  showToolRail,
  onCollapseInspector,
}: {
  shellElement: RefObject<HTMLDivElement | null>;
  toolbarElement: RefObject<HTMLElement | null>;
  sidebarVisible: boolean;
  setSidebarVisible: (value: boolean) => void;
  gitOpen: boolean;
  inspectorVisible: boolean;
  showToolRail: boolean;
  onCollapseInspector: () => void;
}) {
  const [requestedSidebarWidth, setRequestedSidebarWidth] = useState(defaultSidebarWidth);
  const sidebarDrag = useRef<{
    pointerId: number;
    x: number;
    width: number;
    restoreWidth: number;
    wasVisible: boolean;
    nextWidth: number;
    expanded: boolean;
    collapse?: boolean;
  } | null>(null);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const [shellWidth, setShellWidth] = useState(window.innerWidth);
  const [inspectorRatio, setInspectorRatio] = useState(defaultInspectorRatio);
  const [resizingInspector, setResizingInspector] = useState(false);
  const inspectorDrag = useRef<{
    pointerId: number;
    x: number;
    width: number;
    ratio: number;
    collapse?: boolean;
  } | null>(null);
  const panelPreview = useRef<(() => void) | null>(null);
  const panelFrame = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    // Preserve the live preview when task activity causes an unrelated render.
    // 任务活动触发无关渲染时，保留拖动中的实时预览。
    panelPreview.current?.();
  });
  useEffect(
    () => () => {
      if (panelFrame.current !== undefined) window.cancelAnimationFrame(panelFrame.current);
    },
    [],
  );
  useLayoutEffect(() => {
    const shell = shellElement.current;
    const toolbar = toolbarElement.current;
    if (!shell || !toolbar) return;
    const updateToolbarHeight = () => {
      shell.style.setProperty(
        "--workspace-header-height",
        `${toolbar.getBoundingClientRect().height}px`,
      );
    };
    updateToolbarHeight();
    const observer = new ResizeObserver(() => {
      setShellWidth(shell.clientWidth);
      updateToolbarHeight();
    });
    observer.observe(shell);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);
  const sidebarSize = sidebarLayout(shellWidth, requestedSidebarWidth);
  const sidebarWidth = sidebarVisible ? sidebarSize.width : sidebarSize.minimum;
  const guide = useRef<HTMLDivElement>(null);
  const guideStart = useRef<number | null>(null);

  function beginPreview(handle: HTMLElement) {
    // A moving grid can invalidate every highlighted token in WebKit. Move a separate guide instead.
    // WebKit 调整网格时可能重新计算所有高亮标记，大型对比仅移动独立参考线。
    const root = shellElement.current;
    const large =
      root &&
      [...root.querySelectorAll<HTMLElement>(".git-diff-scroll[data-large]")].some(
        (view) => view.clientWidth > 0,
      );
    const line = guide.current;
    if (!large || !line) return;
    const rect = handle.getBoundingClientRect();
    guideStart.current = rect.left + rect.width / 2;
    line.style.top = rect.top + "px";
    line.style.height = rect.height + "px";
  }

  function applyPanelLayout(width: number, ratio: number) {
    const shell = shellElement.current;
    if (!shell) return;
    const inspector = inspectorLayout(shellWidth - width - workspaceBarSize, ratio, gitOpen);
    shell.style.gridTemplateColumns = workspaceColumns(
      width,
      inspectorVisible ? inspector.width : null,
      showToolRail,
    );
    shell
      .querySelector(".sidebar-resizer")
      ?.setAttribute("aria-valuenow", String(Math.round(width)));
    const separator = shell.querySelector(".inspector-resizer");
    separator?.setAttribute("aria-valuenow", String(Math.round(inspector.ratio * 100)));
    separator?.setAttribute(
      "aria-valuemin",
      String(Math.round((inspector.minimum / inspector.available) * 100)),
    );
    separator?.setAttribute(
      "aria-valuemax",
      String(Math.round((inspector.maximum / inspector.available) * 100)),
    );
  }
  function previewPanelLayout(
    width: number,
    ratio: number,
    panel: "sidebar" | "inspector",
    collapse: boolean,
  ) {
    // Move the dividers once per frame without rendering every session on each pointer event.
    // 每帧仅移动一次分隔条，避免每次指针事件都重新渲染所有会话。
    panelPreview.current = () => {
      if (guideStart.current !== null && guide.current) {
        const delta =
          panel === "sidebar"
            ? width - sidebarWidth
            : inspectorSize.width - inspectorSize.available * ratio;
        guide.current.style.transform = `translate3d(${guideStart.current + delta}px,0,0)`;
        guide.current.hidden = false;
      } else {
        applyPanelLayout(width, ratio);
      }
      shellElement.current?.toggleAttribute(`data-${panel}-snap`, collapse);
    };
    if (panelFrame.current !== undefined) return;
    panelFrame.current = window.requestAnimationFrame(() => {
      panelFrame.current = undefined;
      panelPreview.current?.();
    });
  }
  function clearPanelPreview() {
    if (panelFrame.current !== undefined) window.cancelAnimationFrame(panelFrame.current);
    panelFrame.current = undefined;
    panelPreview.current = null;
    if (guide.current) guide.current.hidden = true;
    // Restore React's committed values before handing layout ownership back to it.
    // 交回布局控制权前，先恢复 React 已提交的值。
    if (guideStart.current === null) applyPanelLayout(sidebarWidth, inspectorRatio);
    guideStart.current = null;
    shellElement.current?.removeAttribute("data-sidebar-snap");
    shellElement.current?.removeAttribute("data-inspector-snap");
  }
  function moveSidebarDivider(clientX: number) {
    const drag = sidebarDrag.current;
    if (!drag) return;
    const next = sidebarLayout(shellWidth, drag.width + clientX - drag.x);
    drag.collapse = next.hidden;
    drag.nextWidth = next.width;
    if (!next.hidden && !drag.expanded && guideStart.current === null) {
      drag.expanded = true;
      setSidebarVisible(true);
    }
    previewPanelLayout(next.width, inspectorRatio, "sidebar", next.hidden);
  }
  function cancelSidebarResize() {
    const drag = sidebarDrag.current;
    if (!drag) return;
    clearPanelPreview();
    setSidebarVisible(drag.wasVisible);
    sidebarDrag.current = null;
    setResizingSidebar(false);
  }
  function moveInspectorDivider(clientX: number) {
    const drag = inspectorDrag.current;
    if (!drag) return;
    const next = inspectorDragLayout(
      inspectorSize.available,
      drag.width - (clientX - drag.x),
      gitOpen,
    );
    drag.collapse = next.hidden;
    drag.ratio = next.ratio;
    previewPanelLayout(sidebarWidth, next.ratio, "inspector", next.hidden);
  }
  function cancelInspectorResize() {
    const drag = inspectorDrag.current;
    if (!drag) return;
    clearPanelPreview();
    inspectorDrag.current = null;
    setResizingInspector(false);
  }
  function resizeSidebar(width: number) {
    if (sidebarDrag.current) {
      clearPanelPreview();
      sidebarDrag.current = null;
      setResizingSidebar(false);
    }
    const next = sidebarLayout(shellWidth, width);
    if (next.hidden) {
      setSidebarVisible(false);
    } else {
      setRequestedSidebarWidth(next.width);
      setSidebarVisible(true);
    }
  }
  const sidebarResizeHandle = (
    <div
      className="sidebar-resizer"
      role="separator"
      tabIndex={0}
      aria-label={tx("调整左侧栏宽度")}
      aria-orientation="vertical"
      aria-valuemin={sidebarSize.minimum}
      aria-valuemax={Math.round(sidebarSize.maximum)}
      aria-valuenow={Math.round(sidebarWidth)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        if (sidebarDrag.current || inspectorDrag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        beginPreview(event.currentTarget);
        sidebarDrag.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          width: sidebarWidth,
          restoreWidth: sidebarSize.width,
          wasVisible: sidebarVisible,
          nextWidth: sidebarSize.width,
          expanded: sidebarVisible,
        };
        if (guideStart.current === null) setResizingSidebar(true);
      }}
      onPointerMove={(event) => {
        if (sidebarDrag.current?.pointerId !== event.pointerId) return;
        moveSidebarDivider(event.clientX);
      }}
      onPointerUp={(event) => {
        if (!sidebarDrag.current || sidebarDrag.current.pointerId !== event.pointerId) return;
        moveSidebarDivider(event.clientX);
        const drag = sidebarDrag.current;
        clearPanelPreview();
        if (drag.collapse) {
          setRequestedSidebarWidth(drag.restoreWidth);
          setSidebarVisible(false);
        } else {
          setRequestedSidebarWidth(drag.nextWidth);
          setSidebarVisible(true);
        }
        sidebarDrag.current = null;
        setResizingSidebar(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onLostPointerCapture={(event) => {
        if (sidebarDrag.current?.pointerId === event.pointerId) cancelSidebarResize();
      }}
      onPointerCancel={(event) => {
        if (sidebarDrag.current?.pointerId === event.pointerId) cancelSidebarResize();
      }}
      onDoubleClick={() => resizeSidebar(defaultSidebarWidth)}
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(event.key)) return;
        event.preventDefault();
        resizeSidebar(
          event.key === "Home"
            ? sidebarSize.collapseWidth
            : event.key === "End"
              ? sidebarSize.maximum
              : event.key === "Enter"
                ? defaultSidebarWidth
                : !sidebarVisible && event.key === "ArrowRight"
                  ? sidebarSize.collapseWidth + 24
                  : (sidebarDrag.current?.nextWidth ?? sidebarWidth) +
                    (event.key === "ArrowLeft" ? -24 : 24),
        );
      }}
    />
  );
  const inspectorSize = inspectorLayout(
    shellWidth - sidebarWidth - workspaceBarSize,
    inspectorRatio,
    gitOpen,
  );
  const resizeHandle = (
    <div
      className="inspector-resizer"
      role="separator"
      aria-label={tx("调整工具面板宽度")}
      aria-orientation="vertical"
      tabIndex={0}
      aria-valuemin={Math.round((inspectorSize.minimum / inspectorSize.available) * 100)}
      aria-valuemax={Math.round((inspectorSize.maximum / inspectorSize.available) * 100)}
      aria-valuenow={Math.round(inspectorSize.ratio * 100)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        if (sidebarDrag.current || inspectorDrag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        beginPreview(event.currentTarget);
        inspectorDrag.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          width: inspectorSize.width,
          ratio: inspectorSize.ratio,
        };
        if (guideStart.current === null) setResizingInspector(true);
      }}
      onPointerMove={(event) => {
        if (inspectorDrag.current?.pointerId !== event.pointerId) return;
        moveInspectorDivider(event.clientX);
      }}
      onPointerUp={(event) => {
        if (!inspectorDrag.current || inspectorDrag.current.pointerId !== event.pointerId) return;
        moveInspectorDivider(event.clientX);
        const drag = inspectorDrag.current;
        clearPanelPreview();
        if (drag.collapse) {
          setInspectorRatio(drag.width / inspectorSize.available);
          onCollapseInspector();
        } else setInspectorRatio(drag.ratio);
        inspectorDrag.current = null;
        setResizingInspector(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onLostPointerCapture={(event) => {
        if (inspectorDrag.current?.pointerId === event.pointerId) cancelInspectorResize();
      }}
      onDoubleClick={() => {
        cancelInspectorResize();
        setInspectorRatio(defaultInspectorRatio);
      }}
      onPointerCancel={(event) => {
        if (inspectorDrag.current?.pointerId === event.pointerId) cancelInspectorResize();
      }}
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(event.key)) return;
        event.preventDefault();
        const currentSize = inspectorDrag.current
          ? inspectorLayout(inspectorSize.available, inspectorDrag.current.ratio, gitOpen)
          : inspectorSize;
        cancelInspectorResize();
        const width =
          event.key === "Home"
            ? inspectorSize.minimum
            : event.key === "End"
              ? inspectorSize.maximum
              : event.key === "Enter"
                ? inspectorSize.available * defaultInspectorRatio
                : currentSize.width + (event.key === "ArrowLeft" ? 16 : -16);
        setInspectorRatio(
          inspectorLayout(inspectorSize.available, width / inspectorSize.available, gitOpen).ratio,
        );
      }}
    />
  );

  return {
    sidebarWidth,
    inspectorWidth: inspectorSize.width,
    sidebarHeaderWidth: sidebarLayout(shellWidth, defaultSidebarWidth).width - workspaceBarSize,
    resizingSidebar,
    resizingInspector,
    sidebarResizeHandle,
    resizeHandle,
    resizeGuide: <div className="panel-resize-guide" aria-hidden="true" ref={guide} hidden />,
  };
}
