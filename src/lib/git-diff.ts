import { translate } from "./i18n.ts";
import type { GitChange } from "./git-snapshot";
import type { Language } from "@codemirror/language";
import { highlightCode, type Highlighter } from "@lezer/highlight";

export interface DiffCodeLine {
  text: string;
  oldLine?: number;
  newLine?: number;
  kind: "context" | "added" | "removed";
}
interface DiffHeader {
  kind: "hunk" | "meta" | "no-newline";
  text: string;
}
export type DiffLine = DiffCodeLine | DiffHeader;
export type DiffSplitRow = DiffHeader | { kind: "pair"; left?: DiffCodeLine; right?: DiffCodeLine };

export function isDiffCodeLine(line: DiffLine): line is DiffCodeLine {
  return line.kind === "context" || line.kind === "added" || line.kind === "removed";
}

export function hasCurrentWorkingDiff(
  changes: readonly GitChange[],
  path: string,
  mode: string,
): boolean {
  const change = changes.find((candidate) => candidate.path === path);
  if (!change) return false;
  if (mode === "staged") return change.index !== " " && change.index !== "?";
  return mode === "working" && change.working !== " ";
}

export function isStaleWorkingDiffError(reason: unknown): boolean {
  return ["zh-Hans", "en"].some((language) =>
    String(reason).includes(translate(language as "zh-Hans" | "en", "文件已变化，请刷新列表。")),
  );
}

export function parseGitDiff(text: string): DiffLine[] {
  const rows: DiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let oldRemaining = 0;
  let newRemaining = 0;
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const raw of lines) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[3]);
      oldRemaining = Number(hunk[2] ?? 1);
      newRemaining = Number(hunk[4] ?? 1);
      rows.push({ kind: "hunk", text: line });
    } else if (oldRemaining > 0 && line.startsWith("-")) {
      rows.push({ text: line.slice(1), oldLine: oldLine++, kind: "removed" });
      oldRemaining--;
    } else if (newRemaining > 0 && line.startsWith("+")) {
      rows.push({ text: line.slice(1), newLine: newLine++, kind: "added" });
      newRemaining--;
    } else if (oldRemaining > 0 && newRemaining > 0 && line.startsWith(" ")) {
      rows.push({ text: line.slice(1), oldLine: oldLine++, newLine: newLine++, kind: "context" });
      oldRemaining--;
      newRemaining--;
    } else {
      rows.push({ kind: line.startsWith("\\ ") ? "no-newline" : "meta", text: line });
    }
  }
  return rows;
}

export function diffSourceLines(lines: readonly DiffLine[]): Map<DiffCodeLine, number> {
  const locations = new Map<DiffCodeLine, number>();
  let next = 1;
  const removed: DiffCodeLine[] = [];
  const added: number[] = [];
  function settle() {
    for (const [index, line] of removed.entries())
      locations.set(line, added[Math.min(index, added.length - 1)] ?? next);
    removed.length = 0;
    added.length = 0;
  }
  for (const line of lines) {
    if (line.kind === "removed") {
      removed.push(line);
    } else if (line.kind === "added") {
      const position = line.newLine ?? next;
      locations.set(line, position);
      added.push(position);
    } else if (line.kind !== "no-newline") {
      settle();
      if (line.kind === "context") {
        const position = line.newLine ?? next;
        locations.set(line, position);
        next = position + 1;
      } else if (line.kind === "hunk") {
        const range = / \+(\d+)(?:,(\d+))? @@/.exec(line.text);
        if (range) next = Math.max(1, Number(range[1]) + Number(range[2] === "0"));
      }
    }
  }
  settle();
  return locations;
}

export function compactDiffFileHeader(lines: readonly DiffLine[]): readonly DiffLine[] {
  const firstHunk = lines.findIndex((line) => line.kind === "hunk");
  if (
    firstHunk <= 0 ||
    !lines.some(isDiffCodeLine) ||
    lines.filter((line) => line.kind === "meta" && line.text.startsWith("diff --git ")).length > 1
  )
    return lines;

  const boilerplate = /^(?:diff --git |--- |\+\+\+ |index [\da-f]+\.\.[\da-f]+(?: \d+)?$)/i;
  return lines.filter(
    (line, index) => index >= firstHunk || line.kind !== "meta" || !boilerplate.test(line.text),
  );
}

