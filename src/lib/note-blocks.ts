import { EditorSelection } from "@codemirror/state";
import type { ChangeSet, EditorState } from "@codemirror/state";
import { documentText } from "./file-document.ts";

export type NoteLineBlock =
  "text" | "h1" | "h2" | "h3" | "h4" | "bullet" | "ordered" | "task" | "quote";
export type NoteBlock =
  | { kind: NoteLineBlock | "divider" }
  | { kind: "annotation"; placeholder: string }
  | { kind: "details"; title: string }
  | { kind: "table"; headers: [string, string] }
  | { kind: "code"; language: string }
  | { kind: "link"; label: string; href: string };

const lineMarker =
  /^(#{1,6}(?:[ \t]+|$)|(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\](?:[ \t]+|$))?|>[ \t]?)/;
const noteLink = /^(?:ubench|uterm)-note:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;

export function linkedNoteId(href: string) {
  return noteLink.exec(href)?.[1].toLowerCase() ?? null;
}

export function externalNoteUrl(value: string) {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed) || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.hostname && (url.protocol === "https:" || url.protocol === "http:")
      ? url.href.replace(/[()\\<>]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase())
      : null;
  } catch {
    return null;
  }
}

function selection(state: EditorState, changes: ChangeSet, anchor: number, head = anchor) {
  const ranges = state.selection.map(changes).ranges.slice();
  ranges[state.selection.mainIndex] = EditorSelection.range(anchor, head);
  return EditorSelection.create(ranges, state.selection.mainIndex);
}

function lineBlock(state: EditorState, kind: NoteLineBlock, first: number, last: number) {
  const edits = [];
  let number = 1;
  for (let index = first; index <= last; index += 1) {
    const line = state.doc.line(index);
    if (first !== last && !line.text.trim()) continue;
    const indent = line.text.match(/^[ \t]*/)?.[0].length ?? 0;
    const marker = line.text.slice(indent).match(lineMarker)?.[0] ?? "";
    const checked = marker.match(/\[([ xX])\]/)?.[1].toLowerCase() ?? " ";
    const prefixes = {
      text: "",
      h1: "# ",
      h2: "## ",
      h3: "### ",
      h4: "#### ",
      bullet: "- ",
      ordered: String(number) + ". ",
      task: "- [" + checked + "] ",
      quote: "> ",
    };
    const insert = prefixes[kind];
    if (marker !== insert)
      edits.push({ from: line.from + indent, to: line.from + indent + marker.length, insert });
    number += 1;
  }
  const changes = state.changes(edits);
  const { anchor, head } = state.selection.main;
  const map = (pos: number) => changes.mapPos(pos, 1);
  return { changes, selection: selection(state, changes, map(anchor), map(head)) };
}

function paddedBlock(
  state: EditorState,
  from: number,
  to: number,
  text: string,
  start: number,
  length = 0,
) {
  const left = state.sliceDoc(Math.max(0, from - 2), from);
  const right = state.sliceDoc(to, Math.min(state.doc.length, to + 2));
  const before = !left || left.endsWith("\n\n") ? "" : left.endsWith("\n") ? "\n" : "\n\n";
  const after = !right || right.startsWith("\n\n") ? "" : right.startsWith("\n") ? "\n" : "\n\n";
  const changes = state.changes({ from, to, insert: before + text + after });
  const anchor = from + before.length + start;
  return { changes, selection: selection(state, changes, anchor, anchor + length) };
}

export function noteBlockChange(state: EditorState, block: NoteBlock) {
  const range = state.selection.main;
  const first = state.doc.lineAt(range.from);
  const last = state.doc.lineAt(range.empty ? range.to : range.to - 1);
  switch (block.kind) {
    case "text":
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "bullet":
    case "ordered":
    case "task":
    case "quote":
      return lineBlock(state, block.kind, first.number, last.number);
    case "table": {
      const [firstHeader, secondHeader] = block.headers;
      const table =
        "| " + firstHeader + " | " + secondHeader + " |\n| --- | --- |\n|  |  |\n|  |  |";
      return paddedBlock(state, last.to, last.to, table, 2, firstHeader.length);
    }
    case "divider":
      return paddedBlock(state, last.to, last.to, "---", 3);
    case "link": {
      const label = block.label.replace(/[\\[\]*_<>`&!~]/g, "\\$&");
      const link = "[" + label + "](" + block.href + ")";
      return paddedBlock(state, last.to, last.to, link, link.length);
    }
  }

  const from = range.empty ? last.to : range.from;
  const to = range.empty ? last.to : range.to;
  const content = state.sliceDoc(from, to);
  if (block.kind === "code") {
    let length = 3;
    for (const run of content.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1);
    const fence = "`".repeat(length);
    const opening = fence + block.language + "\n";
    return paddedBlock(
      state,
      from,
      to,
      opening + content + "\n" + fence,
      opening.length,
      content.length,
    );
  }
  const marker = block.kind === "details" ? "> [!DETAILS] " + block.title : "> [!NOTE]";
  const opening = marker + "\n>\n";
  const body = (content || (block.kind === "annotation" ? block.placeholder : ""))
    .split("\n")
    .map((line) => "> " + line)
    .join("\n");
  return block.kind === "details"
    ? paddedBlock(state, from, to, opening + body, "> [!DETAILS] ".length, block.title.length)
    : paddedBlock(state, from, to, opening + body, opening.length + 2, body.length - 2);
}

export function checkNoteBlockSize(
  state: EditorState,
  changes: ChangeSet,
  lineEnding: string,
  bom: boolean,
) {
  const limit = 2 * 1024 * 1024;
  const doc = changes.apply(state.doc);
  if (
    doc.length > limit ||
    new TextEncoder().encode(documentText(doc.toString(), lineEnding)).length + (bom ? 3 : 0) >
      limit
  ) {
    throw new RangeError();
  }
}
