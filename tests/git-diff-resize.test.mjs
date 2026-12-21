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
    segmentReads = 0,
    textReads = 0,
    width = 400,
    paneHeight = 300,
    height = 6400;
  const { prototype } = window.HTMLElement;
  prototype.setPointerCapture = () => {};
  prototype.getBoundingClientRect = function () {
    if (this.tagName === "TBODY" && this.hasAttribute("data-segment")) {
      segmentReads++;
      const top = this.rows[0].rowIndex * 20;
      return new window.DOMRect(0, top, width, this.rows.length * 20);
    }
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
  Object.defineProperty(prototype, "clientHeight", { get: () => paneHeight });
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
    assert.ok(view.querySelector("td.git-diff-line > .git-diff-code"));
    assert.equal(bar.max, "200");
    assert.equal(view.querySelectorAll("tbody[data-segment]").length, 14);
    assert.match(
      view.querySelector("tbody[data-segment]").style.containIntrinsicBlockSize,
      /^auto [\d.]+em$/,
      "fixed-height rows follow font size even before first paint",
    );
    assert.ok(segmentReads >= 14 && segmentReads <= 42, "measure fixed-height rows in batches");
    assert.ok(rowReads < 20 && textReads >= 640, "only header rows need individual offsets");
    segmentReads = 0;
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
    assert.equal(segmentReads, 0);
    assert.equal(textReads, 0);
    const divider = view.querySelector(".git-diff-divider");
    const pointer = (type, clientX) =>
      act(async () => {
        const event = new window.MouseEvent(type, { bubbles: true, clientX });
        Object.defineProperty(event, "pointerId", { value: 1 });
        divider.dispatchEvent(event);
      });
    const editor = document.body.appendChild(document.createElement("textarea"));
    editor.focus();
    await pointer("pointerdown", 400);
    await pointer("pointermove", 480);
    assert.equal(document.activeElement, editor);
    const escape = new window.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      editor.dispatchEvent(escape);
    });
    assert.equal(escape.defaultPrevented, true);
    assert.equal(divider.style.translate, "");
    await pointer("pointerup", 480);
    assert.equal(split.current, 50);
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
    assert.equal(document.activeElement, editor);
    assert.equal(
      editor.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
      true,
    );
    editor.remove();
    view.style.fontSize = "18px";
    height = 7200;
    await resize();
    assert.equal(view.querySelectorAll("tbody[data-segment]").length, 14);
    assert.ok(segmentReads >= 14 && segmentReads <= 42, "measure fixed-height rows in batches");
    assert.ok(rowReads < 20 && textReads >= 640, "only header rows need individual offsets");
    segmentReads = 0;
    await render(true);
    await resize();
    assert.equal(bar.hidden, true);
    assert.ok(view.querySelector("td > div.git-diff-line > .git-diff-code"));
    assert.equal(view.querySelector("td.git-diff-line"), null);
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

    const long = parseGitDiff("@@ -1,1200 +1,1200 @@\n" + " variable\n".repeat(1200));
    let revealed;
    prototype.oncontentvisibilityautostatechange = null;
    prototype.checkVisibility = function (options) {
      assert.ok(options.contentVisibilityAuto);
      return this.parentElement === revealed;
    };
    height = 24000;
    rowReads = segmentReads = 0;
    await act(async () =>
      root.render(
        React.createElement(GitDiffContent, {
          ...props,
          wrap: true,
          lines: long,
          layout: linkedDiffLayout(long),
        }),
      ),
    );
    await resize();
    assert.ok(
      rowReads < 20 && segmentReads >= 50,
      "skip hidden wrapped sections without measuring individual lines",
    );
    const hidden = view.querySelector("tbody[data-segment]");
    assert.ok(hidden);
    assert.match(
      hidden.style.containIntrinsicBlockSize,
      /^auto \d+px$/,
      "changing font size must not move every offscreen wrapped section at once",
    );
    assert.ok(
      hidden.hasAttribute("data-skipped"),
      "mark already skipped rows on entering wrapped view",
    );
    hidden.dispatchEvent(
      Object.assign(new window.Event("contentvisibilityautostatechange"), { skipped: true }),
    );
    assert.equal(hidden.hasAttribute("data-skipped"), true);
    revealed = hidden;
    rowReads = 0;
    await act(async () => {
      hidden.dispatchEvent(new window.Event("contentvisibilityautostatechange"));
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
    assert.equal(hidden.hasAttribute("data-skipped"), false);
    assert.ok(
      rowReads >= 48 && rowReads < 68,
      "measure the visible section upon reveal, even at the same total height",
    );
    delete prototype.checkVisibility;
    delete prototype.oncontentvisibilityautostatechange;
    rowReads = 0;
    width++;
    await resize();
    assert.ok(
      rowReads >= 2400,
      "fully measure wrapped rows in browsers without visibility detection",
    );

    const removed = parseGitDiff("@@ -1,300 +0,0 @@\n" + "-removed\n".repeat(300));
    await act(async () =>
      root.render(
        React.createElement(GitDiffContent, {
          ...props,
          linked: false,
          sideBySide: true,
          wrap: false,
          lines: removed,
          layout: linkedDiffLayout(removed),
        }),
      ),
    );
    const empty = view.querySelectorAll("td.diff-empty");
    assert.equal(empty.length, 300);
    assert.ok([...empty].every((cell) => cell.dataset.side === "after" && !cell.firstChild));
    const splitHandle = view.querySelector(".git-diff-divider");
    const [sampled, offscreen] = view.querySelectorAll("tbody[data-segment]");
    const skip = (section, skipped) =>
      section.dispatchEvent(
        Object.assign(new window.Event("contentvisibilityautostatechange"), { skipped }),
      );
    skip(sampled, true);
    skip(offscreen, true);
    assert.equal(sampled.hasAttribute("data-skipped"), false);
    assert.equal(offscreen.hasAttribute("data-skipped"), true);
    skip(offscreen, false);
    assert.equal(offscreen.hasAttribute("data-skipped"), false);
    skip(offscreen, true);
    assert.equal(splitHandle.style.getPropertyValue("--git-divider-height"), paneHeight + "px");
    paneHeight += 150;
    await resize();
    assert.equal(splitHandle.style.getPropertyValue("--git-divider-height"), paneHeight + "px");
    assert.equal(view.style.getPropertyValue("--git-divider-height"), "");
    const { needsPanelGuide } = await server.ssrLoadModule("/src/lib/workbench/panel-check.ts");
    for (const count of [300, 40]) {
      const lines = removed.slice(0, count);
      await act(async () =>
        root.render(
          React.createElement(GitDiffContent, {
            ...props,
            lines,
            layout: linkedDiffLayout(lines),
            linked: false,
            sideBySide: true,
            wrap: false,
          }),
        ),
      );
      const handle = view.querySelector(".git-diff-divider");
      assert.equal(!!view.querySelector("td.git-diff-line > .git-diff-code"), count === 300);
      if (count === 300) {
        assert.equal(view.querySelectorAll("tbody[data-skipped]").length, 0);
        assert.equal(view.querySelectorAll("tbody[data-segment]")[1], offscreen);
      }
      const column = view.querySelector(".git-diff-split-before");
      const ratio = split.current;
      assert.equal(needsPanelGuide(shell), true);
      const move = (type, x) =>
        act(async () => {
          const e = new window.MouseEvent(type, { bubbles: true, clientX: x });
          Object.defineProperty(e, "pointerId", { value: 4 });
          handle.dispatchEvent(e);
        });
      await move("pointerdown", 400);
      await move("pointermove", 320);
      assert.equal(split.current, ratio);
      assert.equal(handle.style.translate, "-80px");
      assert.equal(column.style.width, ratio + "%");
      await move("pointerup", 320);
      assert.equal(handle.style.translate, "");
      assert.equal(split.current, ratio - 10);
      assert.equal(view.style.getPropertyValue("--git-diff-split"), "");
      assert.equal(column.style.width, split.current + "%");
      if (count === 300)
        assert.equal(
          view.querySelector(".git-diff-table").style.gridTemplateColumns,
          split.current + "% minmax(0, 1fr)",
        );
      await act(async () =>
        handle.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        ),
      );
      assert.equal(split.current, ratio - 7);
      assert.equal(handle.getAttribute("aria-valuenow"), String(split.current));
      await act(async () =>
        handle.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })),
      );
      assert.equal(split.current, 50);
    }
  } finally {
    await act(async () => root.unmount());
    assert.equal(observers.size, 0);
    await server.close();
    dom.window.close();
  }
});

