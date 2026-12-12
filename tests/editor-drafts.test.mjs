import test from "node:test";
import assert from "node:assert/strict";
import { ChangeSet, Text } from "@codemirror/state";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { createTestServer } from "./vite-server.mjs";
import { DraftBuffer, recoverText } from "../src/lib/editor-drafts.ts";

function edit(before, insert, prefix = "") {
  const changes = ChangeSet.of({ from: before.length, insert }, before.length);
  return { before, doc: changes.apply(before), changes, separator: "\r\n", prefix };
}

test("a burst of edits recovers before rendering, keeps BOM and CRLF, and rejects unrelated revisions", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const storage = new Map();
  globalThis.localStorage = {
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
    getItem: (key) => storage.get(key) ?? null,
  };
  try {
    const key = "test";
    const buffer = new DraftBuffer();
    let doc = Text.of(Array(12000).fill("a".repeat(80)));
    const initial = doc.sliceString(0, doc.length, "\r\n");
    let published = 0;
    let checkpoints = 0;
    for (const text of ["1", "中文", "\n", "🙂", "2"]) {
      const update = edit(doc, text, "\uFEFF");
      doc = update.doc;
      buffer.push(update, (content, checkpoint) => {
        published++;
        if (checkpoint) {
          buffer.checkpoint(key, { content }, update.doc);
          checkpoints++;
        }
      });
    }
    assert.equal(published, 1);
    const base = JSON.parse(storage.get(key));
    assert.ok(storage.get(key + ".changes").length < 256);
    assert.equal(recoverText(key, base.content, base.anchor), "\uFEFF" + initial + "1中文\r\n🙂2");
    assert.equal(recoverText(key, "old", undefined), "old");
    assert.equal(recoverText(key, "other", "different"), "other");
    t.mock.timers.tick(150);
    assert.equal(published, 2);
    assert.equal(checkpoints, 1);
    buffer.checkpoint(key, null);
    assert.equal(storage.size, 0);
  } finally {
    delete globalThis.localStorage;
  }
});

test("a refused delta falls back to a full checkpoint without dropping an edit", () => {
  const storage = new Map();
  globalThis.localStorage = {
    setItem(key, value) {
      if (key.endsWith(".changes")) throw Error("Storage quota");
      storage.set(key, value);
    },
    removeItem: (key) => storage.delete(key),
    getItem: (key) => storage.get(key) ?? null,
  };
  try {
    const buffer = new DraftBuffer();
    let doc = Text.of(["x".repeat(300000)]);
    for (const change of ["a", "b"]) {
      const update = edit(doc, change);
      doc = update.doc;
      buffer.push(update, (text, checkpoint) => {
        assert.ok(checkpoint);
        buffer.checkpoint("draft", { text }, doc);
      });
    }
    assert.equal(JSON.parse(storage.get("draft")).text, doc.toString());
    assert.equal(storage.size, 1);
  } finally {
    delete globalThis.localStorage;
  }
});

