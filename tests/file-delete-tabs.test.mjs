import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("file operations retain tabs, save-conflict protection and recover draft autosave", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage", "Node"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createTestServer();
  const { FilePanel } = await server.ssrLoadModule("/src/components/FilePanel.tsx");
  const { RemoteFiles } = await server.ssrLoadModule("/src/components/RemoteFiles.tsx");
  const { useFileDocument } = await server.ssrLoadModule("/src/lib/useFileDocument.ts");
  const { draftKey } = await server.ssrLoadModule("/src/lib/file-document.ts");
  const { remoteDirectory } = await server.ssrLoadModule("/src/lib/file-target.ts");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const connection = {
    connection_id: "delete-tabs",
    workspace_id: "local",
    name: "Fixture",
    host: "fixture",
    os: "posix",
    root: "/srv",
  };
  const descriptor = { connection, path: "/srv", identity: "a".repeat(64) };
  const remote = remoteDirectory(descriptor);
  let editor,
    conflict = false,
    deferredSave,
    fail = false;
  const deleted = new Set(),
    mutations = [],
    saves = [];
  mockIPC((command, args) => {
    if (command === "git_file_status") return null;
    if (["files_list", "ssh_files_list"].includes(command))
      return {
        entries: ["target.txt", "keep.txt", "other.txt"]
          .filter((path) => !deleted.has(path))
          .map((path) => ({ path, name: path, directory: false, symlink: false })),
        partial: false,
        skipped: 0,
      };
    if (["file_read", "ssh_file_read"].includes(command))
      return {
        kind: "text",
        text: `content:${args.path}`,
        version: "a".repeat(64),
        line_ending: "\n",
        bom: false,
        readonly: false,
      };
    if (["file_save", "ssh_file_save"].includes(command)) {
      saves.push(command);
      if (conflict) throw new Error("CONFLICT:external change");
      if (deferredSave) return deferredSave.promise;
      return "b".repeat(64);
    }
    if (["file_mutate", "ssh_file_mutate"].includes(command)) {
      mutations.push(command);
      if (fail) throw new Error("Permission denied");
      deleted.add(args.path);
      return null;
    }
    if (command === "editor_guard" || command.startsWith("plugin:event|")) return null;
    throw new Error(`Unexpected command: ${command}`);
  });
  function Harness({ directory }) {
    editor = useFileDocument();
    const guard = (action) => void editor.guardMutation(action);
    return directory === remote
      ? React.createElement(RemoteFiles, {
          connection,
          directory,
          status: "connected",
          onRoot() {},
          open: (directory, path) => void editor.open(directory, path),
          beforeMutation: (directory, action) => void editor.closeDirectory(directory, action),
          beforeDelete: guard,
          resizeHandle: null,
          headerActions: null,
          newTerminal() {},
        })
      : React.createElement(FilePanel, {
          directory,
          mode: "tree",
          request: 0,
          setMode() {},
          open: (path) => void editor.open(directory, path),
          beforeMutation: (action) => void editor.closeDirectory(directory, action),
          beforeDelete: guard,
          resizeHandle: null,
          headerActions: null,
        });
  }
  async function remove(path) {
    await act(async () =>
      document
        .querySelector(`.file-row[title="${path}"]`)
        .dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
    );
    await act(async () =>
      [...document.querySelectorAll('[role="menuitem"]')]
        .find((button) => button.textContent === "Delete")
        .click(),
    );
    await act(async () =>
      document
        .querySelector(".file-management")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
    );
  }
  try {
    setUiLanguage("en");
    for (const directory of ["/fixture", remote]) {
      deleted.clear();
      mutations.length = 0;
      saves.length = 0;
      conflict = false;
      fail = false;
      await act(async () =>
        root.render(React.createElement(Harness, { key: directory, directory })),
      );
      await act(async () => editor.open(directory, "keep.txt"));
      await act(async () => editor.open(directory, "other.txt"));
      const ids = editor.documents.map((file) => file.id),
        active = editor.document.id;
      await act(async () => editor.change("saved before delete"));
      await remove("target.txt");
      assert.deepEqual(
        editor.documents.map((file) => file.id),
        ids,
      );
      assert.equal(editor.document.id, active);
      assert.equal(editor.document.text, "saved before delete");
      assert.equal(editor.document.saved, "saved before delete");
      assert.equal(saves.length, 1);
      assert.equal(mutations[0], directory === remote ? "ssh_file_mutate" : "file_mutate");
      fail = true;
      await remove("keep.txt");
      assert.match(document.querySelector('[role="alert"]').textContent, /Permission denied/);
      assert.deepEqual(
        editor.documents.map((file) => file.id),
        ids,
      );
      assert.equal(editor.document.id, active);
      await act(async () =>
        document.querySelector('.file-management footer button[type="button"]').click(),
      );
      fail = false;
      conflict = true;
      await act(async () => editor.change("conflicting draft"));
      const count = mutations.length;
      await remove("keep.txt");
      assert.equal(editor.pending, true);
      assert.equal(mutations.length, count);
      assert.equal(editor.document.text, "conflicting draft");
      assert.deepEqual(
        editor.documents.map((file) => file.id),
        ids,
      );
      await act(async () => editor.cancel());
      assert.equal(mutations.length, count);
      await remove("keep.txt");
      await act(async () => editor.discard());
      assert.equal(mutations.length, count + 1);
      assert.deepEqual(
        editor.documents.map((file) => file.id),
        ids,
      );
      assert.equal(editor.document.id, active);
      assert.equal(editor.document.text, editor.document.saved);
      assert.equal(localStorage.getItem(draftKey), null);
      assert.equal(editor.pending, false);
      assert.equal(editor.conflict, false);
      assert.equal(editor.error, "");
      conflict = false;
      await remove("other.txt");
      assert.equal(editor.document.id, active);
      assert.equal(editor.document.text, "saved before delete");
      assert.deepEqual(
        editor.documents.map((file) => file.id),
        ids,
      );
    }
    await t.test(
      "a successful draft write resumes autosave and older saves retain new draft errors",
      async () => {
        const storage = dom.window.Storage.prototype;
        const originalSet = storage.setItem;
        let failDraft = false;
        storage.setItem = function (key, value) {
          if (failDraft && key === draftKey) throw new Error("Draft storage is full");
          return originalSet.call(this, key, value);
        };
        t.mock.timers.enable({ apis: ["setTimeout"] });
        try {
          await act(async () => editor.open("/fixture", "keep.txt"));
          failDraft = true;
          await act(async () => editor.change("failed recovery write"));
          assert.match(editor.error, /Draft storage is full/);
          const before = saves.length;
          await act(async () => t.mock.timers.tick(750));
          assert.equal(saves.length, before);

          failDraft = false;
          await act(async () => editor.change("recovered draft write"));
          assert.equal(editor.error, "");
          assert.equal(JSON.parse(localStorage.getItem(draftKey)).text, "recovered draft write");
          await act(async () => t.mock.timers.tick(750));
          assert.equal(saves.length, before + 1);
          assert.equal(editor.document.saved, "recovered draft write");

          deferredSave = Promise.withResolvers();
          await act(async () => editor.change("older save"));
          await act(async () => t.mock.timers.tick(750));
          assert.equal(editor.saving, true);
          failDraft = true;
          await act(async () => editor.change("new unsaved text"));
          await act(async () => deferredSave.resolve("c".repeat(64)));
          assert.equal(editor.document.saved, "older save");
          assert.equal(editor.document.text, "new unsaved text");
          assert.match(editor.error, /Draft storage is full/);
        } finally {
          deferredSave = undefined;
          t.mock.timers.reset();
          storage.setItem = originalSet;
        }
      },
    );
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
