import test from "node:test";
import assert from "node:assert/strict";
import { commitGraph, CommitGraphLayout } from "../src/lib/git-history.ts";

test("linear history connects nodes and ends at the root", () => {
  const rows = commitGraph([
    { id: "a", parents: ["b"] },
    { id: "b", parents: [] },
  ]);
  assert.equal(rows[0].incoming, false);
  assert.equal(rows[1].incoming, true);
  assert.deepEqual(rows[1].parents, []);
  assert.equal(rows[0].color, rows[1].color);
});

test("merge branches converge on one shared ancestor", () => {
  const rows = commitGraph([
    { id: "merge", parents: ["left", "right"] },
    { id: "right", parents: ["root"] },
    { id: "left", parents: ["root"] },
    { id: "root", parents: [] },
  ]);
  assert.deepEqual(
    rows[0].parents.map((edge) => edge.lane),
    [0, 1],
  );
  assert.equal(rows[1].lane, 1);
  assert.equal(rows[2].parents[0].lane, 0);
  assert.equal(rows[3].width, 1);
  assert.ok(rows.every((row) => row.continuations.every((edge) => edge.to >= 0)));
});

test("appending a page preserves existing edges including octopus merges", () => {
  const page = [{ id: "merge", parents: ["a", "b", "c"] }];
  assert.deepEqual(commitGraph(page)[0], commitGraph([...page, { id: "a", parents: [] }])[0]);
  assert.equal(commitGraph(page)[0].parents.length, 3);
});

function chain(name, count) {
  return Array.from({ length: count }, (_, i) => ({
    id: name + i,
    parents: i + 1 < count ? [name + (i + 1)] : [],
  }));
}

function integrations(count) {
  return [
    ...chain("merge", count).map((item, i) => ({
      ...item,
      parents: ["main" + i, ...item.parents],
    })),
    ...chain("main", count),
  ];
}

test("29-row edges remain connected while 30-row edges have navigable endpoints", () => {
  const data = chain("n", 31);
  data[0].parents.push("n29", "n30");
  const rows = commitGraph(data);
  assert.equal(rows[0].parents.length, 2);
  assert.deepEqual(rows[0].down, ["n30"]);
  assert.deepEqual(rows[29].up, []);
  assert.deepEqual(rows[30].up, ["n0"]);
  assert.equal(rows[30].width, 1);
  const full = new CommitGraphLayout("topo", true).update(data);
  assert.equal(full.row(0).parents.length, 3);
  assert.deepEqual(full.row(0).down, []);
  assert.deepEqual(full.row(30).up, []);
});

test("dense integrations reuse the active lane and never reserve the widest row globally", () => {
  const data = integrations(140);
  const compact = new CommitGraphLayout().update(data);
  const expanded = new CommitGraphLayout("topo", true).update(data);
  assert.ok(expanded.reserve <= 6);
  assert.equal(expanded.row(139).width, 140);
  assert.equal(expanded.row(279).width, 1);
  for (let i = 0; i < 140; i++) {
    assert.deepEqual(compact.row(i).down, ["main" + i]);
    assert.deepEqual(compact.row(i + 140).up, ["merge" + i]);
    assert.equal(compact.row(i).width, 1);
    assert.equal(compact.row(i + 140).width, 1);
  }
});

test("page boundaries, eviction and refresh preserve every edge and invalidate stale arrows", () => {
  const data = integrations(360);
  data[88].parents.push("merge101", "main189");
  data[105].parents.push("main189");
  for (const mode of ["topo", "linear", "first"]) {
    const graph = new CommitGraphLayout(mode);
    graph.update(data.slice(0, 100), true);
    const head = graph.row(0);
    graph.row(90);
    graph.update(data.slice(0, 200), true);
    assert.equal(graph.row(0), head);
    for (let size = 300; size < 900; size += 100) {
      graph.update(data.slice(0, size), size < data.length);
      graph.row(Math.min(size, data.length) - 1);
    }
    const direct = new CommitGraphLayout(mode).update(data);
    for (let i = data.length - 1; i >= 0; i--) assert.deepEqual(graph.row(i), direct.row(i));
    if (mode === "topo") assert.deepEqual(graph.row(549).up, ["merge88", "merge105", "merge189"]);
    graph.update(chain("new", 5));
    assert.equal(graph.indexOf("merge88"), undefined);
    assert.deepEqual(graph.row(0).down, []);
    assert.equal(graph.reserve, 1);
  }
});

test("linearization keeps incoming commits and does not invent links across unrelated heads", () => {
  const data = [
    { id: "merge", parents: ["a", "b"] },
    { id: "b", parents: ["common"] },
    { id: "a", parents: ["common"] },
    { id: "common", parents: [] },
    { id: "solo", parents: [] },
  ];
  const original = structuredClone(data);
  const graph = new CommitGraphLayout("linear").update(data);
  for (let i = 0; i < 4; i++) {
    assert.equal(graph.row(i).width, 1);
    assert.equal(graph.row(i).incoming, i !== 0);
  }
  assert.equal(graph.row(4).incoming, false);
  assert.deepEqual(data, original);
  const first = new CommitGraphLayout("first").update([data[0], ...data.slice(2)]);
  assert.equal(first.row(0).parents.length, 1);
  assert.equal(first.row(1).incoming, true);
});
