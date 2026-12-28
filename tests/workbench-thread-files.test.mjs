import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import React, { act, createElement as h } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { createTestServer, waitForPanel } from "./vite-server.mjs";

test("preview actions stay scoped to the conversation, ignore late reads and surface failures", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of [
    "window",
    "document",
    "navigator",
    "Element",
    "HTMLElement",
    "Node",
    "Image",
    "localStorage",
  ]) {
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const directory = "/order worktree";
  const calls = [],
    edits = [],
    errors = [];
  let late, copied;
  Object.defineProperty(navigator, "clipboard", {
    value: {
      async writeText(t) {
        copied = t;
      },
    },
  });
  mockIPC(async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === "file_read") {
      if (args.path === "old.md")
        return new Promise((resolve) => {
          late = resolve;
        });
      if (args.path === "missing.md") throw Error("File is missing");
      return { kind: "text", text: "# Document\n\n[Source](../src/index.ts:2)" };
    }
    if (cmd === "file_open_document") throw Error("No default application");
  });
  try {
    const { DeskContext } = await server.ssrLoadModule("/src/components/workbench/Bridge.tsx");
    const { ThreadFiles } = await server.ssrLoadModule("/src/components/workbench/ThreadFiles.tsx");
    const desk = {
      host: { directory: "/other", openFile: (...args) => edits.push(args) },
      store: { tell() {}, showError: (e) => errors.push(e) },
    };
    const render = (available) =>
      act(async () =>
        root.render(
          h(
            DeskContext.Provider,
            { value: desk },
            h(
              ThreadFiles,
              { directory, available, error: (e) => errors.push(e) },
              ["old.md", "docs/分析.md", "missing.md", "../outside", "https://example.org/"].map(
                (path, i) =>
                  h("button", { id: "link" + i, key: path, "data-thread-link": path }, path),
              ),
            ),
          ),
        ),
      );
    const query = (selector) => document.querySelector(selector);
    const click = (selector) => act(async () => query(selector).click());
    await render(true);
    const pane = query(".tw-body");
    let width = 1200;
    Object.defineProperty(pane, "clientWidth", { get: () => width });
    await click("#link0");
    await click("#link1");
    await act(async () => late({ kind: "text", text: "# Late" }));
    assert.equal(query(".tw-doc h1").textContent, "Document");
    const titles = () =>
      Array.from(document.querySelectorAll(".tw-file-strip [role=tab]"), (el) => el.title);
    assert.deepEqual(titles(), ["old.md", "docs/分析.md"]);
    await click(".tw-file-strip .tw-close-tab");
    assert.deepEqual(titles(), ["docs/分析.md"]);
    const grip = () => query(".tw-grip-preview");
    const keyboardResize = () =>
      act(async () => {
        grip().dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
        );
      });
    const beforeResize = calls.length;
    assert.equal(grip().getAttribute("aria-valuenow"), "600");
    await keyboardResize();
    assert.equal(grip().getAttribute("aria-valuenow"), "616");
    assert.equal(query(".tw-doc").style.getPropertyValue("--tw-size"), "616px");
    await click(".tw-doc-width");
    assert.equal(grip(), null);
    assert.ok(query(".tw-conversation").hasAttribute("inert"));
    await click(".tw-doc-width");
    assert.equal(query(".tw-conversation").hasAttribute("inert"), false);
    assert.equal(grip().getAttribute("aria-valuenow"), "616");
    assert.equal(calls.length, beforeResize);
    await click(".tw-doc-edit + button");
    assert.equal(copied, directory + "/docs/分析.md");
    await click(".tw-doc-edit + button + button");
    await click(".tw-doc-tools > button:last-child");
    const args = { directory, path: "docs/分析.md" };
    assert.deepEqual(calls.slice(-2), [
      ["file_reveal", args],
      ["file_open_document", args],
    ]);
    assert.match(query(".tw-doc [role=alert]").textContent, /No default application/);
    query(".tw-doc-body").scrollTop = 87;
    await click(".tw-doc-body a");
    assert.equal(calls.at(-1)[1].path, "src/index.ts");
    assert.equal(
      query(".tw-doc-tools > button:last-child").title,
      query(".tw-doc-edit + button + button").title,
    );
    await click(".tw-doc-edit");
    assert.deepEqual(edits, [["src/index.ts", 2, directory]]);
    await click(".tw-doc-title button:first-child");
    assert.equal(query(".tw-doc-body").scrollTop, 87);
    await click(".tw-doc-body a");
    await click("#link1");
    query(".tw-doc-body").scrollTop = 320;
    await click(".tw-file-strip [role=tab]");
    query(".tw-doc-body").scrollTop = 34;
    await click(".tw-doc-title button:first-child");
    assert.deepEqual(titles(), ["docs/分析.md"]);
    assert.equal(query(".tw-doc-body").scrollTop, 320);
    await click(".tw-doc-title button:last-child");
    assert.equal(document.activeElement.id, "link1");
    width = 840;
    await click("#link1");
    assert.equal(grip(), null);
    assert.equal(query(".tw-doc-width"), null);
    assert.ok(query(".tw-conversation").hasAttribute("inert"));
    await click(".tw-doc-title button:last-child");
    width = 1500;
    await click("#link1");
    assert.equal(grip().getAttribute("aria-valuenow"), "770");
    query(".tw-doc-body").scrollTop = 233;
    await click("#link2");
    assert.deepEqual(titles(), ["docs/分析.md", "missing.md"]);
    await click(".tw-file-strip [role=tab]");
    assert.equal(query(".tw-doc-body").scrollTop, 233);
    await click("#link1");
    assert.equal(titles().length, 2);
    await click("#link2");
    assert.match(query(".tw-doc [role=alert]").textContent, /File is missing/);
    assert.ok(query(".tw-doc-edit").disabled);
    await click("#link4");
    assert.deepEqual(calls.at(-1), ["open_external", { url: "https://example.org/" }]);
    const count = calls.length;
    await click("#link3");
    await render(false);
    await click("#link1");
    assert.equal(calls.length, count);
    assert.equal(errors.length, 2);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    clearMocks();
    dom.window.close();
  }
});

