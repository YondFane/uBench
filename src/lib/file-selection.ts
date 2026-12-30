import { EditorState } from "@codemirror/state";
import { showTooltip, type EditorView } from "@codemirror/view";
import { tx } from "./i18n.ts";
import { fileLanguage } from "./file-code.ts";

export function selectedLines(state: EditorState) {
  const { main, ranges } = state.selection;
  if (main.empty || ranges.length !== 1) return null;
  const first = state.doc.lineAt(main.from);
  const last = state.doc.lineAt(main.to);
  const end = main.to === last.from ? last.number - 1 : last.number;
  return { from: main.from, to: main.to, start: first.number, end };
}

export function selectionContext(state: EditorState, path: string) {
  const range = selectedLines(state);
  if (!range) return null;
  const text = state.sliceDoc(range.from, range.to);
  let length = 3;
  for (const ticks of text.matchAll(/`+/g)) length = Math.max(length, ticks[0].length + 1);
  const fence = "`".repeat(length);
  const language =
    fileLanguage(path)
      ?.name.toLowerCase()
      .replace(/\s+files$/, "") ?? "";
  const lines = range.start === range.end ? String(range.start) : range.start + "-" + range.end;
  return (
    path +
    ":" +
    lines +
    "\n\n" +
    fence +
    language +
    "\n" +
    text +
    (text.endsWith("\n") ? "" : "\n") +
    fence
  );
}

export function contextCopyTooltip(copy: (view: EditorView) => void) {
  return showTooltip.compute(["selection", "doc", EditorState.phrases], (state) => {
    const range = selectedLines(state);
    if (!range || range.start === range.end) return null;
    const backward = state.selection.main.head === range.from;
    return {
      pos: state.selection.main.head,
      above: backward,
      create(view) {
        const dom = view.dom.ownerDocument.createElement("button");
        dom.type = "button";
        dom.className = "editor-copy-context";
        dom.textContent = tx("复制上下文");
        dom.onmousedown = (event) => event.preventDefault();
        dom.onclick = () => copy(view);
        return { dom, offset: { x: 10, y: 3 } };
      },
    };
  });
}
