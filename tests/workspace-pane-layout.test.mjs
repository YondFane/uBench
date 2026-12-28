import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer, waitForPanel } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import config from "../src-tauri/tauri.conf.json" with { type: "json" };
import titlebar from "../src-tauri/capabilities/windows-titlebar.json" with { type: "json" };

test("Tauri enables the Windows toolbar buttons for the main window", () => {
  assert.ok(config.app.security.capabilities.includes(titlebar.identifier));
  assert.deepEqual(titlebar.platforms, ["windows"]);
  assert.deepEqual(titlebar.windows, ["main"]);
  for (const action of ["minimize", "toggle-maximize", "close"]) {
    assert.ok(titlebar.permissions.includes(`core:window:allow-${action}`), action);
  }
});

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
  const reportedErrors = [];
  dom.window.addEventListener("error", (event) =>
    reportedErrors.push(event.error ?? event.message),
  );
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
  const server = await createTestServer({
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
  });
  const calls = [];
  const savedFiles = new Map();
  let platform = "macos";
  let windowMaximized = false;
  const change = { path: "src/a.txt", original: null, index: " ", working: "M" };
  const commit = {
    id: "b".repeat(40),
    subject: "Edit source file",
    message: "Edit source file",
    parents: [],
    author: "Test Author",
    timestamp: "2026-12-11T12:00:00Z",
  };
  mockIPC((command, args) => {
    if (command === "project_run_summary") return { java: 0, python: 0 };
    calls.push(command);
    if (command === "plugin:window|is_maximized") return windowMaximized;
    if (command === "plugin:window|toggle_maximize") windowMaximized = !windowMaximized;
    if (command === "runtime_info")
      return {
        platform,
        home: "/test",
        agents: [],
        agent_definitions: [],
        version: "test",
        debug: true,
        chat_directory: "/test",
      };
    if (command === "local_session_list" || command === "ssh_session_list")
      return { sessions: [], closed: [] };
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
        changes: [change],
        truncated: false,
      };
    if (command === "git_references")
      return { root: "/test", repository: "/test", current: "main", remotes: [], references: [] };
    if (command === "git_history_query") return { items: [commit], next: null };
    if (command === "git_files") return [{ ...change, index: "M", working: " " }];
    if (command === "git_source_line") return args.line + 3;
    if (command === "git_diff")
      return {
        text: "diff --git a/src/a.txt b/src/a.txt\n--- a/src/a.txt\n+++ b/src/a.txt\n@@ -1 +1 @@\n-original\n+changed",
        truncated: false,
      };
    if (command === "file_save") {
      savedFiles.set(args.path, args.text);
      return "c".repeat(64);
    }
    if (command === "file_read")
      return {
        kind: "text",
        text: savedFiles.get(args.path) ?? "original",
        version: (savedFiles.has(args.path) ? "c" : "a").repeat(64),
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
    const railButton = (name) =>
      document.querySelector(`.sidebar-rail-button[aria-label="${name}"]`);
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
    assert.equal(document.querySelector(".windows-window-controls"), null);
    const scope = (title) => document.querySelector(`.sidebar-project-scope [title="${title}"]`);
    assert.equal(railButton("All"), null);
    assert.equal(document.querySelector(".sidebar-rail img"), null);
    assert.doesNotMatch(
      document.querySelector(".project-list").textContent,
      /Connections & data|Personal tools/,
    );
    assert.equal(document.querySelector(".wb-top .wb-brand"), null);
    const checkFeatures = async () => {
      await waitForPanel(act, () => document.querySelector(".wb-sheet[open] .wb-feature-grid"));
      assert.ok(document.querySelector('[data-jump="threads"]'));
      assert.ok(document.querySelector('[data-jump="terminal"]'));
      await click(document.querySelector(".wb-sheet .wb-modal-heading button"));
    };
    await click(document.querySelector(".wb-top .wb-find"));
    await checkFeatures();
    const openSearch = (mod) =>
      act(async () => {
        window.dispatchEvent(
          new window.KeyboardEvent("keydown", { code: "KeyK", key: "k", [mod]: true }),
        );
      });
    await openSearch("metaKey");
    await checkFeatures();
    assert.ok(document.querySelector(".wb-global-settings .toolbar-icon-settings"));
    assert.equal(railButton("Projects and sessions").getAttribute("aria-pressed"), "true");
    assert.equal(scope("Current workspace").getAttribute("aria-pressed"), "true");
    await click(scope("All workspaces"));
    assert.equal(scope("All workspaces").getAttribute("aria-pressed"), "true");
    await click(scope("Current workspace"));
    assert.equal(
      document.querySelector(
        ".sidebar-rail-footer, .wb-quick, .wb-sidebar-links, .wb-pager, .wb-all",
      ),
      null,
    );
    assert.deepEqual(
      [...document.querySelectorAll(".wb-launch button")].map((button) => button.textContent),
      ["Terminal", "Run project", "Services", "Logs", "Git branches"],
    );
    assert.ok(document.querySelector('.sidebar-rail [data-caption="Agent"]'));
    assert.deepEqual(
      [...document.querySelectorAll(".inspector-switcher button")].map((button) => button.title),
      ["Files", "Git", "GitHub", "Working directory", "API client"],
    );
    assert.equal(document.querySelectorAll(".wb-readings > span").length, 3);
    assert.equal(document.querySelector(".wb-readings progress"), null);
    assert.equal(hasTerminalBackground(), true);
    assert.equal(swap(), null);
    assert.equal(shell().dataset.inspectorPosition, undefined);
    assert.equal(prefs.settings.inspectorPosition, undefined);
    assert.deepEqual(prefs.settings.shortcuts, { toggleSidebar: "Mod+KeyB" });
    assert.deepEqual(
      [
        ...document.querySelectorAll(
          ".wb-top .toolbar-global-actions button, .wb-top .wb-global-settings",
        ),
      ].map((button) => button.title),
      ["Project search (⌘+⇧+F)", "Settings"],
    );
    assert.equal(
      document.querySelector(".sidebar-top-actions button").classList.contains("sidebar-add"),
      true,
    );
    const copied = [];
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText: async (value) => copied.push(value) },
    });
    const heading = document.querySelector(".wb-top .wb-project");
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
    const changeRow = () =>
      document.querySelector('.git-panel .git-file[data-path="src/a.txt"][data-mode="working"]');
    await waitForPanel(act, changeRow);
    const changesPanel = document.querySelector(".git-panel");
    assert.ok(changeRow().closest(".git-extension-groups"));
    await click(changeRow());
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
        changeRow().dispatchEvent(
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
    assert.equal(document.querySelector(".app-shell > .toolbar"), null);
    assert.equal(document.querySelector(".wb-top .wb-project"), heading);
    assert.equal(document.querySelectorAll(".wb-foot .wb-launch button").length, 5);
    assert.equal(document.querySelectorAll(".wb-top .wb-global-settings").length, 1);
    assert.equal(swap(), null);
    await click(
      document.querySelector(
        'button[aria-label="Expand diff in the inspector and keep the main workspace"]',
      ),
    );
    assert.equal(shell().dataset.expandedInspector, undefined);
    assert.ok(changesPanel.querySelector(".git-diff"));
    await click(document.querySelector('button[aria-label="Close diff"]'));
    await openGitFile();
    await click(changeRow());
    assert.ok(document.querySelector(".git-main-diff .git-diff"));
    assert.equal(diffTab().getAttribute("aria-selected"), "true");
    await click(document.querySelector('.workspace-tab-close[aria-label="Close diff"]'));
    assert.equal(diffTab(), null);
    assert.equal(document.querySelector(".git-diff"), null);
    assert.equal(changesPanel.querySelector(".git-file.selected"), null);
    assert.equal(document.querySelector(".git-panel"), changesPanel);
    assert.equal(globalThis.paneEditor.document.id, fileId);
    assert.equal(document.querySelector(".editor-test").value, "unsaved draft");
    assert.equal(document.querySelector(".editor-test").parentElement.hidden, false);
    await click(changeRow());
    assert.ok(document.querySelector(".git-main-diff .git-diff"));
    await click(document.querySelector('[role="tab"][id^="workspace-session-"]'));
    await act(async () =>
      diffTab().dispatchEvent(
        new dom.window.MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(diffTab(), null);
    assert.equal(document.querySelector(".git-diff"), null);
    assert.equal(hasTerminalBackground(), true);

    await click(document.querySelector(".git-history-launcher"));
    await waitForPanel(act, () => document.querySelector(".git-dock-commits .git-commit"));
    await click(document.querySelector(".git-dock-commits .git-commit"));
    await click(document.querySelector('.git-dock-details .git-file[data-path="src/a.txt"]'));
    await click(document.querySelector('.git-comparison-view [aria-label="Jump to Source"]'));
    const sourceDocument = globalThis.paneEditor.document;
    const sourceTab = () => document.querySelector(`#workspace-file-${sourceDocument.id}`);
    const sourceEditor = document.querySelector(".editor-test");
    const pointer = (node, type, clientX) =>
      act(async () =>
        node.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, button: 0, clientX })),
      );
    sourceEditor.focus();
    const sideHandle = document.querySelector(".sidebar-resizer");
    await pointer(sideHandle, "pointerdown", 250);
    await pointer(sideHandle, "pointermove", 270);
    await pointer(sideHandle, "pointerup", 270);
    assert.equal(document.activeElement, sourceEditor);
    assert.equal(sourceDocument.line, 4);
    assert.equal(sourceEditor.value, "unsaved draft");
    assert.equal(sourceTab().getAttribute("aria-selected"), "true");

    await click(diffTab());
    assert.equal(diffTab().getAttribute("aria-selected"), "true");
    assert.equal(sourceTab().getAttribute("aria-selected"), "false");
    const callsBeforeSelectingFile = calls.length;
    await click(sourceTab());
    assert.equal(sourceTab().getAttribute("aria-selected"), "true");
    assert.equal(diffTab().getAttribute("aria-selected"), "false");
    assert.equal(document.querySelector(".git-main-diff").hidden, true);
    assert.equal(sourceEditor.parentElement.hidden, false);
    assert.strictEqual(globalThis.paneEditor.document, sourceDocument);
    assert.equal(sourceEditor.value, "unsaved draft");
    assert.equal(calls.slice(callsBeforeSelectingFile).includes("file_read"), true);

    await act(async () => prefs.save({ ...prefs.settings, language: "zh-Hans" }, true));
    assert.equal(document.querySelector(".wb-top .wb-global-settings").title, "设置");
    const saved = JSON.parse(localStorage.getItem(settingsKey));
    assert.equal("inspectorPosition" in saved, false);
    assert.deepEqual(saved.shortcuts, { toggleSidebar: "Mod+KeyB" });
    await act(async () => root.unmount());
    await render();
    await act(async () => prefs.reset());
    await act(async () => setUiLanguage("en"));
    const paint = () =>
      act(async () => {
        const pending = [...frames.values()];
        frames.clear();
        pending.forEach((callback) => callback(0));
      });
    const retainedTerminal = document.querySelector(".terminal-test");
    const track = (selector) => {
      const columns = shell().style.gridTemplateColumns.split(") ");
      return selector === ".sidebar-resizer" ? columns[0].split(" ")[0] : columns[1].split(" ")[0];
    };
    for (const [selector, delta] of [
      [".sidebar-resizer", 50],
      [".inspector-resizer", -50],
    ]) {
      const el = document.querySelector(selector);
      const width = () => track(selector);
      const initial = width();
      for (const action of ["pointercancel", "lostpointercapture"]) {
        await pointer(el, "pointerdown", 600);
        await pointer(el, "pointermove", 600 + delta);
        await paint();
        assert.notEqual(width(), initial);
        await pointer(el, action, 600 + delta);
        await paint();
        assert.equal(width(), initial);
      }
      const large = document.createElement("div");
      large.className = "git-diff-scroll";
      large.dataset.large = "true";
      Object.defineProperty(large, "clientWidth", { value: 550 });
      shell().append(large);
      const guide = document.querySelector(".panel-resize-guide");
      for (const action of ["pointercancel", "lostpointercapture", "pointerup"]) {
        await pointer(el, "pointerdown", 600);
        await pointer(el, "pointermove", 600 + delta);
        await paint();
        assert.equal(width(), initial);
        assert.match(guide.style.transform, /translate3d.+scaleY/);
        await pointer(el, action, 600 + delta);
        assert.equal(guide.style.transform, "");
        assert.equal(width() === initial, action !== "pointerup");
        assert.equal(document.querySelector(".terminal-test"), retainedTerminal);
        assert.equal(shell().hasAttribute("data-sidebar-snap"), false);
        assert.equal(shell().hasAttribute("data-inspector-snap"), false);
      }
      large.remove();
      await act(async () =>
        el.dispatchEvent(new dom.window.MouseEvent("dblclick", { bubbles: true })),
      );
    }
    let activity = 0;
    const header = document.querySelector(".wb-top .sidebar-header");
    for (const selector of [".sidebar-resizer", ".inspector-resizer"]) {
      const node = document.querySelector(selector);
      const initialWidth = track(selector);
      const direction = selector === ".sidebar-resizer" ? -1 : 1;
      await pointer(node, "pointerdown", 600);
      const renders = globalThis.paneRenders;
      for (let index = 0; index < 60; index++) {
        await pointer(node, "pointermove", 600 + direction * (10 + index));
        assert.equal(frames.size, 1, "moves share one pending animation frame");
        if (index === 0) assert.equal(track(selector), initialWidth);
        if (index % 6 === 5) await paint();
      }
      assert.notEqual(track(selector), initialWidth);
      assert.equal(document.querySelector(".wb-top .sidebar-header"), header);
      assert.equal(globalThis.paneRenders, renders, "pointer moves must not render sessions");
      const preview = track(selector);
      await act(async () =>
        globalThis.paneActivity("agent-session", activity++ % 2 ? "waiting" : "working", true),
      );
      assert.ok(globalThis.paneRenders > renders, "task activity still updates sessions");
      assert.equal(track(selector), preview);
      await pointer(node, "pointerup", 600 + direction * 75);
      const committed = track(selector);
      assert.notEqual(committed, preview, "release commits the final pointer position");
      assert.equal(frames.size, 0, "release cancels the pending frame");
      await paint();
      assert.equal(track(selector), committed);
      assert.equal(document.querySelector(".wb-top .sidebar-header"), header);
      assert.equal(document.querySelector(".terminal-test"), retainedTerminal);
      assert.equal(
        Number(document.querySelector(selector).getAttribute("aria-valuenow")),
        Math.round(
          selector === ".sidebar-resizer"
            ? parseFloat(committed)
            : (parseFloat(committed) /
                (window.innerWidth -
                  parseFloat(track(".sidebar-resizer")) -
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
    let divider = document.querySelector(".sidebar-resizer");
    await act(async () =>
      divider.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Home", bubbles: true })),
    );
    await pointer(divider, "pointerdown", 600);
    await pointer(divider, "pointermove", 760);
    await paint();
    assert.equal(document.querySelector(".sidebar-main").hidden, false);
    await pointer(divider, "pointercancel", 760);
    assert.equal(document.querySelector(".sidebar-main").hidden, true);
    assert.equal(track(".sidebar-resizer"), "42px");
    assert.equal(frames.size, 0);
    await pointer(divider, "pointerdown", 600);
    await pointer(divider, "pointermove", 760);
    await pointer(divider, "pointerup", 770);
    assert.equal(track(".sidebar-resizer"), "212px");
    assert.equal(document.querySelector(".sidebar-main").hidden, false);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const inspectorHint = () => inspectorRail().querySelector("[data-collapse-hint]");
    const sidebarHidden = () => document.querySelector(".sidebar-main").hidden;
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
      if (selector === ".inspector-resizer") assert.equal(inspectorHint(), null);
      if (back !== undefined) await pointer(node, "pointermove", back);
      await pointer(node, finish, back ?? end);
    };
    await clickInspector();
    assert.equal(inspectorHint(), null);
    await clickInspector();
    await drag(".sidebar-resizer", -1000, "pointercancel");
    assert.equal(sidebarHidden(), false);
    await drag(".sidebar-resizer", -1000, "pointerup", 800);
    assert.equal(sidebarHidden(), false);
    await drag(".inspector-resizer", 2000, "pointercancel");
    assert.equal(inspectorHint(), null);
    await drag(".inspector-resizer", 2000, "pointerup", 400);
    assert.equal(inspectorHint(), null);
    await drag(".sidebar-resizer", -1000);
    assert.equal(sidebarHidden(), true);
    assert.equal(inspectorHint(), null);
    await click(document.querySelector('.sidebar-rail-button[aria-pressed="true"]'));
    assert.equal(sidebarHidden(), false);
    await drag(".inspector-resizer", 2000);
    assert.equal(inspectorHint()?.title, lastInspector);
    await act(async () => t.mock.timers.tick(2999));
    assert.ok(inspectorHint());
    await act(async () => t.mock.timers.tick(1));
    assert.equal(inspectorHint(), null);
    await clickInspector();
    await drag(".inspector-resizer", 2000);
    await clickInspector();
    await clickInspector();
    assert.equal(inspectorHint(), null);
    t.mock.timers.reset();
    await act(async () => globalThis.paneEditor.open("/test", "shortcut.txt"));
    await act(async () => globalThis.paneEditor.open("/test", "another.txt"));
    await act(async () => globalThis.paneEditor.change("retained tab draft"));
    const currentCategory = document.querySelector('.sidebar-rail-items [aria-pressed="true"]');
    for (const collapsed of [true, false]) {
      await click(currentCategory);
      assert.equal(sidebarHidden(), collapsed);
      assert.equal(document.querySelector(".editor-test").value, "retained tab draft");
    }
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
    const keyboardResize = async (key) => {
      await act(async () =>
        divider.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true })),
      );
    };
    await keyboardResize("End");
    const maxWidth = track(".inspector-resizer");
    await keyboardResize("ArrowLeft");
    assert.equal(track(".inspector-resizer"), maxWidth);
    await keyboardResize("Enter");
    const startingWidth = parseFloat(track(".inspector-resizer"));
    assert.ok(startingWidth + 16 < parseFloat(maxWidth));
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      await keyboardResize(key);
      assert.ok(
        Math.abs(
          parseFloat(track(".inspector-resizer")) - startingWidth - (key === "ArrowLeft" ? 16 : 0),
        ) < 0.001,
      );
    }
    await pointer(divider, "pointerdown", 600);
    await pointer(divider, "pointermove", 650);
    assert.equal(frames.size, 1);
    await act(async () => root.unmount());
    root = null;
    assert.equal(frames.size, 0, "unmount cancels the pending preview");
    platform = "windows";
    await render();
    const shellBar = document.querySelector(".wb-top");
    const controls = shellBar.querySelector('[aria-label="Window Controls"]');
    const windowButton = (name) => controls.querySelector(`button[aria-label="${name}"]`);
    assert.ok(controls.previousElementSibling.classList.contains("wb-avatar"));
    assert.equal(document.querySelectorAll(".windows-window-controls").length, 1);
    const aiButton = shellBar.querySelector("button.wb-switch");
    assert.equal(shellBar.querySelectorAll("button.wb-switch:first-child + .wb-sep").length, 1);
    await openSearch("ctrlKey");
    await checkFeatures();
    assert.equal(aiButton.getAttribute("aria-label"), "AI workbench");
    assert.equal(aiButton.title, "AI workbench (Alt+A)");
    assert.equal(aiButton.hasAttribute("aria-pressed"), false);
    await click(aiButton);
    assert.equal(shellBar.querySelector(".wb-switch"), aiButton);
    assert.equal(aiButton.getAttribute("aria-label"), "Back to development");
    assert.equal(aiButton.title, "Back to development (Alt+A)");
    assert.equal(document.querySelectorAll(".windows-window-controls").length, 1);
    assert.equal(document.querySelector(".windows-window-controls"), controls);
    assert.equal(document.querySelector(".wb-launch"), null);
    assert.ok(document.querySelector(".wb-foot .wb-switch-back"));
    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "KeyA", altKey: true }));
    });
    assert.equal(aiButton.getAttribute("aria-label"), "AI workbench");
    assert.ok(shellBar.querySelector(".wb-drag[data-tauri-drag-region]"));
    assert.ok(shellBar.querySelector(".workspace-switcher"));
    assert.ok(document.querySelector(".wb-foot .wb-launch"));
    assert.equal(railButton("All"), null);
    assert.equal(document.querySelector(".sidebar-rail img"), null);
    assert.doesNotMatch(
      document.querySelector(".project-list").textContent,
      /Connections & data|Personal tools/,
    );
    assert.equal(scope("All workspaces").getAttribute("aria-pressed"), "true");
    assert.equal(controls.querySelectorAll("[data-tauri-drag-region]").length, 0);

    // Background SSH refreshes may finish between a window action and its assertion.
    // 窗口操作到断言之间，后台 SSH 刷新可能完成。
    const windowStart = calls.length;
    const windowActions = () =>
      calls
        .slice(windowStart)
        .filter((name) =>
          /^(?:plugin:window\|(?:minimize|toggle_maximize|close)|windows_system_menu)$/.test(name),
        );
    await click(windowButton("Minimize"));
    assert.deepEqual(windowActions(), ["plugin:window|minimize"]);
    const maximize = windowButton("Maximize");
    maximize.focus();
    await click(maximize);
    assert.equal(windowButton("Restore Window"), maximize);
    assert.equal(document.activeElement, maximize);
    windowMaximized = false;
    await act(async () => window.dispatchEvent(new dom.window.Event("resize")));
    assert.equal(windowButton("Maximize"), maximize);

    const systemMenu = new dom.window.KeyboardEvent("keydown", {
      code: "Space",
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => maximize.dispatchEvent(systemMenu));
    assert.equal(systemMenu.defaultPrevented, true);
    assert.equal(windowActions().at(-1), "windows_system_menu");
    assert.equal(calls.filter((name) => name === "windows_system_menu").length, 1);
    await click(windowButton("Close Window"));
    assert.deepEqual(windowActions(), [
      "plugin:window|minimize",
      "plugin:window|toggle_maximize",
      "windows_system_menu",
      "plugin:window|close",
    ]);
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
  assert.deepEqual(reportedErrors, [], "Pointer and keyboard handlers must not emit window errors");
});
