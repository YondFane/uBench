import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createTestServer } from "./vite-server.mjs";

test("large diffs preview panel drags and reuse row positions and column widths until reflow", async () => {
  const dom = new JSDOM('<main class="app-shell"></main>', { pretendToBeVisual: true });
  const { window } = dom;
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node"])
    Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const observers = new Set();
  globalThis.ResizeObserver = class {
    constructor(fn) {
      this.fn = fn;
    }
    observe() {
      observers.add(this.fn);
    }
    disconnect() {
      observers.delete(this.fn);
    }
  };
  let rowReads = 0,
    textReads = 0,
    width = 400,
    paneHeight = 300,
    height = 6400;
  const { prototype } = window.HTMLElement;
  prototype.setPointerCapture = () => {};
  prototype.getBoundingClientRect = function () {
    if (this.tagName === "TR") {
      rowReads++;
      const row = Number(this.dataset.testRow ?? 0);
      return new window.DOMRect(0, row * 20 + (row ? height - 6400 : 0), width, 20);
    }
    if (this.tagName === "CODE") {
      textReads++;
      return new window.DOMRect(0, 0, this.textContent.length * 10, 20);
    }
    if (this.tagName === "TABLE") return new window.DOMRect(0, 0, width, height);
    return new window.DOMRect(0, 0, 800, 360);
  };
  Object.defineProperty(prototype, "clientWidth", {
    get() {
      if (this.classList.contains("git-diff-code"))
        return this.closest("td").dataset.side === "before" ? width : 350;
      return 800;
    },
  });
  window.SVGElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, 0, paneHeight);
  const server = await createTestServer();
  const { GitDiffContent } = await server.ssrLoadModule("/src/components/GitDiffContent.tsx");
  const { parseGitDiff, linkedDiffLayout } = await server.ssrLoadModule("/src/lib/git-diff.ts");
  const { createRoot } = await import("react-dom/client");
  const shell = document.querySelector("main");
  const root = createRoot(shell);
  const patch =
    "@@ -1,320 +1,320 @@\n-" +
    "a".repeat(60) +
    "\n+" +
    "b".repeat(50) +
    "\n" +
    " same\n".repeat(319);
  const lines = parseGitDiff(patch);
  const split = { current: 50 };
  const props = {
    lines,
    split,
    linked: true,
    layout: linkedDiffLayout(lines),
    sourceLines: new Map(),
    patchLength: patch.length,
    language: null,
    originalLanguage: null,
    activeBlock: 0,
  };
  const render = (wrap) =>
    act(async () => root.render(React.createElement(GitDiffContent, { ...props, wrap })));
  const resize = () =>
    act(async () => {
      for (const callback of observers) callback();
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
  try {
    await render(false);
    await resize();
    const view = shell.querySelector(".git-diff-scroll");
    const bar = shell.querySelector(".git-diff-horizontal");
    assert.equal(bar.max, "200");
    assert.ok(rowReads >= 640 && textReads >= 640);
    rowReads = textReads = 0;
    for (const attr of [
      "data-resizing-sidebar",
      "data-resizing-inspector",
      "data-resizing-run-dock",
    ]) {
      await act(async () => shell.setAttribute(attr, ""));
      assert.equal(view.style.flexBasis, "800px");
      assert.equal(view.style.height, "360px");
      await act(async () => shell.removeAttribute(attr));
      assert.equal(view.style.flex, "");
      assert.equal(view.style.height, "");
    }
    width = 520;
    await resize();
    assert.equal(bar.max, "150");
    assert.equal(rowReads, 0);
    assert.equal(textReads, 0);
    const divider = view.querySelector(".git-diff-divider");
    const pointer = (type, clientX) =>
      act(async () => {
        const event = new window.MouseEvent(type, { bubbles: true, clientX });
        Object.defineProperty(event, "pointerId", { value: 1 });
        divider.dispatchEvent(event);
      });
    await pointer("pointerdown", 400);
    await pointer("pointermove", 480);
    assert.equal(split.current, 50);
    assert.equal(divider.style.translate, "80px");
    await pointer("pointercancel", 480);
    assert.equal(divider.style.translate, "");
    assert.equal(split.current, 50);
    await pointer("pointerdown", 400);
    await pointer("pointerup", 480);
    assert.equal(split.current, 60);
    view.style.fontSize = "18px";
    height = 7200;
    await resize();
    assert.ok(rowReads >= 640 && textReads >= 640);
    await render(true);
    await resize();
    assert.equal(bar.hidden, true);
    rowReads = 0;
    await resize();
    assert.equal(rowReads, 0);
    width = 260;
    await resize();
    assert.ok(rowReads >= 640);
    const panes = [...view.querySelectorAll(".git-linked-pane")];
    for (const pane of panes) {
      pane.querySelectorAll("tr").forEach((row, index) => {
        row.dataset.testRow = String(index);
      });
      Object.defineProperty(pane, "clientHeight", { get: () => paneHeight });
    }
    const selected = panes[0].querySelectorAll(".git-diff-text");
    const selection = window.getSelection();
    const range = document.createRange();
    range.setStartBefore(selected[2]);
    range.setEndAfter(selected[280]);
    selection.removeAllRanges();
    selection.addRange(range);
    // jsdom does not serialize visual line breaks in table selections.
    // jsdom 不会将表格选区的视觉换行序列化。
    const text = Array.from(selected)
      .slice(2, 281)
      .map((line) => line.textContent)
      .join("\n");
    selection.toString = () => text;
    const copy = new window.Event("copy", { bubbles: true, cancelable: true });
    const clipboard = new Map();
    Object.defineProperty(copy, "clipboardData", {
      value: { setData: (key, value) => clipboard.set(key, value) },
    });
    selected[2].dispatchEvent(copy);
    assert.equal(clipboard.get("text/plain"), text);
    assert.equal(copy.defaultPrevented, true);
    selection.removeAllRanges();

    height = 6400;
    await resize();
    const scroll = async (top) =>
      act(async () => {
        panes[0].scrollTop = top;
        panes[0].dispatchEvent(new window.Event("scroll"));
      });
    await scroll(405);
    height += 90;
    await resize();
    assert.equal(panes[0].scrollTop, 495);
    await scroll(height - 300);
    paneHeight = 200;
    height += 180;
    await resize();
    // jsdom does not clamp scrollTop to the viewport.
    // jsdom 不会将 scrollTop 限制在视口范围内。
    for (const pane of panes) assert.ok(pane.scrollTop >= height - paneHeight);
  } finally {
    await act(async () => root.unmount());
    assert.equal(observers.size, 0);
    await server.close();
    dom.window.close();
  }
});
