import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("App keeps the inspector on the right and preserves editors, diff tabs and resize interaction", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLDialogElement",
    "Node",
    "localStorage",
  ])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.HTMLElement.prototype.setPointerCapture = function () {};
  dom.window.HTMLElement.prototype.hasPointerCapture = () => false;
  const frames = new Map();
  let frameId = 0;
  dom.window.requestAnimationFrame = (callback) => {
    frames.set(++frameId, callback);
    return frameId;
  };
  dom.window.cancelAnimationFrame = (id) => frames.delete(id);
  globalThis.isTauri = true;
  globalThis.paneMounts = 0;
  globalThis.paneUnmounts = 0;
  globalThis.paneRenders = 0;
  const server = await createServer({
    configFile: false,
    plugins: [
      {
        name: "pane-test-renderers",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith("/TerminalWorkspace") || id.endsWith("/DeferredFileEditor"))
            return "\0pane:" + id.split("/").at(-1);
        },
        load(id) {
          if (id === "\0pane:TerminalWorkspace")
            return `
          import React, { useEffect } from 'react';
          export function TerminalWorkspace({ closeRequest, onAgentState }) {
            globalThis.paneRenders++;
            globalThis.paneActivity = onAgentState;
            globalThis.paneCloseRequest = closeRequest;
            useEffect(() => { globalThis.paneMounts++; return () => { globalThis.paneUnmounts++; }; }, []);
            return React.createElement('div', { className: 'terminal-test' }, 'retained terminal output');
          }`;
          if (id === "\0pane:DeferredFileEditor")
            return `
          import React from 'react';
          export function DeferredFileEditor({ editor }) {
            globalThis.paneEditor = editor;
            return editor.document ? React.createElement('textarea', { className: 'editor-test', value: editor.document.text, readOnly: true }) : null;
          }`;
        },
      },
    ],
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
  });
  const calls = [];
  mockIPC((command, args) => {
    if (command === "project_run_summary") return { java: 0, python: 0 };
    calls.push(command);
    if (command === "runtime_info")
      return {
        platform: "macos",
        home: "/test",
        agents: [],
        agent_definitions: [],
        version: "test",
        debug: true,
        chat_directory: "/test",
      };
    if (command === "local_session_list") return { sessions: [], closed: [] };
    if (command === "project_worktrees") return [];
    if (command === "update_status") return { enabled: false, version: "", downloaded: false };
    if (command === "git_branches") return { current: "main", local: ["main"] };
    if (command === "agent_usage")
      return {
        windows: [
          {
            label: "主要额度",
            percent: 74,
            resetsAt: "2026-09-29T00:00:00Z",
          },
        ],
      };
    if (command === "files_list")
      return {
        entries: args.path
          ? [{ path: "src/a.txt", name: "a.txt", directory: false, symlink: false }]
          : [{ path: "src", name: "src", directory: true, symlink: false }],
        partial: false,
        skipped: 0,
      };
    if (command === "git_snapshot")
      return {
        root: "/test",
        branch: "main",
        references: ["main"],
        changes: [{ path: "src/a.txt", original: null, index: " ", working: "M" }],
        truncated: false,
      };
    if (command === "git_diff")
      return {
        text: "diff --git a/src/a.txt b/src/a.txt\n--- a/src/a.txt\n+++ b/src/a.txt\n@@ -1 +1 @@\n-original\n+changed",
        truncated: false,
      };
    if (command === "file_read")
      return {
        kind: "text",
        text: "original",
        version: "a".repeat(64),
        line_ending: "\n",
        bom: false,
        readonly: false,
        notice: null,
      };
    return null;
  });
  let root;
  try {
    const load = (path) => server.ssrLoadModule("/src/" + path);
    const { App } = await load("App.tsx");
    const { SettingsProvider, useSettings } = await load("lib/SettingsContext.tsx");
    const { defaults, settingsKey } = await load("lib/settings.ts");
    const { workspaceKey, emptyWorkspace } = await load("lib/workspace.ts");
    const { setUiLanguage } = await load("lib/i18n.ts");
    localStorage.setItem(
      settingsKey,
      JSON.stringify({
        ...defaults,
        language: "en",
        inspectorPosition: "left",
        shortcuts: { swapPanes: "Mod+Alt+KeyS", toggleSidebar: "Mod+KeyB" },
      }),
    );
    const workspace = emptyWorkspace();
    workspace.projects = [
      {
        id: "project",
        name: "Test",
        directory: "/test",
        workspaceId: workspace.selectedWorkspace,
        sessions: [
          {
            id: "agent-session",
            name: "Codex",
            shell: "default",
            agent: "codex",
            directory: "/test",
          },
        ],
        worktrees: [],
      },
    ];
    workspace.selectedProject = "project";
    workspace.selectedSession = "agent-session";
    localStorage.setItem(workspaceKey, JSON.stringify(workspace));
    let prefs;
    function Harness() {
      prefs = useSettings();
      return React.createElement(App);
    }
    const { createRoot } = await import("react-dom/client");
    const render = async () => {
      root = createRoot(document.getElementById("root"));
      await act(async () =>
        root.render(React.createElement(SettingsProvider, null, React.createElement(Harness))),
      );
    };
    const shell = () => document.querySelector(".app-shell");
    const hasTerminalBackground = () =>
      document.querySelector(".app-shell > main").hasAttribute("data-terminal-background");
    const swap = () => document.querySelector(".pane-swap-button");
    const inspectorRail = () => document.querySelector(".app-shell > .inspector-switcher");
    const activeInspector = () => inspectorRail().querySelector('[aria-pressed="true"]');
    let lastInspector = "Files";
    const clickInspector = () => {
      lastInspector = activeInspector()?.title ?? lastInspector;
      return click(inspectorRail().querySelector(`[title="${lastInspector}"]`));
    };
    const click = (node) => act(async () => node.click());
    const shortcut = () =>
      act(async () =>
        window.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", {
            key: "s",
            code: "KeyS",
            metaKey: true,
            altKey: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
    await render();
    assert.equal(hasTerminalBackground(), true);
    assert.equal(swap(), null);
    assert.equal(shell().dataset.inspectorPosition, undefined);
    assert.equal(prefs.settings.inspectorPosition, undefined);
    assert.deepEqual(prefs.settings.shortcuts, { toggleSidebar: "Mod+KeyB" });
    assert.deepEqual(
      [...document.querySelectorAll(".app-shell > .toolbar .toolbar-global-actions button")].map(
        (button) => button.title,
      ),
      ["Agent", "Settings"],
    );
    assert.equal(
      document.querySelector(".sidebar-top-actions button").classList.contains("sidebar-add"),
      true,
    );
    const copied = [];
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText: async (value) => copied.push(value) },
    });
    const heading = document.querySelector(".app-shell > .toolbar .workspace-heading h1");
    assert.equal(heading.title, "/test");
    const pathClick = new window.MouseEvent("contextmenu", {
      button: 2,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => heading.dispatchEvent(pathClick));
    assert.equal(pathClick.defaultPrevented, true);
    assert.deepEqual(copied, ["/test"]);
    const rail = inspectorRail();
    assert.equal(activeInspector().title, "Files");
    assert.equal(document.querySelector(".inspector-toggle"), null);
    assert.equal(globalThis.paneMounts, 1);
    const usageButton = document.querySelector(".chat-usage");
    assert.ok(usageButton);
    assert.equal(usageButton.textContent.trim(), "26% remaining");
    await click(usageButton);
    const usageDetails = document.querySelector(".chat-usage-popover");
    assert.ok(usageDetails);
    assert.match(usageDetails.textContent, /Codex usage details/);
    assert.match(usageDetails.textContent, /Primary quota/);
    assert.match(usageDetails.textContent, /26% remaining/);
    await act(async () =>
      window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" })),
    );
    assert.equal(document.querySelector(".chat-usage-popover"), null);
    await click(usageButton);
    await act(async () =>
      document.body.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true })),
    );
    assert.equal(document.querySelector(".chat-usage-popover"), null);
    const terminal = document.querySelector(".terminal-test");
    await click(document.querySelector('.file-row[title="src"]'));
    await click(document.querySelector('.file-row[title="src/a.txt"]'));
    assert.equal(hasTerminalBackground(), false);
    // Freeze autosave to check that the retired shortcut leaves the current draft alone.
    // 冻结自动保存，验证旧快捷键不会影响当前草稿。
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await act(async () => globalThis.paneEditor.change("unsaved draft"));
    const editor = document.querySelector(".editor-test");
    const filePanel = document.querySelector(".file-panel");
    document.querySelector(".file-results").scrollTop = 72;
    const callsBeforeShortcut = calls.length;
    await shortcut();
    assert.strictEqual(inspectorRail(), rail);
    assert.equal(activeInspector().title, "Files");
    assert.strictEqual(document.querySelector(".terminal-test"), terminal);
    assert.strictEqual(document.querySelector(".editor-test"), editor);
    assert.strictEqual(document.querySelector(".file-panel"), filePanel);
    assert.equal(editor.value, "unsaved draft");
    assert.equal(document.querySelector(".file-results").scrollTop, 72);
    assert.equal(globalThis.paneMounts, 1);
    assert.equal(globalThis.paneUnmounts, 0);
    assert.deepEqual(
      calls
        .slice(callsBeforeShortcut)
        .filter((name) => ["file_save", "file_read", "files_list", "editor_guard"].includes(name)),
      [],
    );
    t.mock.timers.reset();
    await clickInspector();
    assert.equal(activeInspector(), null);
    assert.strictEqual(inspectorRail(), rail);
    assert.equal(swap(), null);
    await clickInspector();
    assert.equal(activeInspector().title, "Files");
    await click(document.querySelector('button[aria-label="Git"]'));
    await click(document.querySelector(".git-files button"));
    assert.equal(hasTerminalBackground(), false);
    assert.equal(shell().dataset.expandedInspector, "true");
    assert.ok(document.querySelector(".git-main-diff .git-diff"));
    assert.equal(document.querySelector(".git-panel .git-diff"), null);
    const diffTab = () => document.querySelector("#workspace-git-diff");
    assert.equal(diffTab().getAttribute("aria-selected"), "true");
    await click(document.querySelector('[role="tab"][id^="workspace-session-"]'));
    assert.equal(document.querySelector(".git-main-diff").hidden, true);
    assert.equal(hasTerminalBackground(), true);
    assert.equal(diffTab().getAttribute("aria-selected"), "false");
    await click(diffTab());
    assert.equal(document.querySelector(".git-main-diff").hidden, false);
    assert.equal(hasTerminalBackground(), false);
    assert.equal(diffTab().getAttribute("aria-selected"), "true");
    assert.ok(document.querySelector(".git-panel .git-list-area"));
    const openGitFile = async () => {
      await act(async () =>
        document.querySelector(".git-files button").dispatchEvent(
          new dom.window.MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      await click(document.querySelector(".git-file-menu button"));
    };
    await openGitFile();
    assert.equal(document.querySelector(".editor-test").value, "unsaved draft");
    assert.equal(document.querySelector(".git-main-diff").hidden, true);
    const fileId = globalThis.paneEditor.document.id;
    await click(diffTab());
    await openGitFile();
    assert.equal(globalThis.paneEditor.document.id, fileId);
    assert.equal(document.querySelector(".git-main-diff").hidden, true);
    assert.equal(document.querySelector(".editor-test").parentElement.hidden, false);
    await click(diffTab());
    assert.equal(document.querySelector(".git-panel").hasAttribute("data-diff-focused"), false);
    assert.ok(document.querySelector(".app-shell > .toolbar"));
    assert.equal(swap(), null);
    await click(
      document.querySelector(
        'button[aria-label="Expand diff in the inspector and keep the main workspace"]',
      ),
    );
    assert.equal(shell().dataset.expandedInspector, undefined);
    await click(document.querySelector('button[aria-label="Close diff"]'));
    await openGitFile();
    await click(document.querySelector(".git-files button"));
    assert.ok(document.querySelector(".git-main-diff .git-diff"));
    assert.equal(diffTab().getAttribute("aria-selected"), "true");
    await click(document.querySelector('button[aria-label="Close diff"]'));
    assert.equal(diffTab(), null);
    assert.equal(globalThis.paneEditor.document.id, fileId);
    assert.equal(document.querySelector(".editor-test").value, "unsaved draft");
    assert.equal(document.querySelector(".editor-test").parentElement.hidden, false);
    await act(async () => prefs.save({ ...prefs.settings, language: "zh-Hans" }, true));
    assert.equal(
      document.querySelector(".app-shell > .toolbar .toolbar-global-actions button:last-child")
        .title,
      "设置",
    );
    const saved = JSON.parse(localStorage.getItem(settingsKey));
    assert.equal("inspectorPosition" in saved, false);
    assert.deepEqual(saved.shortcuts, { toggleSidebar: "Mod+KeyB" });
    await act(async () => root.unmount());
    await render();
    await act(async () => prefs.reset());
    await act(async () => setUiLanguage("en"));
    const pointer = (node, type, clientX) =>
      act(async () =>
        node.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, button: 0, clientX })),
      );
    const paint = () =>
      act(async () => {
        const pending = [...frames.values()];
        frames.clear();
        pending.forEach((callback) => callback(0));
      });
    const retainedTerminal = document.querySelector(".terminal-test");
    let activity = 0;
    for (const selector of [".sidebar-resizer", ".inspector-resizer"]) {
      const node = document.querySelector(selector);
      const property = selector === ".sidebar-resizer" ? "--sidebar-width" : "--inspector-width";
      const initialWidth = shell().style.getPropertyValue(property);
      const direction = selector === ".sidebar-resizer" ? -1 : 1;
      await pointer(node, "pointerdown", 600);
      const renders = globalThis.paneRenders;
      for (let index = 0; index < 60; index++) {
        await pointer(node, "pointermove", 600 + direction * (10 + index));
        assert.equal(frames.size, 1, "moves share one pending animation frame");
        if (index === 0) assert.equal(shell().style.getPropertyValue(property), initialWidth);
        if (index % 6 === 5) await paint();
      }
      assert.notEqual(shell().style.getPropertyValue(property), initialWidth);
      assert.equal(globalThis.paneRenders, renders, "pointer moves must not render sessions");
      const preview = shell().style.getPropertyValue(property);
      await act(async () =>
        globalThis.paneActivity("agent-session", activity++ % 2 ? "waiting" : "working", true),
      );
      assert.ok(globalThis.paneRenders > renders, "task activity still updates sessions");
      assert.equal(shell().style.getPropertyValue(property), preview);
      await pointer(node, "pointerup", 600 + direction * 75);
      const committed = shell().style.getPropertyValue(property);
      assert.notEqual(committed, preview, "release commits the final pointer position");
      assert.equal(frames.size, 0, "release cancels the pending frame");
      await paint();
      assert.equal(shell().style.getPropertyValue(property), committed);
      assert.equal(document.querySelector(".terminal-test"), retainedTerminal);
      assert.equal(
        Number(document.querySelector(selector).getAttribute("aria-valuenow")),
        Math.round(
          selector === ".sidebar-resizer"
            ? parseFloat(committed)
            : (parseFloat(committed) /
                (window.innerWidth -
                  parseFloat(shell().style.getPropertyValue("--sidebar-width")) -
                  parseFloat(shell().style.getPropertyValue("--workspace-bar-size")))) *
                100,
        ),
      );
    }
    for (const selector of [".sidebar-resizer", ".inspector-resizer"]) {
      const node = document.querySelector(selector);
      await pointer(node, "pointerdown", 600);
      await pointer(node, "pointermove", 620);
      await act(async () =>
        node.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        ),
      );
      assert.equal(frames.size, 0, "keyboard resizing cancels the held pointer preview");
      const committed = shell().getAttribute("style");
      await pointer(node, "pointermove", 650);
      await paint();
      assert.equal(shell().getAttribute("style"), committed);
      await pointer(node, "lostpointercapture", 650);
      await pointer(node, "pointerdown", 600);
      await pointer(node, "pointermove", 620);
      await pointer(node, "lostpointercapture", 620);
      assert.equal(frames.size, 0);
      assert.equal(shell().hasAttribute("data-sidebar-snap"), false);
      assert.equal(shell().hasAttribute("data-inspector-snap"), false);
    }
    await click(document.querySelector(".sidebar-toggle"));
    let divider = document.querySelector(".sidebar-resizer");
    await pointer(divider, "pointerdown", 600);
    await pointer(divider, "pointermove", 760);
    await paint();
    assert.equal(document.querySelector(".sidebar-main").hidden, false);
    await pointer(divider, "pointercancel", 760);
    assert.equal(document.querySelector(".sidebar-main").hidden, true);
    assert.equal(shell().style.getPropertyValue("--sidebar-width"), "42px");
    assert.equal(frames.size, 0);
    await pointer(divider, "pointerdown", 600);
    await pointer(divider, "pointermove", 760);
    await pointer(divider, "pointerup", 770);
    assert.equal(shell().style.getPropertyValue("--sidebar-width"), "212px");
    assert.equal(document.querySelector(".sidebar-main").hidden, false);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const hint = (selector) => document.querySelector(`${selector}[data-collapse-hint]`) !== null;
    const inspectorHint = ".inspector-switcher button";
    const drag = async (selector, end, finish = "pointerup", back) => {
      if (selector === ".inspector-resizer") lastInspector = activeInspector().title;
      const node = document.querySelector(selector);
      await pointer(node, "pointerdown", 600);
      await pointer(node, "pointermove", end);
      await paint();
      assert.equal(
        shell().hasAttribute(
          selector === ".sidebar-resizer" ? "data-sidebar-snap" : "data-inspector-snap",
        ),
        true,
      );
      assert.equal(
        hint(selector === ".sidebar-resizer" ? ".sidebar-reopen" : inspectorHint),
        false,
      );
      if (back !== undefined) await pointer(node, "pointermove", back);
      await pointer(node, finish, back ?? end);
    };
    await click(document.querySelector(".sidebar-toggle"));
    assert.equal(hint(".sidebar-reopen"), false);
    await click(document.querySelector(".sidebar-reopen"));
    await clickInspector();
    assert.equal(hint(inspectorHint), false);
    await clickInspector();
    await drag(".sidebar-resizer", -1000, "pointercancel");
    assert.equal(document.querySelector(".sidebar-reopen"), null);
    await drag(".sidebar-resizer", -1000, "pointerup", 800);
    assert.equal(document.querySelector(".sidebar-reopen"), null);
    await drag(".inspector-resizer", 2000, "pointercancel");
    assert.equal(hint(inspectorHint), false);
    await drag(".inspector-resizer", 2000, "pointerup", 400);
    assert.equal(hint(inspectorHint), false);
    await drag(".sidebar-resizer", -1000);
    assert.equal(hint(".sidebar-reopen"), true);
    await act(async () => t.mock.timers.tick(2999));
    assert.equal(hint(".sidebar-reopen"), true);
    await act(async () => t.mock.timers.tick(1));
    assert.equal(hint(".sidebar-reopen"), false);
    await click(document.querySelector(".sidebar-reopen"));
    await drag(".inspector-resizer", 2000);
    assert.equal(inspectorRail().querySelector("[data-collapse-hint]").title, lastInspector);
    await act(async () => t.mock.timers.tick(2999));
    assert.equal(hint(inspectorHint), true);
    await act(async () => t.mock.timers.tick(1));
    assert.equal(hint(inspectorHint), false);
    await clickInspector();
    await drag(".sidebar-resizer", -1000);
    await act(async () => t.mock.timers.tick(1000));
    await click(document.querySelector(".sidebar-reopen"));
    await click(document.querySelector(".sidebar-toggle"));
    assert.equal(hint(".sidebar-reopen"), false);
    await click(document.querySelector(".sidebar-reopen"));
    await drag(".sidebar-resizer", -1000);
    await act(async () => t.mock.timers.tick(2000));
    assert.equal(hint(".sidebar-reopen"), true);
    await act(async () => t.mock.timers.tick(1000));
    assert.equal(hint(".sidebar-reopen"), false);
    await click(document.querySelector(".sidebar-reopen"));
    await drag(".sidebar-resizer", -1000);
    await act(async () => t.mock.timers.tick(1000));
    await drag(".inspector-resizer", 2000);
    assert.equal(hint(".sidebar-reopen"), true);
    assert.equal(hint(inspectorHint), true);
    await act(async () => t.mock.timers.tick(2000));
    assert.equal(hint(".sidebar-reopen"), false);
    assert.equal(hint(inspectorHint), true);
    await act(async () => t.mock.timers.tick(1000));
    assert.equal(hint(inspectorHint), false);
    await clickInspector();
    await drag(".inspector-resizer", 2000);
    await clickInspector();
    await clickInspector();
    assert.equal(hint(inspectorHint), false);
    t.mock.timers.reset();
    await act(async () => globalThis.paneEditor.open("/test", "shortcut.txt"));
    await act(async () => globalThis.paneEditor.open("/test", "another.txt"));
    await act(async () => globalThis.paneEditor.change("retained tab draft"));
    const fileTab = (path) => document.querySelector(`[role="tab"][title="/test/${path}"]`);
    await click(fileTab("shortcut.txt"));
    assert.equal(globalThis.paneEditor.document?.path, "shortcut.txt");
    assert.equal(document.querySelector(".editor-test").value, "original");
    await click(fileTab("another.txt"));
    assert.equal(globalThis.paneEditor.document?.path, "another.txt");
    assert.equal(document.querySelector(".editor-test").value, "retained tab draft");
    await click(document.querySelector('[role="tab"][id^="workspace-session-"]'));
    assert.equal(globalThis.paneEditor.document, null);
    await click(fileTab("shortcut.txt"));
    assert.equal(globalThis.paneEditor.document?.path, "shortcut.txt");
    await act(async () => globalThis.paneEditor.change("shortcut draft"));
    const sessionsBeforeClose = JSON.parse(localStorage.getItem(workspaceKey)).projects[0].sessions;
    await act(async () =>
      window.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", {
          key: "w",
          code: "KeyW",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    assert.equal(globalThis.paneEditor.document, null);
    assert.ok(!globalThis.paneEditor.documents.some((file) => file.path === "shortcut.txt"));
    assert.equal(globalThis.paneCloseRequest, null);
    assert.deepEqual(
      JSON.parse(localStorage.getItem(workspaceKey)).projects[0].sessions,
      sessionsBeforeClose,
    );
    assert.ok(calls.includes("file_save"));
    if (!document.querySelector(".inspector-resizer")) await clickInspector();
    divider = document.querySelector(".inspector-resizer");
    const startingWidth = parseFloat(shell().style.getPropertyValue("--inspector-width"));
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      await act(async () =>
        divider.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true })),
      );
      assert.ok(
        Math.abs(
          parseFloat(shell().style.getPropertyValue("--inspector-width")) -
            startingWidth -
            (key === "ArrowLeft" ? 16 : 0),
        ) < 0.001,
      );
    }
    await pointer(divider, "pointerdown", 600);
    await pointer(divider, "pointermove", 650);
    assert.equal(frames.size, 1);
    await act(async () => root.unmount());
    root = null;
    assert.equal(frames.size, 0, "unmount cancels the pending preview");
  } finally {
    t.mock.timers.reset();
    if (root) await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.paneEditor;
    delete globalThis.paneCloseRequest;
    delete globalThis.paneActivity;
    delete globalThis.paneRenders;
    delete globalThis.isTauri;
  }
});
