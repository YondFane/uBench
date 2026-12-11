import type { DiffCodeLine, DiffSplitRow, DiffToken } from "./git-diff";

export type DiffInlineRange = { from: number; to: number };
const segmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;
const meaningful = /[\p{L}\p{N}\p{S}]/u;
const lineLimit = 4096;
const pairCellLimit = 16_384;

export function inlineDiffRanges(rows: readonly DiffSplitRow[]) {
  const ranges = new Map<DiffCodeLine, DiffInlineRange[]>();
  if (!segmenter) return ranges;
  let remainingText = 256 * 1024;
  let remainingCells = 500_000;

  for (const row of rows) {
    if (row.kind !== "pair" || row.left?.kind !== "removed" || row.right?.kind !== "added")
      continue;
    const { left, right } = row;
    if (!left.text || !right.text || left.text === right.text) continue;
    if (left.text.length > lineLimit || right.text.length > lineLimit) continue;
    const size = left.text.length + right.text.length;
    if (size > remainingText || !remainingCells) break;
    remainingText -= size;
    const before = [...segmenter.segment(left.text)];
    const after = [...segmenter.segment(right.text)];
    let start = 0;
    let beforeEnd = before.length;
    let afterEnd = after.length;
    while (start < beforeEnd && start < afterEnd && before[start].segment === after[start].segment)
      start++;
    while (
      beforeEnd > start &&
      afterEnd > start &&
      before[beforeEnd - 1].segment === after[afterEnd - 1].segment
    ) {
      beforeEnd--;
      afterEnd--;
    }

    const width = afterEnd - start + 1;
    const cells = (beforeEnd - start + 1) * width;
    if (cells > pairCellLimit || cells > remainingCells) continue;
    remainingCells -= cells;
    const index = (i: number, j: number) => (i - start) * width + j - start;
    const lengths = new Uint16Array(cells);
    for (let i = beforeEnd - 1; i >= start; i--) {
      for (let j = afterEnd - 1; j >= start; j--) {
        lengths[index(i, j)] =
          before[i].segment === after[j].segment
            ? 1 + lengths[index(i + 1, j + 1)]
            : Math.max(lengths[index(i + 1, j)], lengths[index(i, j + 1)]);
      }
    }

    const removed: DiffInlineRange[] = [];
    const added: DiffInlineRange[] = [];
    const count = (segments: Intl.SegmentData[]) =>
      segments.filter(({ segment }) => meaningful.test(segment)).length;
    let shared = count(before.slice(0, start)) + count(before.slice(beforeEnd));
    let i = start;
    let j = start;
    while (i < beforeEnd || j < afterEnd) {
      if (i < beforeEnd && j < afterEnd && before[i].segment === after[j].segment) {
        shared += Number(meaningful.test(before[i].segment));
        i++;
        j++;
      } else if (
        i < beforeEnd &&
        (j === afterEnd || lengths[index(i + 1, j)] >= lengths[index(i, j + 1)])
      ) {
        appendRange(removed, before[i++]);
      } else {
        appendRange(added, after[j++]);
      }
    }

    // Ordinal pairs can be unrelated when a block contains whole-line edits.
    // 改动块包含整行改写时，按顺序配对的两行可能并不相关。
    if (!shared || shared * 2 < Math.min(count(before), count(after))) continue;
    if (removed.length) ranges.set(left, removed);
    if (added.length) ranges.set(right, added);
  }
  return ranges;
}

function appendRange(ranges: DiffInlineRange[], grapheme: Intl.SegmentData) {
  const from = grapheme.index;
  const to = from + grapheme.segment.length;
  const last = ranges.at(-1);
  if (last?.to === from) last.to = to;
  else ranges.push({ from, to });
}

type DisplayToken = DiffToken & { changed?: boolean };

export function diffDisplayTokens(
  text: string,
  syntax: readonly DiffToken[] | undefined,
  changes: readonly DiffInlineRange[] | undefined,
): readonly DisplayToken[] {
  const tokens = syntax ?? [{ text: text || " ", classes: "" }];
  if (!changes?.length) return tokens;

  const result: DisplayToken[] = [];
  let offset = 0;
  let index = 0;
  for (const token of tokens) {
    const end = offset + token.text.length;
    let from = offset;
    while (from < end) {
      const range = changes[index];
      const changed = range !== undefined && range.from <= from;
      const to = Math.min(end, changed ? range.to : (range?.from ?? end));
      result.push({
        text: token.text.slice(from - offset, to - offset),
        classes: token.classes,
        changed,
      });
      if (changed && to === range.to) index++;
      from = to;
    }
    offset = end;
  }
  return result;
}
