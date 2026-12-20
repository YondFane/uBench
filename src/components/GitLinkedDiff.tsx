import { useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { ReactNode, Ref } from "react";
import {
  linkedScrollOffset,
  type DiffAnchor,
  type DiffLine,
  type DiffSide,
  type LinkedDiffLayout,
} from "../lib/git-diff";
import { tx } from "../lib/i18n";

export type GitLinkedDiffHandle = { jump: (index: number, alignment?: "center") => void };

const sides = ["before", "after"] as const;
const navigationInset = 8;

export function GitLinkedDiff({
  ref,
  layout,
  wrap,
  renderLine,
  onActiveBlock,
}: {
  ref?: Ref<GitLinkedDiffHandle>;
  layout: LinkedDiffLayout;
  wrap: boolean;
  renderLine: (line: DiffLine, side: DiffSide, index: number) => ReactNode;
  onActiveBlock?: (index: number) => void;
}) {
  const paneLabels = { before: tx("修改前"), after: tx("修改后") };
  const beforeRef = useRef<HTMLDivElement>(null);
  const afterRef = useRef<HTMLDivElement>(null);
  const bandsRef = useRef<SVGSVGElement>(null);
  const jump = useRef<GitLinkedDiffHandle["jump"]>(null);
  const remeasure = useRef<() => void>(null);
  const activeBlock = useRef(0);
  useImperativeHandle(
    ref,
    () => ({ jump: (index, alignment) => jump.current?.(index, alignment) }),
    [],
  );

  useLayoutEffect(() => {
    const before = beforeRef.current;
    const after = afterRef.current;
    const bands = bandsRef.current;
    const beforeTable = before?.querySelector("table");
    const afterTable = after?.querySelector("table");
    if (!before || !after || !bands || !beforeTable || !afterTable) return;

    const panes = { before, after };
    const tables = { before: beforeTable, after: afterTable };
    const gutter = bands;
    const pendingScroll: Partial<Record<DiffSide, number>> = {};
    const paths = [...bands.querySelectorAll("path")];
    let anchors: DiffAnchor[] = [];
    let bounds: LinkedDiffLayout["blocks"] = [];
    let source: DiffSide = "before";
    let sourceTop = 0;
    let visible = new Set<number>();
    let width = 0;
    let height = 0;
    let frame = 0;
    let needsMeasurement = true;
    let previousOffsets: Record<DiffSide, number[]> | undefined;
    let previousTables: { left: DOMRect; right: DOMRect; wrapped: boolean } | undefined;

    function setScroll(side: DiffSide, top: number) {
      const pane = panes[side];
      const previous = pane.scrollTop;
      pane.scrollTop = Math.max(0, top);
      if (pane.scrollTop !== previous) pendingScroll[side] = pane.scrollTop;
    }

    function setActive(index: number) {
      activeBlock.current = index;
      onActiveBlock?.(index);
    }

    function draw() {
      const leftScroll = panes.before.scrollTop;
      const rightScroll = panes.after.scrollTop;
      const center = width / 2;
      const nextVisible = new Set<number>();
      for (let index = 0; index < bounds.length; index++) {
        const block = bounds[index];
        const [leftTop, leftEnd] = block.before;
        const [rightTop, rightEnd] = block.after;
        const topLeft = leftTop - leftScroll;
        const topRight = rightTop - rightScroll;
        if (topLeft > height && topRight > height) break;
        const endLeft = leftEnd - leftScroll;
        const endRight = rightEnd - rightScroll;
        if (endLeft < 0 && endRight < 0) continue;

        nextVisible.add(index);
        const path = paths[index];
        path.setAttribute(
          "d",
          `M0 ${topLeft} C${center} ${topLeft} ${center} ${topRight} ${width} ${topRight}
           L${width} ${endRight} C${center} ${endRight} ${center} ${endLeft} 0 ${endLeft} Z`,
        );
        path.toggleAttribute("data-active", index === activeBlock.current);
      }
      for (const index of visible) if (!nextVisible.has(index)) paths[index].removeAttribute("d");
      visible = nextVisible;
    }

    function measure() {
      const leftRect = tables.before.getBoundingClientRect();
      const rightRect = tables.after.getBoundingClientRect();
      const previousHeight = height;
      ({ width, height } = gutter.getBoundingClientRect());
      if (previousTables && (!leftRect.width || !rightRect.width)) return;
      // Only wrapping can shift rows when a column changes width without changing table height.
      // 列宽变化而表格高度不变时，只有自动换行可能改变各行的位置。
      const wrapped = !!panes.before.closest("[data-wrap]");
      if (
        previousTables &&
        previousTables.wrapped === wrapped &&
        previousTables.left.height === leftRect.height &&
        previousTables.right.height === rightRect.height &&
        (!wrapped ||
          (previousTables.left.width === leftRect.width &&
            previousTables.right.width === rightRect.width))
      )
        return;
      previousTables = { left: leftRect, right: rightRect, wrapped };
      function rowOffsets(table: HTMLTableElement, rect: DOMRect) {
        const offsets: number[] = [];
        for (const row of table.querySelectorAll("tr")) {
          offsets.push(row.getBoundingClientRect().top - rect.top);
        }
        offsets.push(rect.height);
        return offsets;
      }
      const left = rowOffsets(tables.before, leftRect);
      const right = rowOffsets(tables.after, rightRect);
      const nextAnchors = layout.anchors.map(({ before, after }) => ({
        before: left[before],
        after: right[after],
      }));
      bounds = layout.blocks.map(({ before, after }) => ({
        before: [left[before[0]], left[before[1]]],
        after: [right[after[0]], right[after[1]]],
      }));
      const offsets = { before: left, after: right };
      if (previousOffsets) {
        // Check the previous viewport before the toolbar and final rows wrap to a different height.
        // 工具栏和屏尾代码换行后高度会变化，按之前的视口判断是否已滚到底部。
        const previous = previousOffsets[source];
        const next = offsets[source];
        const follower = source === "before" ? "after" : "before";
        if (sourceTop > 0 && sourceTop + previousHeight >= previous[previous.length - 1] - 1) {
          for (const side of sides) setScroll(side, offsets[side][offsets[side].length - 1]);
        } else {
          // Anchor the source row even within a long block without context lines.
          // 即使长改动块中没有上下文行，也按来源行保持滚动位置。
          let row = 0;
          let end = previous.length - 1;
          while (row + 1 < end) {
            const mid = (row + end) >>> 1;
            if (previous[mid] <= sourceTop) row = mid;
            else end = mid;
          }
          if (previous[end] > previous[row]) {
            const fraction = (sourceTop - previous[row]) / (previous[end] - previous[row]);
            setScroll(source, next[row] + fraction * (next[end] - next[row]));
          }
          setScroll(follower, linkedScrollOffset(nextAnchors, source, panes[source].scrollTop));
        }
        sourceTop = panes[source].scrollTop;
      }
      previousOffsets = offsets;
      anchors = nextAnchors;
    }

    function update() {
      frame = 0;
      if (needsMeasurement) {
        needsMeasurement = false;
        measure();
      }
      draw();
    }

    function scheduleUpdate() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }

    function scheduleMeasurement() {
      needsMeasurement = true;
      scheduleUpdate();
    }

    function sync(side: DiffSide) {
      const top = panes[side].scrollTop;
      const expected = pendingScroll[side];
      delete pendingScroll[side];
      // Ignore the follower's scroll event so it cannot move the source pane.
      // 忽略跟随列的滚动事件，避免反向移动源代码列。
      if (expected !== undefined && Math.abs(top - expected) < 0.5) return;
      source = side;
      sourceTop = top;
      setScroll(side === "before" ? "after" : "before", linkedScrollOffset(anchors, side, top));
      let index = 0;
      while (index + 1 < bounds.length && bounds[index + 1][side][0] <= top + navigationInset) {
        index++;
      }
      if (index !== activeBlock.current) setActive(index);
      scheduleUpdate();
    }

    jump.current = (index, alignment) => {
      if (alignment === "center") {
        // A just-revealed comparison may still have measurements from its hidden layout.
        // 刚显示的对比视图可能仍保留隐藏时的测量结果。
        measure();
        needsMeasurement = false;
      }
      if (!bounds[index]) return;
      for (const side of sides) {
        const offset = alignment === "center" ? panes[side].clientHeight / 2 : navigationInset;
        setScroll(side, bounds[index][side][0] - offset);
      }
      sourceTop = panes[source].scrollTop;
      setActive(index);
      scheduleUpdate();
    };
    const onBefore = () => sync("before");
    const onAfter = () => sync("after");
    before.addEventListener("scroll", onBefore, { passive: true });
    after.addEventListener("scroll", onAfter, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(scheduleMeasurement);
    for (const element of [before, after, beforeTable, afterTable, bands])
      observer?.observe(element);

    sourceTop = panes[source].scrollTop;
    remeasure.current = scheduleMeasurement;
    setActive(Math.min(activeBlock.current, Math.max(0, layout.blocks.length - 1)));
    update();
    return () => {
      jump.current = null;
      remeasure.current = null;
      observer?.disconnect();
      before.removeEventListener("scroll", onBefore);
      after.removeEventListener("scroll", onAfter);
      window.cancelAnimationFrame(frame);
      for (const path of paths) path.removeAttribute("d");
    };
  }, [layout, onActiveBlock]);

  useLayoutEffect(() => {
    remeasure.current?.();
  }, [wrap]);

  return (
    <>
      {sides.map((side) => (
        <div key={side} className="git-linked-heading" data-side={side}>
          {paneLabels[side]}
        </div>
      ))}
      {sides.map((side) => (
        <div
          key={side}
          className="git-linked-pane"
          data-side={side}
          tabIndex={0}
          role="region"
          onCopy={(event) => {
            // WebKit may drop the last selected row when copying across deferred lines.
            // WebKit 跨延迟排版的行复制时可能漏掉选区末行。
            const pane = event.currentTarget;
            if (!wrap || !pane.closest("[data-large]")) return;
            const selection = window.getSelection();
            if (
              !selection ||
              selection.isCollapsed ||
              !pane.contains(selection.anchorNode) ||
              !pane.contains(selection.focusNode)
            )
              return;
            const text = selection.toString();
            if (!text.includes("\n")) return;
            event.clipboardData.setData("text/plain", text);
            event.preventDefault();
          }}
          aria-label={paneLabels[side]}
          ref={side === "before" ? beforeRef : afterRef}
        >
          <table className="git-diff-table">
            <tbody>{layout.rows[side].map((line, index) => renderLine(line, side, index))}</tbody>
          </table>
        </div>
      ))}
      <svg ref={bandsRef} className="git-linked-bands" aria-hidden="true">
        {layout.blocks.map(({ before, after }, index) => (
          <path
            key={index}
            data-kind={
              before[0] === before[1] ? "added" : after[0] === after[1] ? "removed" : "modified"
            }
          />
        ))}
      </svg>
    </>
  );
}
