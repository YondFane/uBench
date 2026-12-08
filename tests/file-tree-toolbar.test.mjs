import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import React, { act } from "react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

test("file tree toolbar reveals the active file and controls one or all folders", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const { FilePanel } = await server.ssrLoadModule("/src/components/FilePanel.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  setUiLanguage("en");
  const root = createRoot(document.getElementById("root"));
  const row = (path) => document.querySelector(`.file-row[data-path="${path}"]`);
  const button = (label) => document.querySelector(`.file-options button[aria-label="${label}"]`);
  const entry = (path, directory = false) => ({
    path,
    name: path.split("/").at(-1),
    directory,
    symlink: false,
  });
  const listing = (...entries) => ({ entries, partial: false, skipped: 0 });
  const calls = [];
  let finishSlowRead;
  mockIPC((command, { directory, path }) => {
    if (command === "git_file_status") return null;
    assert.equal(command, "files_list");
    calls.push([directory, path]);
    if (directory === "/other") return listing(entry("other.txt"));
    if (path === "") return listing(entry("app", true), entry("docs", true), entry("slow", true));
    if (path === "app") return listing(entry("app/config", true));
    if (path === "app/config") return listing(entry("app/config/settings.txt"));
    if (path === "slow")
      return new Promise((resolve) => {
        finishSlowRead = resolve;
      });
    return listing();
  });
  const opened = [];
  const render = (activeFilePath, directory = "/project", mode = "tree") =>
    act(async () => {
      root.render(
        React.createElement(FilePanel, {
          directory,
          activeFilePath,
          mode,
          request: 0,
          resizeHandle: null,
          headerActions: null,
          setMode() {},
          open: (path) => opened.push(path),
          beforeMutation() {},
        }),
      );
    });
  const click = (element) => act(async () => element.click());
  const locate = () => button("Locate Active File");
  const expand = () => button("Expand Selected");
  const collapse = () => button("Collapse all");
  try {
    await render("app/config/settings.txt");
    assert.deepEqual(
      [...document.querySelectorAll(".file-options button")].map((item) => item.ariaLabel),
      [
        "New file",
        "New directory",
        "Refresh files",
        "Locate Active File",
        "Expand Selected",
        "Collapse all",
      ],
    );
    assert.equal(expand().disabled, true);
    await act(async () => row("app").focus());
    await click(expand());
    assert.equal(row("app").getAttribute("aria-expanded"), "true");
    assert.equal(row("app/config").getAttribute("aria-expanded"), "false");
    assert.deepEqual(calls, [
      ["/project", ""],
      ["/project", "app"],
    ]);
    await click(row("docs"));
    await click(locate());
    assert.equal(row("docs").getAttribute("aria-expanded"), "true");
    assert.equal(row("app/config/settings.txt").dataset.selected, "true");
    assert.equal(document.activeElement, row("app/config/settings.txt"));
    assert.deepEqual(opened, []);
    await click(collapse());
    assert.equal(row("app/config"), null);
    assert.equal(row("docs").getAttribute("aria-expanded"), "false");
    await click(row("app"));
    assert.equal(row("app/config").getAttribute("aria-expanded"), "false");

    await render("app/config/missing.txt");
    await click(locate());
    assert.match(document.querySelector('[role="status"]').textContent, /missing\.txt/);

    await render("slow/pending.txt");
    await click(locate());
    assert.equal(typeof finishSlowRead, "function");
    await click(collapse());
    await act(async () => finishSlowRead(listing(entry("slow/pending.txt"))));
    assert.equal(row("slow").getAttribute("aria-expanded"), "false");
    assert.equal(row("slow/pending.txt"), null);

    await click(locate());
    await render(undefined, "/other");
    await act(async () => finishSlowRead(listing(entry("slow/pending.txt"))));
    assert.ok(row("other.txt"));
    assert.equal(locate().disabled, true);
    assert.equal(row("slow/pending.txt"), null);
    assert.equal(document.querySelector('[role="status"]'), null);

    await render(undefined, "/other", "quick");
    assert.equal(locate(), null);
    assert.equal(expand(), null);
    assert.equal(collapse(), null);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
