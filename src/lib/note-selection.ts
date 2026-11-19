import { EditorSelection, type EditorState } from "@codemirror/state";

export type NoteSelectionAction = "json" | "upper" | "lower";

const noteSizeLimit = 2 * 1024 * 1024;

function formatJson(source: string) {
  if (source.length > noteSizeLimit) throw new RangeError();
  JSON.parse(source);
  // Keep the original tokens so formatting preserves exact numbers and duplicate keys.
  // 保留原始词元，使格式化保留精确数字及重复键。
  const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s"{}\[\],:]+/g);
  let output = "";
  let depth = 0;
  let previous = "";
  for (const [token] of tokens) {
    const closing = token === "}" || token === "]";
    const afterOpening = previous === "{" || previous === "[";
    if (closing) depth -= 1;
    const newline = previous === "," || (afterOpening && !closing) || (closing && !afterOpening);
    const padding = newline ? depth * 2 + 1 : previous === ":" ? 1 : 0;
    if (output.length + padding + token.length > noteSizeLimit) throw new RangeError();
    if (newline) output += "\n" + "  ".repeat(depth);
    else if (padding) output += " ";
    output += token;
    if (token === "{" || token === "[") depth += 1;
    previous = token;
  }
  return output;
}

export function noteSelectionChange(state: EditorState, action: NoteSelectionAction) {
  let length = state.doc.length;
  const result = state.changeByRange((range) => {
    if (range.empty) return { range };
    const text = state.sliceDoc(range.from, range.to);
    const insert =
      action === "json"
        ? formatJson(text)
        : action === "upper"
          ? text.toUpperCase()
          : text.toLowerCase();
    if (insert === text) return { range };
    length += insert.length - text.length;
    if (length > noteSizeLimit) throw new RangeError();
    const end = range.from + insert.length;
    return {
      changes: { from: range.from, to: range.to, insert },
      range:
        range.anchor <= range.head
          ? EditorSelection.range(range.from, end)
          : EditorSelection.range(end, range.from),
    };
  });
  if (
    !result.changes.empty &&
    new TextEncoder().encode(result.changes.apply(state.doc).toString()).length > noteSizeLimit
  ) {
    throw new RangeError();
  }
  return result;
}
