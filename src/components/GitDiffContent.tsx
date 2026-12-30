import {
  memo,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, Ref, RefObject } from "react";
import type { Language, LanguageDescription } from "@codemirror/language";
import { tx } from "../lib/i18n";
import { capturePanel } from "../lib/workbench/panel-check";
import { useUiLanguage } from "../lib/useUiLanguage";
import { fileCodeHighlightStyle, fileHighlightLimit, fileSyntaxSupport } from "../lib/file-code";
import {
  highlightDiffLines,
  diffHighlightSides,
  stageKey,
  linkedDiffLayout,
  foldDiff,
  isDiffCodeLine,
  sideBySideDiff,
  type DiffCodeLine,
  type DiffLine,
  type DiffToken,
  type LinkedDiffLayout,
} from "../lib/git-diff";
import { diffDisplayTokens, inlineDiffRanges, type DiffInlineRange } from "../lib/git-diff-inline";
import { GitDiffRuler } from "./GitDiffRuler";
import { DiffDecoration, GitLinkedDiff, diffRows, type GitLinkedDiffHandle } from "./GitLinkedDiff";

export type GitDiffContentHandle = GitLinkedDiffHandle & {
  sourceLine: () => number | undefined;
};
const diffStyles = { light: fileCodeHighlightStyle(true), dark: fileCodeHighlightStyle(false) };
const minimumSplit = 20;
const maximumSplit = 80;
const navigationInset = 8;
const largeDiffLines = 300;
const panelDrags = ["data-resizing-sidebar", "data-resizing-inspector", "data-resizing-run-dock"];

function useDiffResizePreview(viewport: RefObject<HTMLDivElement | null>, large: boolean) {
  useLayoutEffect(() => {
    const view = viewport.current;
    const shell = view?.closest(".app-shell");
    if (!large || !view || !shell) return;

    // Keep the code at its measured size while the shell moves. The frame clips it until the drag ends.
    // 拖动工作区面板时保留代码原有尺寸，外框裁剪溢出内容，拖动结束后再排版。
    const release = () => {
      view.style.removeProperty("flex");
      view.style.removeProperty("height");
    };
    const preview = () => {
      if (!panelDrags.some((name) => shell.hasAttribute(name))) {
        release();
        return;
      }
      const { width, height } = view.getBoundingClientRect();
      if (width && height) {
        view.style.flex = `0 0 ${width}px`;
        view.style.height = `${height}px`;
      }
    };
    const observer = new window.MutationObserver(preview);
    observer.observe(shell, { attributeFilter: panelDrags });
    preview();
    return () => {
      observer.disconnect();
      release();
    };
  }, [viewport, large]);
}

// Keep the ratio on layout boxes. An inherited variable would restyle every line and syntax span.
// 仅在布局容器上设置分栏比例，避免继承变量使所有代码行和高亮节点重新计算样式。
const linkedColumns = (value: number) =>
  `minmax(0, ${value}fr) var(--git-diff-band-width) minmax(0, ${100 - value}fr)`;
const splitColumns = (value: number) => `${value}% minmax(0, 1fr)`;