test("change tab keeps staged and unstaged edits independent and drops a previous worktree's reply", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "Element",
    "HTMLElement",
    "Node",
    "localStorage",
  ]) {
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const directory = "/repo/sub";
  const change = (path, index, working, original = null) => ({ path, index, working, original });
  const snapshot = {
    root: "/repo",
    branch: "test",
    references: [],
    truncated: false,
    changes: [
      change("sub/app.ts", "M", "M"),
      change("sub/readme.md", "?", "?"),
      change("sub/.env.local", " ", "M"),
      change("sub/new.ts", "R", " ", "outside.ts"),
    ],
  };
  let complete;
  const calls = [];
  mockIPC(async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === "git_rollback_preview") {
      assert.deepEqual(
        args.expected.map(({ path }) => path),
        ["sub/app.ts", "sub/readme.md"],
      );
      return "checked";
    }
    if (cmd === "git_snapshot") {
      if (args.directory !== directory) return new Promise((resolve) => (complete = resolve));
      if (!args.filterIgnored)
        return {
          ...snapshot,
          changes: [...snapshot.changes, change("sub/target/out.class", " ", "D")],
        };
      if (args.page === 1)
        return { ...snapshot, changes: [], page: { index: 1, count: 2, total: 4 } };
      return { ...snapshot, hidden_ignored: 1, page: { index: 0, count: 2, total: 4 } };
    }
    if (cmd === "git_diff") return { text: "", full_file: false, truncated: false };
    throw Error(cmd);
  });
  try {
    const { ThreadChanges } = await server.ssrLoadModule(
      "/src/components/workbench/ThreadChanges.tsx",
    );
    function Changes(props) {
      const [expanded, onExpandedChange] = React.useState(false);
      return h(ThreadChanges, { ...props, expanded, onExpandedChange });
    }
    const render = (path, visible = true) =>
      act(async () =>
        root.render(
          h(Changes, {
            key: path,
            directory: path,
            visible,
            empty: () => null,
            onCount() {},
          }),
        ),
      );
    const click = (element) => act(async () => element.click());
    await render("/old", false);
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(calls.length, 0);
    await render("/old");
    await waitForPanel(act, () => complete);
    await render(directory);
    await act(async () => complete({ ...snapshot, branch: "old", changes: [] }));
    const header = document.querySelector(".tw-git .inspector-header");
    assert.equal(header.querySelector("strong"), null);
    assert.equal(header.querySelector("select").value, "list");
    assert.equal(header.querySelectorAll("option").length, 3);
    assert.equal(document.querySelector(".tw-selection-bar"), null);
    assert.equal(
      header.querySelector(".git-changes-select-all").textContent,
      header.querySelector(".git-changes-select-all").getAttribute("aria-label"),
    );
    assert.equal(
      document.querySelector(".tw-git .wb-git-actions,.tw-git .git-commit-branch"),
      null,
    );
    assert.ok(calls.every(([, args]) => args.selectedOnly && args.filterIgnored));
    const groups = [...document.querySelectorAll(".tw-git .git-change-section")];
    assert.deepEqual(
      groups.map((g) => g.querySelectorAll(".git-file").length),
      [2, 2, 1],
    );
    assert.equal(document.querySelectorAll(".tw-git .git-file:disabled").length, 2);
    assert.equal(document.querySelectorAll(".tw-git .git-commit-checkbox:disabled").length, 2);
    const picker = header.querySelector("select");
    const choose = (value) =>
      act(async () => {
        picker.value = value;
        picker.dispatchEvent(new window.Event("change", { bubbles: true }));
      });
    localStorage.setItem("uterm.desktop.gitChangesView.v1", "list");
    await choose("tree");
    assert.ok(document.querySelector(".tw-git .git-changes-tree"));
    await choose("extension");
    assert.ok(document.querySelector(".tw-git .git-extension-groups"));
    assert.equal(localStorage.getItem("ubench.ai.changesView"), "extension");
    assert.equal(localStorage.getItem("uterm.desktop.gitChangesView.v1"), "list");
    await click(document.querySelector(".git-changes-select-all"));
    assert.equal(document.querySelectorAll(".git-commit-checkbox:checked").length, 2);
    assert.match(document.querySelector(".tw-selection-bar span").textContent, /2/);
    await click(document.querySelector(".tw-selection-bar .git-commit-toggle"));
    assert.ok(document.querySelector(".tw-git .git-commit-form textarea"));
    await click(document.querySelector(".tw-selection-bar .git-commit-toggle"));
    await click(document.querySelector(".tw-selection-bar .git-changes-rollback"));
    assert.deepEqual(
      [...document.querySelectorAll(".git-rollback-paths li")].map((el) => el.textContent),
      ["sub/app.ts", "sub/readme.md"],
    );
    await click(document.querySelector(".git-rollback-actions button"));
    await click(document.querySelector(".git-changes-select-all"));
    assert.equal(document.querySelector(".tw-selection-bar"), null);
    for (const [index, group] of groups.entries()) {
      await click(group.querySelector(".git-file:enabled"));
      assert.deepEqual(calls.at(-1), [
        "git_diff",
        {
          directory,
          path: index === 2 ? "sub/readme.md" : "sub/app.ts",
          reference: null,
          mode: index === 0 ? "staged" : "working",
          fullFile: true,
        },
      ]);
      await click(document.querySelector(".git-diff-actions > button:last-child"));
      assert.equal(document.querySelector(".git-diff"), null);
    }
    await click(document.querySelector(".git-ignored-toggle"));
    assert.equal(calls.at(-1)[1].filterIgnored, false);
    const ignored = '.git-file[data-path="sub/target/out.class"]';
    assert.ok(document.querySelector(ignored));
    await click(document.querySelector(".git-changes-select-all"));
    assert.equal(document.querySelectorAll(".git-commit-checkbox:checked").length, 3);
    await click(document.querySelector(".git-ignored-toggle"));
    assert.equal(calls.at(-1)[1].filterIgnored, true);
    assert.equal(document.querySelector(ignored), null);
    assert.equal(document.querySelectorAll(".git-commit-checkbox:checked").length, 0);
    await click(document.querySelector(".git-change-pages button:last-child"));
    assert.equal(calls.at(-1)[1].page, 1);
    assert.equal(document.querySelector(".tw-git .git-file"), null);
    const count = calls.length;
    await render(directory, false);
    await act(async () => document.dispatchEvent(new window.Event("visibilitychange")));
    assert.equal(calls.length, count);
    await render(directory);
    assert.equal(calls.length, count + 1);
    assert.equal(calls.at(-1)[1].page, 1);
    await render("");
    assert.equal(document.querySelector(".tw-git"), null);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    clearMocks();
    dom.window.close();
  }
});

