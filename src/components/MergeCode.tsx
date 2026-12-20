import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, Decoration, keymap, lineNumbers } from "@codemirror/view";
import { history, defaultKeymap, historyKeymap, undo, redo } from "@codemirror/commands";
import { fileLanguage, fileCodeAppearance, fileHighlightLimit } from "../lib/file-code";
import { applyEdits, normalized, type Block, type TextEdit } from "../lib/git-conflicts";

export type MergeHandle = {
  replace: (from: number, to: number, insert: string) => void;
  jump: (offset: number) => void;
  history: (back: boolean) => void;
};
type Props = {
  initial: string;
  label: string;
  path: string;
  active?: Block;
  busy?: boolean;
  ref?: Ref<MergeHandle>;
  update?: (next: string) => void;
};
function marks(state: EditorState, block?: Block) {
  if (!block || block.to > state.doc.length) return [];
  const start = state.doc.lineAt(block.from).number,
    end = state.doc.lineAt(Math.max(0, block.to - 1)).number;
  const divider = state.doc.lineAt(block.divider).number;
  const base = block.ancestor === undefined ? divider : state.doc.lineAt(block.ancestor).number;
  const ranges = [];
  const markers = new Set([start, base, divider, end]);
  const lines =
    end - start > 3500 ? markers : Array.from({ length: end - start + 1 }, (_, i) => start + i);
  for (const index of lines) {
    const part = markers.has(index)
      ? "mark"
      : index < base
        ? "ours"
        : index < divider
          ? "base"
          : "theirs";
    ranges.push(Decoration.line({ class: "merge-code-" + part }).range(state.doc.line(index).from));
  }
  return EditorView.decorations.of(Decoration.set(ranges));
}
function show(view: EditorView, offset: number) {
  if (offset < 0 || offset > view.state.doc.length) return;
  view.dispatch({
    selection: { anchor: offset },
    effects: EditorView.scrollIntoView(offset, { y: "center" }),
  });
}
export function MergeCode({ ref, initial, path, label, active, update, busy }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const changed = useRef(update);
  const highlight = useRef(new Compartment());
  const lock = useRef(new Compartment());
  const mutable = !!update;
  changed.current = update;
  useImperativeHandle(
    ref,
    () => ({
      replace(from, to, insert) {
        const view = editor.current;
        if (!view) return;
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          userEvent: "input.merge",
        });
        view.focus();
      },
      jump(offset) {
        if (editor.current) show(editor.current, offset);
      },
      history(back) {
        const view = editor.current;
        if (view) (back ? undo : redo)(view);
      },
    }),
    [],
  );
  useLayoutEffect(() => {
    const parent = element.current;
    if (!parent) return;
    let raw = initial;
    const light = document.documentElement.dataset.appearance === "light";
    const language = new Compartment();
    const syntax = initial.length < fileHighlightLimit ? fileLanguage(path) : null;
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: normalized(initial),
        extensions: [
          fileCodeAppearance(light),
          lineNumbers(),
          language.of([]),
          highlight.current.of([]),
          lock.current.of([EditorState.readOnly.of(!mutable), EditorView.editable.of(mutable)]),
          EditorView.contentAttributes.of({
            "aria-label": label,
            spellcheck: "false",
            autocorrect: "off",
            autocapitalize: "off",
          }),
          ...(mutable
            ? [
                history(),
                keymap.of([...defaultKeymap, ...historyKeymap]),
                EditorView.updateListener.of((event) => {
                  if (!event.docChanged) return;
                  const edits: TextEdit[] = [];
                  event.changes.iterChanges((from, to, _a, _b, text) =>
                    edits.push({ from, to, insert: text.toString() }),
                  );
                  raw = applyEdits(raw, edits);
                  changed.current?.(raw);
                }),
              ]
            : []),
        ],
      }),
    });
    editor.current = view;
    if (active) show(view, active.from);
    if (syntax)
      void syntax
        .load()
        .then((support) => {
          if (editor.current === view) view.dispatch({ effects: language.reconfigure(support) });
        })
        .catch(() => parent.toggleAttribute("data-plain-code", true));
    return () => {
      view.destroy();
      if (editor.current === view) editor.current = null;
    };
  }, [initial, path, label, mutable]);
  useLayoutEffect(() => {
    const view = editor.current;
    if (view) view.dispatch({ effects: highlight.current.reconfigure(marks(view.state, active)) });
  }, [active, initial, path, label]);
  useLayoutEffect(() => {
    const view = editor.current;
    if (view)
      view.dispatch({
        effects: lock.current.reconfigure([
          EditorState.readOnly.of(!mutable || !!busy),
          EditorView.editable.of(mutable && !busy),
        ]),
      });
  }, [mutable, busy, initial, path, label]);
  return <div ref={element} className="merge-code" />;
}
