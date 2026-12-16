import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("workspace tabs retain files, guard switching and only offer file close buttons", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const originalResizeObserver = globalThis.ResizeObserver;
  const observers = [];
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(target) {
      this.targets.push(target);
    }
    disconnect() {
      this.disconnected = true;
    }
    resize(width) {
      this.callback(this.targets.map((target) => ({ target, contentRect: { width } })));
    }
  };
  const scrolledTabs = [];
  dom.window.HTMLElement.prototype.scrollIntoView = function () {
    scrolledTabs.push(this);
  };
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    const { useFileDocument } = await server.ssrLoadModule("/src/lib/useFileDocument.ts");
    const { WorkspaceTabs } = await server.ssrLoadModule("/src/components/WorkspaceTabs.tsx");
    const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
    setUiLanguage("en");
    let editor;
    let limit = 10;
    let selected = "terminal";
    let failSave = false;
    const calls = [];
    const savedFiles = new Map();
    mockIPC((command, args) => {
      calls.push({ command, args });
      if (command === "file_read")
        return {
          kind: "text",
          text: savedFiles.get(args.path) ?? `${args.directory}/${args.path}`,
          version: (savedFiles.has(args.path) ? "b" : "a").repeat(64),
          line_ending: "\n",
          bom: false,
          readonly: false,
          notice: null,
        };
      if (command === "file_save") {
        if (failSave) throw new Error("CONFLICT:External change");
        savedFiles.set(args.path, args.text);
        return "b".repeat(64);
      }
      return null;
    });
    function Harness() {
      editor = useFileDocument(limit);
      return React.createElement(WorkspaceTabs, {
        sessions: [
          { id: "terminal", name: "Terminal", shell: "default" },
          { id: "claude", name: "Claude", shell: "default", agent: "claude" },
        ],
        documents: editor.documents,
        activeFile: editor.document?.id ?? null,
        activeSession: selected,
        detectedAgents: {},
        disabled: editor.pending || editor.transitioning,
        selectSession: (id) =>
          void editor.hide(() => {
            selected = id;
          }),
        selectFile: (file) => void editor.open(file.directory, file.path),
        closeFile: (id) => void editor.close(undefined, id),
        closeFiles: (ids, keepId) => void editor.closeFiles(ids, keepId),
      });
    }
    await act(async () => root.render(React.createElement(Harness)));
    assert.equal(document.querySelector(".workspace-tabs"), null);
    await act(async () => editor.open("/repo", "first.txt"));
    const firstId = editor.document.id;
    const tabList = document.querySelector(".workspace-tabs");
    let listWidth = 0;
    let listHeight = 140;
    Object.defineProperty(tabList, "clientWidth", { configurable: true, get: () => listWidth });
    Object.defineProperty(tabList, "clientHeight", { configurable: true, get: () => listHeight });
    assert.ok(observers.some((observer) => observer.targets.includes(tabList)));
    await act(async () => editor.change("edited first"));
    const activeTab = document.getElementById(`workspace-file-${firstId}`);
    assert.ok(activeTab.querySelector('[data-file-icon="text"][aria-hidden="true"]'));
    assert.ok(activeTab.querySelector(".workspace-tab-dirty"));
    const beforeResize = {
      scrolls: scrolledTabs.length,
      calls: calls.length,
      saved: editor.document.saved,
    };
    const observer = observers.findLast(
      (item) => !item.disconnected && item.targets.includes(tabList),
    );
    assert.ok(observer);
    listWidth = 480;
    await act(async () => observer.resize(480));
    assert.ok(scrolledTabs.length > beforeResize.scrolls);
    assert.equal(scrolledTabs.at(-1), activeTab.parentElement);
    const beforeWiderLayout = scrolledTabs.length;
    listWidth = 760;
    await act(async () => observer.resize(760));
    assert.ok(scrolledTabs.length > beforeWiderLayout);
    assert.equal(scrolledTabs.at(-1), activeTab.parentElement);
    const beforeShorterLayout = scrolledTabs.length;
    listHeight = 84;
    await act(async () => observer.resize(760));
    assert.equal(scrolledTabs.length, beforeShorterLayout + 1);
    assert.equal(scrolledTabs.at(-1), activeTab.parentElement);
    await act(async () => observer.resize(760));
    assert.equal(scrolledTabs.length, beforeShorterLayout + 1);
    assert.equal(editor.document.id, firstId);
    assert.equal(editor.document.text, "edited first");
    assert.equal(editor.document.saved, beforeResize.saved);
    assert.equal(selected, "terminal");
    assert.equal(calls.length, beforeResize.calls);
    await act(async () => editor.open("/repo", "second.txt"));
    assert.equal(editor.documents.length, 2);
    assert.equal(editor.documents[0].text, "edited first");
    assert.equal(editor.documents[0].saved, "edited first");
    assert.equal(calls.filter((call) => call.command === "file_save").length, 1);
    await act(async () => editor.open("/repo", "first.txt", 3));
    assert.equal(editor.document.id, firstId);
    assert.equal(editor.document.line, 3);
    assert.equal(calls.filter((call) => call.command === "file_read").length, 3);
    const tabs = () => [...document.querySelectorAll('[role="tab"]')];
    assert.equal(tabs().length, 3);
    assert.ok(!tabs().some((item) => item.textContent === "Claude"));
    selected = "claude";
    await act(async () => root.render(React.createElement(Harness)));
    assert.ok(!tabs().some((item) => item.textContent === "Terminal"));
    assert.ok(tabs().some((item) => item.textContent === "Claude"));
    assert.equal(document.querySelectorAll(".workspace-tab-close").length, 2);
    selected = "terminal";
    await act(async () => root.render(React.createElement(Harness)));
    assert.equal(scrolledTabs.at(-1).className, "workspace-tab");
    assert.equal(scrolledTabs.at(-1).querySelectorAll(".workspace-tab-close").length, 1);
    for (const name of ["Terminal"]) {
      const tab = tabs().find((item) => item.textContent === name);
      assert.equal(tab.parentElement.querySelectorAll("button").length, 1);
    }
    assert.equal(document.querySelectorAll(".workspace-tab-close").length, 2);
    await act(async () => editor.change("unsaved conflict"));
    failSave = true;
    await act(async () => tabs()[0].click());
    assert.equal(editor.document.id, firstId);
    assert.equal(editor.pending, true);
    assert.equal(editor.conflict, true);
    assert.equal(editor.document.text, "unsaved conflict");
    await act(async () => editor.cancel());
    await act(async () => editor.close());
    assert.equal(editor.pending, true);
    assert.equal(editor.documents.length, 2);
    await act(async () => editor.cancel());
    await act(async () => editor.hide());
    await act(async () => editor.discard());
    assert.equal(editor.document, null);
    assert.equal(editor.documents[0].text, "edited first");
    assert.equal(document.querySelector('[aria-selected="true"]').textContent, "Terminal");
    failSave = false;
    await act(async () => editor.open("/repo", "first.txt"));
    const secondId = editor.documents.find((item) => item.path === "second.txt").id;
    const beforeBackgroundClose = scrolledTabs.length;
    await act(async () => editor.close(undefined, secondId));
    assert.equal(editor.document.id, firstId);
    assert.equal(editor.documents.length, 1);
    assert.ok(scrolledTabs.length > beforeBackgroundClose);
    assert.equal(
      scrolledTabs.at(-1),
      document.getElementById(`workspace-file-${firstId}`).parentElement,
    );
    await act(async () => editor.open("/other", "first.txt"));
    assert.equal(editor.documents.length, 2);
    assert.notEqual(editor.document.id, firstId);
    await act(async () => editor.closeDirectory("/other"));
    assert.equal(editor.documents.length, 1);
    await act(async () => editor.open("/repo", "first.txt"));
    const firstTab = tabs().find((item) => item.id === `workspace-file-${firstId}`);
    await act(async () =>
      firstTab.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", {
          key: "Home",
          bubbles: true,
        }),
      ),
    );
    assert.equal(editor.document, null);
    await act(async () => setUiLanguage("zh-Hans"));
    assert.equal(
      document.querySelector('[role="tablist"]').getAttribute("aria-label"),
      "工作区标签",
    );
    assert.match(
      document.querySelector(".workspace-tab-close").getAttribute("aria-label"),
      /关闭文件/,
    );
    const middleClick = async (element, button = 1) => {
      await act(async () =>
        element.dispatchEvent(
          new dom.window.MouseEvent("auxclick", { button, bubbles: true, cancelable: true }),
        ),
      );
    };
    await middleClick(tabs()[0]);
    assert.equal(editor.documents.length, 1);
    await middleClick(tabs()[1], 2);
    assert.equal(editor.documents.length, 1);
    await middleClick(tabs()[1]);
    assert.equal(editor.documents.length, 0);
    assert.equal(document.querySelector(".workspace-tabs"), null);
    await act(async () => editor.open("/repo", "first.txt"));
    await act(async () => editor.change("middle-click draft"));
    failSave = true;
    await middleClick(tabs()[1]);
    assert.equal(editor.pending, true);
    assert.equal(editor.document.text, "middle-click draft");
    await middleClick(tabs()[1]);
    assert.equal(editor.documents.length, 1);
    await act(async () => editor.cancel());
    failSave = false;
    await middleClick(tabs()[1]);
    assert.equal(editor.document, null);
    await act(async () => editor.open("/repo", "first.txt"));
    limit = 2;
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => editor.open("/repo", "second.txt"));
    await act(async () => editor.open("/repo", "first.txt"));
    await act(async () => editor.open("/repo", "third.txt"));
    assert.deepEqual(
      editor.documents.map((file) => file.path),
      ["second.txt", "third.txt"],
    );
    assert.equal(editor.document.path, "third.txt");
    await act(async () => editor.open("/repo", "second.txt"));
    await act(async () => editor.change("protected draft"));
    failSave = true;
    limit = 1;
    await act(async () => root.render(React.createElement(Harness)));
    assert.equal(editor.pending, true);
    assert.equal(editor.documents.length, 2);
    assert.equal(editor.document.text, "protected draft");
    await act(async () => editor.discard());
    assert.equal(editor.documents.length, 1);
    assert.equal(editor.documents[0].path, "third.txt");
    assert.equal(editor.document, null);
    failSave = false;
    await act(async () => editor.open("/repo", "fourth.txt"));
    assert.equal(editor.documents.length, 1);
    assert.equal(editor.document.path, "fourth.txt");
    assert.ok(tabs().some((tab) => tab.textContent === "Terminal"));
    assert.equal(calls.filter((call) => call.command === "control_session").length, 0);
    let diffClosed = 0;
    await act(async () =>
      root.render(
        React.createElement(WorkspaceTabs, {
          diff: { path: "migrations/迁移.SQL", active: false },
          closeDiff() {
            diffClosed++;
          },
          sessions: [{ id: "claude", name: "Claude", shell: "default", agent: "claude" }],
          documents: editor.documents,
          activeFile: null,
          activeSession: "claude",
          detectedAgents: {},
          disabled: false,
          selectSession() {},
          selectFile() {},
          closeFile() {},
          closeFiles() {},
        }),
      ),
    );
    assert.deepEqual(
      tabs().map((tab) => tab.id),
      ["workspace-session-claude", "workspace-git-diff", `workspace-file-${editor.document.id}`],
    );
    assert.equal(tabs()[0].getAttribute("aria-selected"), "true");
    assert.ok(tabs()[1].querySelector('[data-file-icon="sql"]'));
    assert.equal(tabs()[1].title, "migrations/迁移.SQL");
    await middleClick(document.querySelector("#workspace-git-diff"), 2);
    assert.equal(diffClosed, 0);
    await middleClick(document.querySelector("#workspace-git-diff"));
    assert.equal(diffClosed, 1);
    delete globalThis.ResizeObserver;
    await act(async () =>
      root.render(
        React.createElement(WorkspaceTabs, {
          sessions: [],
          documents: editor.documents,
          activeFile: editor.documents[0].id,
          activeSession: null,
          detectedAgents: {},
          disabled: false,
          selectSession() {},
          selectFile() {},
          closeFile() {},
          closeFiles() {},
        }),
      ),
    );
    const beforeFallbackResize = scrolledTabs.length;
    await act(async () => window.dispatchEvent(new dom.window.Event("resize")));
    assert.ok(scrolledTabs.length > beforeFallbackResize);
    assert.equal(
      scrolledTabs.at(-1),
      document.getElementById(`workspace-file-${editor.documents[0].id}`).parentElement,
    );

    limit = 10;
    await act(async () => {
      setUiLanguage("en");
      root.render(React.createElement(Harness));
    });
    await act(async () => editor.open("/other", "unrelated.txt"));
    for (const path of ["first.txt", "middle.txt", "last.txt"])
      await act(async () => editor.open("/repo", path));
    const paths = () => editor.documents.map(({ path }) => path);
    const batch = async (path, label) => {
      const file = editor.documents.find((item) => item.path === path);
      const tab = document.getElementById(`workspace-file-${file.id}`);
      await act(async () =>
        tab.dispatchEvent(
          new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        ),
      );
      const item = [...document.querySelectorAll('.workspace-file-menu [role="menuitem"]')].find(
        (button) => button.textContent === label,
      );
      assert.ok(item && !item.disabled);
      await act(async () => item.click());
    };
    await act(async () => editor.change("batch draft"));
    failSave = true;
    await batch("middle.txt", "Close tabs to the right");
    assert.equal(editor.pending, true);
    assert.deepEqual(paths(), ["unrelated.txt", "first.txt", "middle.txt", "last.txt"]);
    await act(async () => editor.cancel());
    assert.equal(editor.document.text, "batch draft");

    failSave = false;
    const savesBeforeBatch = calls.filter((call) => call.command === "file_save").length;
    await batch("middle.txt", "Close tabs to the right");
    assert.deepEqual(paths(), ["unrelated.txt", "first.txt", "middle.txt"]);
    assert.equal(editor.document.path, "middle.txt");
    assert.equal(calls.filter((call) => call.command === "file_save").length, savesBeforeBatch + 1);
    await batch("middle.txt", "Close other tabs");
    assert.deepEqual(paths(), ["unrelated.txt", "middle.txt"]);
    assert.equal(editor.document.path, "middle.txt");

    await act(async () => editor.change("discard this batch draft"));
    failSave = true;
    await batch("middle.txt", "Close all");
    assert.equal(editor.pending, true);
    assert.deepEqual(paths(), ["unrelated.txt", "middle.txt"]);
    await act(async () => editor.discard());
    assert.deepEqual(paths(), ["unrelated.txt"]);
    assert.equal(editor.document, null);

    await act(async () => root.unmount());
    assert.ok(
      observers
        .filter((observer) => observer.targets.length)
        .every((observer) => observer.disconnected),
    );
    const afterUnmount = scrolledTabs.length;
    await act(async () => window.dispatchEvent(new dom.window.Event("resize")));
    assert.equal(scrolledTabs.length, afterUnmount);
  } finally {
    await act(async () => root.unmount());
    if (originalResizeObserver === undefined) delete globalThis.ResizeObserver;
    else globalThis.ResizeObserver = originalResizeObserver;
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