test("a late shell close refreshes the remounted dock and leaves the other workspace alone", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "Element",
    "HTMLElement",
    "Node",
    "localStorage",
    "innerHeight",
  ]) {
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer({
    plugins: [
      {
        name: "test-shell",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith("/TerminalView")) return "\0thread-terminal";
        },
        load(id) {
          if (id === "\0thread-terminal")
            return "export function TerminalView(props) { globalThis.threadShell=props; return null; }";
        },
      },
    ],
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    const { useShellDock } = await server.ssrLoadModule("/src/components/workbench/ThreadDock.tsx");
    let dock;
    function Dock({ workspace, thread }) {
      dock = useShellDock(workspace, "/repo", thread, assert.fail);
      return h("div", null, h("button", { id: "toggle", onClick: dock.toggle }), dock.panel);
    }
    const render = (workspace, thread = "chat") =>
      act(async () => root.render(h(Dock, { key: workspace, workspace, thread })));
    const toggle = () => act(async () => document.getElementById("toggle").click());
    await render("a");
    await toggle();
    const first = globalThis.threadShell;
    await render("b");
    assert.ok(!document.querySelector(".tw-pty"));
    await toggle();
    const second = globalThis.threadShell;
    assert.notEqual(first.session.id, second.session.id);
    await render("a");
    assert.equal(globalThis.threadShell.session.id, first.session.id);
    await act(async () => first.onClosed());
    assert.ok(!document.querySelector(".tw-pty"));
    await render("b");
    assert.equal(globalThis.threadShell.session.id, second.session.id);
    const source = { thread: "chat", run: crypto.randomUUID() };
    await act(async () => dock.fork(source));
    const fork = globalThis.threadShell;
    assert.deepEqual(fork.takeCodexFork(), source);
    assert.equal(fork.takeCodexFork(), undefined);
    assert.ok(!JSON.stringify(localStorage).includes(source.run));
    await toggle();
    await toggle();
    assert.equal(globalThis.threadShell.session.id, fork.session.id);
    assert.equal(globalThis.threadShell.takeCodexFork(), undefined);
    await act(async () => dock.fork(source));
    await render("b", "another");
    await render("b");
    assert.equal(globalThis.threadShell.takeCodexFork(), undefined);
    await act(async () => dock.fork(source));
    await render("a");
    await render("b");
    assert.equal(globalThis.threadShell.takeCodexFork(), undefined);
  } finally {
    await act(async () => root.unmount());
    delete globalThis.threadShell;
    await server.close();
    dom.window.close();
  }
});