function DiffDivider({
  viewport,
  split,
  onResize,
}: {
  viewport: RefObject<HTMLDivElement | null>;
  split: RefObject<number>;
  onResize: () => void;
}) {
  const drag = useRef<{
    pointer: number;
    x: number;
    value: number;
    width: number;
    handle: HTMLDivElement;
  }>(null);
  const label = tx("调整差异对比宽度");
  const bounded = (value: number) => Math.max(minimumSplit, Math.min(maximumSplit, value));

  function resize(next: number, handle: HTMLDivElement) {
    const value = bounded(next);
    handle.setAttribute("aria-valuenow", String(Math.round(value)));
    if (split.current === value) return;
    split.current = value;
    const view = viewport.current;
    if (view?.classList.contains("git-linked-diff")) {
      view.style.gridTemplateColumns = linkedColumns(value);
    } else if (view) {
      handle.style.setProperty("--git-diff-split", String(value));
      const table = view.querySelector<HTMLTableElement>(".git-diff-table");
      if (table?.hasAttribute("data-batches"))
        table.style.gridTemplateColumns = splitColumns(value);
      const column = table?.querySelector<HTMLElement>(".git-diff-split-before");
      if (column) column.style.width = `${value}%`;
    }
    onResize();
  }

  function finish(pointer: number, x?: number) {
    const start = drag.current;
    if (!start || start.pointer !== pointer) return;
    drag.current = null;
    start.handle.style.removeProperty("translate");
    start.handle.removeAttribute("data-dragging");
    resize(
      x === undefined ? start.value : start.value + ((x - start.x) * 100) / start.width,
      start.handle,
    );
  }

  return (
    <div
      className="git-diff-divider"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={minimumSplit}
      aria-valuemax={maximumSplit}
      aria-valuenow={Math.round(split.current)}
      style={{ "--git-diff-split": split.current } as CSSProperties}
      title={label}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        const view = viewport.current;
        if (!view) return;
        const bandWidth =
          view.querySelector(".git-linked-bands")?.getBoundingClientRect().width ?? 0;
        const width = view.clientWidth - bandWidth;
        if (width <= 0) return;
        event.preventDefault();
        capturePanel(event.currentTarget, event.nativeEvent);
        event.currentTarget.setAttribute("data-dragging", "");
        drag.current = {
          pointer: event.pointerId,
          x: event.clientX,
          value: split.current,
          width,
          handle: event.currentTarget,
        };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        // Move only the guide. Changing the grid or React state on each move stalls the WebView.
        // 仅移动参考线，避免每次移动都修改网格或 React 状态造成卡顿。
        const value = bounded(start.value + ((event.clientX - start.x) * 100) / start.width);
        start.handle.style.translate = `${((value - start.value) * start.width) / 100}px`;
        start.handle.setAttribute("aria-valuenow", String(Math.round(value)));
      }}
      onPointerUp={(event) => finish(event.pointerId, event.clientX)}
      onPointerCancel={(event) => finish(event.pointerId)}
      onLostPointerCapture={(event) => finish(event.pointerId)}
      onDoubleClick={(event) => resize(50, event.currentTarget)}
      onKeyDown={(event) => {
        if (drag.current) {
          if (event.key === "Escape") {
            event.preventDefault();
            finish(drag.current.pointer);
          }
          return;
        }
        switch (event.key) {
          case "ArrowLeft":
            resize(split.current - 3, event.currentTarget);
            break;
          case "ArrowRight":
            resize(split.current + 3, event.currentTarget);
            break;
          case "Home":
            resize(minimumSplit, event.currentTarget);
            break;
          case "End":
            resize(maximumSplit, event.currentTarget);
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
    />
  );
}

// ASCII in the unwrapped monospace view uses one advance per character. Keep every line
// with tabs or possible fallback glyphs, which still requires a real browser measurement.
// 不换行的等宽字体中，ASCII 字符占一个字宽。制表符和可能使用备用字体的行仍逐行实测。
export function widthSamples(view: HTMLElement) {
  const lines = view.querySelectorAll<HTMLElement>(".git-diff-text");
  if (lines.length < 1000) return lines;
  const candidates: HTMLElement[] = [];
  const longest = new Map<string, { line: HTMLElement; length: number }>();
  for (const line of lines) {
    const value = line.textContent ?? "";
    if (/[^\x20-\x7e]/.test(value)) {
      candidates.push(line);
      continue;
    }
    const side = line.closest("td")?.dataset.side ?? "unified";
    if (value.length > (longest.get(side)?.length ?? -1))
      longest.set(side, { line, length: value.length });
  }
  for (const { line } of longest.values()) candidates.push(line);
  return candidates;
}

type StagePicker = { picks: ReadonlySet<string>; toggle: (key: string) => void };
const CodeCell = memo(function CodeCell({
  fixed,
  staging,
  line,
  side,
  tokens,
  changes,
  sourceLine,
}: {
  fixed: boolean;
  staging?: StagePicker;
  line?: DiffCodeLine;
  side?: "before" | "after";
  tokens?: DiffToken[];
  changes?: readonly DiffInlineRange[];
  sourceLine?: number;
}) {
  const decorated = useContext(DiffDecoration);
  if (!line) return <td className="diff-empty" data-side={side} />;
  const key = stageKey(line);
  const display =
    decorated && (tokens || changes) ? diffDisplayTokens(line.text, tokens, changes) : null;
  // Batched fixed-height cells can be the grid themselves. Keep native table layout otherwise.
  // 分组后的定高单元格直接作为网格，其他单元格保留原生表格布局。
  const content = (
    <>
      {side !== "after" && <span className="git-diff-number">{line.oldLine}</span>}
      {side !== "before" && <span className="git-diff-number">{line.newLine}</span>}
      {key && staging ? (
        <input
          type="checkbox"
          className="git-stage-check"
          checked={staging.picks.has(key)}
          aria-label={tx("选择改动行 {p0}", { p0: key })}
          onChange={() => staging.toggle(key)}
        />
      ) : (
        <span className="git-diff-sign" aria-hidden="true">
          {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : ""}
        </span>
      )}
      <div className="git-diff-code">
        <code className="git-diff-text">
          {display
            ? display.map(({ classes, text, changed }, index) =>
                classes || changed ? (
                  <span className={changed ? `${classes} git-diff-inline` : classes} key={index}>
                    {text}
                  </span>
                ) : (
                  text
                ),
              )
            : line.text || " "}
        </code>
      </div>
    </>
  );
  return (
    <td
      className={`diff-${line.kind}${fixed ? " git-diff-line" : ""}`}
      data-side={side}
      data-source-line={sourceLine}
    >
      {fixed ? content : <div className="git-diff-line">{content}</div>}
    </td>
  );
});

function useDiffParser(language: LanguageDescription | null) {
  const [loaded, setLoaded] = useState<{
    language: LanguageDescription;
    parser: Language["parser"];
  }>();
  const parser = language?.support
    ? fileSyntaxSupport(language, language.support).language.parser
    : language === loaded?.language
      ? loaded?.parser
      : undefined;
  useEffect(() => {
    if (!language || parser) return;
    let active = true;
    void language.load().then(
      (support) => {
        if (active)
          setLoaded({ language, parser: fileSyntaxSupport(language, support).language.parser });
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [language, parser]);
  return parser ?? null;
}

export const GitDiffContent = memo(function GitDiffContent({
  ref,
  language,
  originalLanguage,
  lines: allLines,
  folded,
  staging,
  activeBlock,
  onJump,
  sideBySide,
  layout: fullLayout,
  linked,
  onActiveBlock,
  sourceLines,
  split,
  wrap,
  light,
}: {
  ref?: Ref<GitDiffContentHandle>;
  language: LanguageDescription | null;
  originalLanguage: LanguageDescription | null;
  lines: readonly DiffLine[];
  folded: boolean;
  activeBlock: number;
  onJump: (index: number) => void;
  staging?: StagePicker;
  sideBySide: boolean;
  layout: LinkedDiffLayout;
  linked: boolean;
  onActiveBlock?: (index: number) => void;
  sourceLines: ReadonlyMap<DiffCodeLine, number>;
  split: RefObject<number>;
  wrap: boolean;
  light: boolean;
}) {
  useUiLanguage();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const previousFold = useRef(folded);
  const lines = useMemo(
    () => (folded ? foldDiff(allLines, expanded) : allLines),
    [folded, allLines, expanded],
  );
  const layout = useMemo(
    () => (folded ? linkedDiffLayout(lines) : fullLayout),
    [folded, lines, fullLayout],
  );
  const pairs = useMemo(() => sideBySideDiff(lines), [lines]);
  const paired = useMemo(() => {
    const result = new Set<DiffCodeLine>();
    for (const row of pairs)
      if (row.kind === "pair" && row.left?.kind === "removed" && row.right?.kind === "added") {
        result.add(row.left);
        result.add(row.right);
      }
    return result;
  }, [pairs]);
  const inlineChanges = useMemo(() => inlineDiffRanges(pairs), [pairs]);
  const changeStarts = useMemo(() => {
    const starts = new Map<DiffLine, number>();
    if (!linked)
      for (const [index, { before, after }] of layout.blocks.entries()) {
        const firstAdded = layout.rows.after[after[0]];
        const startsWithInsertion =
          sideBySide && firstAdded?.kind === "added" && !paired.has(firstAdded);
        starts.set(
          before[0] < before[1] && !startsWithInsertion
            ? layout.rows.before[before[0]]
            : firstAdded,
          index,
        );
      }
    return starts;
  }, [layout, linked, sideBySide, paired]);
  const style = light ? diffStyles.light : diffStyles.dark;
  const available = useMemo(() => diffHighlightSides(allLines, fileHighlightLimit), [allLines]);
  const shared = originalLanguage === language;
  const currentParser = useDiffParser(
    available.after || (shared && available.before) ? language : null,
  );
  const originalParser = useDiffParser(available.before && !shared ? originalLanguage : null);
  const parser = available.after ? currentParser : null;
  const beforeParser = available.before ? (shared ? currentParser : originalParser) : null;
  const highlights = useMemo(() => {
    if (!parser && !beforeParser) return null;
    try {
      return highlightDiffLines(allLines, parser, style, beforeParser);
    } catch {
      return null;
    }
  }, [allLines, parser, style, beforeParser]);
  const gutterDigits = useMemo(() => {
    let last = 0;
    for (const line of lines)
      if (isDiffCodeLine(line)) last = Math.max(last, line.oldLine ?? 0, line.newLine ?? 0);
    return Math.max(2, String(last).length);
  }, [lines]);

  const viewport = useRef<HTMLDivElement>(null);
  const large = lines.length >= largeDiffLines;
  const grouped = large && !wrap;
  useDiffResizePreview(viewport, large);
  const pickedSource = useRef<number | undefined>(undefined);
  useEffect(() => {
    pickedSource.current = undefined;
  }, [sourceLines]);
  const linkedRef = useRef<GitLinkedDiffHandle>(null);
  const pendingJump = useRef<number | undefined>(undefined);
  const scrollbar = useRef<HTMLInputElement>(null);
  const measureScrollbar = useRef<() => void>(null);

  function navigationTop(view: HTMLDivElement) {
    return (
      view.getBoundingClientRect().top +
      (view.querySelector("thead")?.offsetHeight ?? 0) +
      navigationInset
    );
  }

  function visibleSourceLine(view: HTMLElement, top: number) {
    const rows = view.querySelectorAll<HTMLElement>("[data-source-line]");
    if (!rows.length) return undefined;
    let lo = 0;
    let hi = rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (rows[mid].getBoundingClientRect().bottom > top) hi = mid;
      else lo = mid + 1;
    }
    return Number(rows[lo].dataset.sourceLine);
  }

  useImperativeHandle(
    ref,
    () => ({
      jump(index, alignment) {
        pickedSource.current = undefined;
        if (linked) {
          linkedRef.current?.jump(index, alignment);
          return;
        }
        const view = viewport.current;
        const row = view?.querySelector(`[data-change-block="${index}"]`);
        if (!view || !row) return;
        const previous = view.scrollTop;
        const top =
          alignment === "center"
            ? view.getBoundingClientRect().top +
              (view.clientHeight + (view.querySelector("thead")?.offsetHeight ?? 0)) / 2
            : navigationTop(view);
        view.scrollTop = Math.max(0, previous + row.getBoundingClientRect().top - top);
        if (view.scrollTop !== previous) pendingJump.current = view.scrollTop;
        onActiveBlock?.(index);
      },
      sourceLine() {
        if (pickedSource.current !== undefined) return pickedSource.current;
        const view = viewport.current;
        if (!view) return undefined;
        if (!linked) return visibleSourceLine(view, navigationTop(view));
        for (const side of ["after", "before"]) {
          const pane = view.querySelector<HTMLElement>(`.git-linked-pane[data-side="${side}"]`);
          if (!pane) continue;
          const line = visibleSourceLine(pane, pane.getBoundingClientRect().top + navigationInset);
          if (line !== undefined) return line;
        }
        return undefined;
      },
    }),
    [linked, onActiveBlock],
  );

  useLayoutEffect(() => {
    if (previousFold.current === folded) return;
    previousFold.current = folded;
    if (!folded) setExpanded(new Set());
    onJump(activeBlock);
  }, [folded, activeBlock, onJump]);
  function positionCode() {
    const value = scrollbar.current?.valueAsNumber;
    const style = viewport.current?.style;
    if (!style) return;
    if (value) style.setProperty("--git-diff-transform", `translateX(${-value}px)`);
    else style.removeProperty("--git-diff-transform");
  }

  function moveCode(pixels: number) {
    const bar = scrollbar.current;
    if (!bar || bar.hidden) return false;
    const previous = bar.valueAsNumber;
    bar.valueAsNumber = Math.max(0, Math.min(Number(bar.max), previous + pixels));
    if (bar.valueAsNumber === previous) return false;
    positionCode();
    return true;
  }

  useLayoutEffect(() => {
    const view = viewport.current;
    const bar = scrollbar.current;
    if (!view || !bar) return;

    // Unwrapped text has an intrinsic width. Only the widest line of each column can set the scroll limit.
    // 不换行时文本有固有宽度，只有各列最宽的一行会决定横向滚动范围。
    let fontSize = "";
    const widest = new Map<string, { width: number; column: HTMLElement }>();
    const handle =
      large && sideBySide && !linked ? view.querySelector<HTMLElement>(".git-diff-divider") : null;
    // Defer offscreen columns except for the two cells used to measure width after scrolling.
    // 两个列宽样本即使滚出视口也要保持准确，其他屏外区段可以延迟调整。
    const deferColumns = (event: Event) => {
      const section = event.target as HTMLElement;
      if (!widest.size || !section.hasAttribute("data-segment") || !("skipped" in event)) return;
      const sampled = Array.from(widest.values()).some(({ column }) => section.contains(column));
      section.toggleAttribute("data-skipped", !!event.skipped && !sampled);
    };
    let lastWidth = -1;
    let lastHeight = -1;
    let lastLimit = -1;
    const measure = () => {
      const width = view.clientWidth;
      if (!width) return;
      if (handle && lastHeight !== view.clientHeight) {
        lastHeight = view.clientHeight;
        handle.style.setProperty("--git-divider-height", `${lastHeight}px`);
      }
      let overflow = 0;
      if (!wrap) {
        const size = window.getComputedStyle(view).fontSize;
        if (!widest.size || fontSize !== size) {
          fontSize = size;
          widest.clear();
          // Reveal deferred lines together. Measuring each skipped subtree separately forces repeated table layout in WebKit.
          // 将延迟排版的行一次性展开，避免 WebKit 逐行测量时反复布局整张表。
          const samples = widthSamples(view);
          // The longest line can be in a skipped section. Measure width limits against the first code cell of each side.
          // 最长行可能位于已跳过的区段。用两侧的首个代码单元格测量横向滚动边界。
          const columns = new Map<string, HTMLElement>();
          const reveal = large && samples.length > 16;
          if (reveal) view.setAttribute("data-measuring", "");
          try {
            for (const line of samples) {
              const side = line.closest("td")?.dataset.side ?? "unified";
              const column =
                columns.get(side) ??
                view.querySelector<HTMLElement>(
                  side === "unified" ? ".git-diff-code" : `td[data-side="${side}"] .git-diff-code`,
                );
              if (!column) continue;
              columns.set(side, column);
              const intrinsic = line.getBoundingClientRect().width;
              if (intrinsic > (widest.get(side)?.width ?? 0))
                widest.set(side, { width: intrinsic, column });
            }
          } finally {
            if (reveal) view.removeAttribute("data-measuring");
          }
        }
        for (const entry of widest.values())
          overflow = Math.max(overflow, entry.width - entry.column.clientWidth);
      }
      const limit = Math.ceil(overflow);
      if (lastWidth === width && lastLimit === limit) return;
      lastWidth = width;
      lastLimit = limit;
      const previous = bar.valueAsNumber;
      bar.max = String(limit);
      bar.valueAsNumber = Math.min(previous, limit);
      bar.hidden = limit === 0;
      if (limit)
        bar.style.setProperty(
          "--git-diff-thumb",
          `${Math.max(24, width ** 2 / (width + limit))}px`,
        );
      positionCode();
    };

    let frame = 0;
    function schedule() {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    }
    measure();
    if (handle && !wrap)
      view.addEventListener("contentvisibilityautostatechange", deferColumns, true);
    measureScrollbar.current = schedule;
    function resetWidths() {
      widest.clear();
      schedule();
    }
    document.fonts?.addEventListener("loadingdone", resetWidths);
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    observer?.observe(view);
    for (const table of view.querySelectorAll(".git-diff-table")) observer?.observe(table);
    return () => {
      document.fonts?.removeEventListener("loadingdone", resetWidths);
      if (handle && !wrap) {
        view.removeEventListener("contentvisibilityautostatechange", deferColumns, true);
        for (const section of view.querySelectorAll(".git-diff-split-table tbody[data-skipped]"))
          section.removeAttribute("data-skipped");
      }
      measureScrollbar.current = null;
      observer?.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [wrap, lines, highlights, sideBySide, linked, large]);

  useEffect(() => {
    const view = viewport.current;
    const bar = scrollbar.current;
    if (!view || !bar || wrap) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || bar.hidden) return;
      const horizontal = event.shiftKey
        ? event.deltaX || event.deltaY
        : Math.abs(event.deltaX) > Math.abs(event.deltaY)
          ? event.deltaX
          : 0;
      if (!horizontal) return;
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bar.clientWidth : 1;
      if (moveCode(horizontal * scale)) event.preventDefault();
    };
    view.addEventListener("wheel", wheel, { passive: false });
    return () => view.removeEventListener("wheel", wheel);
  }, [wrap]);

  function headerRow(kind: string, text: string, index: number, columns: number, count?: number) {
    if (kind === "fold")
      return (
        <tr key={"fold" + text}>
          <td colSpan={columns} className="git-fold-row">
            <button type="button" onClick={() => setExpanded((prev) => new Set(prev).add(text))}>
              ⌄　{tx("展开 {p0} 行未改动代码", { p0: count ?? 0 })}　⌄
            </button>
          </td>
        </tr>
      );
    return (
      <tr key={index}>
        <td
          className={kind === "hunk" ? "diff-hunk" : "diff-meta"}
          colSpan={columns}
          title={linked ? text : undefined}
        >
          {text || " "}
        </td>
      </tr>
    );
  }

  const divider = (
    <DiffDivider viewport={viewport} split={split} onResize={() => measureScrollbar.current?.()} />
  );

  return (
    <>
      {highlights && <style>{style.module?.getRules()}</style>}
      <div className="git-diff-frame">
        <div
          ref={viewport}
          className={`git-diff-scroll ${linked ? "git-linked-diff" : sideBySide ? "git-side-diff" : "git-unified-diff"}`}
          data-wrap={wrap || undefined}
          data-large={large || undefined}
          role="region"
          aria-label={linked ? tx("连线对比") : sideBySide ? tx("左右对比") : tx("统一 Diff")}
          tabIndex={linked ? undefined : 0}
          style={
            {
              "--git-diff-digits": `${gutterDigits}ch`,
              gridTemplateColumns: linked ? linkedColumns(split.current) : undefined,
            } as CSSProperties
          }
          onClick={(event) => {
            if (!(event.target instanceof HTMLElement)) return;
            const cell = event.target.closest<HTMLElement>("[data-source-line]");
            if (cell) pickedSource.current = Number(cell.dataset.sourceLine);
          }}
          onScrollCapture={() => {
            pickedSource.current = undefined;
          }}
          onScroll={
            linked
              ? undefined
              : (event) => {
                  const view = event.currentTarget;
                  const expected = pendingJump.current;
                  pendingJump.current = undefined;
                  if (expected !== undefined && Math.abs(view.scrollTop - expected) < 0.5) return;
                  const top = navigationTop(view);
                  let active = 0;
                  for (const row of view.querySelectorAll<HTMLElement>("[data-change-block]")) {
                    if (row.getBoundingClientRect().top > top) break;
                    active = Number(row.dataset.changeBlock);
                  }
                  onActiveBlock?.(active);
                }
          }
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
            if (
              (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
              moveCode(event.key === "ArrowLeft" ? -40 : 40)
            )
              event.preventDefault();
          }}
        >
          {linked ? (
            <>
              <GitLinkedDiff
                ref={linkedRef}
                layout={layout}
                wrap={wrap}
                onActiveBlock={onActiveBlock}
                renderLine={(line, side, index, fixed) =>
                  isDiffCodeLine(line) ? (
                    <tr key={index}>
                      <CodeCell
                        fixed={fixed}
                        staging={staging}
                        line={line}
                        side={side}
                        tokens={highlights?.[side].get(line)}
                        changes={inlineChanges.get(line)}
                        sourceLine={sourceLines.get(line)}
                      />
                    </tr>
                  ) : (
                    headerRow(line.kind, line.text, index, 1, line.count)
                  )
                }
              />
              {divider}
            </>
          ) : sideBySide ? (
            <div className="git-diff-split-table">
              {divider}
              <table
                className="git-diff-table"
                data-batches={grouped || undefined}
                style={grouped ? { gridTemplateColumns: splitColumns(split.current) } : undefined}
              >
                <colgroup>
                  <col className="git-diff-split-before" style={{ width: `${split.current}%` }} />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">{tx("修改前")}</th>
                    <th scope="col">{tx("修改后")}</th>
                  </tr>
                </thead>
                {diffRows(
                  pairs,
                  grouped,
                  (row) => row.kind === "pair",
                  (row, index) =>
                    row.kind === "pair" ? (
                      <tr
                        key={index}
                        data-change-block={
                          row.left
                            ? changeStarts.get(row.left)
                            : row.right && changeStarts.get(row.right)
                        }
                      >
                        <CodeCell
                          fixed={grouped}
                          staging={staging}
                          line={row.left}
                          side="before"
                          tokens={row.left && highlights?.before.get(row.left)}
                          changes={row.left && inlineChanges.get(row.left)}
                          sourceLine={row.left && sourceLines.get(row.left)}
                        />
                        <CodeCell
                          fixed={grouped}
                          staging={staging}
                          line={row.right}
                          side="after"
                          tokens={row.right && highlights?.after.get(row.right)}
                          changes={row.right && inlineChanges.get(row.right)}
                          sourceLine={row.right && sourceLines.get(row.right)}
                        />
                      </tr>
                    ) : (
                      headerRow(row.kind, row.text, index, 2, row.count)
                    ),
                )}
              </table>
            </div>
          ) : (
            <table className="git-diff-table" data-batches={grouped || undefined}>
              {diffRows(lines, grouped, isDiffCodeLine, (line, index) =>
                isDiffCodeLine(line) ? (
                  <tr key={index} data-change-block={changeStarts.get(line)}>
                    <CodeCell
                      fixed={grouped}
                      staging={staging}
                      line={line}
                      sourceLine={sourceLines.get(line)}
                      changes={inlineChanges.get(line)}
                      tokens={highlights?.after.get(line) ?? highlights?.before.get(line)}
                    />
                  </tr>
                ) : (
                  headerRow(line.kind, line.text, index, 1, line.count)
                ),
              )}
            </table>
          )}
        </div>
        {!!layout.blocks.length && (
          <GitDiffRuler
            layout={layout}
            viewport={viewport}
            linked={linked}
            active={activeBlock}
            jump={onJump}
          />
        )}
      </div>
      <input
        ref={scrollbar}
        className="git-diff-horizontal"
        type="range"
        min={0}
        max={0}
        defaultValue={0}
        step="any"
        aria-label={tx("横向滚动差异代码")}
        onInput={positionCode}
        hidden
      />
    </>
  );
});
