import { countColumn } from "@codemirror/state";
import {
  HighlightStyle,
  LanguageDescription,
  defaultHighlightStyle,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Decoration, EditorView, ViewPlugin, type DecorationSet } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";

export const fileHighlightLimit = 256 * 1024;

export function fileLanguage(path: string) {
  const filename = path.split(/[\\/]/).at(-1) ?? path;
  return (
    LanguageDescription.matchFilename(languages, filename) ??
    LanguageDescription.matchFilename(languages, filename.toLowerCase())
  );
}

export function isCodeFile(path: string) {
  const language = fileLanguage(path);
  return !!language && language.name !== "Markdown";
}

function guides(view: EditorView): DecorationSet {
  const lines = new Set<number>();
  const marks = [];
  const step = countColumn(view.state.facet(indentUnit), view.state.tabSize) || 2;
  // Decorate visible leading whitespace only; never insert characters into the document.
  // 只装饰可见行的前导空白，不向文档插入字符。
  for (const { from, to } of view.visibleRanges) {
    for (let at = view.state.doc.lineAt(from).from; at <= to;) {
      const line = view.state.doc.lineAt(at);
      if (!lines.has(at)) {
        lines.add(at);
        const whitespace = /^[\t ]+/.exec(line.text)?.[0] ?? "";
        const columns = countColumn(whitespace, view.state.tabSize);
        if (columns)
          marks.push(
            Decoration.line({
              class: "cm-file-indent",
              attributes: {
                style: `--file-indent-width: ${columns}ch; --file-indent-step: ${step}ch`,
              },
            }).range(at),
          );
      }
      if (line.to === view.state.doc.length) break;
      at = line.to + 1;
    }
  }
  return Decoration.set(marks, true);
}

export const fileIndentGuides = ViewPlugin.define(
  (view) => ({
    decorations: guides(view),
    update(update) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.startState.tabSize !== update.state.tabSize ||
        update.startState.facet(indentUnit) !== update.state.facet(indentUnit)
      )
        this.decorations = guides(update.view);
    },
  }),
  { decorations: (plugin) => plugin.decorations },
);

export function fileCodeAppearance(light: boolean) {
  return [
    syntaxHighlighting(
      HighlightStyle.define([
        ...(light ? defaultHighlightStyle : oneDarkHighlightStyle).specs,
        { tag: tags.keyword, color: light ? "#9b2376" : "#df9af0" },
        {
          tag: [tags.string, tags.special(tags.string), tags.quote, tags.content],
          color: light ? "#21663d" : "#a4d69a",
        },
        {
          tag: [tags.number, tags.bool, tags.null, tags.atom],
          color: light ? "#97501b" : "#efbd83",
        },
        {
          tag: [tags.propertyName, tags.definition(tags.variableName)],
          color: light ? "#155e9a" : "#83c9f4",
        },
        { tag: [tags.typeName, tags.className], color: light ? "#7553a1" : "#d4b3f4" },
        { tag: tags.function(tags.variableName), color: light ? "#855b0d" : "#e6cf91" },
        { tag: tags.comment, color: light ? "#647266" : "#9ba9a0", fontStyle: "italic" },
        { tag: [tags.meta, tags.operator], color: light ? "#475a71" : "#b6c7dd" },
        {
          tag: tags.invalid,
          textDecoration: "underline wavy",
          color: light ? "#b62b36" : "#ffa4aa",
        },
      ]),
    ),
    EditorView.theme(
      {
        "&": { color: "var(--ui-text)" },
        ".cm-scroller": { lineHeight: "1.6", fontVariantLigatures: "none" },
        ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ui-text)" },
        ".cm-gutters": { color: "var(--ui-muted)", borderRightColor: "var(--ui-border)" },
        ".cm-lineNumbers .cm-gutterElement": { minWidth: "3ch", padding: "0 8px" },
        ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--ui-selected)" },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
          backgroundColor: light ? "#527fa63b" : "#93b8e34d",
        },
        ".cm-selectionMatch": { backgroundColor: light ? "#527fa625" : "#93b8e32b" },
        ".cm-file-indent": {
          backgroundImage: `repeating-linear-gradient(to right, ${light ? "#64748b38" : "#a8b7cc38"} 0 1px, transparent 1px var(--file-indent-step))`,
          backgroundPosition: "12px 0",
          backgroundSize: "var(--file-indent-width) 1.6em",
          backgroundRepeat: "no-repeat",
        },
      },
      { dark: !light },
    ),
  ];
}