async function mountExplorer(t) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "Element",
    "HTMLElement",
    "Node",
    "localStorage",
    "innerWidth",
  ]) {
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  t.after(async () => {
    t.mock.timers.reset();
    await act(async () => root.unmount());
    delete globalThis.ResizeObserver;
    await server.close();
    clearMocks();
    dom.window.close();
  });
  const { ThreadExplorer } = await server.ssrLoadModule(
    "/src/components/workbench/ThreadExplorer.tsx",
  );
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const render = (hidden, directory = "/repo") =>
    act(async () =>
      root.render(h(ThreadExplorer, { key: directory, directory, hidden, close() {}, store: {} })),
    );
  const query = (selector) => document.querySelector(selector);
  const click = (selector) => act(async () => query(selector).click());
  const tick = (ms) => act(async () => t.mock.timers.tick(ms));
  return { render, tick, click, query, server, root };
}

test("a slow directory read completes before polling again and a hidden tree stays idle", async (t) => {
  const { render, tick } = await mountExplorer(t);
  const delayed = Promise.withResolvers();
  let reads = 0;
  mockIPC(async (cmd) => {
    if (cmd === "files_list") {
      reads++;
      return delayed.promise;
    }
    if (cmd === "git_file_status") return null;
    throw Error(cmd);
  });
  await render(false);
  await tick(1);
  assert.equal(reads, 1);
  await tick(6001);
  assert.equal(reads, 1);
  await act(async () =>
    delayed.resolve({
      entries: [{ name: "order.ts", path: "order.ts", directory: false }],
      partial: false,
    }),
  );
  assert.ok(document.querySelector('.tw-node button[title="order.ts"]'));
  await tick(6001);
  assert.equal(reads, 2);
  await render(true);
  await tick(12001);
  assert.equal(reads, 2);
  await render(false);
  await tick(1);
  assert.equal(reads, 3);
});

