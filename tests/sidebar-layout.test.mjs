import test from "node:test";
import assert from "node:assert/strict";
import { sidebarLayout, workspaceColumns } from "../src/lib/sidebar-layout.ts";
import { inspectorDragLayout } from "../src/lib/inspector-layout.ts";

test("snap eligibility clears when a held drag returns above the threshold", () => {
  for (const [layout, threshold, minimum] of [
    [sidebarLayout, 72, 42],
    [inspectorDragLayout, 30, 30],
  ]) {
    assert.deepEqual(
      [100, threshold, 12, threshold + 1, 100].map((width) => layout(1000, width).hidden),
      [false, true, true, false, false],
    );
    assert.equal(layout(1000, 12).width, minimum);
    assert.equal(layout(1000, 100).width, 100);
  }
});

test("sidebar resizing reserves the rail, preserves the main area and collapses only the list", () => {
  assert.equal(sidebarLayout(1100, 0).width, 42);
  assert.equal(sidebarLayout(1100, 42).minimum, 42);
  assert.equal(sidebarLayout(1100, 72).hidden, true);
  assert.equal(sidebarLayout(1100, 73).hidden, false);
  assert.equal(sidebarLayout(1100, 248).width, 248);
  assert.equal(sidebarLayout(1100, 9999).width, 320);
  assert.equal(sidebarLayout(640, 9999).width, 192);
});

test("workspace columns keep the inspector and tool rail independent of sidebar visibility", () => {
  assert.equal(workspaceColumns(42, null, false), "42px minmax(0, 1fr)");
  assert.equal(workspaceColumns(192, 216, true), "192px minmax(0, 1fr) 216px 42px");
  assert.equal(workspaceColumns(248, null, true), "248px minmax(0, 1fr) 42px");
  assert.equal(workspaceColumns(248, 300, false), "248px minmax(320px, 1fr) 300px");
});
