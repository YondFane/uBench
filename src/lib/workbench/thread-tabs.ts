import { redact } from "./context.ts";
import { tx } from "../i18n.ts";
import type { Thread } from "./threads.ts";

export type Direction = "right" | "down";
export type TabLayout = {
  ids: string[];
  selected: string;
  split?: { axis: Direction; pair: [string, string] };
};
export const emptyLayout: TabLayout = { ids: [], selected: "" };

export function readLayout(raw: string | null): TabLayout {
  if (!raw) return emptyLayout;
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value.ids) || !value.ids.every((id: unknown) => typeof id === "string"))
      return emptyLayout;
    const { pair, axis } = value.split ?? {};
    const split =
      (axis === "right" || axis === "down") &&
      Array.isArray(pair) &&
      pair.length === 2 &&
      pair[0] !== pair[1] &&
      pair.every((id) => value.ids.includes(id)) &&
      pair.includes(value.selected)
        ? { axis, pair: [pair[0], pair[1]] as [string, string] }
        : undefined;
    return { ids: [...new Set<string>(value.ids)], selected: value.selected, split };
  } catch {
    return emptyLayout;
  }
}

// Only layout identifiers are persisted. The conversation book owns the current selection.
// 仅持久化布局标识，当前选择以会话记录为准。
export function reconcileTabs(
  layout: TabLayout,
  available: Set<string>,
  active: string,
): TabLayout {
  const ids = layout.ids.filter((id) => available.has(id));
  if (active && !ids.includes(active)) ids.push(active);
  if (
    ids.length === layout.ids.length &&
    layout.selected === active &&
    ids.every((id, i) => id === layout.ids[i])
  )
    return layout;
  let split = layout.split;
  if (split && !split.pair.every((id) => ids.includes(id))) split = undefined;
  if (split && !split.pair.includes(active)) {
    const [first, second] = split.pair;
    split = {
      axis: split.axis,
      pair: first === layout.selected ? [active, second] : [first, active],
    };
  }
  return { ids, selected: active, split };
}

export function closeTab(layout: TabLayout, id: string): TabLayout {
  const index = layout.ids.indexOf(id);
  if (index < 0) return layout;
  const ids = layout.ids.filter((key) => key !== id);
  const other = layout.split?.pair.includes(id)
    ? layout.split.pair.find((key) => key !== id)
    : undefined;
  const selected =
    layout.selected !== id ? layout.selected : (other ?? ids[index] ?? ids.at(-1) ?? "");
  return { ids, selected, split: other ? undefined : layout.split };
}

export function moveTab(layout: TabLayout, source: string, target: string): TabLayout {
  const ids = [...layout.ids];
  const from = ids.indexOf(source),
    to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return layout;
  ids.splice(from, 1);
  ids.splice(to, 0, source);
  return { ...layout, ids };
}

export function tabName(thread: Thread) {
  return thread.title || thread.draft.slice(0, 42) || tx("新建会话");
}

export function chatContext(thread: Thread) {
  const messages = thread.turns.slice(-12).flatMap((turn) => {
    if (turn.archived) return [];
    const question = [turn.prompt, ...(turn.additions ?? [])].filter(Boolean).join("\n");
    return [
      question && tx("用户") + "\n" + question,
      turn.answer && tx("助手") + "\n" + turn.answer,
    ];
  });
  const text = redact(messages.filter(Boolean).join("\n\n"));
  return text.length > 24000 ? "…\n" + text.slice(-23998) : text;
}
