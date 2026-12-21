import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer, waitForPanel } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("App keeps navigation and footer controls visible when only the sidebar list collapses", async () => {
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
  globalThis.isTauri = true;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.HTMLElement.prototype.setPointerCapture = function () {};
  dom.window.HTMLElement.prototype.hasPointerCapture = () => false;
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createTestServer({
    plugins: [
      {
        name: "sidebar-visibility-renderers",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith("/TerminalWorkspace") || id.endsWith("/DeferredFileEditor"))
            return "\0sidebar-visibility:" + id.split("/").at(-1);
        },
        load(id) {
          if (id === "\0sidebar-visibility:TerminalWorkspace")
            return "export function TerminalWorkspace() { return null; }";
          if (id === "\0sidebar-visibility:DeferredFileEditor")
            return "export function DeferredFileEditor() { return null; }";
        },
      },
    ],
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    const { App } = await server.ssrLoadModule("/src/App.tsx");
    const { SettingsProvider } = await server.ssrLoadModule("/src/lib/SettingsContext.tsx");
    const { defaults, settingsKey } = await server.ssrLoadModule("/src/lib/settings.ts");
    const { emptyWorkspace, workspaceKey } = await server.ssrLoadModule("/src/lib/workspace.ts");
    const state = emptyWorkspace();
    state.projects = [
      {
        id: "project",
        name: "Project",
        directory: "D:/fixture",
        workspaceId: state.selectedWorkspace,
        sessions: [],
      },
    ];
    state.selectedProject = state.groups[0].selectedProject = "project";
    localStorage.setItem(workspaceKey, JSON.stringify(state));
    localStorage.setItem(
      settingsKey,
      JSON.stringify({ ...defaults, sidebarStyle: "classic", language: "en" }),
    );
    const calls = [];
    mockIPC((command, args) => {
      if (command === "project_run_summary") return { java: 0, python: 0 };
      calls.push(command);
      if (command === "runtime_info")
        return {
          platform: "windows",
          home: "D:/fixture",
          agents: [],
          agent_definitions: [],
          version: "test",
          debug: true,
          chat_directory: "D:/fixture/chats",
        };
      if (command === "control_wait") return new Promise(() => {});
      if (["local_session_list", "ssh_session_list"].includes(command))
        return { sessions: [], closed: [] };
      if (command === "files_list") return { entries: [], partial: false, skipped: 0 };
      if (command === "git_branches") return { current: "release", local: ["release"], remote: [] };
      if (command === "git_snapshot")
        return { root: args.directory, branch: "release", references: ["release"], changes: [] };
      if (["project_worktrees", "directory_tools"].includes(command)) return [];
      if (command === "update_status") return { enabled: false, version: "", downloaded: false };
      if (command === "ssh_info") return { available: true, aliases: [] };
      if (command === "notes_list") return { notes: [], notebooks: [], skipped: 0 };
      if (command === "agent_config_list") return { resources: [], warnings: [], locations: [] };
      return null;
    });
    await act(async () =>
      root.render(React.createElement(SettingsProvider, null, React.createElement(App))),
    );
    const savedWorkspace = localStorage.getItem(workspaceKey);
    const shell = () => document.querySelector(".app-shell");
    const sidebar = () => document.querySelector("#workspace-sidebar");
    const content = () => document.querySelector(".sidebar-main");
    const header = document.querySelector(".wb-top .sidebar-header");
    const add = header.querySelector(".sidebar-add");
    const width = () => Number.parseFloat(shell().style.gridTemplateColumns);
    const click = (selector) => act(async () => document.querySelector(selector).click());
    const rail = (name) => `.sidebar-rail-button[aria-label="${name}"]`;
    const checkCategory = (name, expanded) => {
      const selected = document.querySelectorAll('.sidebar-rail-items [aria-pressed="true"]');
      assert.equal(selected.length, 1);
      assert.equal(selected[0], document.querySelector(rail(name)));
      assert.equal(selected[0].getAttribute("aria-expanded"), String(expanded));
      assert.equal(content().hidden, !expanded);
    };
    const separator = () => document.querySelector(".sidebar-resizer");
    const toggleSidebar = () =>
      act(async () =>
        window.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { code: "KeyB", ctrlKey: true, bubbles: true }),
        ),
      );
    const key = (code) =>
      act(async () =>
        separator().dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { bubbles: true, key: code }),
        ),
      );
    const pointer = (type, x) =>
      act(async () =>
        separator().dispatchEvent(
          new dom.window.MouseEvent(type, { bubbles: true, clientX: x, button: 0 }),
        ),
      );
    const checkHeader = () =>
      assert.deepEqual(
        Array.from(header.querySelectorAll("button"), (button) =>
          button.getAttribute("aria-label"),
        ),
        ["Switch workspace", "Add project or session"],
      );
    const collapsed = () => {
      assert.equal(sidebar().hidden, false);
      assert.equal(content().hidden, true);
      assert.equal(width(), 42);
      assert.equal(shell().style.getPropertyValue("--workspace-bar-size"), "42px");
      assert.equal(shell().classList.contains("sidebar-hidden"), false);
      assert.equal(shell().dataset.sidebarCollapsed, "true");
      assert.equal(document.querySelector(".wb-top .sidebar-add"), add);
      assert.equal(document.querySelector(".wb-top .sidebar-header"), header);
      assert.ok(document.querySelector('.wb-top [aria-label="Settings"]'));
      checkHeader();
    };
    checkHeader();
    await click(".sidebar-add");
    assert.ok(document.querySelector('[aria-label="Add menu"]'));
    await toggleSidebar();
    assert.ok(document.querySelector('[aria-label="Add menu"]'));
    await act(async () =>
      window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" })),
    );
    collapsed();
    await click('.sidebar-rail [aria-label="Projects and sessions"]');
    assert.equal(content().hidden, false);
    assert.equal(width(), 248);
    await toggleSidebar();
    collapsed();
    await click(".sidebar-add");
    assert.ok(document.querySelector('[aria-label="Add menu"]'));
    await act(async () =>
      window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" })),
    );
    assert.equal(document.activeElement, document.querySelector(".sidebar-add"));
    assert.ok(shell().classList.contains("with-inspector"));
    assert.ok(document.querySelector(".app-shell > .file-panel"));
    for (const hidden of [false, true]) {
      await toggleSidebar();
      assert.equal(content().hidden, hidden);
    }
    collapsed();
    await toggleSidebar();
    await key("Home");
    collapsed();
    await key("ArrowRight");
    assert.equal(content().hidden, false);
    assert.ok(width() > 72);
    await key("Enter");
    assert.equal(width(), 248);
    await pointer("pointerdown", 248);
    await pointer("pointermove", 20);
    assert.ok(width() >= 42);
    await pointer("pointerup", 20);
    collapsed();
    await pointer("pointerdown", 42);
    await pointer("pointermove", 200);
    assert.equal(content().hidden, false);
    await pointer("pointercancel", 200);
    collapsed();
    await pointer("pointerdown", 42);
    await pointer("pointermove", 180);
    await pointer("pointerup", 180);
    assert.equal(content().hidden, false);
    assert.equal(width(), 180);
    assert.equal(document.querySelector(".wb-top .sidebar-header"), header);
    await key("Home");
    await click('.sidebar-rail [aria-label="Projects and sessions"]');
    assert.equal(width(), 180);
    await key("Home");
    collapsed();
    await toggleSidebar();
    assert.equal(width(), 180);
    assert.equal(content().hidden, false);
    for (const name of [
      "Projects and sessions",
      "SSH connections",
      "Redis connections",
      "Database connections",
      "File structure",
      "Notepad",
    ]) {
      if (name !== "Projects and sessions") await click(rail(name));
      if (name === "Notepad")
        await waitForPanel(act, () => document.querySelector(".notes-workbench"));
      checkCategory(name, true);
      await click(rail(name));
      checkCategory(name, false);
      collapsed();
      await click(rail(name));
      checkCategory(name, true);
      assert.equal(width(), 180);
      if (name === "File structure") assert.ok(document.querySelector("#code-structure"));
    }
    assert.equal(calls.filter((command) => command === "notes_guard").length, 1);
    await click(rail("Notepad"));
    await click(rail("Projects and sessions"));
    checkCategory("Projects and sessions", true);
    await click(rail("File structure"));
    await click('[aria-label="Close file structure"]');
    checkCategory("Projects and sessions", true);
    await click(rail("Projects and sessions"));
    await click(rail("Global configuration"));
    await waitForPanel(act, () => document.querySelector("#agent-config"));
    collapsed();
    assert.equal(
      document.querySelector(rail("Global configuration")).getAttribute("aria-pressed"),
      "true",
    );
    await click(rail("Projects and sessions"));
    checkCategory("Projects and sessions", true);
    const current = '.sidebar-project-scope [title="Current workspace"]';
    await click(current);
    await click(rail("SSH connections"));
    await click(rail("Projects and sessions"));
    assert.equal(document.querySelector(current).getAttribute("aria-pressed"), "true");
    await click('.sidebar-project-scope [title="All workspaces"]');
    await click(rail("Projects and sessions"));
    checkCategory("Projects and sessions", false);
    await click(rail("Projects and sessions"));
    checkCategory("Projects and sessions", true);
    assert.equal(document.querySelector(current).getAttribute("aria-pressed"), "false");
    assert.equal(width(), 180);
    assert.equal(localStorage.getItem(workspaceKey), savedWorkspace);
    assert.equal(
      calls.some((command) =>
        [
          "create_session",
          "close_session",
          "ssh_connect",
          "redis_connect",
          "database_connect",
        ].includes(command),
      ),
      false,
    );
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.isTauri;
  }
});
