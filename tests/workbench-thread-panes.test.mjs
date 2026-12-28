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
    aiChatFontSize: 14,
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
test("one click toggles the file sidebar without a menu or changing the shell or draft", async (t) => {
  const { host, mount, q, all, click, key, input, editor } = fixture(t);
  const opened = [];
  host.open = (page) => opened.push(page);
  await mount();
  await input(q(editor), "unfinished");
  const trigger = q("header > button.tw-panels");
  const sidebar = (visible) => {
    assert.equal(trigger.getAttribute("aria-expanded"), String(visible));
    assert.equal(!!q(".tw-explorer:not([hidden])"), visible);
    assert.equal(trigger.hasAttribute("aria-haspopup"), false);
    assert.equal(q("header [role=menu]"), null);
  };
  sidebar(false);
  await click(trigger);
  sidebar(true);
  assert.equal(q(".tw-dock"), null);
  await click(".tw-explorer [role=tab]:last-child");
  await click(trigger);
  sidebar(false);
  await click(trigger);
  sidebar(true);
  assert.equal(all(".tw-explorer [role=tab]")[1].getAttribute("aria-selected"), "true");
  await click(".tw-rail-icons > button[title='终端']");
  const shell = q(".tw-pty");
  assert.ok(shell);
  await click(trigger);
  sidebar(false);
  assert.equal(q(".tw-pty"), shell);
  await key(trigger, "KeyE", { ctrlKey: true });
  sidebar(true);
  await click(".tw-rail-icons > button[title='终端']");
  assert.equal(q(".tw-dock"), null);
  await click(".tw-settings");
  assert.deepEqual(opened, ["settings"]);
  assert.equal(q(editor).value, "unfinished");
});

test("opening the terminal from an overlay reveals the existing shell", async (t) => {
  const { mount, q, click } = fixture(t);
  await mount();
  for (let i = 0; i < 2; i++) {
    await click(".tw-panels");
    q(".tw-explorer").style.position = "absolute";
    await click(".tw-rail-icons > button[title='终端']");
    assert.equal(q(".tw-explorer"), null);
    assert.equal(q(".tw-panels").getAttribute("aria-expanded"), "false");
    assert.ok(q(".tw-pty"));
  }
});

test("file tabs stay with their chat and failed transfers preserve the document", async (t) => {
  const { mount, q, click, all } = fixture(t);
  let transfer;
  mockIPC(async (command, args) => {
    if (command === "files_list")
      return {
        entries: [{ name: "notes.md", path: "notes.md", directory: false }],
        partial: false,
      };
    if (command === "file_read") return { kind: "text", text: "# Notes" };
    if (command === "file_window_move") {
      transfer = args;
      throw Error("Move failed");
    }
    if (command === "git_file_status") return null;
  });
  await mount();
  await click(".tw-panels");
  const file = '[data-thread-path="notes.md"]';
  await waitForPanel(act, () => q(file));
  await click(file);
  await click(".tw-doc-modes button:last-child");
  q(".tw-doc-body").scrollTop = 119;
  await click(".tw-detach");
  assert.equal(transfer.destination, "new");
  assert.equal(transfer.transfer.page.scrollTop, 119);
  assert.equal(transfer.transfer.page.source, true);
  assert.ok(q(".tw-doc .tw-source"));
  assert.match(q(".tw-warning").textContent, /Move failed/);
  await click(".tw-warning button");
  await click(".tw-tab-strip .tw-add-tab");
  assert.equal(all(".tw-file-tab").length, 0);
  await click(".tw-tab-strip [role=tab]");
  await waitForPanel(act, () => q(".tw-doc .tw-source"));
  assert.equal(q(".tw-doc-body").scrollTop, 119);
  assert.equal(all(".tw-file-tab").length, 1);
});

