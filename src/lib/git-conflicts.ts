import { tx, localizeMessage } from "./i18n.ts";

export type ConflictList = {
  root: string;
  branch: string;
  head: string;
  merge: string | null;
  cherryPick?: boolean;
  message: string;
  token: string;
  conflicts: string[];
  outside: number;
  staged: string[];
  markerPaths: string[];
  reviewPaths: string[];
  markerError: string | null;
  blocked: string | null;
};
export type ConflictFile = {
  path: string;
  token: string;
  base: string | null;
  ours: string | null;
  theirs: string | null;
  working: string | null;
  markerSize: number;
};
export type Block = {
  from: number;
  to: number;
  ours: string;
  theirs: string;
  base: string | null;
  divider: number;
  ancestor?: number;
};
export type Scan = { blocks: Block[]; broken: boolean };
export const normalized = (text: string) => text.replaceAll("\r\n", "\n");

export function scanConflicts(text: string, markerSize = 7, file?: ConflictFile): Scan {
  const blocks: Block[] = [];
  let open:
    | {
        from: number;
        size: number;
        start: number;
        ancestor?: number;
        base?: number;
        divider?: number;
        theirs?: number;
      }
    | undefined;
  let broken = false;
  let dividers = 0;
  for (const match of text.matchAll(/^(\ufeff?)(<+|\|+|=+|>+)(?:[ \t][^\r\n]*)?(?:\r?\n|$)/gm)) {
    const marker = match[2],
      kind = marker[0],
      size = marker.length;
    if (size < Math.min(7, markerSize)) continue;
    const from = match.index + match[1].length;
    const start = match.index + match[0].length;
    if (kind === "=") {
      if (match[0].trim() !== marker) continue;
      if (!open) {
        if (size === markerSize || size === 7) dividers++;
        continue;
      }
    }
    if (kind === "<" && !open) open = { from, size, start };
    else if (!open || open.size !== size) {
      broken = true;
    } else if (kind === "|" && open.ancestor === undefined && open.divider === undefined) {
      open.ancestor = from;
      open.base = start;
    } else if (kind === "=" && open.divider === undefined) {
      open.divider = from;
      open.theirs = start;
    } else if (kind === ">" && open.theirs !== undefined && open.divider !== undefined) {
      blocks.push({
        from: open.from,
        to: start,
        ours: text.slice(open.start, open.ancestor ?? open.divider),
        base: open.base === undefined ? null : text.slice(open.base, open.divider),
        theirs: text.slice(open.theirs, from),
        ancestor: open.ancestor,
        divider: open.divider,
      });
      open = undefined;
    } else broken = true;
  }
  if (dividers && file && !/\.(?:md|markdown|mdx|rst|adoc|txt)$/i.test(file.path)) {
    const existing = [file.ours, file.theirs, file.base].map(
      (side) =>
        [...(side ?? "").matchAll(/^\ufeff?(=+)[\t ]*\r?$/gm)].filter(
          (match) => match[1].length === markerSize || match[1].length === 7,
        ).length,
    );
    if (dividers > Math.max(...existing)) broken = true;
  }
  return { blocks, broken: broken || !!open };
}

export type BlockChoice = "ours" | "theirs" | "both" | "reverse";
export function blockResult(block: Block, choice: BlockChoice) {
  if (choice === "ours" || choice === "theirs") return block[choice];
  return choice === "both" ? block.ours + block.theirs : block.theirs + block.ours;
}

export type TextEdit = { from: number; to: number; insert: string };
// CodeMirror uses LF offsets. Preserve untouched bytes even when the original file mixes CRLF and LF.
// CodeMirror 使用 LF 偏移，原文件混用 CRLF 与 LF 时仍保留未编辑的字节。
export function applyEdits(raw: string, edits: TextEdit[]) {
  let start = 0,
    extra = 0,
    cr = raw.indexOf("\r\n");
  const offset = (at: number) => {
    while (cr !== -1 && cr < at + extra) {
      extra++;
      cr = raw.indexOf("\r\n", cr + 2);
    }
    return at + extra;
  };
  const out: string[] = [];
  for (const e of edits) {
    const from = offset(e.from);
    const to = offset(e.to);
    const next = raw.indexOf("\n", from);
    const nearest = next === -1 ? raw.lastIndexOf("\n", from) : next;
    const insert =
      nearest > 0 && raw[nearest - 1] === "\r" ? e.insert.replaceAll("\n", "\r\n") : e.insert;
    out.push(raw.slice(start, from), insert);
    start = to;
  }
  out.push(raw.slice(start));
  return out.join("");
}

export function conflictError(reason: unknown) {
  const messages: Record<string, string> = {
    GIT_CONFLICT_STALE: tx(
      "分支、暂存区或磁盘内容已变化。当前编辑仍保留，请复制所需内容后重新读取。",
    ),
    GIT_CONFLICT_UNSUPPORTED: tx("此冲突涉及链接、特殊文件、重命名或权限变动，请在终端处理。"),
    GIT_CONFLICT_OUTSIDE: tx("只可处理所选目录内的文件。请打开仓库根目录后继续或中止合并。"),
    GIT_CONFLICT_BINARY: tx("可视化合并只支持不超过 2 MiB 的 UTF-8 文本文件。"),
    GIT_CONFLICT_BUSY: tx("Git 暂存区正忙，请稍后重试。"),
    GIT_CONFLICT_LIMIT: tx("本次变更过多，请在终端完成合并。"),
    GIT_CONFLICT_READONLY: tx("文件是只读的，未保存。"),
    GIT_CONFLICT_MARKERS: tx("仍有冲突标记，请编辑合并结果后再暂存。"),
    GIT_CONFLICT_UNSTAGED: tx("工作区已变化，暂存未成功。请在终端核对文件和暂存区。"),
    GIT_CONFLICT_REMAINING: tx("请先解决所有冲突。"),
    GIT_MERGE_DIRTY: tx("检测到其他未暂存的改动。请先检查工作区，再继续或中止合并。"),
    GIT_MERGE_BLOCKED: tx("当前合并涉及特殊文件、过大的变更或其他 Git 操作。请在终端继续或中止。"),
  };
  const value = reason instanceof Error ? reason.message : String(reason);
  return messages[value] ?? localizeMessage(value);
}
