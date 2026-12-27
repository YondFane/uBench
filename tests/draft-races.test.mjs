import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

async function harness(name, ipc, run) {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["document", "window", "navigator", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    const hook = (await server.ssrLoadModule("/src/lib/" + name + ".ts"))[name];
    let value;
    mockIPC(ipc);
    function Harness() {
      value = hook();
      return null;
    }
    await act(async () => root.render(React.createElement(Harness)));
    await run(() => value);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
}
test("undo during a pending note save is persisted before leaving the notebook", async () => {
  let stored = {
    id: "a",
    format: "md",
    title: "Note",
    content: "original",
    notebookId: "work",
    revision: "a".repeat(64),
  };
  const gate = Promise.withResolvers();
  const saves = [];
  await harness(
    "useNotes",
    async (command, args) => {
      if (command === "note_read") return stored;
      if (command === "note_save") {
        saves.push(args.content);
        if (saves.length === 1) await gate.promise;
        assert.equal(args.expected, stored.revision);
        stored = { ...stored, content: args.content, revision: String(saves.length).repeat(64) };
        return stored;
      }
      throw Error(command);
    },
    async (get) => {
      await act(async () => get().open("a"));
      await act(async () => get().change("new"));
      let saving, leaving;
      await act(async () => {
        saving = get().save();
      });
      assert.deepEqual(saves, ["new"]);
      await act(async () => get().change("original"));
      await act(async () => {
        leaving = get().openNotebook("unfiled");
      });
      await act(async () => {
        gate.resolve();
        await Promise.all([saving, leaving]);
      });
      assert.deepEqual(saves, ["new", "original"]);
      await act(async () => get().open("a"));
      assert.equal(get().note.content, "original");
    },
  );
});
test("a same-name create after an external move preserves the existing config draft", async () => {
  const key = { area: "claudeRule", name: "test.md" };
  const resource = { key };
  let mutations = 0;
  await harness(
    "useAgentConfig",
    async (command) => {
      if (command === "agent_config_read")
        return { selectedFile: key.name, content: "A", files: [], fingerprint: "1" };
      if (command === "agent_config_list") return { resources: [], locations: [] };
      if (command === "agent_config_mutate") mutations++;
      throw Error(command);
    },
    async (get) => {
      await act(async () => get().open(resource));
      await act(async () => get().edit("B"));
      await act(async () => get().refresh());
      await act(async () => assert.equal(await get().create(key, ""), false));
      assert.equal(mutations, 0);
      await act(async () => assert.equal(await get().openExisting(key), true));
      assert.equal(get().dirtyCount, 1);
      assert.equal(get().draft.edits.get(key.name).text, "B");
    },
  );
});