test("file picker starts on files, cancels back to the reader and keeps keyboard focus", async (t) => {
  const { mount, q, click, key, turns } = fixture(t, 1);
  localStorage.setItem("ubench.ai.layout.changes", "1");
  turns[0].answer = "[A](a.md)";
  mockIPC(async (cmd) => {
    if (cmd === "files_list")
      return { entries: [{ name: "b.md", path: "b.md", directory: false }], partial: false };
    if (cmd === "file_read") return { kind: "text", text: "# Notes" };
    if (cmd === "git_file_status") return null;
  });
  await mount();
  const link = '[data-thread-link="a.md"]';
  await waitForPanel(act, () => q(link));
  await click(link);
  const body = q(".tw-doc-body");
  body.scrollTop = 110;
  const plus = ".tw-file-strip .tw-add-tab";
  await click(plus);
  assert.equal(q(".tw-explorer [role=tab]").getAttribute("aria-selected"), "true");
  assert.ok(document.activeElement === q(".tw-explorer [role=tab]"));
  assert.ok(q(".tw-doc-body") === body);
  await key(document.activeElement, "Escape");
  assert.ok(!q(".tw-explorer"));
  assert.ok(q(".tw-doc-body") === body);
  assert.equal(body.scrollTop, 110);
  await click(plus);
  const file = '[data-thread-path="b.md"]';
  await waitForPanel(act, () => q(file));
  await click(file);
  const selected = '.tw-file-tab [aria-selected="true"]';
  assert.equal(q(selected).title, "b.md");
  await key(q(selected), "ArrowLeft");
  assert.equal(q(selected).title, "a.md");
  assert.ok(document.activeElement === q(selected));
  await key(document.activeElement, "Delete");
  assert.equal(q(selected).title, "b.md");
  assert.ok(document.activeElement === q(selected));
});

test("only a mounted, successfully rendered file can finish an incoming move", async (t) => {
  const { host, mount, click, q } = fixture(t);
  const { emit } = await import("@tauri-apps/api/event");
  const replies = [];
  const reads = new Map();
  const takes = new Map();
  const earlier = globalThis.isTauri;
  globalThis.isTauri = true;
  t.after(() => {
    globalThis.isTauri = earlier;
  });
  const ticket = (id) => ({ directory: host.directory, page: { path: "file" + id + ".md" } });
  mockIPC(
    async (cmd, args) => {
      if (cmd === "file_window_take")
        return args.id === 3
          ? new Promise((resolve) => takes.set(args.id, resolve))
          : ticket(args.id);
      if (cmd === "file_read")
        return new Promise((resolve, reject) => reads.set(args.path, { resolve, reject }));
      if (cmd === "file_window_finish") {
        replies.push([args.id, args.loaded]);
        if (args.loaded) assert.equal(q(".tw-doc h1")?.textContent, "Loaded");
        return true;
      }
      if (cmd === "git_file_status") return null;
    },
    { shouldMockEvents: true },
  );
  await mount();
  const deliver = (id) =>
    act(async () => {
      await emit("file-tab-incoming", id);
    });
  await deliver(0);
  assert.ok(reads.has("file0.md"));
  assert.deepEqual(replies, []);
  await act(async () => reads.get("file0.md").resolve({ kind: "text", text: "# Loaded" }));
  assert.deepEqual(replies, [[0, true]]);
  await deliver(1);
  await act(async () => reads.get("file1.md").reject(Error("read failed")));
  assert.deepEqual(replies.at(-1), [1, false]);
  await deliver(2);
  await deliver(3);
  await click(".tw-tab-strip .tw-add-tab");
  assert.deepEqual(replies.at(-1), [2, false]);
  await act(async () => {
    reads.get("file2.md").resolve({ kind: "text", text: "# Too late" });
    takes.get(3)(ticket(3));
  });
  assert.deepEqual(replies, [
    [0, true],
    [1, false],
    [2, false],
    [3, false],
  ]);
  assert.ok(!q(".tw-doc"));
});

test("a move in flight stays with its source tab while switching conversations", async (t) => {
  const { mount, click, q, key } = fixture(t);
  let complete;
  mockIPC(async (cmd) => {
    if (cmd === "files_list")
      return { entries: [{ name: "a.md", path: "a.md", directory: false }], partial: false };
    if (cmd === "file_read") return { kind: "text", text: "# A" };
    if (cmd === "file_window_move") return new Promise((resolve) => (complete = resolve));
    if (cmd === "git_file_status") return null;
  });
  await mount();
  await click(".tw-panels");
  const file = '[data-thread-path="a.md"]';
  await waitForPanel(act, () => q(file));
  await click(file);
  await click(".tw-detach");
  await key(q(".tw-doc-body"), "KeyW", { ctrlKey: true });
  assert.ok(q(".tw-doc"));
  await click(".tw-tab-strip .tw-add-tab");
  await act(async () => complete());
  await click(".tw-tab-strip [role=tab]");
  assert.ok(!q(".tw-doc"));
});

