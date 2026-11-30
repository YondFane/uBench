import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, Ref } from "react";
import type { Language } from "@codemirror/language";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { fileCodeHighlightStyle, fileHighlightLimit, fileLanguage } from "../lib/file-code";
import {
  highlightDiffLines,
  isDiffCodeLine,
  sideBySideDiff,
  type DiffCodeLine,
  type DiffLine,
  type DiffToken,
  type LinkedDiffLayout,
} from "../lib/git-diff";
import { GitLinkedDiff, type GitLinkedDiffHandle } from "./GitLinkedDiff";

const diffStyles = { light: fileCodeHighlightStyle(true), dark: fileCodeHighlightStyle(false) };

function CodeCell({
  line,
  side,
  tokens,
}: {
  line?: DiffCodeLine;
  side?: "before" | "after";
  tokens?: DiffToken[];
}) {
  return (
    <td className={line ? `diff-${line.kind}` : "diff-empty"}>
      <div className="git-diff-line">
        {side !== "after" && <span className="git-diff-number">{line?.oldLine}</span>}
        {side !== "before" && <span className="git-diff-number">{line?.newLine}</span>}
        <span className="git-diff-sign" aria-hidden="true">
          {line?.kind === "added" ? "+" : line?.kind === "removed" ? "−" : ""}
        </span>
        <div className="git-diff-code">
          {line && (
            <code className="git-diff-text">
              {tokens
                ? tokens.map(({ classes, text }, index) =>
                    classes ? (
                      <span className={classes} key={index}>
                        {text}
                      </span>
                    ) : (
                      text
                    ),
                  )
                : line.text || " "}
            </code>
          )}
        </div>
      </div>
    </td>
  );
}

export const GitDiffContent = memo(function GitDiffContent({
  path,
  lines,
  patchLength,
  sideBySide,
  linked,
  linkedRef,
  onActiveBlock,
  wrap,
  light,
}: {
  path: string;
  lines: readonly DiffLine[];
  patchLength: number;
  sideBySide: boolean;
  linked?: LinkedDiffLayout | null;
  linkedRef?: Ref<GitLinkedDiffHandle>;
  onActiveBlock?: (index: number) => void;
  wrap: boolean;
  light: boolean;
}) {
  useUiLanguage();
  const pairs = useMemo(
    () => (sideBySide && !linked ? sideBySideDiff(lines) : []),
    [lines, linked, sideBySide],
  );
  const style = light ? diffStyles.light : diffStyles.dark;
  const language = useMemo(
    () =>
      patchLength < fileHighlightLimit && lines.some(isDiffCodeLine) ? fileLanguage(path) : null,
    [lines, path, patchLength],
  );
  const [loaded, setLoaded] = useState<{
    language: NonNullable<typeof language>;
    parser: Language["parser"];
  }>();
  const parser = language === loaded?.language ? loaded?.parser : undefined;
  useEffect(() => {
    if (!language || parser) return;
    let active = true;
    void language.load().then(
      (support) => {
        if (active) setLoaded({ language, parser: support.language.parser });
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [language, parser]);
  const highlights = useMemo(() => {
    if (!parser) return null;
    try {
      return highlightDiffLines(lines, parser, style);
    } catch {
      return null;
    }
  }, [lines, parser, style]);
  const gutterDigits = useMemo(() => {
    let last = 0;
    for (const line of lines)
      if (isDiffCodeLine(line)) last = Math.max(last, line.oldLine ?? 0, line.newLine ?? 0);
    return Math.max(2, String(last).length);
  }, [lines]);

  const viewport = useRef<HTMLDivElement>(null);
  const scrollbar = useRef<HTMLInputElement>(null);

  function positionCode() {
    viewport.current?.style.setProperty(
      "--git-diff-offset",
      `${-(scrollbar.current?.valueAsNumber ?? 0)}px`,
    );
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

    const measure = () => {
      if (!view.clientWidth) return;
      let overflow = 0;
      if (!wrap) {
        for (const line of view.querySelectorAll<HTMLElement>(".git-diff-text"))
          overflow = Math.max(
            overflow,
            line.getBoundingClientRect().width - (line.parentElement?.clientWidth ?? 0),
          );
      }
      const limit = Math.ceil(overflow);
      const previous = bar.valueAsNumber;
      bar.max = String(limit);
      bar.valueAsNumber = Math.min(previous, limit);
      bar.hidden = limit === 0;
      if (limit)
        bar.style.setProperty(
          "--git-diff-thumb",
          `${Math.max(24, view.clientWidth ** 2 / (view.clientWidth + limit))}px`,
        );
      positionCode();
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measure);
    });
    observer.observe(view);
    for (const table of view.querySelectorAll(".git-diff-table")) observer.observe(table);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [wrap, lines, highlights, sideBySide, linked]);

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

  function headerRow(kind: string, text: string, index: number, columns: number) {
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

  return (
    <>
      {highlights && <style>{style.module?.getRules()}</style>}
      <div
        ref={viewport}
        className={`git-diff-scroll ${linked ? "git-linked-diff" : sideBySide ? "git-side-diff" : "git-unified-diff"}`}
        data-wrap={wrap || undefined}
        role="region"
        aria-label={linked ? tx("连线对比") : sideBySide ? tx("左右对比") : tx("统一 Diff")}
        tabIndex={linked ? undefined : 0}
        style={{ "--git-diff-digits": `${gutterDigits}ch` } as CSSProperties}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if (
            (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
            moveCode(event.key === "ArrowLeft" ? -40 : 40)
          )
            event.preventDefault();
        }}
      >
        {linked ? (
          <GitLinkedDiff
            ref={linkedRef}
            layout={linked}
            wrap={wrap}
            onActiveBlock={onActiveBlock}
            renderLine={(line, side, index) =>
              isDiffCodeLine(line) ? (
                <tr key={index}>
                  <CodeCell line={line} side={side} tokens={highlights?.[side].get(line)} />
                </tr>
              ) : (
                headerRow(line.kind, line.text, index, 1)
              )
            }
          />
        ) : (
          <table className="git-diff-table">
            {sideBySide && (
              <thead>
                <tr>
                  <th scope="col">{tx("修改前")}</th>
                  <th scope="col">{tx("修改后")}</th>
                </tr>
              </thead>
            )}
            <tbody>
              {sideBySide
                ? pairs.map((row, index) =>
                    row.kind === "pair" ? (
                      <tr key={index}>
                        <CodeCell
                          line={row.left}
                          side="before"
                          tokens={row.left && highlights?.before.get(row.left)}
                        />
                        <CodeCell
                          line={row.right}
                          side="after"
                          tokens={row.right && highlights?.after.get(row.right)}
                        />
                      </tr>
                    ) : (
                      headerRow(row.kind, row.text, index, 2)
                    ),
                  )
                : lines.map((line, index) =>
                    isDiffCodeLine(line) ? (
                      <tr key={index}>
                        <CodeCell
                          line={line}
                          tokens={(line.kind === "removed"
                            ? highlights?.before
                            : highlights?.after
                          )?.get(line)}
                        />
                      </tr>
                    ) : (
                      headerRow(line.kind, line.text, index, 1)
                    ),
                  )}
            </tbody>
          </table>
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
