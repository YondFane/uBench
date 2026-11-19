import {
  HighlightStyle,
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { tags } from "@lezer/highlight";

const log = StreamLanguage.define({
  name: "log",
  token(stream) {
    if (stream.eatSpace()) return null;
    if (
      stream.match(
        /^(?:\d{4}[-/]\d{2}[-/]\d{2}[T ])?\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?(?![\w:])/,
      )
    )
      return "comment";
    if (stream.match(/^(?:TRACE|DEBUG)\b/)) return "meta";
    if (stream.match(/^INFO\b/)) return "keyword";
    if (stream.match(/^(?:WARN|WARNING)\b/)) return "atom";
    if (stream.match(/^(?:ERROR|FATAL|CRITICAL)\b/)) return "invalid";
    if (!stream.eatWhile(/[\w$]/)) stream.next();
    return null;
  },
});

export const darkLogHighlighting = syntaxHighlighting(
  HighlightStyle.define([{ tag: tags.invalid, class: "note-code-error" }], {
    scope: log,
    themeType: "dark",
  }),
);

export const noteCodeNames = [
  "JSON",
  "JavaScript",
  "TypeScript",
  "Python",
  "Java",
  "Shell",
  "SQL",
  "YAML",
];
const codeLanguages = [
  LanguageDescription.of({ name: "Log", alias: ["logs"], support: new LanguageSupport(log) }),
  ...languages.filter(({ name }) => noteCodeNames.includes(name)),
];

export function noteCodeLanguage(info: string) {
  const [label] = info.trim().toLowerCase().split(/\s+/, 1);
  return (
    LanguageDescription.matchLanguageName(codeLanguages, label, false) ??
    codeLanguages.find(({ extensions }) => extensions.includes(label)) ??
    null
  );
}
