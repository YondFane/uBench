import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createServer } from "vite";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

test("note file actions flush drafts and can retry a move after creating its destination", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const { useNotes } = await server.ssrLoadModule("/src/lib/useNotes.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const existing = { id: "other", title: "Existing" };
  const created = { id: "new-book", title: "New notebook" };
  const id = "note";
  let notes;
  let failSave = true;
  let failMove = true;
  let destination;
  const calls = [];
  mockIPC((command, args) => {
    calls.push({ command, args });
    switch (command) {
      case "note_read":
        return { id, format: "md", title: "Example", content: "Saved", revision: "a".repeat(64) };
      case "note_save":
        if (failSave) throw "CONFLICT:笔记已在其他位置修改。";
        return { revision: "b".repeat(64) };
      case "notebook_save":
        return created;
      case "note_update":
        if (failMove) throw new Error("Cannot move note");
        return;
      case "note_reveal":
        return;
      default:
        throw new Error("Unexpected IPC " + command);
    }
  });
  function Harness() {
    notes = useNotes();
    return null;
  }
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => notes.open(id));
    await act(async () => notes.change("Unsaved"));
    await act(async () => assert.equal(await notes.revealNote(id), false));
    await act(async () =>
      assert.equal(
        await notes.moveToNewNotebook(id, created.title, () => {
          assert.fail("Created a notebook despite the failed save");
        }),
        false,
      ),
    );
    assert.equal(notes.note.content, "Unsaved");
    assert.equal(notes.conflict, true);
    assert.deepEqual(
      calls.map(({ command }) => command),
      ["note_read", "note_save", "note_save"],
    );

    failSave = false;
    await act(async () => assert.equal(await notes.revealNote(id), true));
    assert.deepEqual(calls.slice(-2), [
      { command: "note_save", args: { id, content: "Unsaved", expected: "a".repeat(64) } },
      { command: "note_reveal", args: { id } },
    ]);
    await act(async () => assert.equal(await notes.revealNote("another-note"), true));
    assert.deepEqual(calls.at(-1), { command: "note_reveal", args: { id: "another-note" } });
    assert.equal(notes.note.id, id);

    await act(async () =>
      assert.equal(
        await notes.moveToNewNotebook(id, created.title, (bookId) => {
          destination = bookId;
        }),
        false,
      ),
    );
    assert.equal(destination, created.id);
    assert.equal(notes.note.notebookId, undefined);
    assert.match(notes.actionError, /Cannot move note/);
    failMove = false;
    for (const notebookId of [destination, existing.id, null]) {
      await act(async () =>
        assert.equal(await notes.update(id, { kind: "move", notebookId }), true),
      );
      assert.equal(notes.note.notebookId, notebookId ?? undefined);
    }
    assert.equal(calls.filter(({ command }) => command === "notebook_save").length, 1);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
