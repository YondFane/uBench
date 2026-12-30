import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { isDirty, type OpenFile } from "./file-document";
import { formatCommitTimestamp } from "./git-history";
import { tx } from "./i18n";

export type LineBlame = {
  ranges: { start: number; count: number; commit: string | null }[];
  commits: Record<string, { author: string; timestamp: string; subject: string }>;
};

function relativeCommitTime(stamp: number, language: string) {
  const elapsed = (stamp - Date.now()) / 1000;
  for (const [unit, seconds] of [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
    ["second", 1],
  ] as const) {
    if (Math.abs(elapsed) >= seconds || unit === "second")
      return new Intl.RelativeTimeFormat(language, { numeric: "auto", style: "short" }).format(
        Math.trunc(elapsed / seconds),
        unit,
      );
  }
}

export function lineLabel(blame: LineBlame | null, line: number, language: string) {
  if (!blame) return null;
  let left = 0;
  let right = blame.ranges.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    const range = blame.ranges[middle];
    if (line < range.start) right = middle;
    else if (line >= range.start + range.count) left = middle + 1;
    else {
      if (!range.commit) {
        const text = tx("未提交");
        return { text, inline: text, title: text };
      }
      const commit = blame.commits[range.commit];
      if (!commit) return null;
      const stamp = Date.parse(commit.timestamp);
      const valid = Number.isFinite(stamp);
      const date = valid ? formatCommitTimestamp(commit.timestamp, language) : commit.timestamp;
      const inlineDate = valid
        ? new Intl.DateTimeFormat(language, {
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }).format(stamp)
        : date;
      const text = commit.author + " · " + (valid ? relativeCommitTime(stamp, language) : date);
      return {
        text,
        inline:
          [commit.author, inlineDate].filter(Boolean).join(", ") +
          (commit.subject ? " • " + commit.subject : ""),
        title: commit.author + " · " + date + "\n" + commit.subject + "\n" + range.commit,
      };
    }
  }
  return null;
}

const empty = { blame: null, error: "" };

export function useGitLineBlame(
  document: OpenFile | null,
  enabled: boolean,
  repositoryRevision: number,
) {
  const [focusRevision, setFocusRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; blame: LineBlame | null; error: string }>();
  const queue = useRef(Promise.resolve());
  const file = enabled && !isDirty(document) ? document : null;
  const key = file
    ? JSON.stringify([
        file.id,
        file.directory,
        file.path,
        file.version,
        repositoryRevision,
        focusRevision,
      ])
    : null;

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setFocusRevision((value) => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [enabled]);

  useEffect(() => {
    if (!key || !file) return;
    let disposed = false;
    const { directory, path, version } = file;
    const timer = window.setTimeout(() => {
      queue.current = queue.current.then(async () => {
        if (disposed) return;
        try {
          const blame = await invoke<LineBlame | null>("git_line_blame", {
            directory,
            path,
            version,
          });
          if (!disposed) setResult({ key, blame, error: "" });
        } catch (reason) {
          if (!disposed)
            setResult({ key, blame: null, error: String(reason) || tx("无法读取 Git 行提交信息") });
        }
      });
    }, 100);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [key]);

  return result?.key === key ? result : empty;
}

type Placement = { left: number; center: number; width: number };

export function useGitLinePlacement(
  controls: RefObject<EditorView | null>,
  host: RefObject<HTMLDivElement | null>,
  line: number,
  key: string | null,
) {
  const [measurement, setMeasurement] = useState<{ key: string; placement: Placement | null }>();
  const measure = useRef<(() => void) | null>(null);

  useEffect(() => {
    const view = controls.current;
    const container = host.current;
    if (!key || !view || !container) return;
    let disposed = false;
    const measureLine = () => {
      view.requestMeasure({
        key: container,
        read(view): Placement | null {
          if (line > view.state.doc.lines) return null;
          const { from, to: end, text } = view.state.doc.line(line);
          if (!text.trim()) return null;
          if (!view.visibleRanges.some((range) => end >= range.from && end <= range.to))
            return null;
          const anchor = view.coordsAtPos(end, from === end ? 1 : -1);
          if (!anchor) return null;
          const editor = view.scrollDOM.getBoundingClientRect();
          const gutter = view.scrollDOM.querySelector(".cm-gutters-before");
          const gutterRight = gutter?.getBoundingClientRect().right ?? editor.left;
          const left = anchor.right + 16;
          const width = editor.left + view.scrollDOM.clientWidth - left - 12;
          if (
            anchor.right < gutterRight ||
            anchor.top < editor.top ||
            anchor.bottom > editor.bottom ||
            width < 160
          )
            return null;
          const bounds = container.getBoundingClientRect();
          return {
            left: left - bounds.left,
            center: (anchor.top + anchor.bottom) / 2 - bounds.top,
            width,
          };
        },
        write(next) {
          if (disposed) return;
          setMeasurement((current) =>
            current?.key === key &&
            current.placement?.left === next?.left &&
            current.placement?.center === next?.center &&
            current.placement?.width === next?.width
              ? current
              : { key, placement: next },
          );
        },
      });
    };
    measure.current = measureLine;
    view.scrollDOM.addEventListener("scroll", measureLine, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureLine);
    resize?.observe(view.scrollDOM);
    window.addEventListener("resize", measureLine);
    measureLine();
    return () => {
      disposed = true;
      measure.current = null;
      view.scrollDOM.removeEventListener("scroll", measureLine);
      resize?.disconnect();
      window.removeEventListener("resize", measureLine);
    };
  }, [controls, host, line, key]);

  const measured = measurement?.key === key;
  return { placement: measured ? measurement.placement : null, measured, measure };
}
