import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("creating files preserves open tabs and keeps the editor save guard on tab switches", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage", "Node"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const { FilePanel } = await server.ssrLoadModule("/src/components/FilePanel.tsx");
  const { useFileDocument } = await server.ssrLoadModule("/src/lib/useFileDocument.ts");
  const { remoteDirectory } = await server.ssrLoadModule("/src/lib/file-target.ts");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  setUiLanguage("en");
  const remote = remoteDirectory({
    connection: {
      connection_id: "fixture",
      workspace_id: "local",
      name: "Fixture",
      host: "fixture",
      os: "posix",
      root: "/srv",
    },
    path: "/srv",
    identity: "a".repeat(64),
  });
  let editor, conflict;
  const mutations = [];
  mockIPC((command, args) => {
    if (["files_list", "ssh_files_list"].includes(command)) return { entries: [] };
    if (["file_read", "ssh_file_read"].includes(command))
      return {
        kind: "text",
        text: "",
        version: "a".repeat(64),
        line_ending: "\n",
        bom: false,
        readonly: false,
      };
    if (["file_mutate", "ssh_file_mutate"].includes(command)) {
      mutations.push({ command, ...args });
      if (args.name === "first.txt") throw new Error("File already exists");
    }
    if (["file_save", "ssh_file_save"].includes(command)) {
      if (conflict) throw new Error("CONFLICT:external change");
      return "b".repeat(64);
    }
    return null;
  });
  function Harness({ directory }) {
    editor = useFileDocument();
    return React.createElement(FilePanel, {
      directory,
      mode: "tree",
      request: 0,
      setMode() {},
      open: (path) => void editor.open(directory, path),
      beforeMutation: (action) => void editor.closeDirectory(directory, action),
    });
  }
  async function openCreation(action) {
    const label = action === "directory" ? "New directory" : "New file";
    await act(async () => document.querySelector(`button[aria-label="${label}"]`).click());
    if (action === "directory") return document.querySelector(".file-inline-edit");
    const dialog = document.querySelector(".file-create-dialog");
    assert.equal(dialog.open, true);
    assert.equal(dialog.parentElement, document.body);
    assert.equal(document.querySelector(".file-panel .file-inline-edit"), null);
    assert.equal(document.activeElement, dialog.querySelector('input[aria-label="File name"]'));
    return dialog.querySelector("form");
  }
  async function submitCreation(form, name) {
    await act(async () => {
      const input = form.querySelector("input");
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        input,
        name,
      );
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await act(async () => form.querySelector('button:not([type="button"])').click());
  }
  try {
    for (const directory of ["/fixture", remote]) {
      conflict = false;
      await act(async () =>
        root.render(React.createElement(Harness, { key: directory, directory })),
      );
      await act(async () => editor.open(directory, "first.txt"));
      await act(async () => editor.open(directory, "second.txt"));
      const original = editor.documents.map((file) => file.id);
      await act(async () => editor.change("keep this draft"));

      await submitCreation(await openCreation("directory"), "folder");
      assert.equal(editor.document.path, "second.txt");
      assert.deepEqual(
        editor.documents.map((file) => file.id),
        original,
      );

      const countBeforeCancel = mutations.length;
      const canceled = (await openCreation("file")).closest("dialog");
      await act(async () =>
        canceled.dispatchEvent(new dom.window.Event("cancel", { cancelable: true })),
      );
      assert.equal(document.querySelector(".file-create-dialog"), null);
      assert.equal(mutations.length, countBeforeCancel);

      const createFile = await openCreation("file");
      await submitCreation(createFile, "first.txt");
      assert.equal(createFile.closest("dialog").open, true);
      assert.equal(createFile.querySelector("input").value, "first.txt");
      assert.match(createFile.querySelector('[role="alert"]').textContent, /File already exists/);
      assert.equal(editor.document.path, "second.txt");

      await submitCreation(createFile, "new file.txt");
      assert.equal(document.querySelector(".file-create-dialog"), null);
      assert.equal(
        mutations.at(-1).command,
        directory === remote ? "ssh_file_mutate" : "file_mutate",
      );
      assert.equal(mutations.at(-1).name, "new file.txt");
      assert.equal(editor.document.path, "new file.txt");
      assert.deepEqual(
        editor.documents.slice(0, 2).map((file) => file.id),
        original,
      );
      assert.equal(editor.documents[1].saved, "keep this draft");

      await act(async () => editor.change("conflicting draft"));
      conflict = true;
      await submitCreation(await openCreation("file"), "after conflict.txt");
      assert.equal(document.querySelector(".file-create-dialog"), null);
      assert.equal(editor.pending, true);
      assert.equal(editor.document.path, "new file.txt");
      assert.equal(editor.document.text, "conflicting draft");
      assert.equal(editor.documents.length, 3);
      await act(async () => editor.cancel());
    }
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