test("the sidebar button and shortcut keep the focused reader open across splits", async (t) => {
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
  const tree = q(".tw-stage > .tw-explorer:not([hidden])");
  assert.ok(tree);
  await focus(panes()[0]);
  assert.equal(q(".tw-explorer"), tree);
  await focus(panes()[1]);
  assert.equal(q(".tw-explorer"), tree);
  assert.equal(q(".tw-pane .tw-explorer"), null);
  await toggle();
  assert.ok(q(".tw-doc"), "toggling the other pane dismissed the first preview");
  await focus(panes()[0]);
  assert.equal(q(".tw-panels").getAttribute("aria-expanded"), "false");
  const body = q(".tw-doc-body");
  body.scrollTop = 91;
  await click(".tw-panels");
  await waitForPanel(act, () => q(file));
  assert.ok(q(".tw-doc-body") === body);
  assert.equal(q(".tw-panels").getAttribute("aria-expanded"), "true");
  await toggle();
  assert.ok(q(".tw-doc-body") === body);
  assert.equal(q(".tw-panels").getAttribute("aria-expanded"), "false");
  await toggle();
  await waitForPanel(act, () => q(file));
  assert.ok(q(".tw-doc-body") === body);
  assert.equal(body.scrollTop, 91);
  assert.ok(q(".tw-stage > .tw-explorer:not([hidden])"));
  await click(file);
  await key(q(".tw-doc-body"), "KeyW", { metaKey: true });
  assert.equal(q(".tw-doc"), null);
  assert.equal(panes().length, 2);
  assert.equal(document.activeElement, q(file));
});

test("a shared explorer opens files in the selected pane and Escape returns to its reader", async (t) => {
  const { mount, q, all, click, key, input, focus, panes } = fixture(t);
  mockIPC(async (cmd, args) => {
    if (cmd === "files_list")
      return {
        entries: ["left.txt", "right.txt"].map((path) => ({ name: path, path, directory: false })),
        partial: false,
      };
    if (cmd === "file_read") return { kind: "text", text: args.path };
    if (cmd === "git_file_status") return null;
  });
  await mount();
  await key(panes()[0], "KeyD", { ctrlKey: true });
  await input(panes()[1], "independent draft");
  await click(".tw-panels");
  const file = (path) => q(`.tw-node [data-thread-path="${path}"]`);
  await waitForPanel(act, () => file("right.txt"));
  const tree = q(".tw-tree");
  tree.scrollTop = 72;
  await click(file("right.txt"));
  const [left, right] = all(".tw-pane");
  const body = right.querySelector(".tw-doc-body");
  assert.ok(body);
  body.scrollTop = 144;
  await focus(panes()[0]);
  assert.equal(q(".tw-tree"), tree);
  assert.equal(tree.scrollTop, 72);
  await click(file("left.txt"));
  assert.equal(left.querySelector(".tw-doc-body").dataset.threadBase, "left.txt");
  assert.equal(right.querySelector(".tw-doc-body"), body);
  assert.equal(body.dataset.threadBase, "right.txt");
  assert.equal(body.scrollTop, 144);
  assert.equal(panes()[1].value, "independent draft");
  await click(left.querySelector(".tw-file-strip .tw-add-tab"));
  const files = q(".tw-explorer [role=tab]");
  assert.equal(document.activeElement, files);
  await key(files, "Escape");
  assert.equal(q(".tw-explorer"), null);
  assert.equal(document.activeElement, left.querySelector(".tw-doc-title button:last-child"));
  assert.equal(all(".tw-doc").length, 2);
});

