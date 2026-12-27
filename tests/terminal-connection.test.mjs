import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createTestServer } from "./vite-server.mjs";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

function packet(sequence, changes = {}) {
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      sequence,
      rows: 24,
      cols: 80,
      reset: false,
      exited: false,
      code: null,
      error: null,
      ...changes,
    }),
  );
  const frame = new Uint8Array(4 + bytes.length);
  new DataView(frame.buffer).setUint32(0, bytes.length, true);
  frame.set(bytes, 4);
  return frame.buffer;
}

test("terminal reattaches the same process once, ignores stale frames and closes by generation after disconnect", async (context) => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "MutationObserver",
    "Node",
    "Text",
    "localStorage",
  ])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.matchMedia = window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  window.HTMLCanvasElement.prototype.getContext = () => null;
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const server = await createTestServer({ ssr: { noExternal: [/^@xterm\//] } });
  context.after(async () => {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  });
  const { TerminalView } = await server.ssrLoadModule("/src/components/TerminalView.tsx");
  const { SettingsProvider } = await server.ssrLoadModule("/src/lib/SettingsContext.tsx");
  const opened = [],
    actions = [],
    closed = [];
  const detach = Promise.withResolvers();
  mockIPC((cmd, args) => {
    if (cmd === "start_session") {
      opened.push(args);
      return "gen-" + args.request.id;
    }
    if (cmd === "close_session_process") actions.push({ action: "close", ...args });
    if (cmd === "session_action") {
      actions.push(args);
      if (args.action === "detach" && args.id === opened[0].request.attachment)
        return detach.promise;
    }
  });
  function render(id, closeRequest = 0) {
    return act(async () =>
      root.render(
        React.createElement(
          SettingsProvider,
          {},
          React.createElement(TerminalView, {
            key: id,
            session: { id, name: "Shell", shell: "default" },
            directory: "/tmp",
            active: false,
            visible: false,
            closeRequest,
            focusRequest: "",
            onFocus() {},
            onPaneDragStart() {},
            onAgentState() {},
            onDetectedAgent() {},
            onClosed: (next) => closed.push(next),
          }),
        ),
      ),
    );
  }
  const click = async (title, twice = false) =>
    act(async () => {
      const button = document.querySelector('button[title="' + title + '"]');
      assert.ok(button, title);
      button.click();
      if (twice) button.click();
    });
  const deliver = (index, data) =>
    act(async () => {
      opened[index].events.onmessage(data);
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  await render("old");
  const lost = packet(0, { error: "lost" });
  await deliver(0, lost);
  await click("Reconnect", true);
  assert.equal(opened.length, 1);
  await act(async () => detach.resolve());
  assert.equal(opened.length, 2);
  assert.equal(opened[1].request.id, "old");
  assert.equal(opened[1].request.resume_generation, "gen-old");
  assert.notEqual(opened[0].request.attachment, opened[1].request.attachment);
  await deliver(0, packet(1, { exited: true, code: 0 }));
  await deliver(1, packet(2, { reset: true }));
  assert.deepEqual(
    actions.filter((a) => a.action === "ack").map((a) => a.sequence),
    [2],
  );
  await deliver(1, lost);
  await render("old", 1);
  assert.deepEqual(
    actions.filter((a) => a.action === "close").map((a) => a.target),
    [{ id: "old", generation: "gen-old" }],
  );
  assert.deepEqual(closed, [undefined]);
  await render("finished");
  await deliver(2, packet(3, { exited: true, code: 0 }));
  await click("Restart", true);
  assert.equal(closed.length, 2);
  assert.ok(closed[1] && closed[1] !== "finished");
  assert.equal(opened.length, 3);
  await render(closed[1]);
  assert.equal(opened[3].request.id, closed[1]);
  assert.equal(opened[3].request.resume_generation, undefined);
});