test("right sidebar keeps both tabs, refreshes only the visible one and remembers the selection", async (t) => {
  const { render, tick, click, query } = await mountExplorer(t);
  const calls = [];
  mockIPC(async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === "files_list")
      return { entries: [{ name: "src", path: "src", directory: !args.path }], partial: false };
    if (cmd === "git_file_status") return null;
    if (cmd === "git_snapshot")
      return {
        root: args.directory,
        branch: "main",
        references: [],
        changes: [],
        page: { index: args.page ?? 0, count: 2, total: 10 },
        truncated: false,
      };
    throw Error(cmd);
  });
  const press = (key) =>
    act(async () => {
      query("[role=tab][aria-selected=true]").dispatchEvent(
        new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });
  const selected = (index) => {
    const tabs = document.querySelectorAll(".tw-explorer [role=tab]");
    assert.equal(tabs.length, 2);
    for (const [i, tab] of tabs.entries()) {
      assert.equal(tab.getAttribute("aria-selected"), String(i === index));
      assert.equal(tab.tabIndex, i === index ? 0 : -1);
      const panel = document.getElementById(tab.getAttribute("aria-controls"));
      assert.equal(panel.hidden, i !== index);
      assert.ok(tab.textContent.startsWith(panel.getAttribute("aria-label")));
    }
  };
  await render(false);
  await tick(1);
  selected(0);
  assert.ok(!calls.some(([cmd]) => cmd === "git_snapshot"));
  await click(".tw-node button");
  await tick(1);
  calls.length = 0;
  await press("ArrowRight");
  selected(1);
  assert.equal(document.activeElement, query("[role=tab]:last-child"));
  await waitForPanel(act, () => query(".tw-git .git-change-pages"));
  await click(".tw-git .git-change-pages button:last-child");
  await tick(6100);
  assert.ok(calls.every(([cmd]) => cmd === "git_snapshot"));
  assert.equal(calls.at(-1)[1].page, 1);
  await press("Home");
  selected(0);
  assert.equal(query(".tw-node button").getAttribute("aria-expanded"), "true");
  calls.length = 0;
  await tick(6100);
  assert.ok(calls.some(([cmd]) => cmd === "files_list"));
  assert.ok(!calls.some(([cmd]) => cmd === "git_snapshot"));
  await press("End");
  selected(1);
  assert.equal(calls.at(-1)[1].page, 1);
  calls.length = 0;
  assert.equal(query(".tw-change-badge").textContent, "10");
  await click(".tw-explorer-bar .git-changes-refresh");
  assert.deepEqual(calls, [
    ["git_snapshot", { directory: "/repo", selectedOnly: true, filterIgnored: true, page: 1 }],
  ]);
  await render(true);
  calls.length = 0;
  await tick(12000);
  assert.equal(calls.length, 0);
  await render(false, "/other");
  selected(1);
  assert.deepEqual(calls, [
    ["git_snapshot", { directory: "/other", selectedOnly: true, filterIgnored: true }],
  ]);
  await press("ArrowLeft");
  selected(0);
  await tick(1);
  assert.equal(query(".tw-node button").getAttribute("aria-expanded"), "false");
});