for (const width of [1480, 1000, 720]) {
  test(`panels preserve source mode and scroll without rereading at ${width}px`, async (t) => {
    const { mount, turns, q, click, key, all } = fixture(t, 1);
    let reads = 0;
    turns[0].answer = "[A](a.md)";
    mockIPC(async (cmd) => {
      if (cmd === "files_list")
        return { entries: [{ name: "b.md", path: "b.md", directory: false }], partial: false };
      if (cmd === "file_read") {
        reads++;
        return { kind: "text", text: "# Notes" };
      }
      if (cmd === "git_file_status") return null;
    });
    await mount();
    Object.defineProperty(q(".tw-body"), "clientWidth", { value: width });
    const link = '[data-thread-link="a.md"]';
    await waitForPanel(act, () => q(link));
    await click(link);
    await click(".tw-doc-modes button:last-child");
    const body = q(".tw-doc-body");
    body.scrollTop = 121;
    body.scrollLeft = 15;
    const panel = q(".tw-panels");
    await click(panel);
    await waitForPanel(act, () => q(".tw-node button"));
    assert.equal(panel.getAttribute("aria-expanded"), "true");
    assert.ok(!q(".tw-explorer").hidden);
    assert.ok(q(".tw-doc-body") === body);
    await click(".tw-explorer [role=tab]:last-child");
    await click(".tw-explorer [role=tab]:first-child");
    await key(q(".tw-explorer [role=tab]"), "Escape");
    assert.equal(panel.getAttribute("aria-expanded"), "false");
    assert.ok(q(".tw-doc-body") === body);
    assert.equal(body.scrollTop, 121);
    assert.equal(body.scrollLeft, 15);
    assert.ok(q(".tw-doc .tw-source"));
    assert.equal(reads, 1);
    await key(panel, "KeyE", { ctrlKey: true });
    await waitForPanel(act, () => q(".tw-node button"));
    await click(".tw-node button");
    assert.equal(all(".tw-file-tab").length, 2);
    assert.equal(q(".tw-explorer").hidden, width <= 820);
    assert.equal(panel.getAttribute("aria-expanded"), String(width > 820));
    await click(".tw-file-tab [role=tab]");
    assert.ok(q(".tw-doc .tw-source"));
    assert.equal(q(".tw-doc-body").scrollTop, 121);
    await key(q(".tw-doc-body"), "Escape");
    assert.equal(all(".tw-file-tab").length, 1);
  });
}

