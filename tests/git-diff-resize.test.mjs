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
    height = 6400;
  const { prototype } = window.HTMLElement;
  prototype.setPointerCapture = () => {};
  prototype.getBoundingClientRect = function () {
    if (this.tagName === "TR") rowReads++;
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
  } finally {
    await act(async () => root.unmount());
    assert.equal(observers.size, 0);
    await server.close();
    dom.window.close();
  }
});
