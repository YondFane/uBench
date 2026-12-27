import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { createTestServer, waitForPanel } from "./vite-server.mjs";
const dom = new JSDOM('<div id="root"></div>', {
  url: "http://localhost",
  pretendToBeVisual: true,
});
for (const key of [
  "document",
  "navigator",
  "window",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "MouseEvent",
  "KeyboardEvent",
  "localStorage",
  "getComputedStyle",
  "DOMRect",
  "MutationObserver",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "innerWidth",
  "innerHeight",
  "Image",
])
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
};
Element.prototype.scrollIntoView = () => {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const server = await createTestServer({
  plugins: [
    {
      name: "fake-pty",
      enforce: "pre",
      load(id) {
        if (id.endsWith("/TerminalView.tsx")) return "export const TerminalView = () => null;";
      },
    },
  ],
});
const { createRoot } = await import("react-dom/client");

const { DeskContext } = await server.ssrLoadModule("/src/components/workbench/Bridge.tsx");
const { threadIO } = await server.ssrLoadModule("/src/lib/workbench/thread-transport.ts");
const { default: Workbench } = await server.ssrLoadModule(
  "/src/components/workbench/ThreadWorkbench.tsx",
);

after(async () => {
  await server.close();
  dom.window.close();
});
const defaults = { ...threadIO };
function fixture(t, total = 0) {
  const directory = "/project-" + crypto.randomUUID();
  const root = createRoot(document.querySelector("#root"));
  t.after(async () => {
    await act(async () => root.unmount());
    clearMocks();
    Object.assign(threadIO, defaults);
    localStorage.clear();
  });

  const host = {
    agents: [
      { id: "codex", name: "Codex" },
      { id: "claude", name: "Claude" },
    ],
    directory,
    workspaceId: "local",
    workspaceGroups: [{ id: "local", name: "Local" }],
    projects: [{ id: "1", name: "Test", directory }],
    projectId: "1",
    branch: "main",
    project: "Test",
    workspace: "Local",
  };
  const ctx = { host, store: { tell() {}, showError: assert.fail }, back() {}, agent: "codex" };
  const q = (s) => document.querySelector(s);
  const all = (s) => Array.from(document.querySelectorAll(s));
  const click = async (s) =>
    act(async () => {
      (typeof s === "string" ? q(s) : s).click();
    });
  const key = async (el, code, props = {}) =>
    act(async () => {
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: code,
          code,
          bubbles: true,
          cancelable: true,
          ...props,
        }),
      );
    });
  const input = async (el, text) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, text);
      el.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  const focus = async (el) =>
    act(async () => {
      el.focus();
    });
  const mount = async () =>
    act(async () => {
      root.render(h(DeskContext.Provider, { value: ctx }, h(Workbench)));
    });
  const panes = () => all(".tw-pane textarea");
  const state = () => ({
    focused: panes().indexOf(document.activeElement),
    selected: all(".tw-pane").findIndex((x) => x.hasAttribute("data-current")),
    drafts: panes().map((x) => x.value),
  });
  const editor = ".tw-box textarea";
  const tid = crypto.randomUUID();
  const turns = Array.from({ length: total }, (_, i) => ({
    id: crypto.randomUUID(),
    status: "complete",
    prompt: "q" + i,
    answer: i === 0 ? "old unique match" : "reply",
    additions: i === 1 ? ["steer-needle"] : [],
    events: [],
    files: [],
    references: [],
    log: "",
  }));
  const index = {
    id: tid,
    agent: "codex",
    directory,
    branch: "main",
    settings: { model: "", effort: "" },
    title: "demo",
    done: false,
    readOnly: false,
    at: Date.now(),
    queue: [],
    attachments: [],
    draft: "",
    unread: false,
    turns: turns.map((t) => ({ ...t, archived: true, answer: "", additions: undefined })),
  };

  const calls = [];
  threadIO.read = async () => ({
    data: total ? JSON.stringify({ version: 2, active: tid, threads: [index] }) : null,
    revision: "1",
  });
  threadIO.page = async (_, ids) => {
    calls.push(ids);
    return turns.filter((turn) => ids.includes(turn.id));
  };
  threadIO.save = async () => "2";
  threadIO.search = async (_, ids, needle) =>
    turns
      .filter(
        (turn) =>
          ids.includes(turn.id) &&
          [turn.prompt, turn.answer, ...turn.additions].some((x) => x.includes(needle)),
      )
      .map((turn) => turn.id);
  return {
    host,
    mount,
    editor,
    key,
    q,
    all,
    state,
    focus,
    panes,
    input,
    click,
    index,
    turns,
    calls,
    unmount: () => act(async () => root.render(null)),
  };
}
test("the header menu switches the file sidebar and terminal independently and keeps the draft", async (t) => {
  const { host, mount, q, all, click, key, input, editor } = fixture(t);
  const opened = [];
  host.open = (page) => opened.push(page);
  await mount();
  await input(q(editor), "unfinished");
  const trigger = q(".tw-panels > button");
  const choices = () => all(".tw-panels [role=menuitemcheckbox]");
  const checkMenu = async (files, terminal) => {
    await click(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.deepEqual(
      choices().map((el) => el.getAttribute("aria-checked")),
      [String(files), String(terminal)],
    );
    assert.equal(document.activeElement, choices()[0]);
  };
  await checkMenu(false, false);
  await key(document.activeElement, "ArrowDown");
  assert.equal(document.activeElement, choices()[1]);
  await key(document.activeElement, "Escape");
  assert.equal(document.activeElement, trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  await checkMenu(false, false);
  await click(choices()[0]);
  assert.ok(q(".tw-explorer"));
  assert.equal(q(".tw-dock"), null);
  await checkMenu(true, false);
  await click(choices()[1]);
  assert.ok(q(".tw-explorer"));
  assert.ok(q(".tw-pty"));
  await key(trigger, "KeyE", { ctrlKey: true });
  assert.equal(q(".tw-explorer"), null);
  await checkMenu(false, true);
  await click(choices()[1]);
  assert.equal(q(".tw-dock"), null);
  await checkMenu(false, false);
  await act(async () =>
    q(".tw-settings").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })),
  );
  assert.equal(choices().length, 0);
  await click(".tw-settings");
  assert.deepEqual(opened, ["settings"]);
  assert.equal(q(editor).value, "unfinished");
});

