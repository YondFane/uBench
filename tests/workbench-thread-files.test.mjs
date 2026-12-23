import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import React, { act, createElement as h } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { createTestServer } from "./vite-server.mjs";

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
    await click("#link0");
    await click("#link1");
    await act(async () => late({ kind: "text", text: "# Late" }));
    assert.equal(query(".tw-doc h1").textContent, "Document");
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
    await click(".tw-doc-body a");
    assert.equal(calls.at(-1)[1].path, "src/index.ts");
    assert.equal(
      query(".tw-doc-tools > button:last-child").title,
      query(".tw-doc-edit + button + button").title,
    );
    await click(".tw-doc-edit");
    assert.deepEqual(edits, [["src/index.ts", 2, directory]]);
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