test("recent previews are bounded, distinct and local to a worktree, including empty Git views", async (t) => {
  const { click, query, server, root } = await mountExplorer(t);
  const { DeskContext } = await server.ssrLoadModule("/src/components/workbench/Bridge.tsx");
  const { ThreadFiles } = await server.ssrLoadModule("/src/components/workbench/ThreadFiles.tsx");
  const paths = [
    "a.txt",
    "b.txt",
    "c.txt",
    "d.txt",
    "e.txt",
    "docs/f.txt",
    ".env.local",
    "missing.txt",
    "late.txt",
  ];
  const late = Promise.withResolvers();
  let plain = false;
  mockIPC(async (cmd, args) => {
    if (cmd === "file_read") {
      if (args.path === "late.txt") return late.promise;
      if (args.path === "missing.txt") throw Error("missing file");
      return { kind: "text", text: "example" };
    }
    if (cmd === "git_file_status") return null;
    if (cmd === "files_list") return { entries: [], partial: false };
    if (cmd === "git_snapshot") {
      if (plain) throw Error("fatal: not a git repository");
      return {
        root: args.directory,
        branch: "main",
        references: [],
        truncated: false,
        changes: [],
      };
    }
    throw Error(cmd);
  });
  const render = (directory) =>
    act(async () =>
      root.render(
        h(
          DeskContext.Provider,
          { value: { host: {}, store: { tell() {}, showError() {} } } },
          h(
            ThreadFiles,
            {
              key: directory,
              directory,
              available: true,
              explorer: true,
              store: {},
              error: assert.fail,
            },
            paths.map((path, i) =>
              h("button", { key: path, id: "file" + i, "data-thread-path": path }, path),
            ),
          ),
        ),
      ),
    );
  const recent = () =>
    [...document.querySelectorAll(".tw-file-panel .tw-recent")].map((e) => e.title);
  const close = () => click(".tw-doc-title button:last-child");
  await render("/repo");
  for (const i of [0, 1, 2, 3, 4, 5, 2, 6, 7, 8]) {
    await click("#file" + i);
    await close();
  }
  await act(async () => late.resolve({ kind: "text", text: "too late" }));
  assert.deepEqual(recent(), ["c.txt", "docs/f.txt", "e.txt", "d.txt", "b.txt"]);
  await click(".tw-recents .tw-section-title");
  assert.deepEqual(recent(), []);
  await click(".tw-recents .tw-section-title");
  await click(".tw-nav button:last-child");
  await waitForPanel(act, () => query(".tw-empty-changes .tw-recent"));
  assert.equal(query(".tw-empty-changes .tw-recent").title, "c.txt");
  assert.equal(query(".tw-git .inspector-header,.tw-selection-bar"), null);
  await click(".tw-empty-changes .tw-recent");
  assert.equal(query(".tw-doc-title strong").title, "/repo/c.txt");
  await close();
  plain = true;
  await render("/other");
  await waitForPanel(act, () => query(".tw-empty-changes[data-centered]"));
  assert.match(query(".tw-empty-changes").textContent, /Git/);
  assert.deepEqual(recent(), []);
  plain = false;
  await render("/repo");
  await waitForPanel(act, () => query(".tw-empty-changes .tw-recent"));
  await click(".tw-explorer-tools > button");
  await click(".tw-explorer-menu button:last-child");
  assert.equal(query(".tw-recent"), null);
  assert.ok(query(".tw-empty-changes[data-centered]"));
  await click(".tw-empty-changes button");
  assert.equal(query(".tw-file-panel").hidden, false);
});
