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
  kind: "hunk" | "meta" | "no-newline" | "fold";
  count?: number;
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

// Match replacements in order even if an adjacent insertion or deletion shifts them.
// 相邻的增删行可能导致替换行错位，按相似度保留顺序配对。
function alignChanges(removed: DiffCodeLine[], added: DiffCodeLine[]) {
  const flip = removed.length > added.length;
  const short = flip ? added : removed;
  const long = flip ? removed : added;
  const gap = long.length - short.length;
  const stride = gap + 1;
  const matched = new Map<number, DiffCodeLine>();
  if (!gap || short.length * stride > 16384) {
    short.forEach((line, i) => matched.set(i, line));
  } else if (short.length) {
    const sample = (line: DiffCodeLine) => line.text.trim().slice(0, 256);
    const samples = long.map(sample);
    const scores = new Float32Array((short.length + 1) * stride);
    const skip = new Uint8Array(scores.length);
    for (let i = short.length - 1; i >= 0; i--) {
      const a = sample(short[i]);
      for (let offset = gap; offset >= 0; offset--) {
        const b = samples[i + offset],
          n = Math.min(a.length, b.length);
        let prefix = 0,
          suffix = 0;
        while (prefix < n && a[prefix] === b[prefix]) prefix++;
        while (suffix < n - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix])
          suffix++;
        const k = i * stride + offset;
        const similarity =
          prefix + suffix >= 3 ? (prefix + suffix) / Math.max(a.length, b.length) : 0;
        scores[k] = scores[k + stride] + similarity;
        if (offset < gap && scores[k + 1] > scores[k]) {
          scores[k] = scores[k + 1];
          skip[k] = 1;
        }
      }
    }
    let offset = 0;
    for (let i = 0; i < short.length; i++) {
      while (skip[i * stride + offset]) offset++;
      matched.set(i + offset, short[i]);
    }
  }
  return long.map((line, i) =>
    flip ? { left: line, right: matched.get(i) } : { left: matched.get(i), right: line },
  );
}

export function diffSourceLines(lines: readonly DiffLine[]): Map<DiffCodeLine, number> {
  const locations = new Map<DiffCodeLine, number>();
  let next = 1;
  const removed: DiffCodeLine[] = [];
  const added: DiffCodeLine[] = [];
  function settle() {
    if (removed.length) {
      let anchor = added[0]?.newLine ?? next;
      for (const { left, right } of alignChanges(removed, added)) {
        anchor = right?.newLine ?? anchor;
        if (left) locations.set(left, anchor);
      }
    }
    removed.length = 0;
    added.length = 0;
  }
  for (const line of lines) {
    if (line.kind === "removed") {
      removed.push(line);
    } else if (line.kind === "added") {
      const position = line.newLine ?? next;
      locations.set(line, position);
      added.push(line);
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
    if (removed.length || added.length)
      for (const pair of alignChanges(removed, added)) rows.push({ kind: "pair", ...pair });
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

// A complete replacement includes both versions. Apply the parser limit to each version separately.
// 整段替换的补丁同时含有前后两个版本，分别限制每一侧的语法解析长度。
export function diffHighlightSides(lines: readonly DiffLine[], limit: number) {
  let before = 0,
    after = 0;
  for (const line of lines) {
    if (!isDiffCodeLine(line)) continue;
    if (line.oldLine !== undefined) before += line.text.length + 1;
    if (line.newLine !== undefined) after += line.text.length + 1;
    if (before > limit && after > limit) break;
  }
  return { before: before > 0 && before <= limit, after: after > 0 && after <= limit };
}

export function highlightDiffLines(
  lines: readonly DiffLine[],
  afterParser: Language["parser"] | null,
  style: Highlighter,
  beforeParser = afterParser,
) {
  const before = new Map<DiffCodeLine, DiffToken[]>();
  const after = new Map<DiffCodeLine, DiffToken[]>();
  const hunk: DiffCodeLine[] = [];

  function highlightSide(
    code: DiffCodeLine[],
    output: Map<DiffCodeLine, DiffToken[]>,
    parser: Language["parser"] | null,
  ) {
    if (!parser) return;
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
      beforeParser,
    );
    highlightSide(
      hunk.filter((item) => item.newLine !== undefined),
      after,
      afterParser,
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
export function foldDiff(lines: readonly DiffLine[], expanded: ReadonlySet<string>) {
  const compact: DiffLine[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (line.kind !== "context") {
      compact.push(line);
      i++;
      continue;
    }
    let end = i + 1;
    while (lines[end]?.kind === "context") end++;
    const from = i + 3,
      to = end - 3;
    const id = String(line.oldLine) + "-" + line.newLine;
    if (to - from > 1 && !expanded.has(id)) {
      compact.push(
        ...lines.slice(i, from),
        { kind: "fold", text: id, count: to - from },
        ...lines.slice(to, end),
      );
    } else compact.push(...lines.slice(i, end));
    i = end;
  }
  return compact;
}

export function stageKey(line: DiffLine) {
  if (line.kind === "added") return "+" + line.newLine;
  if (line.kind === "removed") return "-" + line.oldLine;
  return "";
}

export function blockLines(layout: LinkedDiffLayout, index: number) {
  const block = layout.blocks[index];
  if (!block) return [];
  return (["before", "after"] as const).flatMap((side) =>
    layout.rows[side]
      .slice(...block[side])
      .map(stageKey)
      .filter(Boolean),
  );
}
