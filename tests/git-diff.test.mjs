import test from "node:test";
import assert from "node:assert/strict";
import {
  blockLines,
  foldDiff,
  compactDiffFileHeader,
  diffSourceLines,
  hasCurrentWorkingDiff,
  highlightDiffLines,
  diffHighlightSides,
  isStaleWorkingDiffError,
  linkedDiffLayout,
  linkedScrollOffset,
  parseGitDiff,
  sideBySideDiff,
} from "../src/lib/git-diff.ts";
import { diffDisplayTokens, inlineDiffRanges } from "../src/lib/git-diff-inline.ts";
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

test("source locations pair replaced lines and anchor pure deletions", () => {
  const lines = parseGitDiff(
    "@@ -10,4 +14,3 @@\n head\n-before one\n-before two\n+after\n tail\n@@ -20,2 +22,0 @@\n-gone\n-also gone",
  );
  const result = diffSourceLines(lines);
  assert.deepEqual(
    [...lines.map((line) => result.get(line))],
    [undefined, 14, 15, 15, 15, 16, undefined, 23, 23],
  );
});

test("linked layout keeps unequal replacements, insertions and deletions in their own panes", () => {
  const layout = linkedDiffLayout(
    parseGitDiff(
      "@@ -3,4 +7,6 @@\n head\n-old\n+new\n+extra\n middle\n+added\n tail\n@@ -20 +25,0 @@\n-gone\n\\ No newline at end of file\n",
    ),
  );
  assert.deepEqual(layout.blocks, [
    { before: [2, 3], after: [2, 4] },
    { before: [4, 4], after: [5, 6] },
    { before: [6, 8], after: [8, 8] },
  ]);
  assert.deepEqual(layout.anchors, [
    { before: 0, after: 0 },
    { before: 1, after: 1 },
    { before: 3, after: 4 },
    { before: 4, after: 6 },
    { before: 5, after: 7 },
    { before: 8, after: 8 },
  ]);
  assert.deepEqual(layout.counts, { added: 3, removed: 2 });
  assert.equal(layout.rows.before[3].oldLine, 5);
  assert.equal(layout.rows.after[4].newLine, 10);
  assert.equal(layout.rows.before.at(-1).kind, "no-newline");
  assert.equal(layout.rows.after.at(-1).kind, "hunk");
});

