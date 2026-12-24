import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("Git list/tree preserve grouped status, selected diffs, file actions, keyboard navigation and stored view", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { GitPanel } = await server.ssrLoadModule("/src/components/GitPanel.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { gitChangesViewKey } = await server.ssrLoadModule("/src/lib/git-changes.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const rows = [
    { path: "a/main.py", original: null, index: "A", working: "M" },
    { path: "quickstart.md", original: null, index: "A", working: " " },
    { path: "b/main.py", original: "old.ts", index: "R", working: "M" },
    { path: ".hidden/中文.txt", original: null, index: "?", working: "?" },
    { path: "conflict.txt", original: null, index: "U", working: "U" },
    { path: "deleted.txt", original: null, index: " ", working: "D" },
  ];
  const calls = [],
    opened = [];
  let pageError = false;
  let pageTotal = 2002;
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (command === "git_snapshot" && args.directory === "/pages") {
      if (pageError) throw Error("status failed");
      const index = pageTotal > 2000 ? (args.page ?? 0) : 0;
      return {
        root: "/pages",
        branch: "release",
        references: [],
        changes: index ? [rows[1], rows[3]] : [rows[0]],
        truncated: pageTotal > 2000,
        page: pageTotal > 2000 ? { index, count: 2, total: pageTotal, conflicts: 0 } : undefined,
      };
    }
    if (command === "git_snapshot")
      return {
        root: "/repo",
        branch: "release",
        head: "a".repeat(40),
        references: ["release"],
        changes:
          args.selectedOnly && args.directory === "/repo/a"
            ? rows.filter(({ path }) => path.startsWith("a/"))
            : rows,
        truncated: false,
      };
    if (command === "git_references")
      return { repository: "/repo", current: "release", remotes: [], references: [] };
    if (command === "git_remote_branches") return { branches: [], errors: [] };
    if (command === "git_diff") return { text: `${args.mode}:${args.path}`, truncated: false };
    return null;
  });
  const render = async (key, directory = "/repo", changesOnly = false) =>
    act(async () =>
      root.render(
        React.createElement(GitPanel, {
          key,
          directory,
          changesOnly,
          expanded: false,
          resizeHandle: null,
          headerActions: null,
          onExpandedChange() {},
          onOpenFile: (path) => opened.push(path),
        }),
      ),
    );
  const click = async (node) => {
    assert.ok(node);
    await act(async () => node.click());
  };
  const row = (mode, path) =>
    [...document.querySelectorAll(".git-file")].find(
      (node) => node.dataset.mode === mode && node.dataset.path === path,
    );
  const toggle = () => document.querySelector(".git-changes-view");
  const tree = (mode) =>
    document.querySelector(
      `[role="tree"][aria-label="${mode === "staged" ? "Staged" : "Working directory"}"]`,
    );
  const folder = (mode, path) =>
    [...tree(mode).querySelectorAll("[data-folder]")].find((node) => node.dataset.folder === path);
  const key = async (node, value) =>
    act(async () =>
      node.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }),
      ),
    );
  try {
    setUiLanguage("en");
    await render("default-inspector", "/repo", true);
    const extensionSwitch = document.querySelector(".git-extension-view");
    assert.equal(extensionSwitch.getAttribute("aria-pressed"), "true");
    assert.ok(row("staged", "a/main.py").closest("details"));
    await click(extensionSwitch);
    assert.equal(localStorage.getItem(gitChangesViewKey), "list");
    await render("first");
    assert.equal(toggle().getAttribute("aria-pressed"), "false");
    assert.deepEqual(
      [...document.querySelectorAll('.git-file[data-mode="working"]')].map(
        (node) => node.dataset.path,
      ),
      rows.filter((row) => row.working !== " ").map((row) => row.path),
    );
    assert.equal(row("staged", "a/main.py").querySelector(".git-status").textContent, "A");
    assert.equal(row("working", "a/main.py").querySelector(".git-status").textContent, "M");
    assert.equal(row("working", ".hidden/中文.txt").querySelector(".git-status").textContent, "U");
    assert.equal(row("working", "conflict.txt").querySelector(".git-status").textContent, "!");
    const renamed = row("staged", "b/main.py");
    assert.equal(renamed.title, "old.ts → b/main.py");
    assert.match(renamed.textContent, /old\.ts → b\/main\.py/);
    assert.equal(
      renamed.querySelector(".git-status").nextElementSibling.dataset.fileIcon,
      "python",
    );
    assert.ok(row("working", "deleted.txt").querySelector('[data-file-icon="text"]'));
    assert.equal(row("staged", "quickstart.md").querySelector(".git-file-directory"), null);
    await click(toggle());
    assert.equal(localStorage.getItem(gitChangesViewKey), "tree");
    assert.equal(row("working", "a/main.py"), undefined);
    assert.equal(folder("working", "a").getAttribute("aria-expanded"), "false");
    assert.equal(folder("staged", "a").getAttribute("aria-expanded"), "false");
    assert.equal(folder("working", "a").querySelector(".git-change-count").textContent, "1");
    assert.ok(folder("working", "a").querySelector('[data-file-icon="directory"]'));
    await click(toggle());
    await click(row("working", "a/main.py"));
    assert.ok(document.querySelector(".git-side-diff"));
    await click(document.querySelector('button[aria-label="Switch to unified diff"]'));
    assert.ok(document.querySelector(".git-unified-diff"));
    const diff = document.querySelector(".git-diff").textContent;
    const count = calls.filter((call) => call.command === "git_diff").length;
    await click(toggle());
    assert.equal(document.querySelector(".git-diff").textContent, diff);
    assert.ok(document.querySelector(".git-unified-diff"));
    assert.equal(calls.filter((call) => call.command === "git_diff").length, count);
    assert.equal(folder("working", "a").getAttribute("aria-expanded"), "true");
    assert.equal(folder("staged", "a").getAttribute("aria-expanded"), "false");
    await click(document.querySelector('button[aria-label="Next file"]'));
    assert.ok(document.querySelector(".git-side-diff"));
    assert.equal(folder("working", "b").getAttribute("aria-expanded"), "true");
    assert.equal(row("working", "b/main.py").classList.contains("selected"), true);
    const altArrow = async (target, key) => {
      const event = new window.KeyboardEvent("keydown", {
        key,
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => target.dispatchEvent(event));
      return event.defaultPrevented;
    };
    assert.equal(await altArrow(document.body, "ArrowLeft"), false);
    assert.equal(await altArrow(row("working", "b/main.py"), "ArrowLeft"), true);
    assert.equal(row("working", "a/main.py").classList.contains("selected"), true);
    assert.equal(document.activeElement, document.querySelector(".git-diff"));
    assert.equal(await altArrow(document.activeElement, "ArrowRight"), true);
    assert.equal(row("working", "b/main.py").classList.contains("selected"), true);
    const selected = row("working", "b/main.py");
    assert.ok(selected.querySelector('[data-file-icon="python"][aria-hidden="true"]'));
    await act(async () =>
      selected.dispatchEvent(
        new window.MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }),
      ),
    );
    assert.deepEqual(opened, ["b/main.py"]);
    await act(async () =>
      selected.dispatchEvent(
        new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    assert.ok(document.querySelector('[role="menu"]'));
    await act(async () =>
      document.dispatchEvent(new window.Event("pointerdown", { bubbles: true })),
    );
    await click(document.querySelector('button[aria-label="Switch to unified diff"]'));
    await click(document.querySelector('button[aria-label="Previous file"]'));
    assert.ok(document.querySelector(".git-side-diff"));
    assert.equal(row("working", "a/main.py").classList.contains("selected"), true);
    const hidden = folder("working", ".hidden");
    await act(async () => hidden.focus());
    await key(hidden, "ArrowRight");
    assert.equal(hidden.getAttribute("aria-expanded"), "true");
    await key(hidden, "ArrowRight");
    assert.equal(document.activeElement.dataset.path, ".hidden/中文.txt");
    await key(document.activeElement, "ArrowLeft");
    assert.equal(document.activeElement, hidden);
    await key(hidden, "ArrowLeft");
    assert.equal(hidden.getAttribute("aria-expanded"), "false");
    assert.equal(tree("working").querySelectorAll('[tabindex="0"]').length, 1);
    await render("restart");
    assert.equal(toggle().getAttribute("aria-pressed"), "true");
    assert.equal(folder("working", "a").getAttribute("aria-expanded"), "false");
    assert.equal(document.querySelector(".git-diff"), null);
    const write = dom.window.Storage.prototype.setItem;
    dom.window.Storage.prototype.setItem = () => {
      throw Error("quota exceeded");
    };
    try {
      await click(toggle());
      assert.match(document.querySelector('[role="alert"]').textContent, /Could not save Git view/);
    } finally {
      dom.window.Storage.prototype.setItem = write;
    }
    await click(toggle());
    assert.equal(document.querySelector('[role="alert"]'), null);
    localStorage.setItem(gitChangesViewKey, "list");
    await render("inspector", "/repo", true);
    assert.equal(document.querySelector(".git-branch-tree"), null);
    const header = document.querySelector(".git-panel .inspector-header[data-changes]");
    assert.equal(header.querySelectorAll("button[aria-label][title] svg").length, 5);
    assert.equal(document.querySelector(".wb-git-actions,.git-commit-branch"), null);
    assert.equal(document.querySelector(".git-navigation"), null);
    const untracked = row("working", ".hidden/中文.txt");
    const group = untracked.closest(".git-change-section");
    assert.equal(group.querySelector(".git-change-group-name").textContent, "Untracked files");
    assert.equal(group.querySelector(".git-change-count").textContent, "1");
    await click(untracked);
    assert.ok(document.querySelector(".git-side-diff"));
    assert.equal(
      calls.filter((call) => call.command === "git_snapshot").at(-1).args.selectedOnly,
      true,
    );
    await click(row("staged", "quickstart.md"));
    const diffCount = () => calls.filter(({ command }) => command === "git_diff").length;
    const countBefore = diffCount();
    await click(document.querySelector(".git-extension-view"));
    assert.equal(localStorage.getItem(gitChangesViewKey), "extension");
    assert.equal(document.querySelector(".git-file.selected").dataset.path, "quickstart.md");
    assert.equal(document.querySelector(".git-diff-type").textContent, "Markdown");
    assert.equal(diffCount(), countBefore);
    const python = row("staged", "a/main.py").closest("details");
    assert.equal(python.querySelector(".git-directory-name").textContent, ".py");
    assert.equal(python.querySelector(".git-change-count").textContent, "2");
    assert.notEqual(row("working", "a/main.py").closest("details"), python);
    await click(python.querySelector("summary"));
    assert.equal(python.open, false);
    await click(document.querySelector('[aria-label="Next file"]'));
    assert.equal(document.querySelector(".git-file.selected").dataset.path, "a/main.py");
    assert.equal(python.open, true);
    await click(row("staged", "b/main.py"));
    assert.equal(document.querySelector(".git-diff-type").textContent, "TypeScript → Python");
    await click(row("working", "b/main.py"));
    assert.equal(document.querySelector(".git-diff-type").textContent, "Python");
    await render("subproject", "/repo/a", true);
    assert.equal(
      document.querySelector(".git-extension-view").getAttribute("aria-pressed"),
      "true",
    );
    assert.deepEqual(
      [...document.querySelectorAll(".git-file")].map((item) => item.dataset.path),
      ["a/main.py", "a/main.py"],
    );
    await render("paged", "/pages", true);
    const pages = () => document.querySelector(".git-change-pages");
    const previousPage = () => pages().querySelector('[aria-label="Previous page"]');
    const nextPage = () => pages().querySelector('[aria-label="Next page"]');
    const checked = () => document.querySelectorAll(".git-commit-checkbox:checked").length;
    const refresh = () => click(document.querySelector(".git-changes-refresh"));
    assert.match(pages().textContent, /2,002 changes/);
    assert.equal(previousPage().disabled, true);
    pageTotal = 2003;
    await refresh();
    assert.match(pages().textContent, /2,003 changes/);
    await click(document.querySelector(".git-changes-select-all"));
    assert.equal(checked(), 1);
    pageError = true;
    await click(nextPage());
    assert.match(document.querySelector('[role="alert"]').textContent, /status failed/);
    assert.equal(checked(), 1);
    pageError = false;
    await refresh();
    assert.equal(previousPage().disabled, true);
    await click(nextPage());
    assert.equal(checked(), 0);
    assert.equal(nextPage().disabled, true);
    assert.ok(row("working", ".hidden/中文.txt"));
    await click(document.querySelector(".git-changes-select-all"));
    assert.equal(checked(), 2);
    await refresh();
    assert.equal(checked(), 2);
    pageTotal = 1;
    await refresh();
    assert.equal(pages(), null);
    assert.equal(checked(), 0);
    await refresh();
    assert.equal(calls.findLast((call) => call.command === "git_snapshot").args.page, undefined);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
