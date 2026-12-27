import { useState, useRef, useLayoutEffect, useEffect } from "react";
import { tx } from "../../lib/i18n";

export function useLayoutFlag(name: "fold" | "files" | "changes" | "explorerLeft") {
  const key = "ubench.ai.layout." + name;
  const [value, set] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, value ? "1" : "0");
    } catch {}
  }, [key, value]);
  return [value, set] as const;
}

type Edge = "bottom" | "right" | "left";
const range = { bottom: [140, 240, 720], left: [206, 252, 440], right: [220, 286, 520] };
type HandleProps = { edge: Edge; reverse?: boolean } | { edge: "preview"; paneWidth: number };
export function PanelHandle(props: HandleProps) {
  const { edge } = props;
  const preview = props.edge === "preview";
  const paneWidth = preview ? props.paneWidth : 0;
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ origin: number; size: number } | null>(null);
  const key = "ubench.ai.panel." + edge;
  const horizontal = edge === "bottom";
  const side = edge === "left" || (!preview && props.reverse) ? -1 : 1;
  const [min, initial, max] =
    edge === "preview" ? [400, Math.round(paneWidth / 2), paneWidth - 420] : range[edge];
  // A preview shares the conversation pane, whose width can change with splits and sidebars.
  // 文件预览与会话共用窗格，分屏和侧栏都会改变窗格的可用宽度。
  const [preferred, setPreferred] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      if (preview) return saved > 0 && saved < 1 ? saved : 0.5;
      return Math.min(max, Math.max(min, saved || initial));
    } catch {
      return preview ? 0.5 : initial;
    }
  });
  const value = preview
    ? Math.min(max, Math.max(min, Math.round(preferred * paneWidth)))
    : preferred;
  const size = useRef(value);
  function resize(n: number) {
    const limit = preview ? max : Math.min(max, (horizontal ? innerHeight : innerWidth) * 0.55);
    size.current = Math.round(Math.max(min, Math.min(n, limit)));
    ref.current?.parentElement?.style.setProperty("--tw-size", size.current + "px");
    if (preview)
      ref.current?.closest("main")?.style.setProperty("--tw-preview-width", size.current + "px");
  }
  function save() {
    const next = preview
      ? size.current === initial
        ? 0.5
        : size.current / paneWidth
      : size.current;
    setPreferred(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {}
  }
  useLayoutEffect(() => {
    resize(value);
  }, [value]);
  return (
    <div
      tabIndex={0}
      role="separator"
      ref={ref}
      className={"tw-grip tw-grip-" + edge}
      aria-label={
        preview ? tx("调整文件预览宽度") : horizontal ? tx("调整终端高度") : tx("调整侧栏宽度")
      }
      title={preview ? tx("拖动调整宽度，双击恢复等宽") : undefined}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-orientation={horizontal ? "horizontal" : "vertical"}
      onKeyDown={(e) => {
        const delta =
          e.key === (horizontal ? "ArrowUp" : "ArrowLeft")
            ? 1
            : e.key === (horizontal ? "ArrowDown" : "ArrowRight")
              ? -1
              : 0;
        if (!delta) return;
        e.preventDefault();
        resize(value + delta * side * 16);
        save();
      }}
      onDoubleClick={() => {
        resize(initial);
        save();
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const box = e.currentTarget.parentElement!.getBoundingClientRect();
        drag.current = {
          origin: horizontal ? e.clientY : e.clientX,
          size: horizontal ? box.height : box.width,
        };
      }}
      onPointerMove={(e) => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        resize(
          drag.current.size + (drag.current.origin - (horizontal ? e.clientY : e.clientX)) * side,
        );
      }}
      onPointerCancel={() => {
        drag.current = null;
        resize(value);
      }}
      onLostPointerCapture={() => {
        if (!drag.current) return;
        drag.current = null;
        save();
      }}
    />
  );
}
