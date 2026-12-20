import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits, blockResult, normalized, scanConflicts } from "../src/lib/git-conflicts.ts";

test("two- and three-way conflict blocks preserve file edits, section order, width and missing final newline", () => {
  const raw =
    "\ufeff<<<<<<< HEAD\r\nleft\r\n||||||| base\r\nold\r\n=======\r\nright\r\n>>>>>>> feature\r\nkeep this edit\n<<<<<<<< local\n========\nvalue\n>>>>>>>> other";
  const result = scanConflicts(normalized(raw));
  assert.equal(result.broken, false);
  assert.equal(result.blocks.length, 2);
  const [first, last] = result.blocks;
  assert.equal(first.base, "old\n");
  assert.equal(first.ours, "left\n");
  assert.equal(blockResult(first, "reverse"), "right\nleft\n");
  assert.equal(blockResult(first, "both"), "left\nright\n");
  assert.equal(last.ours, "");
  assert.equal(last.theirs, "value\n");
  assert.equal(last.base, null);
  const picked = applyEdits(raw, [
    { from: first.from, to: first.to, insert: blockResult(first, "both") },
    { from: last.from, to: last.to, insert: blockResult(last, "ours") },
  ]);
  assert.equal(picked, "\ufeffleft\r\nright\r\nkeep this edit\n");
  assert.deepEqual(scanConflicts(picked), { blocks: [], broken: false });
});
test("mixed endings survive manual edits at multiple offsets", () => {
  const raw = "one\r\ntwo\r\nthree\nfour";
  const next = applyEdits(raw, [
    { from: 4, to: 7, insert: "TWO\n++" },
    { from: 14, to: 18, insert: "FOUR" },
  ]);
  assert.equal(next, "one\r\nTWO\r\n++\r\nthree\nFOUR");
  assert.equal(normalized(next), "one\nTWO\n++\nthree\nFOUR");
});
test("incomplete and nested markers cannot be marked as resolved", () => {
  for (const text of [
    "<<<<<<< HEAD",
    "<<<<<<< HEAD\nx\n=======\ny",
    "<<<<<<< HEAD\n<<<<<<< nested\n=======\n>>>>>>> b\n>>>>>>> a",
    ">>>>>>> incoming\n",
    "<<<<<<< HEAD\n=======\n>>>>>>>> wrong\n",
    "|||||||",
    "\ufeff<<<<<<< broken\n-------\n>>>>>>> incoming",
  ]) {
    assert.ok(scanConflicts(text).broken, text);
  }
  assert.equal(scanConflicts("Heading\n=======\nconst left = '<<<<<<<';\n").broken, false);
});
test("an orphan conflict divider in code blocks staging without rejecting existing separators or headings", () => {
  const file = { path: "code.ts", ours: "left\n", theirs: "right\n", base: null };
  assert.equal(scanConflicts("left\n=======\nright\n", 7, file).broken, true);
  assert.equal(scanConflicts("left\n====\nright\n", 4, file).broken, true);
  assert.equal(scanConflicts("heading\n=======\n", 7, { ...file, path: "Guide.MD" }).broken, false);
  assert.equal(
    scanConflicts("left\n=======\n", 7, { ...file, ours: "left\n=======\n" }).broken,
    false,
  );
});
test("selecting a side or both produces the expected whole-file result with adjacent blocks", () => {
  let current =
    "before\n<<<<<<< a\napple\n=======\npear\n>>>>>>> b\n<<<<<<< a\nrose\n=======\nlily\n>>>>>>> b\nafter";
  const resolve = (choice) => {
    const block = scanConflicts(current).blocks[0];
    current = applyEdits(current, [
      { from: block.from, to: block.to, insert: blockResult(block, choice) },
    ]);
  };
  resolve("theirs");
  resolve("reverse");
  assert.equal(current, "before\npear\nlily\nrose\nafter");
});

test("configured short markers resolve as blocks without changing the usual seven-character minimum", () => {
  const input = "<<<< HEAD\nours\n|||| base\nold\n====\ntheirs\n>>>> incoming\n";
  const block = scanConflicts(input, 4).blocks[0];
  assert.equal(block.base, "old\n");
  assert.equal(blockResult(block, "both"), "ours\ntheirs\n");
  assert.equal(scanConflicts(input).blocks.length, 0);
  assert.equal(scanConflicts(input.slice(0, -14), 4).broken, true);
});
