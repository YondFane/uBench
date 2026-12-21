import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { tx } from "../lib/i18n";
import { beginPanelGuide, capturePanel, type PanelGuide } from "../lib/workbench/panel-check";

type Widths = [number, number, number];
type Boundary = 0 | 1;
const defaults: Widths = [22, 48, 30];
const minimums = [
  [144, 23],
  [192, 33],
  [168, 29],
];

export function GitHistoryLayout({
  branches,
  history,
  details,
}: {
  branches: ReactNode;
  history: ReactNode;
  details: ReactNode;
}) {
  const id = useId();
  const layout = useRef<HTMLDivElement>(null);
  const columns = useRef<(HTMLDivElement | null)[]>([]);
  const [widths, setWidths] = useState(defaults);
  const drag = useRef<{
    boundary: Boundary;
    pointer: number;
    x: number;
    widths: Widths;
    previous: Widths;
    handle: HTMLDivElement;
    guide: PanelGuide | null;
    width: number;
  } | null>(null);

  useEffect(() => () => drag.current?.guide?.close(), []);
  function measure(): Widths {
    return [0, 1, 2].map(
      (index) => columns.current[index]?.getBoundingClientRect().width ?? 0,
    ) as Widths;
  }
  function resize(
    boundary: Boundary,
    start: Widths,
    change: number,
    width = layout.current?.getBoundingClientRect().width ?? 0,
    guide?: PanelGuide | null,
  ) {
    if (!width) return;
    const minimum = (index: number) =>
      Math.min(minimums[index][0], (width * minimums[index][1]) / 100);
    const after = boundary + 1;
    const delta = Math.max(
      minimum(boundary) - start[boundary],
      Math.min(change, start[after] - minimum(after)),
    );
    if (guide) {
      guide.move(delta);
      return;
    }
    const next: Widths = [...start];
    next[boundary] += delta;
    next[after] -= delta;
    setWidths(next);
  }
  function divider(boundary: Boundary, label: string) {
    function finish(pointer: number, cancel: boolean, x = 0) {
      const start = drag.current;
      if (start?.boundary !== boundary || start.pointer !== pointer) return;
      start.guide?.close();
      start.handle.removeAttribute("data-dragging");
      layout.current?.removeAttribute("data-resizing");
      drag.current = null;
      if (!cancel) resize(boundary, start.widths, x - start.x);
      else if (!start.guide) setWidths(start.previous);
    }
    return (
      <div
        className="git-dock-divider"
        role="separator"
        tabIndex={0}
        aria-label={label}
        aria-orientation="vertical"
        aria-controls={`${id}-${boundary} ${id}-${boundary + 1}`}
        aria-valuenow={Math.round(
          (widths[boundary] * 100) / (widths[boundary] + widths[boundary + 1]),
        )}
        title={label}
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current) return;
          event.preventDefault();
          capturePanel(event.currentTarget, event.nativeEvent);
          drag.current = {
            boundary,
            pointer: event.pointerId,
            x: event.clientX,
            widths: measure(),
            previous: widths,
            handle: event.currentTarget,
            width: layout.current?.getBoundingClientRect().width ?? 0,
            guide: beginPanelGuide(event.currentTarget),
          };
          if (!drag.current.guide) {
            event.currentTarget.setAttribute("data-dragging", "");
            layout.current?.setAttribute("data-resizing", "");
          }
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (start?.boundary === boundary && start.pointer === event.pointerId)
            resize(boundary, start.widths, event.clientX - start.x, start.width, start.guide);
        }}
        onPointerUp={(event) => finish(event.pointerId, false, event.clientX)}
        onPointerCancel={(event) => finish(event.pointerId, true)}
        onLostPointerCapture={(event) => finish(event.pointerId, true)}
        onDoubleClick={() => setWidths(defaults)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && drag.current) {
            event.preventDefault();
            finish(drag.current.pointer, true);
            return;
          }
          const delta =
            event.key === "ArrowLeft"
              ? -24
              : event.key === "ArrowRight"
                ? 24
                : event.key === "Home"
                  ? -Infinity
                  : event.key === "End"
                    ? Infinity
                    : undefined;
          if (delta === undefined || drag.current) return;
          event.preventDefault();
          resize(boundary, measure(), delta);
        }}
      />
    );
  }
  function column(index: number, content: ReactNode) {
    return (
      <div
        id={`${id}-${index}`}
        className="git-dock-column"
        ref={(node) => {
          columns.current[index] = node;
        }}
      >
        {content}
      </div>
    );
  }

  return (
    <div
      ref={layout}
      className="git-history-dock-body"
      style={{
        gridTemplateColumns: widths
          .map(
            (width, index) =>
              `minmax(min(${minimums[index][0]}px, ${minimums[index][1]}%), ${width}fr)`,
          )
          .join(" 5px "),
      }}
    >
      {column(0, branches)}
      {divider(0, tx("调整分支与提交历史宽度"))}
      {column(1, history)}
      {divider(1, tx("调整提交历史与详情宽度"))}
      {column(2, details)}
    </div>
  );
}
