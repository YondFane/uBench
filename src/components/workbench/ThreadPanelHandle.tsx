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
export function PanelHandle({ edge, reverse = false }: { edge: Edge; reverse?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ origin: number; size: number } | null>(null);
  const key = "ubench.ai.panel." + edge;
  const horizontal = edge === "bottom";
  const side = edge === "left" || reverse ? -1 : 1;
  const [min, initial, max] = range[edge];
  const [value, setValue] = useState(() => {
    try {
      return Math.min(max, Math.max(min, Number(localStorage.getItem(key)) || initial));
    } catch {
      return initial;
    }
  });
  const size = useRef(value);
  function resize(n: number) {
    size.current = Math.round(
      Math.max(min, Math.min(n, max, (horizontal ? innerHeight : innerWidth) * 0.55)),
    );
    ref.current?.parentElement?.style.setProperty("--tw-size", size.current + "px");
  }
  function save() {
    setValue(size.current);
    try {
      localStorage.setItem(key, String(size.current));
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
      aria-label={horizontal ? tx("调整终端高度") : tx("调整侧栏宽度")}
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
      onLostPointerCapture={() => {
        drag.current = null;
        save();
      }}
    />
  );
}
