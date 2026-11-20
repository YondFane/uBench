import { tx } from "./i18n.ts";
import type { NoteBlock } from "./note-blocks.ts";

export const markdownCommands = [
  ["text", "文本", "Mod+Alt+Digit0"],
  ["h1", 1, "Mod+Alt+Digit1"],
  ["h2", 2, "Mod+Alt+Digit2"],
  ["h3", 3, "Mod+Alt+Digit3"],
  ["h4", 4, "Mod+Alt+Digit4"],
  ["bullet", "项目符号列表", "Mod+Alt+Digit5"],
  ["ordered", "有序列表", "Mod+Alt+Digit6"],
  ["task", "待办事项", "Mod+Alt+Digit7"],
  ["details", "折叠列表", "Mod+Alt+KeyJ"],
  ["annotation", "标注", "Mod+Alt+KeyA"],
  ["quote", "引用", "Mod+Alt+Digit8"],
  ["table", "表格", "Mod+Alt+KeyT"],
  ["divider", "分隔线", "Mod+Alt+KeyE"],
  ["code", "代码", "Mod+Alt+Digit9"],
] as const satisfies readonly (readonly [
  Exclude<NoteBlock["kind"], "link">,
  string | number,
  string,
])[];

export type MarkdownCommandId = (typeof markdownCommands)[number][0];

export function markdownCommandTitle(title: (typeof markdownCommands)[number][1]): string {
  return typeof title === "number" ? tx("标题 {p0}", { p0: title }) : tx(title);
}

export function markdownBlock(kind: Exclude<MarkdownCommandId, "code">): NoteBlock {
  switch (kind) {
    case "details":
      return { kind, title: tx("折叠标题") };
    case "annotation":
      return { kind, placeholder: tx("在此输入标注") };
    case "table":
      return { kind, headers: [tx("列 {p0}", { p0: 1 }), tx("列 {p0}", { p0: 2 })] };
    default:
      return { kind };
  }
}