export function sideBySideDiff(lines: readonly DiffLine[]): DiffSplitRow[] {
  const rows: DiffSplitRow[] = [];
  const removed: DiffCodeLine[] = [];
  const added: DiffCodeLine[] = [];
  const notices: DiffHeader[] = [];
  function flush() {
    for (let index = 0; index < Math.max(removed.length, added.length); index++) {
      rows.push({ kind: "pair", left: removed[index], right: added[index] });
    }
    for (const notice of notices) rows.push(notice);
    removed.length = added.length = notices.length = 0;
  }
  for (const line of lines) {
    if (line.kind === "removed") removed.push(line);
    else if (line.kind === "added") added.push(line);
    else if (line.kind === "no-newline" && (removed.length || added.length)) notices.push(line);
    else {
      flush();
      if (line.kind === "context") rows.push({ kind: "pair", left: line, right: line });
      else if (!isDiffCodeLine(line)) rows.push(line);
    }
  }
  flush();
  return rows;
}

export type DiffSide = "before" | "after";
export type DiffAnchor = Record<DiffSide, number>;
export interface LinkedDiffLayout {
  rows: Record<DiffSide, DiffLine[]>;
  blocks: Record<DiffSide, [start: number, end: number]>[];
  anchors: DiffAnchor[];
  counts: Record<"added" | "removed", number>;
}

export function linkedDiffLayout(lines: readonly DiffLine[]): LinkedDiffLayout {
  const rows: LinkedDiffLayout["rows"] = { before: [], after: [] };
  const blocks: LinkedDiffLayout["blocks"] = [];
  const anchors: DiffAnchor[] = [{ before: 0, after: 0 }];
  const counts = { added: 0, removed: 0 };
  const lengths = () => ({ before: rows.before.length, after: rows.after.length });
  let start: DiffAnchor | null = null;
  let changedSide: DiffSide | null = null;

  function finishBlock() {
    if (!start) return;
    blocks.push({
      before: [start.before, rows.before.length],
      after: [start.after, rows.after.length],
    });
    start = changedSide = null;
  }

  for (const line of lines) {
    if (line.kind === "added" || line.kind === "removed") {
      start ??= lengths();
      counts[line.kind]++;
      changedSide = line.kind === "added" ? "after" : "before";
      rows[changedSide].push(line);
    } else if (line.kind === "no-newline" && changedSide) {
      rows[changedSide].push(line);
    } else {
      finishBlock();
      if (rows.before.length || rows.after.length) anchors.push(lengths());
      rows.before.push(line);
      rows.after.push(line);
    }
  }
  finishBlock();
  if (lines.length) anchors.push(lengths());
  return { rows, blocks, anchors, counts };
}

export function linkedScrollOffset(anchors: readonly DiffAnchor[], side: DiffSide, offset: number) {
  if (!anchors.length) return offset;
  const other = side === "before" ? "after" : "before";
  if (offset <= anchors[0][side]) return anchors[0][other];
  let low = 0;
  let high = anchors.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (anchors[middle][side] <= offset) low = middle;
    else high = middle;
  }
  const start = anchors[low];
  const end = anchors[high];
  if (offset <= start[side]) return start[other];
  if (offset >= end[side]) return end[other];
  const progress = (offset - start[side]) / (end[side] - start[side]);
  return start[other] + progress * (end[other] - start[other]);
}

export type DiffToken = { text: string; classes: string };

export function highlightDiffLines(
  lines: readonly DiffLine[],
  parser: Language["parser"],
  style: Highlighter,
) {
  const before = new Map<DiffCodeLine, DiffToken[]>();
  const after = new Map<DiffCodeLine, DiffToken[]>();
  const hunk: DiffCodeLine[] = [];

  function highlightSide(code: DiffCodeLine[], output: Map<DiffCodeLine, DiffToken[]>) {
    const source = code.map((line) => line.text).join("\n");
    if (!source) return;
    let index = 0;
    highlightCode(
      source,
      parser.parse(source),
      style,
      (text, classes) => {
        const line = code[index];
        const tokens = output.get(line);
        if (tokens) tokens.push({ text, classes });
        else output.set(line, [{ text, classes }]);
      },
      () => index++,
    );
  }

  function flushHunk() {
    highlightSide(
      hunk.filter((item) => item.oldLine !== undefined),
      before,
    );
    highlightSide(
      hunk.filter((item) => item.newLine !== undefined),
      after,
    );
    hunk.length = 0;
  }

  for (const line of lines) {
    if (isDiffCodeLine(line)) hunk.push(line);
    else if (line.kind === "hunk" && hunk.length) flushHunk();
  }
  flushHunk();
  return { before, after };
}