test("manual save, overlapping saves, tab switches and note switches flush the latest incremental edit", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { useFileDocument } = await server.ssrLoadModule("/src/lib/useFileDocument.ts");
  const { useNotes } = await server.ssrLoadModule("/src/lib/useNotes.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const saved = [];
  const original = "x".repeat(300000);
  const first = Promise.withResolvers();
  let files, notes;
  mockIPC((cmd, args) => {
    if (cmd === "editor_guard") return;
    if (cmd === "file_read")
      return {
        kind: "text",
        text: original,
        version: "a".repeat(64),
        bom: true,
        line_ending: "\r\n",
        readonly: false,
      };
    if (cmd === "file_save") {
      saved.push(args.text);
      return saved.length === 1 ? first.promise : "b".repeat(64);
    }
    if (cmd === "note_read")
      return { id: args.id, content: "\uFEFF" + original, revision: "c".repeat(64) };
    if (cmd === "note_save") {
      saved.push(args.content);
      return { revision: "d".repeat(64) };
    }
    throw Error(cmd);
  });
  function Probe() {
    files = useFileDocument();
    notes = useNotes();
    return null;
  }
  try {
    await act(async () => root.render(React.createElement(Probe)));
    await act(async () => files.open("/fixture", "a.txt"));
    let doc = Text.of([original]);
    function type(target, insert, prefix = "") {
      const change = edit(doc, insert, prefix);
      doc = change.doc;
      target.editLarge(change);
    }
    let saving;
    await act(async () => {
      type(files, "a");
      type(files, "b");
      saving = files.save();
    });
    assert.equal(saved[0], "\uFEFF" + original + "ab");
    await act(async () => {
      type(files, "c");
      first.resolve("e".repeat(64));
      await saving;
    });
    assert.equal(files.document.saved, original + "ab");
    assert.equal(files.document.text, original + "abc");
    await act(async () => {
      type(files, "d");
      type(files, "\n");
      await files.open("/fixture", "b.txt");
    });
    assert.equal(saved[1], "\uFEFF" + original + "abcd\r\n");
    assert.equal(localStorage.length, 0);
    await act(async () => notes.open("a"));
    doc = Text.of([original]);
    await act(async () => {
      type(notes, "1", "\uFEFF");
      type(notes, "\n2", "\uFEFF");
      await notes.open("b");
    });
    assert.equal(saved[2], "\uFEFF" + original + "1\r\n2");
    assert.equal(notes.note.id, "b");
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});

test("notes recover edits across the disk limit, preserve unreadable drafts and retain save conflicts", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { useNotes } = await server.ssrLoadModule("/src/lib/useNotes.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const limit = 2 * 1024 * 1024;
  const original = "x".repeat(limit - 1);
  const revision = "a".repeat(64);
  const conflict = Promise.withResolvers();
  let writes = 0;
  let notes;
  mockIPC((cmd, args) => {
    if (cmd === "note_read") return { id: args.id, content: original, revision };
    if (cmd === "note_save") {
      writes++;
      if (Buffer.byteLength(args.content) > limit) throw Error("too large");
      return conflict.promise;
    }
    throw Error(cmd);
  });
  function Probe() {
    notes = useNotes();
    return null;
  }
  const mount = async (id) => {
    await act(async () => root.render(null));
    await act(async () => root.render(React.createElement(Probe)));
    await act(async () => notes.open(id));
  };
  function append(before, text) {
    const change = edit(before, text);
    notes.editLarge(change);
    return change.doc;
  }
  try {
    await mount("limit");
    let doc = Text.of([original]);
    await act(async () => {
      doc = append(append(doc, "A"), "B");
    });
    await act(async () => notes.save());
    assert.equal(notes.saveError, "too large");
    assert.equal(notes.draftError, "");
    await mount("limit");
    assert.equal(notes.recovered, true);
    assert.equal(notes.note.content, original + "AB");
    await act(async () => {
      append(doc, "中");
    });
    await mount("limit");
    assert.equal(notes.note.content, original + "AB中");

    localStorage.clear();
    const key = "uterm.desktop.notes.draft.v1.invalid";
    const raw = JSON.stringify({ revision, content: "backup", anchor: "valid" });
    localStorage.setItem(key, raw);
    localStorage.setItem(key + ".changes", "{broken");
    await mount("invalid");
    assert.ok(notes.draftError);
    const storage = t.mock.method(window.Storage.prototype, "setItem", () => {
      throw new Error("storage full");
    });
    await act(async () => notes.change("new"));
    assert.equal(notes.draftError, "storage full");
    assert.equal(localStorage.getItem(key), raw);
    assert.equal(localStorage.getItem(key + ".changes"), "{broken");
    storage.mock.restore();
    await act(async () => notes.change("new text"));
    assert.equal(notes.draftError, "");
    const backup = Object.keys(localStorage).find((k) => k.startsWith(key + ".invalid."));
    assert.deepEqual(JSON.parse(localStorage.getItem(backup)), { raw, changes: "{broken" });
    assert.equal(JSON.parse(localStorage.getItem(key)).content, "new text");

    localStorage.clear();
    await mount("conflict");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    doc = Text.of([original]);
    await act(async () => {
      doc = append(doc, "a");
    });
    let save;
    await act(async () => {
      save = notes.save();
    });
    await act(async () => {
      append(doc, "b");
      conflict.reject("CONFLICT:changed");
      assert.equal(await save, false);
    });
    for (const ms of [150, 1000]) {
      await act(async () => t.mock.timers.tick(ms));
      assert.equal(notes.saveError, "changed");
      assert.equal(notes.conflict, true);
      assert.equal(notes.note.content, original + "ab");
      assert.equal(writes, 2);
    }
    await act(async () => notes.reloadNote());
    assert.equal(notes.conflict, false);
    assert.equal(notes.saveError, "");
    assert.equal(notes.note.content, original);
  } finally {
    t.mock.timers.reset();
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
