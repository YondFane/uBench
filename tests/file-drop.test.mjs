import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { emit, TauriEvent } from "@tauri-apps/api/event";

test("native file drops use the live workspace zone and import only at the project root", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "localStorage"])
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
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  Object.defineProperty(window, "devicePixelRatio", { value: 2 });
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    plugins: [
      {
        name: "file-drop-editor",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith("/DeferredFileEditor")) return "\0file-drop-editor";
          if (id.endsWith("/TerminalView")) return "\0file-drop-terminal";
        },
        load(id) {
          if (id === "\0file-drop-editor")
            return `export function DeferredFileEditor({editor}) { globalThis.dropEditor = editor; return null; }`;
          if (id === "\0file-drop-terminal")
            return `export function TerminalView() { return null; }`;
        },
      },
    ],
  });
  const { App } = await server.ssrLoadModule("/src/App.tsx");
  const { SettingsProvider } = await server.ssrLoadModule("/src/lib/SettingsContext.tsx");
  const { emptyWorkspace, workspaceKey } = await server.ssrLoadModule("/src/lib/workspace.ts");
  const { defaults, settingsKey } = await server.ssrLoadModule("/src/lib/settings.ts");
  const state = emptyWorkspace();
  state.projects = [
    {
      id: "repo",
      name: "Repository",
      directory: "/repo",
      workspaceId: state.selectedWorkspace,
      sessions: [],
    },
  ];
  state.selectedProject = "repo";
  localStorage.setItem(workspaceKey, JSON.stringify(state));
  localStorage.setItem(settingsKey, JSON.stringify({ ...defaults, language: "en" }));
  const entries = [];
  const imports = [];
  const opens = [];
  mockIPC(
    (command, args) => {
      if (command === "runtime_info")
        return {
          platform: "windows",
          home: "/home",
          agents: [],
          agent_definitions: [],
          version: "test",
          debug: true,
        };
      if (command === "local_session_list" || command === "ssh_session_list")
        return { sessions: [], closed: [] };
      if (command === "files_list") return { entries: [...entries], partial: false, skipped: 0 };
      if (command === "git_file_status") return { changes: [], partial: false };
      if (command === "project_worktrees") return [];
      if (command === "project_run_summary") return { java: 0, python: 0, frontend: 0 };
      if (command === "update_status") return { enabled: false };
      if (command === "file_open_dropped") {
        opens.push(args);
        const external = !args.source.startsWith("/repo/");
        return {
          external,
          path: external ? args.source : args.source.slice("/repo/".length),
          data: {
            kind: "text",
            text: "file",
            version: "a".repeat(64),
            line_ending: "\n",
            bom: false,
            readonly: external,
            notice: null,
          },
        };
      }
      if (command === "file_import_dropped") {
        imports.push(args);
        if (args.source.endsWith("exists.txt")) throw "无法导入：项目根目录已存在同名文件或目录。";
        entries.push({ path: "added.txt", name: "added.txt", directory: false, symlink: false });
      }
      return null;
    },
    { shouldMockEvents: true },
  );
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    await act(async () =>
      root.render(React.createElement(SettingsProvider, null, React.createElement(App))),
    );
    document.elementFromPoint = (x, y) => {
      assert.equal(y, 25);
      if (x === 300) return document.querySelector(".app-shell > .toolbar");
      if (x === 900) return document.querySelector(".file-options");
      return document.querySelector(".sidebar");
    };
    const drop = (x, paths, event = TauriEvent.DRAG_DROP) =>
      act(async () => emit(event, { paths, position: { x: x * 2, y: 50 } }));
    await drop(300, ["/outside/reference.txt"], TauriEvent.DRAG_ENTER);
    assert.equal(document.querySelector("main").dataset.fileDropActive, "true");
    await drop(300, ["/outside/reference.txt", "/repo/local.txt"]);
    assert.equal(document.querySelector("main").dataset.fileDropActive, undefined);
    assert.deepEqual(opens, [
      { directory: "/repo", source: "/outside/reference.txt" },
      { directory: "/repo", source: "/repo/local.txt" },
    ]);
    assert.equal(globalThis.dropEditor.document.path, "local.txt");
    assert.equal(globalThis.dropEditor.document.readonly, false);
    const externalTab = [...document.querySelectorAll('button[role="tab"]')].find(
      (tab) => tab.title === "/outside/reference.txt",
    );
    await act(async () => externalTab.click());
    assert.equal(globalThis.dropEditor.document.readonly, true);
    assert.equal(opens.length, 2);

    await drop(900, ["/outside/added.txt", "/outside/exists.txt"]);
    assert.deepEqual(imports, [
      { directory: "/repo", source: "/outside/added.txt" },
      { directory: "/repo", source: "/outside/exists.txt" },
    ]);
    assert(document.querySelector('.file-row[data-path="added.txt"]'));
    assert.match(document.body.textContent, /already exists in the project root/);
    assert.equal(globalThis.dropEditor.documents.length, 2);

    await drop(20, ["/outside/ignored.txt"]);
    const dialog = document.createElement("dialog");
    dialog.open = true;
    document.body.append(dialog);
    await drop(300, ["/outside/ignored.txt"]);
    assert.equal(opens.length, 2);
    assert.equal(imports.length, 2);
    dialog.remove();

    const webDrop = new window.Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(webDrop, "dataTransfer", { value: { types: ["Files"] } });
    document.querySelector("main").dispatchEvent(webDrop);
    assert.equal(webDrop.defaultPrevented, true);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.dropEditor;
  }
});
