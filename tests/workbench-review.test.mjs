import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer, waitForPanel } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import test from "node:test";

test("workbench checks current selections before sharing and publishing", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const name of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLDialogElement",
    "HTMLInputElement",
    "Element",
    "Node",
    "localStorage",
    "getComputedStyle",
    "MutationObserver",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "CustomEvent",
    "KeyboardEvent",
    "DOMException",
  ])
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.matchMedia = window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  window.ResizeObserver = globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.HTMLElement.prototype.scrollIntoView = function () {};
  const candidate = {
    repo: "example/source",
    branch: "release",
    head: "a".repeat(40),
    version: "1.0.0",
    tag: "uBench-v1.0.0",
    managed: true,
    clean: true,
    workflowOk: true,
    notes: "notes",
    path: "release-notes/uBench-v1.0.0.md",
    versionOk: true,
    versions: [["package.json", "1.0.0"]],
    notesOk: true,
    commits: ["feat"],
    previous: "uBench-v0.9.9",
  };
  const diffFiles = [
    { index: " ", working: "M", path: "a.txt" },
    { index: " ", working: "M", path: "b.txt" },
  ];
  const diffs = [],
    remoteOps = [];
  let submitted = 0,
    offline = false;
  let delayed,
    readError = false;
  let state = {
    id: 10,
    status: "completed",
    conclusion: "failure",
    branch: "release",
    event: "workflow_dispatch",
    release: true,
    name: "uBench release",
    url: "https://github.com/example/source/actions/runs/10",
  };
  let sourceBranch = "release";
  mockIPC((cmd, args) => {
    if (cmd === "git_snapshot")
      return { head: "abc", branch: sourceBranch, changes: [], merge_in_progress: false };
    if (cmd === "git_diff") {
      diffs.push(args.path);
      if (args.path === "a.txt" && delayed) return delayed.promise;
      if (readError) throw new Error("diff unavailable");
      return {
        truncated: false,
        text: "--- a/" + args.path + "\n+++ b/" + args.path + "\n@@ -1 +1 @@\n-old\n+new\n",
        full_file: false,
      };
    }
    if (cmd === "workbench_delivery") {
      const act = args.operation.action;
      remoteOps.push(act);
      if (offline && act === "remote") throw Error("offline");
      if (act === "publish") {
        submitted++;
        return {
          submitted: submitted !== 3,
          lastRun: state.id,
          error: submitted === 3 ? "lost response" : null,
        };
      }
      const remote =
        act === "remote"
          ? {
              published: false,
              busy: state.status !== "completed",
              sourceOk: true,
              tagOk: true,
              ci: true,
              canPublish: state.status === "completed",
              mode: "dispatch",
              history: [],
              workflows: [state],
              assets: [],
            }
          : null;
      return { candidate, remote };
    }
  });
  const server = await createTestServer();
  let root;
  try {
    const load = (p) => server.ssrLoadModule("/src/" + p);
    const { DeskContext } = await load("components/workbench/Bridge.tsx");
    const { SettingsProvider } = await load("lib/SettingsContext.tsx");
    const { ProjectStore } = await load("lib/workbench/store.ts");
    const { tx } = await load("lib/i18n.ts");
    const { default: Review } = await load("components/workbench/Review.tsx");
    const { default: Delivery } = await load("components/workbench/Delivery.tsx");
    const { createRoot } = await import("react-dom/client");
    root = createRoot(document.getElementById("root"));
    const store = new ProjectStore("/fixture", {
      read: async () => ({ data: null, revision: "" }),
      git: async () => ({
        checkout: null,
        head: "aaa123",
        tip: "aaa123",
        base: "aaa123",
        token: "snapshot",
        branch: "release",
        files: diffFiles,
        pending: diffFiles,
        merge: false,
        detached: false,
      }),
      save: async () => "1",
      run: async () => ({
        success: true,
        timedOut: false,
        cancelled: false,
        code: 0,
        stdout: "OK",
        stderr: "",
        elapsedMs: 35,
        truncated: false,
      }),
    });
    await store.load();
    const command = { kind: "check", program: "node", arguments: ["--test"] };
    const checkResult = await store.check(null, command, "node --test", "linux", 60);
    const ctx = {
      store,
      host: {
        active: true,
        directory: "/fixture",
        branch: "release",
        agents: [],
        platform: "linux",
      },
      selected: null,
      agent: "",
      go: () => {},
    };
    const render = async (View, page) =>
      act(async () =>
        root.render(
          React.createElement(
            SettingsProvider,
            null,
            React.createElement(
              DeskContext.Provider,
              { value: { ...ctx, page } },
              React.createElement(View),
            ),
          ),
        ),
      );
    const $ = (selector) => document.querySelector(selector);
    const buttons = (title, parent = document) =>
      [...parent.querySelectorAll("button")].filter((e) => e.textContent.trim() === tx(title));
    const click = async (el) => {
      assert.ok(el);
      await act(async () => el.click());
    };
    const type = async (el, value) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(
          el,
          value,
        );
        el.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    await t.test(
      "the latest review remains visible on repeat, retry and late replies",
      async () => {
        await render(Review, "review");
        await waitForPanel(act, () => !!$(".wb-code-diff"));
        assert.equal(checkResult.token, "snapshot");
        assert.ok(document.body.textContent.includes(tx("验收通过")));
        const selected = () => $('.wb-review-files button[aria-pressed="true"]');
        for (const path of ["a.txt", "b.txt"]) {
          if (selected().title !== path) {
            await click($('.wb-review-files button[title="b.txt"]'));
            await waitForPanel(act, () => !!$(".wb-code-diff"));
          }
          await click(selected());
          assert.ok($(".wb-code-diff"));
          assert.equal(selected().title, path);
        }
        assert.deepEqual(diffs, ["a.txt", "b.txt"]);
        const selectFile = (path) => click($('.wb-review-files button[title="' + path + '"]'));
        delayed = Promise.withResolvers();
        await selectFile("a.txt");
        await click(selected());
        assert.equal(diffs.length, 3);
        await selectFile("b.txt");
        await waitForPanel(act, () => !!$(".wb-code-diff"));
        await act(async () =>
          delayed.resolve({ text: "@@ -1 +1 @@\n-old\n+stale\n", truncated: false }),
        );
        assert.equal(selected().title, "b.txt");
        assert.doesNotMatch($(".wb-code-diff").textContent, /stale/);
        delayed = undefined;
        readError = true;
        await selectFile("a.txt");
        await waitForPanel(act, () => !!$(".wb-diff-body .wb-error-text"));
        readError = false;
        await click(selected());
        await waitForPanel(act, () => !!$(".wb-code-diff"));
        assert.equal(selected().title, "a.txt");
        assert.deepEqual(diffs, ["a.txt", "b.txt", "a.txt", "b.txt", "a.txt", "a.txt"]);
      },
    );
    await t.test("a release retry requires a fresh failure and confirmation", async () => {
      await render(Delivery, "delivery");
      const openGate = async () => {
        await click(buttons("读取 GitHub")[0]);
        await click(buttons("确认发布")[0]);
      };
      const submit = async () => {
        const confirmation = $("dialog[open] input");
        assert.equal(confirmation.value, "");
        const button = buttons("确认发布", $("dialog[open]"))[0];
        assert(button.disabled);
        await type(confirmation, candidate.repo + "@" + candidate.tag);
        assert(!button.disabled);
        await click(button);
      };
      await openGate();
      await submit();
      assert.equal(submitted, 1);
      const stillLocked = async () => {
        await openGate();
        assert(!$("dialog[open] input"));
        assert(buttons("确认发布", $("dialog[open]"))[0].disabled);
        await click($('dialog[open] button[aria-label="' + tx("关闭") + '"]'));
      };
      await stillLocked();
      offline = true;
      await stillLocked();
      offline = false;
      state = { ...state, id: 11, event: "push", branch: "other" };
      await stillLocked();
      state = {
        ...state,
        id: 12,
        event: "workflow_dispatch",
        branch: "release",
        status: "in_progress",
        conclusion: undefined,
      };
      await stillLocked();
      state = { ...state, id: 11, status: "completed", conclusion: "failure" };
      await stillLocked();
      state = { ...state, id: 12 };
      await openGate();
      await submit();
      assert.equal(submitted, 2);
      await stillLocked();
      state = { ...state, id: 10 };
      await stillLocked();
      state = { ...state, id: 11 };
      await stillLocked();
      state = { ...state, id: 13, status: "completed", conclusion: "failure" };
      await openGate();
      await submit();
      assert.match($("dialog[open]").textContent, /lost response/);
      assert.equal($("dialog[open] input"), null);
      await click($('dialog[open] button[aria-label="' + tx("关闭") + '"]'));
      await stillLocked();
      state = { ...state, id: 14, status: "completed", conclusion: "success" };
      await stillLocked();
      state = { ...state, id: 15, status: "completed", conclusion: "failure" };
      await stillLocked();
      assert.equal(remoteOps.filter((k) => k === "publish").length, 3);
    });
    await t.test(
      "handoffs with revoked or cross-agent summaries cannot reach a new prompt",
      async () => {
        const { default: Memory } = await load("components/workbench/Memory.tsx");
        const { default: Editors } = await load("components/workbench/Editors.tsx");
        const note = {
          id: "only-a",
          title: "Project",
          body: "scope-A",
          shared: true,
          version: 1,
          at: 1,
          agents: ["alpha"],
          category: "rule",
          source: "tasks",
        };
        const task = store.draft({
          agent: "alpha",
          goal: "Update summary",
          context: "",
          branch: "ai/task",
          origin: "tasks",
        });
        assert(
          store.change((book) => ({
            ...book,
            memories: [note],
            tasks: [
              {
                ...task,
                phase: "failed",
                steps: [{ at: 1, phase: "failed", note: "launch error scope-A" }],
                summary: "echo-A",
                summarySource: { agent: "alpha", memories: [{ id: note.id, version: 1 }] },
              },
            ],
          })),
        );
        await store.flush();
        ctx.host.agents = [
          { id: "alpha", name: "Alpha" },
          { id: "beta", name: "Beta" },
        ];
        ctx.host.project = "checkout";
        let request;
        ctx.ask = (value) => {
          request = value;
        };
        const preview = async (agent) => {
          ctx.agent = agent;
          await render(Memory, "memory");
          await click(buttons("生成交接摘要")[0]);
          return $("dialog[open] textarea").value;
        };
        const other = await preview("beta");
        assert.doesNotMatch(other, /scope-A|echo-A/);
        assert.ok(other.includes(tx("执行失败")));
        await click($('dialog[open] button[aria-label="' + tx("关闭") + '"]'));
        assert.match(await preview("alpha"), /scope-A[\s\S]*echo-A/);
        await click(buttons("AI 整理")[0]);
        const Ask = () => React.createElement(Editors, { editor: { kind: "ask", request } });
        await render(Ask, "memory");
        assert.match($("dialog[open] .wb-output").textContent, /echo-A/);
        assert.equal($("dialog[open] .wb-agent-select"), null);
        await act(async () => {
          store.change((book) => ({ ...book, memories: [] }));
          await store.flush();
        });
        assert.equal(buttons("确认发送").length, 0);
        assert.doesNotMatch(document.body.textContent, /scope-A|echo-A/);
        assert.ok(document.body.textContent.includes(tx("上下文已改变。请重新确认。")));
        assert.doesNotMatch(await preview("alpha"), /scope-A|echo-A/);
      },
    );
    await t.test(
      "a detached checkout and revoked context cannot stay in a task preview",
      async () => {
        const { TaskEditor } = await load("components/workbench/TaskEditor.tsx");
        const note = {
          id: "shared",
          title: "Project",
          body: "scope-preview",
          shared: true,
          version: 1,
          at: 1,
          agents: ["alpha"],
          category: "rule",
          source: "tasks",
        };
        await act(async () => {
          assert(store.change((b) => ({ ...b, memories: [note] })));
          await store.flush();
        });
        ctx.agent = "alpha";
        ctx.resources = new Map();
        ctx.host.agents = [{ id: "alpha", name: "Alpha" }];
        const seed = {
          agent: "alpha",
          origin: "tasks",
          goal: "Check preview",
          branch: "ai/preview",
          context: "",
        };
        await render(() => React.createElement(TaskEditor, { kind: "task", seed }), "tasks");
        sourceBranch = "Detached HEAD";
        await click(buttons("预览计划")[0]);
        assert(!$(".wb-plan"));
        assert.match($('dialog[open] [role="alert"]').textContent, /local branch|本地分支/);
        sourceBranch = "release";
        await click($('dialog[open] .wb-check input[type="checkbox"]'));
        await click(buttons("预览计划")[0]);
        assert.match($(".wb-plan pre").textContent, /scope-preview/);
        await act(async () => {
          store.change((b) => ({ ...b, memories: [{ ...note, shared: false, version: 2 }] }));
          await store.flush();
        });
        assert.equal($(".wb-plan"), null);
        assert.ok(document.body.textContent.includes(tx("上下文已改变。请重新确认。")));
        assert.ok([...document.querySelectorAll("textarea")].some((el) => el.value === seed.goal));
        await click(buttons("预览计划")[0]);
        assert.doesNotMatch($(".wb-plan pre").textContent, /scope-preview/);
      },
    );
  } finally {
    if (root) await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
