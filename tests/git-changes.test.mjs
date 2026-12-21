import test from "node:test";
import assert from "node:assert/strict";
import {
  changeStatus,
  changeLayout,
  groupChanges,
  changesTree,
  treeChanges,
  changeParents,
  readChangesView,
  gitChangesViewKey,
} from "../src/lib/git-changes.ts";
const change = (path, index = " ", working = "M", original = null) => ({
  path,
  index,
  working,
  original,
});

test("Git change rows use each group's own status and distinguish untracked from conflicts", () => {
  const mixed = change("main.py", "A", "M");
  assert.deepEqual(changeStatus(mixed, "staged"), { letter: "A", state: "added" });
  assert.deepEqual(changeStatus(mixed, "working"), { letter: "M", state: "modified" });
  for (const [index, working] of [
    ["U", "U"],
    ["A", "A"],
    ["D", "D"],
    ["U", "D"],
    ["A", "U"],
  ])
    for (const group of ["staged", "working"])
      assert.deepEqual(changeStatus(change("conflict", index, working), group), {
        letter: "!",
        state: "conflict",
      });
  for (const [index, working, mode, letter, state] of [
    ["?", "?", "working", "U", "untracked"],
    ["R", "M", "staged", "R", "renamed"],
    ["R", "M", "working", "M", "modified"],
    [" ", "D", "working", "D", "deleted"],
    ["T", " ", "staged", "M", "modified"],
    ["C", " ", "staged", "A", "added"],
  ])
    assert.deepEqual(changeStatus(change("file", index, working), mode), { letter, state });
});

test("list groups preserve snapshot order, while tree counts and order use only loaded changes", () => {
  const rows = [
    change("root.txt"),
    change("b/main.py"),
    change(".hidden/中文/main.py", "A", "M"),
    change("a/main.py", "R", " ", "old/main.py"),
    change("quickstart.md", "A", " "),
    change("parse.py", "?", "?"),
  ];
  const working = groupChanges(rows, "working"),
    staged = groupChanges(rows, "staged");
  assert.deepEqual(
    working.map((row) => row.path),
    ["root.txt", "b/main.py", ".hidden/中文/main.py", "parse.py"],
  );
  assert.deepEqual(
    staged.map((row) => row.path),
    [".hidden/中文/main.py", "a/main.py", "quickstart.md"],
  );
  const tree = changesTree(staged);
  assert.equal(tree.count, 3);
  assert.equal(tree.directories[0].count, 1);
  assert.deepEqual(
    tree.directories.map((dir) => dir.name),
    [".hidden", "a"],
  );
  assert.deepEqual(
    treeChanges(tree).map((row) => row.path),
    [".hidden/中文/main.py", "a/main.py", "quickstart.md"],
  );
  assert.deepEqual(changeParents(".hidden/中文/main.py"), [".hidden", ".hidden/中文"]);
  assert.ok(!tree.directories.some((dir) => dir.name === "old"));
  assert.equal(rows[0].path, "root.txt");
});

test("extension groups use the final suffix, keep Git order inside each group and navigate in display order", () => {
  const rows = [
    change("one.test.TS"),
    change("a.b/Dockerfile"),
    change(".gitignore"),
    change("lib/main.java", "R", " ", "old.js"),
    change("types.d.ts"),
    change(".env.local"),
    change("trailing."),
    change("assets.png/"),
  ];
  const { groups, ordered } = changeLayout(rows, "extension");
  const map = new Map(groups);
  assert.deepEqual(map.get(".ts"), [rows[0], rows[4]]);
  assert.deepEqual(map.get(".java"), [rows[3]]);
  assert.deepEqual(map.get(".local"), [rows[5]]);
  assert.deepEqual(map.get(""), [rows[1], rows[2], rows[6]]);
  assert.deepEqual(map.get("/"), [rows[7]]);
  assert.deepEqual(
    ordered,
    groups.flatMap(([, files]) => files),
  );
  assert.equal(new Set(ordered).size, rows.length);
  assert.equal(changeLayout(rows, "list").ordered[0].path, "one.test.TS");
});

test("large change trees count loaded leaves once and retain distinct same-name files", () => {
  const rows = Array.from({ length: 2000 }, (_, i) =>
    change(`dir${i % 25}/sub${i % 7}/file-${i}.txt`),
  );
  const tree = changesTree(rows);
  assert.equal(tree.count, 2000);
  assert.equal(
    tree.directories.reduce((sum, dir) => sum + dir.count, 0),
    2000,
  );
  assert.equal(new Set(treeChanges(tree).map((row) => row.path)).size, 2000);
  assert.deepEqual(
    treeChanges(changesTree([change("a/main.py"), change("b/main.py")])).map((row) => row.path),
    ["a/main.py", "b/main.py"],
  );
});

test("Git changes view defaults safely and restores only supported stored values", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    for (const value of [null, "extension", "list", "invalid"]) {
      globalThis.localStorage = {
        getItem(key) {
          assert.equal(key, gitChangesViewKey);
          return value;
        },
      };
      assert.equal(readChangesView(), value === "extension" ? "extension" : "list");
      assert.equal(
        readChangesView("extension"),
        value === null || value === "extension" ? "extension" : "list",
      );
    }
    globalThis.localStorage = {
      getItem() {
        return "tree";
      },
    };
    assert.equal(readChangesView(), "tree");
    globalThis.localStorage = {
      getItem() {
        throw Error("denied");
      },
    };
    assert.equal(readChangesView(), "list");
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  }
});
