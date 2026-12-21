import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  defaultInspectorRatio,
  inspectorLayout,
  inspectorDragLayout,
} from "../lib/inspector-layout";
import { sidebarLayout, workspaceBarSize, workspaceColumns } from "../lib/sidebar-layout";
import { tx } from "../lib/i18n";
import { beginPanelGuide, capturePanel, type PanelGuide } from "../lib/workbench/panel-check";

const defaultSidebarWidth = 248;

export function usePanelResize({
  shellElement,
  toolbarElement,
  sidebarVisible,
  setSidebarVisible,
  gitOpen,
  defaultRatio = defaultInspectorRatio,
  inspectorVisible,
  showToolRail,
  onCollapseInspector,
}: {
  shellElement: RefObject<HTMLDivElement | null>;
  toolbarElement: RefObject<HTMLElement | null>;
  sidebarVisible: boolean;
  setSidebarVisible: (value: boolean) => void;
  gitOpen: boolean;
  defaultRatio?: number;
  inspectorVisible: boolean;
  showToolRail: boolean;
  onCollapseInspector: () => void;
}) {
  // Width changes only affect the grid and separator attributes. Keep visibility in React.
  // 仅宽度变化时只更新网格与分隔条属性，面板的显示和隐藏仍由 React 管理。
  const requestedSidebarWidth = useRef(defaultSidebarWidth);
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
  const inspectorRatio = useRef(defaultRatio);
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
  function dimensions() {
    const sidebarSize = sidebarLayout(shellWidth, requestedSidebarWidth.current);
    const sidebarWidth = sidebarVisible ? sidebarSize.width : sidebarSize.minimum;
    const inspectorSize = inspectorLayout(
      shellWidth - sidebarWidth - workspaceBarSize,
      inspectorRatio.current,
      gitOpen,
    );
    return { sidebarSize, sidebarWidth, inspectorSize };
  }
  const { sidebarSize, sidebarWidth, inspectorSize } = dimensions();
  function setRequestedSidebarWidth(width: number) {
    requestedSidebarWidth.current = width;
    applyPanelLayout(dimensions().sidebarWidth, inspectorRatio.current);
  }
  function setInspectorRatio(ratio: number) {
    inspectorRatio.current = ratio;
    applyPanelLayout(dimensions().sidebarWidth, ratio);
  }
  const sidebarHandle = useRef<HTMLDivElement>(null);
  const inspectorHandle = useRef<HTMLDivElement>(null);
  const guide = useRef<PanelGuide | null>(null);

  function applyPanelLayout(width: number, ratio: number) {
    const shell = shellElement.current;
    if (!shell) return;
    const inspector = inspectorLayout(shellWidth - width - workspaceBarSize, ratio, gitOpen);
    shell.style.gridTemplateColumns = workspaceColumns(
      width,
      inspectorVisible ? inspector.width : null,
      showToolRail,
    );
    sidebarHandle.current?.setAttribute("aria-valuenow", String(Math.round(width)));
    const separator = inspectorHandle.current;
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
    // Let the compositor move the guide immediately. Batch changes to the actual grid once per frame.
    // 让合成器立即移动参考线，实际网格的尺寸变化则每帧只更新一次。
    panelPreview.current = () => {
      if (guide.current) {
        const { sidebarWidth, inspectorSize } = dimensions();
        const delta =
          panel === "sidebar"
            ? width - sidebarWidth
            : inspectorSize.width - inspectorSize.available * ratio;
        guide.current.move(delta);
      } else {
        applyPanelLayout(width, ratio);
      }
      shellElement.current?.toggleAttribute(`data-${panel}-snap`, collapse);
    };
    if (guide.current) {
      panelPreview.current();
      return;
    }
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
    guide.current?.close();
    if (guide.current === null) applyPanelLayout(dimensions().sidebarWidth, inspectorRatio.current);
    guide.current = null;
    shellElement.current?.removeAttribute("data-sidebar-snap");
    shellElement.current?.removeAttribute("data-inspector-snap");
  }
  function moveSidebarDivider(clientX: number) {
    const drag = sidebarDrag.current;
    if (!drag) return;
    const next = sidebarLayout(shellWidth, drag.width + clientX - drag.x);
    drag.collapse = next.hidden;
    drag.nextWidth = next.width;
    if (!next.hidden && !drag.expanded && guide.current === null) {
      drag.expanded = true;
      setSidebarVisible(true);
    }
    previewPanelLayout(next.width, inspectorRatio.current, "sidebar", next.hidden);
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
    const { sidebarWidth, inspectorSize } = dimensions();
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
      ref={sidebarHandle}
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
        capturePanel(event.currentTarget, event.nativeEvent);
        guide.current = beginPanelGuide(event.currentTarget);
        const { sidebarWidth, sidebarSize } = dimensions();
        sidebarDrag.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          width: sidebarWidth,
          restoreWidth: sidebarSize.width,
          wasVisible: sidebarVisible,
          nextWidth: sidebarSize.width,
          expanded: sidebarVisible,
        };
        if (guide.current === null) setResizingSidebar(true);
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
                  : (sidebarDrag.current?.nextWidth ?? dimensions().sidebarWidth) +
                    (event.key === "ArrowLeft" ? -24 : 24),
        );
      }}
    />
  );
  const resizeHandle = (
    <div
      ref={inspectorHandle}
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
        capturePanel(event.currentTarget, event.nativeEvent);
        guide.current = beginPanelGuide(event.currentTarget);
        const { inspectorSize } = dimensions();
        inspectorDrag.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          width: inspectorSize.width,
          ratio: inspectorSize.ratio,
        };
        if (guide.current === null) setResizingInspector(true);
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
          setInspectorRatio(drag.width / dimensions().inspectorSize.available);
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
        setInspectorRatio(defaultRatio);
      }}
      onPointerCancel={(event) => {
        if (inspectorDrag.current?.pointerId === event.pointerId) cancelInspectorResize();
      }}
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(event.key)) return;
        event.preventDefault();
        const { inspectorSize } = dimensions();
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
                ? inspectorSize.available * defaultRatio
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
    resizeGuide: <div className="panel-resize-guide" aria-hidden="true" />,
  };
}