test("the files shortcut restores the tree only in the focused preview pane", async (t) => {
  const { host, mount, q, click, key, panes, focus } = fixture(t);
  host.mac = true;
  mockIPC(async (command) => {
    if (command === "files_list")
      return {
        entries: [{ name: "demo.txt", path: "demo.txt", directory: false }],
        partial: false,
      };
    if (command === "file_read") return { kind: "text", text: "preview" };
    if (command === "git_file_status") return null;
  });
  await mount();
  const toggle = () => key(document.activeElement, "KeyE", { metaKey: true });
  await toggle();
  const file = '[data-thread-path="demo.txt"]';
  await waitForPanel(act, () => q(file));
  await click(file);
  assert.ok(q(".tw-doc"));
  await key(document.activeElement, "KeyD", { metaKey: true });
  assert.ok(q(".tw-pane[data-current] .tw-explorer:not([hidden])"));
  await toggle();
  assert.ok(q(".tw-doc"), "toggling the other pane dismissed the first preview");
  await focus(panes()[0]);
  await click(".tw-panels > button");
  assert.equal(q(".tw-panels [role=menuitemcheckbox]").getAttribute("aria-checked"), "false");
  await toggle();
  assert.equal(q(".tw-doc"), null);
  assert.equal(q(".tw-panels [role=menu]"), null);
  assert.ok(q(".tw-pane[data-current] .tw-explorer:not([hidden])"));
});

