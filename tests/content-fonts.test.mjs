import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";

test("content font changes retain editor state and all Git diff modes, including portals", async () => {
  const dom = new JSDOM('<div id="root"></div><div id="diff-target"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Window",
    "Node",
    "MutationObserver",
    "localStorage",
  ])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.Range.prototype.getClientRects = () => [];
  dom.window.Range.prototype.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
  });
  const server = await createTestServer();
  const load = (path) => server.ssrLoadModule(`/src/${path}`);
  const { SettingsProvider, useSettings } = await load("lib/SettingsContext.tsx");
  const { defaults, settingsKey } = await load("lib/settings.ts");
  const { FileEditor } = await load("components/FileEditor.tsx");
  const { GitPanel } = await load("components/GitPanel.tsx");
  const { createRoot } = await import("react-dom/client");
  const host = document.getElementById("root");
  const target = document.getElementById("diff-target");
  const root = createRoot(host);
  let context;
  let changes = 0;
  let saves = 0;
  const commands = [];
  const change = { path: "font.txt", index: "M", working: "M" };
  const patch =
    "diff --git a/font.txt b/font.txt\r\n--- a/font.txt\r\n+++ b/font.txt\r\n@@ -1 +1 @@\r\n-count = 12\r\n+count = 18\r\n@@ -8 +8,2 @@\r\n context\r\n+more\r\n";
  const clipboard = [];
  Object.defineProperty(dom.window.navigator, "clipboard", {
    value: { writeText: async (value) => clipboard.push(value) },
  });
  mockIPC((command, args) => {
    if (command === "git_references")
      return { repository: args.directory, current: "release", remotes: [], references: [] };
    if (command === "git_remote_branches") return { branches: [], errors: [] };
    commands.push({ command, args });
    if (command === "git_snapshot")
      return { changes: [change], references: ["release", "other"], branch: "release" };
    if (command === "git_diff")
      return {
        text: patch,
        truncated: false,
      };
    if (command === "git_files") return [change];
    if (command === "git_history")
      return [
        {
          id: "a".repeat(40),
          parents: [],
          subject: "Font fixture",
          author: "Fixture",
          timestamp: "2026-10-11T00:00:00Z",
        },
      ];
    if (command === "window_appearance") return null;
    throw new Error(command);
  });
  let file = {
    id: 1,
    directory: "C:/fixture",
    path: "font.txt",
    kind: "text",
    text: "before",
    saved: "before",
    version: "1",
    line_ending: "\n",
    bom: false,
    readonly: false,
    jump: 0,
  };
  function Harness() {
    const [expanded, expand] = React.useState(false);
    context = useSettings();
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(FileEditor, {
        editor: {
          document: file,
          saving: false,
          transitioning: false,
          change: () => changes++,
          save: () => saves++,
          close() {},
          reload() {},
          error: "",
        },
      }),
      React.createElement(GitPanel, {
        directory: "C:/fixture",
        expanded,
        diffTarget: target,
        onExpandedChange: expand,
        resizeHandle: null,
        headerActions: null,
      }),
    );
  }
  function render() {
    root.render(React.createElement(SettingsProvider, null, React.createElement(Harness)));
  }
  async function click(text) {
    const button = [...document.querySelectorAll("button")].find(
      (element) =>
        element.textContent.replace(/\s/g, "") === text.replace(/\s/g, "") ||
        element.getAttribute("aria-label") === text,
    );
    assert.ok(button, text);
    await act(async () => button.click());
  }
  async function resize(fileFontSize, gitDiffFontSize) {
    await act(async () =>
      context.save({ ...context.settings, fileFontSize, gitDiffFontSize }, false),
    );
    assert.equal(
      document.documentElement.style.getPropertyValue("--file-font-size"),
      `${fileFontSize}px`,
    );
    assert.equal(
      document.documentElement.style.getPropertyValue("--git-diff-font-size"),
      `${gitDiffFontSize}px`,
    );
  }
  try {
    localStorage.setItem(settingsKey, JSON.stringify({ ...defaults, language: "en" }));
    await act(async () => render());
    const view = EditorView.findFromDOM(host.querySelector(".cm-editor"));
    assert.ok(view);
    await act(async () =>
      view.dispatch({ changes: { from: 6, insert: " draft" }, selection: { anchor: 8 } }),
    );
    assert.equal(changes, 1);
    await click("Increase file font size");
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).fileFontSize, 15);
    assert.equal(host.querySelector(".editor-font-controls output").textContent, "15 px");
    assert.equal(EditorView.findFromDOM(host.querySelector(".cm-editor")), view);
    assert.equal(view.state.doc.toString(), "before draft");
    assert.equal(view.state.selection.main.head, 8);
    await click("Decrease file font size");
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).fileFontSize, 14);
    await act(async () => {
      context.resizeFont("fileFontSize", 1, false);
      context.resizeFont("fileFontSize", 1, false);
      context.resizeFont("gitDiffFontSize", 1, false);
    });
    assert.equal(context.settings.fileFontSize, 16);
    assert.equal(context.settings.gitDiffFontSize, 15);
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).fileFontSize, 16);
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).gitDiffFontSize, 15);
    await resize(10, 14);
    assert.equal(host.querySelector('[aria-label="Decrease file font size"]').disabled, true);
    await resize(32, 14);
    assert.equal(host.querySelector('[aria-label="Increase file font size"]').disabled, true);
    const storage = Object.getPrototypeOf(localStorage);
    const setItem = storage.setItem;
    storage.setItem = () => {
      throw new Error("Font storage denied");
    };
    try {
      await click("Decrease file font size");
      assert.equal(context.settings.fileFontSize, 32);
      assert.equal(JSON.parse(localStorage.getItem(settingsKey)).fileFontSize, 32);
      assert.match(host.querySelector(".editor-error").textContent, /Font storage denied/);
    } finally {
      storage.setItem = setItem;
    }
    await click("Decrease file font size");
    assert.equal(context.settings.fileFontSize, 31);
    assert.equal(host.querySelector(".editor-error"), null);
    await resize(20, 32);
    assert.equal(EditorView.findFromDOM(host.querySelector(".cm-editor")), view);
    assert.equal(view.state.doc.toString(), "before draft");
    assert.equal(view.state.selection.main.head, 8);
    assert.equal(changes, 1);
    assert.equal(saves, 0);
    await act(async () => assert.ok(undo(view)));
    assert.equal(view.state.doc.toString(), "before");
    await click("M font.txt");
    const sideDiff = target.querySelector(".git-side-diff");
    assert.ok(sideDiff);
    const inlineText = (view) =>
      [...view.querySelectorAll(".git-diff-inline")].map((node) => node.textContent);
    assert.deepEqual(inlineText(sideDiff), ["2", "8"]);
    const progress = () => target.querySelector(".git-linked-navigation output").textContent;
    const altArrow = async (element, key) => {
      const event = new dom.window.KeyboardEvent("keydown", {
        key,
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => element.dispatchEvent(event));
      assert.equal(event.defaultPrevented, true);
    };
    await altArrow(sideDiff, "ArrowDown");
    assert.equal(progress(), "2 / 2");
    await altArrow(sideDiff, "ArrowUp");
    assert.equal(progress(), "1 / 2");
    const diffDivider = () => target.querySelector('[aria-label="Resize diff columns"]');
    const divider = diffDivider();
    Object.defineProperty(sideDiff, "clientWidth", { value: 600 });
    divider.setPointerCapture = () => {};
    function moveDivider(type, clientX) {
      const event = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX });
      Object.defineProperty(event, "pointerId", { value: 1 });
      divider.dispatchEvent(event);
    }
    await act(async () => moveDivider("pointerdown", 300));
    await act(async () => moveDivider("pointermove", 420));
    assert.equal(divider.getAttribute("aria-valuenow"), "70");
    assert.equal(divider.style.translate, "120px");
    const column = sideDiff.querySelector(".git-diff-split-before");
    assert.equal(column.style.width, "50%");
    await act(async () => moveDivider("pointercancel", 420));
    assert.equal(divider.getAttribute("aria-valuenow"), "50");
    assert.equal(divider.style.translate, "");
    assert.equal(column.style.width, "50%");
    await act(async () =>
      divider.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      ),
    );
    assert.equal(divider.getAttribute("aria-valuenow"), "53");
    assert.equal(column.style.width, "53%");
    const fileHeader = () => target.querySelector('[aria-label="Git file header"]');
    assert.equal(fileHeader().getAttribute("aria-pressed"), "false");
    assert.equal(target.querySelector(".diff-meta"), null);
    assert.match(target.querySelector(".diff-hunk").textContent, /@@ -1 \+1 @@/);
    await click("Git file header");
    assert.equal(fileHeader().getAttribute("aria-pressed"), "true");
    assert.match(target.querySelector(".diff-meta").textContent, /diff --git/);
    await click("Switch to unified diff");
    const unifiedDiff = target.querySelector(".git-unified-diff");
    assert.ok(unifiedDiff);
    await altArrow(unifiedDiff, "ArrowDown");
    assert.equal(progress(), "2 / 2");
    await altArrow(unifiedDiff, "ArrowUp");
    assert.equal(progress(), "1 / 2");
    assert.equal(diffDivider(), null);
    assert.match(target.querySelector(".diff-meta").textContent, /diff --git/);
    await click("Git file header");
    assert.equal(target.querySelector(".diff-meta"), null);
    const added = target.querySelector(".git-unified-diff .diff-added");
    assert.deepEqual(
      [...added.querySelectorAll(".git-diff-number")].map((el) => el.textContent),
      ["", "1"],
    );
    assert.equal(added.querySelector(".git-diff-text").textContent, "count = 18");
    assert.deepEqual(inlineText(unifiedDiff), ["2", "8"]);
    await click("Copy diff");
    assert.deepEqual(clipboard, [patch]);
    assert.equal(host.querySelector(".git-diff"), null);
    const diffReads = commands.filter((entry) => entry.command === "git_diff").length;
    await resize(32, 20);
    assert.equal(commands.filter((entry) => entry.command === "git_diff").length, diffReads);
    await click("Switch to side-by-side diff");
    assert.ok(target.querySelector(".git-side-diff"));
    await click("Linked diff");
    const linked = target.querySelector(".git-linked-diff:not([data-wrap])");
    assert.ok(linked);
    const wrapButton = () => target.querySelector('[aria-label="Word wrap"]');
    assert.equal(wrapButton().getAttribute("aria-pressed"), "false");
    assert.equal(diffDivider().getAttribute("aria-valuenow"), "53");
    assert.equal(
      linked.style.gridTemplateColumns,
      "minmax(0, 53fr) var(--git-diff-band-width) minmax(0, 47fr)",
    );
    assert.equal(linked.querySelectorAll(".diff-empty").length, 0);
    const before = linked.querySelector('.git-linked-pane[data-side="before"]');
    const after = linked.querySelector('.git-linked-pane[data-side="after"]');
    assert.equal(before.querySelector(".diff-removed .git-diff-text").textContent, "count = 12");
    assert.deepEqual(inlineText(before), ["2"]);
    assert.deepEqual(inlineText(after), ["8"]);
    assert.equal(after.querySelectorAll(".diff-added").length, 2);
    assert.equal(linked.querySelectorAll('.git-linked-bands [data-kind="added"]').length, 1);
    assert.equal(progress(), "1 / 2");
    await altArrow(before, "ArrowDown");
    assert.equal(progress(), "2 / 2");
    assert.equal(target.querySelector('[aria-label="Next change"]').disabled, true);
    await click("Previous change");
    assert.equal(progress(), "1 / 2");
    await click("Word wrap");
    assert.equal(linked.hasAttribute("data-wrap"), true);
    assert.equal(wrapButton().getAttribute("aria-pressed"), "true");
    await click("Linked diff");
    assert.ok(target.querySelector(".git-side-diff:not([data-wrap])"));
    await click("Word wrap");
    assert.ok(target.querySelector(".git-side-diff[data-wrap]"));
    await click("Expand diff in the inspector and keep the main workspace");
    assert.ok(host.querySelector(".git-side-diff"));
    assert.equal(target.querySelector(".git-diff"), null);
    await click("Show diff in the main workspace and keep the inspector");
    assert.ok(target.querySelector(".git-side-diff"));
    await resize(14, 32);
    assert.ok(target.querySelector(".git-side-diff"));
    await click("Changes");
    const working = [...host.querySelectorAll(".git-file")].at(-1);
    await act(async () => working.click());
    assert.ok(target.querySelector(".git-side-diff[data-wrap]"));
    assert.equal(
      commands.filter((entry) => entry.command === "git_diff").at(-1).args.mode,
      "working",
    );
    await click("Compare");
    const branch = host.querySelector(".git-list-area select");
    await act(async () => {
      branch.value = "other";
      branch.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    await click("M font.txt");
    assert.ok(target.querySelector(".git-side-diff"));
    assert.equal(
      commands.filter((entry) => entry.command === "git_diff").at(-1).args.mode,
      "compare",
    );
    await click("History");
    await act(async () => host.querySelector(".git-commit").click());
    await click("M font.txt");
    assert.ok(target.querySelector(".git-side-diff"));
    assert.equal(
      commands.filter((entry) => entry.command === "git_diff").at(-1).args.mode,
      "commit",
    );
    file = {
      ...file,
      id: 2,
      path: "font.md",
      readonly: true,
      text: "# Heading\n\nPreview `code`",
      saved: "# Heading\n\nPreview `code`",
    };
    await act(async () => render());
    assert.ok(host.querySelector(".markdown-preview h1"));
    await click("Increase file font size");
    assert.equal(context.settings.fileFontSize, 15);
    await resize(20, 14);
    await click("Edit");
    assert.equal(host.querySelector(".cm-content").getAttribute("contenteditable"), "false");
    await click("Preview");
    assert.match(host.querySelector(".markdown-preview").textContent, /Heading/);
    assert.equal(saves, 0);
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).fileFontSize, 20);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
