import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { JSDOM } from "jsdom";
import { createServer } from "vite";

test("code navigation confirms first start, syncs drafts and reuses read-only dependency tabs", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const name of ["window", "document", "navigator", "localStorage", "HTMLElement"])
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.isTauri = true;
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const { createRoot } = await import("react-dom/client");
  const { useCodeNavigation } = await server.ssrLoadModule("/src/lib/code-navigation.ts");
  const { useFileDocument } = await server.ssrLoadModule("/src/lib/useFileDocument.ts");
  const root = createRoot(document.getElementById("root"));
  const destination = {
    path: "/approved/site-packages/library.py",
    range: { start: { line: 0, character: 4 }, end: { line: 0, character: 11 } },
    source: "approved-token",
    preview: "def feature():",
  };
  const disk = {
    kind: "text",
    line_ending: "\r\n",
    version: "a".repeat(64),
    readonly: false,
    text: "from library import feature\r\nfeature()\r\n",
    bom: false,
    notice: null,
  };
  const calls = [];
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (command === "file_read") return disk;
    if (command === "file_save") return "b".repeat(64);
    if (command === "navigation_start") return "engine";
    if (command === "navigation_query") {
      const locations = [destination];
      if (args.query === "references")
        locations.unshift({
          path: "main.py",
          range: { start: { line: 1, character: 0 }, end: { line: 1, character: 7 } },
          source: null,
          preview: "feature(value)",
          preview_offset: 0,
        });
      return { locations, truncated: false };
    }
    if (command === "navigation_source") {
      assert.equal(args.source, destination.source);
      return { ...disk, readonly: true, text: destination.preview };
    }
    if (
      [
        "editor_guard",
        "navigation_sync",
        "navigation_stop",
        "plugin:event|listen",
        "plugin:event|unlisten",
      ].includes(command)
    )
      return null;
    throw Error(command);
  });
  let editor;
  let navigation;
  function Harness() {
    editor = useFileDocument();
    navigation = useCodeNavigation(editor, "/repo", 0);
    return null;
  }
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => editor.open("/repo", "main.py"));
    const origin = { line: 1, character: 2 };
    const draft = "from library import feature\r\nfeature(value)\r\n";
    await act(async () => editor.change(draft));
    await act(async () => navigation.runQuery("definition", origin));
    assert.equal(navigation.confirmation.language, "python");
    assert.ok(!calls.some(({ command }) => command === "navigation_start"));
    await act(async () => navigation.confirm());
    const queryIndex = calls.findIndex(({ command }) => command === "navigation_query");
    assert.deepEqual(calls[queryIndex].args.position, origin);
    assert.deepEqual(calls[queryIndex].args.buffers, [
      { path: "main.py", text: draft.replaceAll("\r\n", "\n"), saved: false },
    ]);
    assert.ok(calls.findIndex(({ command }) => command === "file_save") > queryIndex);
    assert.equal(editor.document.dependency, true);
    assert.equal(editor.document.readonly, true);
    assert.deepEqual(editor.document.range, destination.range);

    await act(async () => navigation.travel(-1));
    assert.equal(editor.document.path, "main.py");
    assert.deepEqual(editor.document.range, { start: origin, end: origin });
    await act(async () => navigation.travel(1));
    assert.equal(editor.document.path, destination.path);
    await act(async () => editor.open("/repo", "main.py"));
    await act(async () => editor.open("/repo", destination.path, undefined, true));
    assert.equal(editor.document.readonly, true);
    assert.equal(calls.filter(({ command }) => command === "navigation_source").length, 1);
    assert.ok(!calls.some(({ command }) => command === "file_open_dropped"));

    await act(async () => editor.open("/repo", "main.py"));
    await act(async () => navigation.runQuery("references", origin));
    const usages = navigation.usages;
    assert.equal(usages.symbol, "feature");
    assert.equal(usages.locations.length, 2);
    assert.equal(navigation.results, undefined);
    await act(async () => navigation.chooseUsage(usages.locations[1]));
    assert.equal(editor.document.path, destination.path);
    assert.equal(navigation.usages, usages);
    await act(async () => navigation.chooseUsage(usages.locations[0]));
    assert.equal(editor.document.path, "main.py");
    assert.equal(navigation.usages, usages);
    await act(async () => navigation.travel(-1));
    assert.equal(editor.document.path, destination.path);
    await act(async () => navigation.closeUsages());
    assert.equal(navigation.usages, undefined);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    delete globalThis.isTauri;
  }
});