for (const shiftKey of [false, true]) {
  test(`split focuses the new pane and Enter cannot submit the old draft (shift=${shiftKey})`, async (t) => {
    const { mount, key, panes, state, focus, input } = fixture(t);
    let sent = 0;
    threadIO.run = async () => {
      sent++;
      return new Promise(() => {});
    };
    await mount();
    const [left] = panes();
    await focus(left);
    await input(left, "private draft");
    await key(left, "KeyD", { ctrlKey: true, shiftKey });
    assert.deepEqual(state(), { focused: 1, selected: 1, drafts: ["private draft", ""] });
    await key(document.activeElement, "Enter");
    assert.equal(sent, 0);
    assert.equal(left.value, "private draft");
  });
}
test("a delayed steer acknowledgement never takes focus back from another pane", async (t) => {
  const { mount, q, editor, key, input, click, panes, state, focus } = fixture(t);
  let ack, report, finish;
  threadIO.run = async (_, cb) => {
    report = cb;
    return new Promise((r) => (finish = r));
  };
  threadIO.control = async () => new Promise((r) => (ack = r));
  await mount();
  await input(q(editor), "left task");
  await key(q(editor), "Enter");
  await waitForPanel(act, () => report);
  await act(async () => report({ signal: { kind: "live", model: "test", reused: false } }));
  await key(q(editor), "KeyD", { ctrlKey: true });
  const [left, right] = panes();
  await focus(left);
  await input(left, "steer");
  await click(".tw-steer");
  await waitForPanel(act, () => ack);
  await focus(right);
  await input(right, "right draft");
  await act(async () => ack());
  await act(async () =>
    finish({
      success: true,
      stdout: "done",
      stderr: "",
      code: 0,
      elapsedMs: 2,
      branch: "main",
      changes: { files: [], partial: false },
    }),
  );
  assert.deepEqual(state(), { focused: 1, selected: 1, drafts: ["", "right draft"] });
});
test("only verified menu actions are offered and late provider results cannot start a terminal", async (t) => {
  const { index, turns, mount, unmount, q, all, click, key } = fixture(t, 1);
  index.resume = turns[0].id;
  const native = crypto.randomUUID();
  let provide;
  mockIPC(async (cmd) => {
    if (cmd === "workbench_thread_provider_id") return new Promise((r) => (provide = r));
  });
  const open = async () =>
    act(async () => {
      q(".tw-chat-tab button").dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
    });
  const action = () =>
    all(".tw-chat-menu button").find((b) =>
      /在终端中打开副本|open a copy in terminal/i.test(b.textContent),
    );
  await mount();
  await open();
  assert.equal(action(), undefined);
  await act(async () => provide(null));
  assert.equal(action(), undefined);
  await click(all(".tw-chat-menu button").find((b) => /复制 ID|copy id/i.test(b.textContent)));
  assert.doesNotMatch(q(".tw-submenu").textContent, /Codex/);
  await key(q(".tw-chat-menu"), "Escape");
  await key(q(".tw-chat-menu"), "Escape");
  await open();
  await unmount();
  await act(async () => provide(native));
  await mount();
  assert.equal(q(".tw-pty"), null);
  assert.ok(!Object.keys(localStorage).some((k) => k.includes(".shell.")));
  await open();
  await act(async () => provide(native));
  assert.ok(action());
  await click(action());
  assert.ok(q(".tw-pty"));
});
test("searching a distant addition renders one page and restores the recent window", async (t) => {
  const { mount, editor, key, q, all, input, calls, turns, click } = fixture(t, 145);
  await mount();
  const ids = () => all(".tw-turn").map((el) => el.dataset.turn);
  const recent = turns.slice(-12).map((m) => m.id);
  assert.deepEqual(ids(), recent);
  await key(q(editor), "KeyF", { ctrlKey: true });
  await input(q(".tw-find input"), "steer-needle");
  await waitForPanel(act, () => q(".tw-turn[data-match]"));
  assert.equal(q(".tw-turn[data-match]").dataset.turn, turns[1].id);
  assert.deepEqual(calls, [recent, turns.slice(0, 12).map((m) => m.id)]);
  assert.equal(ids().length, 12);
  await key(q(".tw-find input"), "Escape");
  assert.deepEqual(ids(), recent);
  await key(q(editor), "KeyF", { ctrlKey: true });
  await input(q(".tw-find input"), "old unique match");
  await waitForPanel(act, () => q(".tw-turn[data-match]")?.dataset.turn === turns[0].id);
  await click(".tw-jump");
  assert.equal(q(".tw-find"), null);
  assert.deepEqual(ids(), recent);
});

test("a delayed page cannot replace a newer match or lose the handed-off author", async (t) => {
  const { mount, editor, key, q, input, index, turns } = fixture(t, 145);
  index.turns[40].author = "claude";
  turns[40].additions = ["second-needle"];
  await mount();
  const read = threadIO.page;
  let release;
  threadIO.page = async (directory, ids) => {
    if (ids[0] === turns[0].id)
      await new Promise((resolve) => {
        release = resolve;
      });
    return read(directory, ids);
  };
  await key(q(editor), "KeyF", { ctrlKey: true });
  await input(q(".tw-find input"), "old unique match");
  await waitForPanel(act, () => release);
  await input(q(".tw-find input"), "second-needle");
  const match = () => q(".tw-turn[data-match]");
  await waitForPanel(act, () => match()?.dataset.turn === turns[40].id);
  await act(async () => release());
  assert.equal(match().dataset.turn, turns[40].id);
  assert.match(match().textContent, /Claude/);
});