test("linked scroll maps pixel positions between corresponding context anchors", () => {
  const anchors = [
    { before: 0, after: 0 },
    { before: 20, after: 20 },
    { before: 60, after: 100 },
    { before: 100, after: 140 },
  ];
  assert.equal(linkedScrollOffset(anchors, "before", 40), 60);
  assert.equal(linkedScrollOffset(anchors, "after", 80), 50);
  assert.equal(linkedScrollOffset(anchors, "after", 100), 60);
  assert.equal(linkedScrollOffset(anchors, "before", 101), 140);
  assert.equal(
    linkedScrollOffset(
      [
        { before: 0, after: 0 },
        { before: 0, after: 100 },
      ],
      "before",
      0,
    ),
    0,
  );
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

test("highlights separate edits in Markdown and keeps Unicode graphemes intact", () => {
  const before = "|5|null|null|未匹配到名单学生。教师手动选人。|";
  const after = "|5|null、缺失或 0|null|未匹配到名单学生。教师手动选人；正整数表示有效学生编号。|";
  const lines = parseGitDiff(
    `@@ -1,3 +1,3 @@\n-${before}\n+${after}\n context\n-角色 👩🏽‍💻 就绪，数量 12，重试 3。\n+角色 🧑🏻‍🚀 就绪，数量 18，重试 5。`,
  );
  const changes = inlineDiffRanges(sideBySideDiff(lines));
  const changedText = (line) => changes.get(line)?.map(({ from, to }) => line.text.slice(from, to));

  assert.equal(changes.has(lines[1]), false);
  assert.deepEqual(changedText(lines[2]), ["、缺失或 0", "；正整数表示有效学生编号"]);
  assert.equal(changes.has(lines[3]), false);
  assert.deepEqual(changedText(lines[4]), ["👩🏽‍💻", "2", "3"]);
  assert.deepEqual(changedText(lines[5]), ["🧑🏻‍🚀", "8", "5"]);
});

test("whole-line edits and over-budget replacements use only line highlighting", () => {
  const patch = [
    "@@ -1,2 +1,2 @@\n-   foo\n+   SELECT\n same",
    "@@ -10 +10,0 @@\n-deleted only",
    "@@ -20,0 +20 @@\n+added only",
    `@@ -30 +30 @@\n-value=${"a".repeat(200)};\n+value=${"b".repeat(200)};`,
    `@@ -40 +40 @@\n-${"a".repeat(4096)}1\n+${"a".repeat(4096)}2`,
    "@@ -50 +50 @@\n-const timeout = 10;\n+const timeout = 20;",
  ].join("\n");
  const lines = parseGitDiff(patch);
  const changes = inlineDiffRanges(sideBySideDiff(lines));
  assert.deepEqual(
    [...changes].map(([line, ranges]) => [line.oldLine ?? line.newLine, ranges]),
    [
      [50, [{ from: 16, to: 17 }]],
      [50, [{ from: 16, to: 17 }]],
    ],
  );
});

test("inline marks coexist with syntax tokens and preserve the exact display text", () => {
  const line = "x + 42";
  const syntax = [
    { text: "x", classes: "identifier" },
    { text: " + ", classes: "" },
    { text: "42", classes: "number" },
  ];
  const ranges = [{ from: 2, to: 5 }];
  const tokens = diffDisplayTokens(line, syntax, ranges);
  assert.equal(tokens.map(({ text }) => text).join(""), line);
  assert.deepEqual(
    tokens.filter(({ changed }) => changed),
    [
      { text: "+ ", classes: "", changed: true },
      { text: "4", classes: "number", changed: true },
    ],
  );
  assert.deepEqual(
    diffDisplayTokens(line, undefined, ranges).map(({ text }) => text),
    ["x ", "+ 4", "2"],
  );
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

test("mixed insertion and replacement match the actual line and jump to its source", () => {
  const lines = parseGitDiff(
    "@@ -1 +1,4 @@\n-  int limit = 20;\n+  if (empty) {\n+    return;\n+  }\n+  int limit = 50;\n",
  );
  const rows = sideBySideDiff(lines);
  assert.equal(rows[1].left, undefined);
  assert.equal(rows.at(-1).left, lines[1]);
  assert.equal(diffSourceLines(lines).get(lines[1]), 4);
  const changes = inlineDiffRanges(rows);
  assert.deepEqual(changes.get(lines[1]), [{ from: 14, to: 15 }]);
  const inverse = parseGitDiff(
    "@@ -1,3 +1 @@\n-  cleanup();\n-  int limit = 20;\n-  end();\n+  int limit = 50;",
  );
  assert.equal(sideBySideDiff(inverse)[2].right.newLine, 1);
});
test("context folds keep block order, original staging coordinates and independent expansion", () => {
  const lines = parseGitDiff(
    "@@ -1,32 +1,32 @@\n" +
      " x\n".repeat(10) +
      "-a\n+b\n" +
      " y\n".repeat(10) +
      "-c\n+d\n" +
      " z\n".repeat(10),
  );
  const compact = foldDiff(lines, new Set());
  const folds = compact.filter((l) => l.kind === "fold");
  assert.deepEqual(
    folds.map((l) => l.count),
    [4, 4, 4],
  );
  assert.equal(
    foldDiff(lines, new Set([folds[1].text])).filter((l) => l.kind === "fold").length,
    2,
  );
  for (const version of [lines, compact]) {
    const layout = linkedDiffLayout(version);
    assert.deepEqual(blockLines(layout, 0), ["-11", "+11"]);
    assert.deepEqual(blockLines(layout, 1), ["-22", "+22"]);
  }
});

test("renames highlight each side with its own parser and leave unknown sides plain", async () => {
  const lines = parseGitDiff("@@ -1 +1 @@\n-# previous\n+const value = 3;\n");
  const python = (await fileLanguage("old.py").load()).language.parser;
  const ts = (await fileLanguage("new.TS").load()).language.parser;
  const style = fileCodeHighlightStyle(false);
  const { before, after } = highlightDiffLines(lines, ts, style, python);
  assert.ok(before.get(lines[1]).some(({ text, classes }) => text === "# previous" && classes));
  assert.ok(after.get(lines[2]).some(({ text, classes }) => text === "const" && classes));
  assert.equal(highlightDiffLines(lines, ts, style, null).before.size, 0);
  assert.equal(highlightDiffLines(lines, null, style, python).after.size, 0);
});

test("full replacements do not share a syntax budget across both sides", () => {
  const lines = parseGitDiff("@@ -1,2 +1,2 @@\n-abcdef\n+new\n same\n");
  assert.deepEqual(diffHighlightSides(lines, 12), { before: true, after: true });
  assert.deepEqual(diffHighlightSides(lines, 9), { before: false, after: true });
  assert.deepEqual(diffHighlightSides(lines, 8), { before: false, after: false });
  assert.deepEqual(diffHighlightSides([{ kind: "meta", text: "ignored" }], 99), {
    before: false,
    after: false,
  });
});