test("a terminal opened beside a full-width reader restores the split without losing the file", async (t) => {
  const { mount, turns, q, click } = fixture(t, 1);
  turns[0].answer = "[Notes](notes.md)";
  mockIPC(async (cmd) => {
    if (cmd === "files_list") return { entries: [], partial: false };
    if (cmd === "file_read") return { kind: "text", text: "# Notes" };
    if (cmd === "git_file_status") return null;
  });
  await mount();
  Object.defineProperty(q(".tw-body"), "clientWidth", { value: 1400 });
  const link = '[data-thread-link="notes.md"]';
  await waitForPanel(act, () => q(link));
  await click(link);
  const body = q(".tw-doc-body");
  await click(".tw-doc-width");
  await click(".tw-panels");
  assert.ok(q(".tw-conversation").hasAttribute("inert"));
  await click(".tw-rail-icons > button[title='终端']");
  assert.ok(q(".tw-pty"));
  assert.ok(!q(".tw-conversation").hasAttribute("inert"));
  assert.ok(q(".tw-doc-body") === body);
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

test("late window receipts roll back the speculative tab and restore the previous position", async (t) => {
  const { host, mount, q, all, click, turns } = fixture(t, 1);
  turns[0].answer = "[A](a.md)";
  const { emit } = await import("@tauri-apps/api/event");
  const old = globalThis.isTauri;
  globalThis.isTauri = true;
  t.after(() => {
    globalThis.isTauri = old;
  });
  const slow = Promise.withResolvers(),
    ack = Promise.withResolvers(),
    received = [];
  const paths = ["a.md", "b.md", "slow.md", "d.md", "e.md", "f.md"];
  mockIPC(
    async (cmd, args) => {
      if (cmd === "file_window_take")
        return { directory: host.directory, page: { path: paths[args.id], scrollTop: 7 } };
      if (cmd === "file_read")
        return args.path === "slow.md" ? slow.promise : { kind: "text", text: "# " + args.path };
      if (cmd === "file_window_finish") {
        received.push([args.id, args.loaded]);
        if (args.id === 4) return ack.promise;
        if (args.id === 5) throw Error("receipt failed");
        return args.id === 3;
      }
      if (cmd === "git_file_status") return null;
    },
    { shouldMockEvents: true },
  );
  const deliver = (id) =>
    act(async () => {
      await emit("file-tab-incoming", id);
    });
  const active = () => q(".tw-file-tab [aria-selected=true]")?.title;
  await mount();
  await click('[data-thread-link="a.md"]');
  await click(".tw-doc-modes button:last-child");
  q(".tw-doc-body").scrollTop = 112;
  await deliver(0);
  await waitForPanel(act, () => q(".tw-doc .tw-source"));
  assert.equal(q(".tw-doc-body").scrollTop, 112);
  await deliver(1);
  assert.equal(active(), "a.md");
  assert.equal(all(".tw-file-tab").length, 1);
  assert.equal(q(".tw-doc-body").scrollTop, 112);
  await deliver(2);
  await deliver(3);
  await act(async () => slow.resolve({ kind: "text", text: "# Too late" }));
  assert.equal(active(), "d.md");
  assert.equal(all(".tw-file-tab").length, 2);
  assert.deepEqual(received, [
    [0, true],
    [1, true],
    [2, false],
    [3, true],
  ]);
  await deliver(4);
  q(".tw-doc-body").scrollTop = 123;
  await act(async () => ack.resolve(false));
  assert.equal(active(), "e.md");
  assert.equal(q(".tw-doc-body").scrollTop, 123);
  await deliver(5);
  assert.equal(active(), "e.md");
  assert.equal(q(".tw-doc-body").scrollTop, 123);
  assert.match(q(".tw-warning").textContent, /receipt failed/);
});

test("remounting a clean project reads the latest conversation revision", async (t) => {
  const { mount, unmount, index, q, editor } = fixture(t, 1);
  const read = threadIO.read;
  let revision = "1";
  const seen = [];
  threadIO.read = async (root, previous) => {
    seen.push(previous);
    return { ...(await read(root)), revision };
  };
  index.draft = "before";
  await mount();
  assert.equal(q(editor).value, "before");
  await unmount();
  revision = "2";
  index.draft = "after";
  await mount();
  assert.equal(q(editor).value, "after");
  assert.deepEqual(seen, [undefined, "1"]);
});

test("recheck targets the owning conversation and turn even after the next reply", async (t) => {
  const { mount, index, q, click, turns } = fixture(t, 2);
  delete index.turns[0].archived;
  index.turns[0].status = "unconfirmed";
  const checks = [];
  threadIO.check = async (...args) => {
    checks.push(args);
    return { status: "complete", answer: "recovered result", error: "" };
  };
  t.after(() => delete threadIO.check);
  await mount();
  const row = '.tw-turn[data-turn="' + turns[0].id + '"]';
  await click(row + " .tw-hint button");
  assert.deepEqual(checks, [[index.id, turns[0].id, index.directory]]);
  assert.match(q(row).textContent, /recovered result/);
  assert.match(q('.tw-turn[data-turn="' + turns[1].id + '"]').textContent, /reply/);
});

test("changing or closing a conversation search cancels only the obsolete history lookup", async (t) => {
  const { mount, editor, key, q, input } = fixture(t, 45);
  const pending = [];
  threadIO.search = async (_directory, _ids, needle, signal) => {
    const gate = Promise.withResolvers();
    pending.push({ needle, signal, gate });
    return gate.promise;
  };
  await mount();
  await key(q(editor), "KeyF", { ctrlKey: true });
  await input(q(".tw-find input"), "old unique match");
  await waitForPanel(act, () => pending.length === 1);
  assert.equal(pending[0].signal.aborted, false);
  await input(q(".tw-find input"), "fresh");
  assert.equal(pending[0].signal.aborted, true);
  await waitForPanel(act, () => pending.length === 2);
  assert.equal(pending[1].signal.aborted, false);
  await act(async () => pending[0].gate.reject(Error("obsolete search error")));
  assert.equal(q(".tw-warning"), null);
  await key(q(".tw-find input"), "Escape");
  assert.equal(pending[1].signal.aborted, true);
  await act(async () => pending[1].gate.resolve([]));
  assert.equal(q(".tw-find"), null);
});
