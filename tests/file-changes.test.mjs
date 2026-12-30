import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { createTestServer, waitForPanel } from "./vite-server.mjs";

test("file diffs query one path, retain the selected stage on save and ignore late replies", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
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
  globalThis.isTauri = true;
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.Range.prototype.getClientRects = () => [];
  dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();
  const directory = "/repo/sub";
  const path = "nested/file.txt";
  const change = { path: "sub/" + path, original: null, index: "M", working: "M" };
  const calls = [];
  let delay;
  let fail = false;
  const patch = { text: "", truncated: false };
  window.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      if (command === "git_branch") return "release";
      if (command === "git_file_status") {
        assert.deepEqual(args, { directory, path });
        return { root: "/repo", changes: [change], truncated: false };
      }
      if (command === "git_diff") {
        assert.equal(args.path, change.path);
        calls.push(args.mode);
        if (fail) throw new Error("fixture diff error");
        if (delay) return delay.promise;
        return patch;
      }
      return null;
    },
  };
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    const { FileEditor } = await server.ssrLoadModule("/src/components/FileEditor.tsx");
    const { SettingsProvider } = await server.ssrLoadModule("/src/lib/SettingsContext.tsx");
    const file = {
      id: 1,
      directory,
      path,
      kind: "text",
      text: "draft",
      saved: "before",
      version: "v1",
      line_ending: "\n",
      bom: false,
      readonly: false,
      jump: 0,
    };
    const render = () =>
      act(async () =>
        root.render(
          React.createElement(
            SettingsProvider,
            null,
            React.createElement(FileEditor, {
              editor: { document: { ...file } },
              projectDirectory: directory,
            }),
          ),
        ),
      );
    const modes = () => document.querySelectorAll(".editor-diff button[aria-pressed]");
    const click = (element) => act(async () => element.click());
    await render();
    const editor = document.querySelector(".cm-content");
    await waitForPanel(act, () => document.querySelector(".editor-view-mode"));
    await click(document.querySelector(".editor-view-mode button:last-child"));
    assert.ok(document.querySelector(".editor-diff .editor-notice"));
    assert.deepEqual(calls, ["working"]);
    await click(modes()[1]);
    assert.equal(calls.at(-1), "staged");
    file.saved = file.text;
    file.version = "v2";
    delay = Promise.withResolvers();
    await render();
    assert.equal(calls.at(-1), "staged");
    file.version = "v3";
    const stale = delay;
    delay = null;
    fail = true;
    await render();
    assert.match(
      document.querySelector(".editor-diff [role=alert]").textContent,
      /fixture diff error/,
    );
    assert.equal(modes()[1].getAttribute("aria-pressed"), "true");
    fail = false;
    await click(modes()[0]);
    await act(async () => stale.resolve(patch));
    assert.equal(modes()[0].getAttribute("aria-pressed"), "true");
    assert.equal(document.querySelector(".editor-diff [role=alert]"), null);
    assert.equal(document.querySelector(".editor-diff .editor-notice"), null);
    file.jump++;
    file.line = 1;
    await render();
    assert.equal(document.querySelector(".editor-diff"), null);
    assert.equal(document.querySelector(".cm-content"), editor);
  } finally {
    await act(async () => root.unmount());
    delete globalThis.isTauri;
    await server.close();
    dom.window.close();
  }
});
