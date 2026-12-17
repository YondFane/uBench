import { useLayoutEffect, useRef, type RefObject } from "react";
import { tx } from "../lib/i18n";
import type { LinkedDiffLayout } from "../lib/git-diff";

export function GitDiffRuler({
  layout,
  viewport,
  linked,
  active,
  jump,
}: {
  layout: LinkedDiffLayout;
  viewport: RefObject<HTMLDivElement | null>;
  linked: boolean;
  active: number;
  jump: (index: number) => void;
}) {
  const thumb = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const view = viewport.current;
    const pane = linked
      ? view?.querySelector<HTMLElement>('.git-linked-pane[data-side="after"]')
      : view;
    if (!pane) return;
    const update = () => {
      if (!thumb.current || !pane.scrollHeight) return;
      thumb.current.style.top = (100 * pane.scrollTop) / pane.scrollHeight + "%";
      thumb.current.style.height = (100 * pane.clientHeight) / pane.scrollHeight + "%";
    };
    update();
    pane.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(pane);
    const table = pane.querySelector("table");
    if (table) observer?.observe(table);
    return () => {
      pane.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [linked, viewport, layout]);
  const length = Math.max(1, layout.rows.before.length + layout.rows.after.length);
  return (
    <div className="git-diff-ruler" role="group" aria-label={tx("改动导航")}>
      <span ref={thumb} />
      {layout.blocks.map(({ before, after }, index) => {
        const kind =
          before[0] === before[1] ? "added" : after[0] === after[1] ? "removed" : "modified";
        const label =
          tx("改动 {p0} / {p1}", { p0: index + 1, p1: layout.blocks.length }) +
          " · " +
          (kind === "added" ? tx("已新增") : kind === "removed" ? tx("已删除") : tx("已修改"));
        return (
          <button
            type="button"
            key={index}
            data-kind={kind}
            title={label}
            aria-label={label}
            aria-current={active === index}
            tabIndex={active === index ? 0 : -1}
            style={{
              top: "min(calc(100% - 5px), " + (100 * (before[0] + after[0])) / length + "%)",
              height: (100 * (before[1] + after[1] - before[0] - after[0])) / length + "%",
            }}
            onClick={() => jump(index)}
            onKeyDown={(event) => {
              if (event.altKey || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "ArrowDown" ? index + 1 : index - 1;
              if (!layout.blocks[next]) return;
              event.currentTarget.parentElement
                ?.querySelectorAll("button")
                [next]?.focus({ preventScroll: true });
              jump(next);
            }}
          />
        );
      })}
    </div>
  );
}
