import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import React, { act } from "react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

test("linked notes use the source notebook and honor save failures and destination changes", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const { useNotes } = await server.ssrLoadModule("/src/lib/useNotes.ts");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const parent = {
    id: "parent",
    format: "md",
    title: "Parent",
    content: "Completed",
    notebookId: "work",
    revision: "a".repeat(64),
  };
  const page = {
    id: "page",
    format: "md",
    title: "Details",
    content: "",
    notebookId: "work",
    revision: "b".repeat(64),
  };
  const calls = [];
  let notes;
  let failSave = false;
  let failCreate = false;
  let pageMissing = false;
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (command === "note_read") {
      if (args.id === parent.id) return parent;
      if (args.id === page.id && !pageMissing && !args.trashed) return page;
      throw new Error("Missing note");
    }
    if (command === "note_create") {
      if (failCreate) throw new Error("Disk full");
      return page;
    }
    if (command === "note_save") {
      if (failSave) throw "CONFLICT:笔记已在其他位置修改。";
      return { ...parent, content: args.content, revision: "c".repeat(64) };
    }
    throw new Error("Unexpected IPC " + command);
  });

  function Harness() {
    notes = useNotes();
    return null;
  }

  try {
    setUiLanguage("en");
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => notes.open(parent.id));
    const generation = notes.note.generation;
    assert.equal(notes.notebookScope, "all");
    await act(async () => notes.change("Draft"));
    failSave = true;
    await act(async () => assert.equal(await notes.createLinkedPage(generation, page.title), null));
    assert.equal(notes.note.content, "Draft");
    assert.equal(notes.conflict, true);
    assert.equal(
      calls.some(({ command }) => command === "note_create"),
      false,
    );
    await act(async () => assert.equal(await notes.openLinkedNote(page.id), false));
    assert.equal(notes.note.id, parent.id);
    assert.equal(calls.filter(({ command }) => command === "note_read").length, 1);

    failSave = false;
    failCreate = true;
    await act(async () => assert.equal(await notes.createLinkedPage(generation, page.title), null));
    assert.match(notes.actionError, /Disk full/);
    assert.equal(notes.note.id, parent.id);
    assert.equal(notes.note.saved, "Draft");

    failCreate = false;
    await act(async () =>
      assert.equal((await notes.createLinkedPage(generation, page.title)).id, page.id),
    );
    assert.deepEqual(calls.at(-1), {
      command: "note_create",
      args: { title: "Details", format: "md", content: "", notebookId: "work" },
    });
    assert.equal(notes.note.id, parent.id);
    await act(async () => notes.openNotebook("work"));
    await act(async () => notes.setQuery("Draft"));
    page.notebookId = "other";
    page.title = "Renamed details";
    await act(async () => assert.equal(await notes.openLinkedNote(page.id), true));
    assert.equal(notes.note.title, "Renamed details");
    assert.equal(notes.notebookScope, "other");
    assert.equal(notes.query, "");
    assert.equal(localStorage.getItem("uterm.desktop.notes.last.v1"), page.id);
    await act(async () => assert.equal(await notes.createLinkedPage(generation, "Stale"), null));
    assert.equal(calls.filter(({ command }) => command === "note_create").length, 2);
    await act(async () => notes.openLinkedNote(parent.id));
    pageMissing = true;
    await act(async () => assert.equal(await notes.openLinkedNote(page.id), false));
    assert.match(notes.actionError, /Could not open the linked note/);
    assert.equal(notes.note.id, parent.id);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