test("large width scans retain each side's widest ASCII code, tabs and all fallback glyphs", async () => {
  const server = await createTestServer();
  const dom = new JSDOM("<div></div>");
  try {
    const { widthSamples } = await server.ssrLoadModule("/src/components/GitDiffContent.tsx");
    const pane = dom.window.document.querySelector("div");
    const rows = Array.from(
      { length: 520 },
      (_, i) =>
        `<tr><td data-side="before"><code class="git-diff-text">${i === 240 ? "long text before" : "ok"}</code></td><td data-side="after"><code class="git-diff-text">${i === 503 ? "after longest" : i === 15 ? "x\ty" : i === 101 ? "表字段" : i === 317 ? "π" : "a"}</code></td></tr>`,
    );
    pane.innerHTML = "<table>" + rows.join("") + "</table>";
    assert.deepEqual(
      [...widthSamples(pane)].map((el) => el.textContent).sort(),
      ["long text before", "after longest", "x\ty", "表字段", "π"].sort(),
    );
  } finally {
    await server.close();
    dom.window.close();
  }
});

test("offscreen diff rows remain selectable and syntax updates wait for a live selection", async () => {
  const dom = new JSDOM("<main></main>", { pretendToBeVisual: true });
  const { window } = dom;
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node"])
    Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const observers = new Map();
  globalThis.IntersectionObserver = class {
    constructor(fn) {
      this.fn = fn;
    }
    observe(element) {
      this.element = element;
      observers.set(element, this.fn);
    }
    disconnect() {
      observers.delete(this.element);
    }
  };
  const server = await createTestServer();
  const { diffRows, DiffDecoration } = await server.ssrLoadModule(
    "/src/components/GitLinkedDiff.tsx",
  );
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("main"));
  const create = React.createElement;
  const Cell = ({ text }) =>
    create(
      "tr",
      null,
      create("td", null, React.useContext(DiffDecoration) ? create("span", null, text) : text),
    );
  try {
    const rows = Array.from({ length: 1080 }, (_, i) => "row_" + i);
    const render = (group) =>
      act(async () =>
        root.render(
          create(
            "div",
            { className: "git-diff-scroll" },
            create(
              "table",
              null,
              diffRows(
                rows,
                group,
                () => true,
                (text, i) => create(Cell, { key: i, text }),
              ),
            ),
          ),
        ),
      );
    await render(true);
    assert.equal(document.querySelectorAll("td").length, rows.length);
    assert.equal(document.querySelectorAll("td span").length, 48);
    const last = document.querySelector("tbody:last-child");
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(last.querySelector("td"));
    selection.addRange(range);
    await act(async () => observers.get(last)([{ isIntersecting: true }]));
    assert.equal(selection.toString(), "row_1056");
    assert.equal(last.querySelector("span"), null);
    await act(async () => {
      selection.removeAllRanges();
      document.dispatchEvent(new window.Event("selectionchange"));
    });
    assert.equal(last.querySelector("span").textContent, "row_1056");
    await render(false);
    assert.equal(document.querySelectorAll("tbody[data-segment]").length, 0);
    assert.equal(document.querySelector("main").textContent, rows.join(""));
  } finally {
    await act(async () => root.unmount());
    assert.equal(observers.size, 0);
    delete globalThis.IntersectionObserver;
    await server.close();
    window.close();
  }
});

