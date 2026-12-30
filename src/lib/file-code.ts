import { countColumn, RangeSet, type Range } from "@codemirror/state";
import {
  HighlightStyle,
  LanguageDescription,
  LRLanguage,
  LanguageSupport,
  foldState,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  GutterMarker,
  gutterLineClass,
} from "@codemirror/view";
import { styleTags, tags } from "@lezer/highlight";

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

const javaSupport = new WeakMap<LanguageSupport, LanguageSupport>();

export function fileSyntaxSupport(mode: LanguageDescription, support: LanguageSupport) {
  if (mode.name !== "Java" || !(support.language instanceof LRLanguage)) return support;
  const cached = javaSupport.get(support);
  if (cached) return cached;
  // Color the annotation name together with @, leaving its arguments to the Java parser.
  // 注解名与 @ 使用相同颜色，参数仍由 Java 解析器按原语法处理。
  const java = support.language.configure({
    props: [
      styleTags({
        "Annotation MarkerAnnotation Annotation/Identifier MarkerAnnotation/Identifier Annotation/ScopedIdentifier! MarkerAnnotation/ScopedIdentifier!":
          tags.annotation,
        PrimitiveType: tags.keyword,
      }),
    ],
  });
  const configured = new LanguageSupport(java, support.support);
  javaSupport.set(support, configured);
  return configured;
}

const indentSampleSize = 8192;

export function guideStep(view: Pick<EditorView, "state">) {
  const { doc, tabSize } = view.state;
  const fallback = countColumn(view.state.facet(indentUnit), tabSize) || 2;
  // Sample a bounded prefix for display without changing Tab or automatic indentation.
  // 只在文件开头有限范围内推断参考线间隔，不影响 Tab 或自动缩进。
  const counts = new Map<number, number>();
  let previous = 0;
  for (const line of doc.sliceString(0, indentSampleSize).split("\n", 180)) {
    const match = /^([ \t]*)\S/.exec(line);
    if (!match || /^\s*\*(?:\s|\/|$)/.test(line)) continue;
    const next = countColumn(match[1], tabSize);
    const delta = next - previous;
    if (delta > 0 && delta <= 8) counts.set(delta, (counts.get(delta) ?? 0) + 1);
    previous = next;
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? fallback;
}

function guides(view: EditorView, step: number): DecorationSet {
  const lines = new Set<number>();
  const marks = [];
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
  (view) => {
    const step = guideStep(view);
    return {
      step,
      decorations: guides(view, step),
      update(update) {
        const indentChanged =
          update.startState.tabSize !== update.state.tabSize ||
          update.startState.facet(indentUnit) !== update.state.facet(indentUnit);
        if (!indentChanged && !update.docChanged && !update.viewportChanged) return;
        if (
          indentChanged ||
          (update.docChanged && update.changes.touchesRange(0, indentSampleSize))
        )
          this.step = guideStep(update.view);
        this.decorations = guides(update.view, this.step);
      },
    };
  },
  { decorations: (plugin) => plugin.decorations },
);

const foldedMarker = new (class extends GutterMarker {
  elementClass = "cm-file-folded";
})();
export const fileFoldMarkers = gutterLineClass.compute([foldState], (state) => {
  const markers: Range<GutterMarker>[] = [];
  for (let cursor = state.field(foldState).iter(); cursor.value; cursor.next())
    markers.push(foldedMarker.range(state.doc.lineAt(cursor.from).from));
  return RangeSet.of(markers);
});

export function fileCodeHighlightStyle(light: boolean) {
  return HighlightStyle.define([
    {
      tag: [tags.variableName, tags.propertyName, tags.name],
      color: light ? "#202939" : "#e1e5ed",
    },
    { tag: tags.paren, class: "file-parens" },
    {
      tag: tags.definition(tags.variableName),
      color: light ? "#202939" : "#e1e5ed",
      "&:has(+ .file-parens)": { color: light ? "#185f9b" : "#94c8fa" },
    },
    { tag: [tags.typeName, tags.className, tags.namespace], color: light ? "#2b3f5d" : "#dbe1ec" },
    { tag: [tags.operator, tags.punctuation, tags.meta], color: light ? "#475a71" : "#b2bdca" },
    {
      tag: [tags.keyword, tags.modifier, tags.definitionKeyword, tags.self, tags.tagName],
      color: light ? "#7444b0" : "#bfa8ff",
    },
    {
      tag: [
        tags.function(tags.variableName),
        tags.function(tags.propertyName),
        tags.definition(tags.function(tags.variableName)),
        tags.attributeName,
      ],
      color: light ? "#185f9b" : "#94c8fa",
    },
    { tag: [tags.annotation, tags.processingInstruction], color: light ? "#935409" : "#f1be72" },
    {
      tag: [tags.string, tags.special(tags.string), tags.quote, tags.content, tags.regexp],
      color: light ? "#327044" : "#a1d79b",
    },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: light ? "#9b421c" : "#f6a777" },
    { tag: tags.comment, color: light ? "#576779" : "#8d9fac", fontStyle: "normal" },
    { tag: [tags.heading, tags.strong], fontWeight: "600" },
    { tag: tags.link, textDecoration: "underline" },
    {
      tag: tags.invalid,
      textDecoration: "underline wavy",
      color: light ? "#b62b36" : "#ffa4aa",
    },
  ]);
}

export function fileCodeAppearance(light: boolean) {
  return [
    syntaxHighlighting(fileCodeHighlightStyle(light)),
    EditorView.theme(
      {
        "&": { color: "var(--code-text)", fontWeight: "400" },
        ".cm-scroller": { lineHeight: "1.64", fontVariantLigatures: "none" },
        ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ui-text)" },
        ".cm-gutters": { color: "var(--code-muted)" },
        ".cm-foldGutter:not(:hover) .cm-gutterElement:not(.cm-file-folded) span": { opacity: "0" },
        ".cm-lineNumbers .cm-gutterElement": { minWidth: "3ch", padding: "0 8px" },
        ".cm-activeLine": { backgroundColor: light ? "#3857780d" : "#9ab5e010" },
        ".cm-activeLineGutter": { backgroundColor: "var(--code-line)", color: "var(--code-text)" },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
          backgroundColor: light ? "#527fa63b" : "#93b8e34d",
        },
        ".cm-selectionMatch": { backgroundColor: light ? "#527fa625" : "#93b8e32b" },
        ".cm-file-indent": {
          backgroundImage: `repeating-linear-gradient(to right, ${light ? "#64748b38" : "#a8b7cc38"} 0 1px, transparent 1px var(--file-indent-step))`,
          backgroundPosition: "12px 0",
          backgroundSize: "var(--file-indent-width) 1.64em",
          backgroundRepeat: "no-repeat",
        },
      },
      { dark: !light },
    ),
  ];
}
