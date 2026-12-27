import assert from "node:assert/strict";
import test from "node:test";
import {
  chatContext,
  closeTab,
  emptyLayout,
  moveTab,
  readLayout,
  reconcileTabs,
} from "../src/lib/workbench/thread-tabs.ts";

const layout = {
  ids: ["a", "b", "c"],
  selected: "b",
  split: { axis: "right", pair: ["a", "b"] },
};

test("tab restore ignores stale IDs, invalid split pairs and repeated entries", () => {
  for (const raw of [null, "corrupted", "{}", '{"ids":[false]}'])
    assert.deepEqual(readLayout(raw), emptyLayout);
  const restored = readLayout(JSON.stringify({ ...layout, ids: ["a", "a", "b", "c"] }));
  assert.deepEqual(restored, layout);
  assert.equal(readLayout(JSON.stringify({ ...layout, selected: "c" })).split, undefined);
  const current = reconcileTabs(restored, new Set(["a", "c", "new"]), "new");
  assert.deepEqual(current.ids, ["a", "c", "new"]);
  assert.equal(current.split, undefined);
  assert.equal(current.selected, "new");
  assert.equal(reconcileTabs(current, new Set(current.ids), "new"), current);
});
test("switching replaces only the focused pane, closing a pane keeps its neighbor", () => {
  const select = (id) => reconcileTabs(layout, new Set(layout.ids), id);
  assert.deepEqual(select("a").split, layout.split);
  assert.deepEqual(select("c").split.pair, ["a", "c"]);
  assert.deepEqual(reconcileTabs(select("a"), new Set(layout.ids), "c").split.pair, ["c", "b"]);
  assert.deepEqual(closeTab(layout, "b"), { ids: ["a", "c"], selected: "a", split: undefined });
  assert.equal(closeTab(layout, "a").selected, "b");
  assert.equal(closeTab(layout, "c").split, layout.split);
  assert.equal(closeTab({ ids: ["a"], selected: "a" }, "a").selected, "");
  assert.equal(closeTab(layout, "missing"), layout);
});
test("reordering tabs does not alter selection or visible panes", () => {
  assert.deepEqual(moveTab(layout, "c", "a"), { ...layout, ids: ["c", "a", "b"] });
  assert.deepEqual(moveTab(layout, "a", "c"), { ...layout, ids: ["b", "c", "a"] });
  assert.equal(moveTab(layout, "a", "absent"), layout);
  assert.deepEqual(layout.ids, ["a", "b", "c"]);
});
test("chat copies use redacted recent messages and exclude drafts, commands and attachments", () => {
  const turns = [
    { prompt: "oldest" },
    ...Array.from({ length: 10 }, () => ({ prompt: "example" })),
    { prompt: "hidden", archived: true },
    {
      prompt: "Review this",
      additions: ["include tests"],
      answer: "All done\nAuthorization: Bearer private-secret",
      log: "hidden",
      files: [{ patch: "hidden" }],
    },
  ];
  const copy = chatContext({ turns, draft: "private", attachments: [{ text: "hidden" }] });
  assert.match(copy, /Review this\ninclude tests/);
  assert.match(copy, /All done/);
  assert.doesNotMatch(copy, /oldest|hidden|private/);
  assert.equal(chatContext({ turns: [{ answer: "z".repeat(26000) }] }).length, 24000);
});