test("panel guides keep repeated mouse, keyboard, cancel and collapse changes in sync", async () => {
  const dom = new JSDOM("<main></main>", { pretendToBeVisual: true });
  const { window } = dom;
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node"])
    Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const { prototype } = window.HTMLElement;
  prototype.setPointerCapture = () => {};
  prototype.hasPointerCapture = () => false;
  Object.defineProperty(prototype, "clientWidth", { get: () => 800 });
  const server = await createTestServer();
  const { usePanelResize } = await server.ssrLoadModule("/src/components/usePanelResize.tsx");
  const { GitHistoryLayout } = await server.ssrLoadModule("/src/components/GitHistoryLayout.tsx");
  const { workspaceColumns } = await server.ssrLoadModule("/src/lib/sidebar-layout.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("main"));
  const h = React.createElement;
  let renders = 0;
  function Workspace() {
    renders++;
    const shellElement = React.useRef(null),
      toolbarElement = React.useRef(null);
    const [sidebarVisible, setSidebarVisible] = React.useState(true);
    const panels = usePanelResize({
      shellElement,
      toolbarElement,
      sidebarVisible,
      setSidebarVisible,
      inspectorVisible: true,
      showToolRail: true,
      gitOpen: true,
      onCollapseInspector: () => {},
      defaultRatio: 0.25,
    });
    return h(
      "div",
      {
        className: "app-shell",
        ref: shellElement,
        style: {
          gridTemplateColumns: workspaceColumns(panels.sidebarWidth, panels.inspectorWidth, true),
        },
      },
      h("header", { ref: toolbarElement }),
      panels.resizeGuide,
      panels.sidebarResizeHandle,
      h("div", { className: "git-diff-scroll" }),
      panels.resizeHandle,
      h(GitHistoryLayout, { branches: "Branches", history: "History", details: "Details" }),
    );
  }
  const render = () => act(async () => root.render(h(Workspace)));
  const pointer = (target, type, x) =>
    act(async () => {
      const event = new window.MouseEvent(type, { bubbles: true, clientX: x });
      Object.defineProperty(event, "pointerId", { value: 1 });
      target.dispatchEvent(event);
      if (type === "pointermove")
        await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
  const press = (target, key) =>
    act(async () =>
      target.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key })),
    );
  try {
    await render();
    const shell = document.querySelector(".app-shell");
    const sidebar = shell.querySelector(".sidebar-resizer"),
      inspector = shell.querySelector(".inspector-resizer");
    const guide = shell.querySelector(".panel-resize-guide");
    const dock = shell.querySelector(".git-history-dock-body");
    dock.getBoundingClientRect = () => ({ width: 810 });
    for (const [index, column] of [...dock.querySelectorAll(".git-dock-column")].entries()) {
      column.getBoundingClientRect = () => ({ width: [176, 384, 240][index] });
    }
    const history = dock.querySelector(".git-dock-divider");
    history.getBoundingClientRect = () => ({ left: 176, top: 40, width: 6, height: 260 });
    const initialColumns = dock.style.gridTemplateColumns;
    for (const end of ["pointercancel", "lostpointercapture", "pointerup"]) {
      await pointer(history, "pointerdown", 200);
      await pointer(history, "pointermove", 224);
      assert.equal(dock.hasAttribute("data-resizing"), false);
      assert.equal(history.style.transform, "");
      assert.equal(guide.style.transform, "translate3d(202px,40px,0) scaleY(130)");
      assert.equal(dock.style.gridTemplateColumns, initialColumns);
      await pointer(history, end, 224);
      assert.equal(guide.style.transform, "");
      assert.equal(history.hasAttribute("data-dragging"), false);
      assert.equal(history.style.transform, "");
      assert.equal(dock.style.gridTemplateColumns === initialColumns, end !== "pointerup");
    }
    assert.match(dock.style.gridTemplateColumns, /200fr/);
    await press(history, "ArrowLeft");
    assert.match(dock.style.gridTemplateColumns, /152fr/);
    const move = async (target, delta, cancel = false) => {
      const initial = shell.style.gridTemplateColumns;
      await pointer(target, "pointerdown", 300);
      await pointer(target, "pointermove", 300 + delta);
      assert.match(guide.style.transform, /translate3d.+scaleY/);
      assert.equal(shell.style.gridTemplateColumns, initial);
      await pointer(target, cancel ? "pointercancel" : "pointerup", 300 + delta);
      assert.equal(guide.style.transform, "");
      if (cancel) assert.equal(shell.style.gridTemplateColumns, initial);
    };
    await move(sidebar, 18);
    await move(sidebar, 15);
    await move(inspector, -20);
    await move(inspector, -16, true);
    const columns = () =>
      shell.style.gridTemplateColumns.replace(
        /[\d.]+px/g,
        (value) => Number.parseFloat(value).toFixed(2) + "px",
      );
    const expected = workspaceColumns(
      281,
      (window.innerWidth - 281 - 42) * 0.25 + 20,
      true,
    ).replace(/[\d.]+px/g, (value) => Number.parseFloat(value).toFixed(2) + "px");
    assert.equal(columns(), expected);
    assert.equal(renders, 1);
    await render();
    assert.equal(columns(), expected);
    await press(inspector, "ArrowLeft");
    await press(inspector, "ArrowRight");
    assert.equal(columns(), expected);
    await press(sidebar, "ArrowLeft");
    assert.equal(sidebar.getAttribute("aria-valuenow"), "257");
    await move(sidebar, -240);
    assert.equal(sidebar.getAttribute("aria-valuenow"), "42");
    await press(sidebar, "Enter");
    assert.equal(sidebar.getAttribute("aria-valuenow"), "248");
  } finally {
    await act(async () => root.unmount());
    await server.close();
    window.close();
  }
});
