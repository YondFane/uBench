import test from "node:test";
import assert from "node:assert/strict";
import {
  compactDiffFileHeader,
  hasCurrentWorkingDiff,
  highlightDiffLines,
  isStaleWorkingDiffError,
  parseGitDiff,
  sideBySideDiff,
} from "../src/lib/git-diff.ts";
import { fileCodeHighlightStyle, fileLanguage } from "../src/lib/file-code.ts";

test("working diff selection expires without asking the user to refresh", () => {
  const changes = [
    { path: "staged.txt", index: "M", working: " " },
    { path: "working.txt", index: " ", working: "M" },
    { path: "new.txt", index: "?", working: "?" },
  ];

  assert.equal(hasCurrentWorkingDiff(changes, "staged.txt", "staged"), true);
  assert.equal(hasCurrentWorkingDiff(changes, "working.txt", "working"), true);
  assert.equal(hasCurrentWorkingDiff(changes, "new.txt", "staged"), false);
  assert.equal(hasCurrentWorkingDiff(changes, "gone.txt", "working"), false);
  assert.equal(isStaleWorkingDiffError("文件已变化，请刷新列表。"), true);
});

test("aligns unequal replacements and preserves context line numbers", () => {
  const lines = parseGitDiff("@@ -5,3 +8,4 @@\n same\n-old\n+new\n+extra\n end\n");
  assert.deepEqual(
    lines.map(({ kind, oldLine, newLine }) => [kind, oldLine, newLine]),
    [
      ["hunk", undefined, undefined],
      ["context", 5, 8],
      ["removed", 6, undefined],
      ["added", undefined, 9],
      ["added", undefined, 10],
      ["context", 7, 11],
    ],
  );
  const rows = sideBySideDiff(lines);
  assert.equal(rows[1].left.oldLine, 5);
  assert.equal(rows[2].left.text, "old");
  assert.equal(rows[2].right.text, "new");
  assert.equal(rows[3].left, undefined);
  assert.equal(rows[3].right.newLine, 10);
  assert.equal(rows[4].left.oldLine, 7);
  assert.equal(rows[4].right.newLine, 11);
});

test("distinguishes file headers from added text starting with plus signs", () => {
  const rows = sideBySideDiff(
    parseGitDiff(
      "--- /dev/null\r\n+++ b/file\r\n@@ -0,0 +1 @@\r\n+++content\r\n\\ No newline at end of file\r\n",
    ),
  );
  assert.deepEqual(rows[1], { kind: "meta", text: "+++ b/file" });
  assert.equal(rows[3].right.text, "++content");
  assert.equal(rows[3].left, undefined);
  assert.deepEqual(rows[4], { kind: "no-newline", text: "\\ No newline at end of file" });
});

test("compacts a single text patch while keeping meaningful metadata and file boundaries", () => {
  const header = "diff --git a/old.txt b/new.txt\nindex abc123..def456 100644\n";
  const rename = "similarity index 70%\nrename from old.txt\nrename to new.txt\n";
  const body = "--- a/old.txt\n+++ b/new.txt\n@@ -1 +1 @@\n-before\n+++ content\n";
  const text = parseGitDiff(header + rename + body);
  const compact = compactDiffFileHeader(text);
  assert.deepEqual(compact, [...text.slice(2, 5), ...text.slice(7)]);
  assert.equal(sideBySideDiff(compact).at(-1).right.text, "++ content");

  for (const patch of [header + "Binary files differ", header + body + header + body]) {
    const lines = parseGitDiff(patch);
    assert.equal(compactDiffFileHeader(lines), lines);
  }
});

test("preserves binary messages and resets numbers between hunks", () => {
  assert.deepEqual(sideBySideDiff(parseGitDiff("Binary files differ")), [
    { kind: "meta", text: "Binary files differ" },
  ]);
  const rows = sideBySideDiff(parseGitDiff("@@ -1 +1,0 @@\n-gone\n@@ -10 +9 @@\n-old\n+new\n"));
  assert.equal(rows[1].right, undefined);
  assert.equal(rows[3].left.oldLine, 10);
  assert.equal(rows[3].right.newLine, 9);
});

test("end-of-file notices keep a replacement paired and the unified patch in order", () => {
  const notice = "\\ No newline at end of file";
  const lines = parseGitDiff(`@@ -1 +1 @@\n-old\n${notice}\n+new\n${notice}\n`);
  assert.deepEqual(
    lines.map((line) => line.text),
    ["@@ -1 +1 @@", "old", notice, "new", notice],
  );
  const rows = sideBySideDiff(lines);
  assert.equal(rows[1].left, lines[1]);
  assert.equal(rows[1].right, lines[3]);
  assert.deepEqual(rows.slice(2), [lines[2], lines[4]]);
});

test("Python syntax uses each side of a hunk and keeps the original code text", async () => {
  const lines = parseGitDiff(
    '@@ -1,3 +1,3 @@\n def load_file():\n-    return """old\n+    return "new"\n     # context\n@@ -50 +50 @@\n-x = 0\n+x = 1\n',
  );
  const { language } = await fileLanguage("runtime.py").load();
  for (const isLight of [true, false]) {
    const style = fileCodeHighlightStyle(isLight);
    const { before, after } = highlightDiffLines(lines, language.parser, style);
    const tokens = [...before, ...after];
    for (const [line, segments] of tokens)
      assert.equal(segments.map(({ text }) => text).join(""), line.text);
    assert.ok(after.get(lines[1]).some(({ text, classes }) => text === "def" && classes));
    assert.ok(
      after.get(lines[4]).some(({ text, classes }) => text.includes("# context") && classes),
    );
    assert.notDeepEqual(before.get(lines[4]), after.get(lines[4]));
    assert.ok(before.get(lines[6]).some(({ text, classes }) => text === "0" && classes));
  }
});
