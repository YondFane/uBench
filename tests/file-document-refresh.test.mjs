import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import React, { act } from "react";
import { EditorState, Text } from "@codemirror/state";
import { createTestServer } from "./vite-server.mjs";

test("local file reopen and visible refresh preserve drafts and reject late reads", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.isTauri = true;
  let hidden = false;
  Object.defineProperty(document, "hidden", { get: () => hidden });
  let tick;
  window.setInterval = (callback, delay) => {
    assert.equal(delay, 10_000);
    assert.equal(tick, undefined);
    tick = callback;
    return 1;
  };
  window.clearInterval = () => {
    tick = undefined;
  };
  const server = await createTestServer();
  const { useFileDocument, useVisibleFileRefresh } = await server.ssrLoadModule(
    "/src/lib/useFileDocument.ts",
  );
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const directory = "/project";
  const disk = new Map([
    ["README.md", "# Original"],
    ["kit.json", "{}"],
  ]);
  let visible = true;
  let reads = 0;
  let held;
  let editor;
  const contents = (text) => ({
    kind: "text",
    text,
    version: createHash("sha256").update(text).digest("hex"),
    bom: false,
    line_ending: "\n",
    readonly: false,
    notice: null,
  });
  mockIPC((cmd, args) => {
    if (cmd === "editor_guard" || cmd.startsWith("plugin:event|")) return;
    if (cmd === "file_read") {
      reads++;
      const text = disk.get(args.path);
      if (text === undefined) throw Error("file is missing");
      const result = contents(text);
      if (held) {
        const response = held;
        held = undefined;
        return response.promise.then(() => result);
      }
      return result;
    }
    if (cmd === "file_save") {
      assert.equal(args.expected, contents(disk.get(args.path)).version);
      disk.set(args.path, args.text);
      return contents(args.text).version;
    }
    throw Error(cmd);
  });
  function Probe() {
    editor = useFileDocument();
    useVisibleFileRefresh(editor, visible);
    return null;
  }
  const render = () => act(async () => root.render(React.createElement(Probe)));
  const open = (path, line) => act(async () => editor.open(directory, path, line));
  const focus = () => act(async () => window.dispatchEvent(new window.Event("focus")));
  const interval = () => act(async () => tick());
  try {
    setUiLanguage("en");
    await render();
    await open("README.md");
    const initial = editor.document.id;
    await act(async () => editor.close());
    assert.equal(tick, undefined);
    disk.set("README.md", "# Changed after close");
    await open("README.md");
    assert.equal(editor.document.text, "# Changed after close");
    assert.notEqual(editor.document.id, initial);

    const retained = editor.document.id;
    await open("kit.json");
    disk.set("README.md", "# Changed while inactive");
    await open("README.md", 2);
    assert.equal(editor.document.id, retained);
    assert.equal(editor.document.line, 2);
    assert.equal(editor.document.text, "# Changed while inactive");
    assert.equal(editor.documents[0].id, retained);
    const before = editor.document;
    await interval();
    assert.equal(editor.document, before);

    hidden = true;
    disk.set("README.md", "# Changed in background");
    const previousReads = reads;
    await focus();
    await interval();
    assert.equal(reads, previousReads);
    hidden = false;
    await act(async () => document.dispatchEvent(new window.Event("visibilitychange")));
    assert.equal(editor.document.text, "# Changed in background");
    assert.equal(editor.document.saved, editor.document.text);

    visible = false;
    await render();
    assert.equal(tick, undefined);
    await focus();
    visible = true;
    await render();
    disk.delete("README.md");
    await interval();
    assert.match(editor.refreshError, /file is missing/);
    assert.equal(editor.document.text, "# Changed in background");
    disk.set("README.md", "# Restored");
    await interval();
    assert.equal(editor.refreshError, "");
    assert.equal(editor.document.text, "# Restored");

    disk.set("README.md", "# Old result");
    const late = (held = Promise.withResolvers());
    const beforeLate = reads;
    await interval();
    await focus();
    await interval();
    assert.equal(reads, beforeLate + 1);
    await open("kit.json");
    await act(async () => late.resolve());
    assert.equal(editor.document.path, "kit.json");
    assert.equal(editor.documents[0].text, "# Restored");

    const large = "x".repeat(300_000);
    disk.set("README.md", large);
    await open("README.md");
    disk.set("README.md", large + " external");
    const outdated = (held = Promise.withResolvers());
    await interval();
    const start = Text.of([large]);
    const append = (before, suffix) => {
      const after = before.replace(before.length, before.length, Text.of([suffix]));
      editor.editLarge({
        before,
        doc: after,
        separator: "\n",
        changes: editorChange(before, suffix),
      });
      return after;
    };
    await act(async () => {
      append(append(start, "a"), "b");
      outdated.resolve();
    });
    assert.equal(editor.document.text, large + "ab");
    assert.equal(editor.document.saved, large);
    assert.ok(localStorage.getItem("uterm.desktop.editorDraft.v1.changes"));
    const beforeDraftFocus = reads;
    await focus();
    assert.equal(reads, beforeDraftFocus);
    disk.set("README.md", large);
    await act(async () => editor.save());
    assert.equal(disk.get("README.md"), large + "ab");
  } finally {
    await act(async () => root.unmount());
    assert.equal(tick, undefined);
    clearMocks();
    delete globalThis.isTauri;
    await server.close();
    dom.window.close();
  }
});

function editorChange(before, suffix) {
  return EditorState.create({ doc: before }).changes({
    from: before.length,
    insert: suffix,
  });
}
