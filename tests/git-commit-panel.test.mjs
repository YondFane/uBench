import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("right Git panel submits checked versions and retains draft or index recovery after errors", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  dom.window.HTMLElement.prototype.attachEvent = () => {};
  dom.window.HTMLElement.prototype.detachEvent = () => {};
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { GitPanel } = await server.ssrLoadModule("/src/components/GitPanel.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const drafts = new Map();
  const change = { path: "src/main.py", original: null, index: "M", working: "M" };
  const other = { path: "notes.md", original: null, index: "A", working: " " };
  const head = "a".repeat(40);
  const oid = "b".repeat(40);
  const requests = [];
  let reject = true;
  let stageToken;
  mockIPC((command, args) => {
    if (command === "git_snapshot")
      return {
        branch: "release",
        head,
        root: "/repo",
        changes: args.directory === "/repo" ? [change, other] : [],
        references: ["release"],
        truncated: false,
      };
    if (command === "git_diff")
      return {
        text: "@@ -1,2 +1,2 @@\n-old\n+new\n keep",
        truncated: false,
        full_file: true,
        stage_token: args.mode === "working" ? stageToken : undefined,
      };
    if (command === "git_stage_lines") {
      requests.push({ command, args });
      return null;
    }
    if (command === "git_commit_selected") {
      requests.push({ command, args });
      if (reject) return Promise.reject("hook refused");
      return { oid, index_error: "index unavailable" };
    }
    if (command === "git_sync_commit_index") {
      requests.push({ command, args });
      return null;
    }
    return null;
  });
  const render = async (directory = "/repo", dirtyFiles = []) =>
    act(async () =>
      root.render(
        React.createElement(GitPanel, {
          key: directory,
          directory,
          changesOnly: true,
          commitDrafts: drafts,
          dirtyFiles,
          expanded: false,
          onExpandedChange() {},
        }),
      ),
    );
  const find = (selector) => document.querySelector(selector);
  const click = async (selector) => {
    const element = find(selector);
    assert.ok(element, selector);
    await act(async () => element.click());
  };
  const staged = '[aria-label="Select staged version · src/main.py"]';
  const working = '[aria-label="Select working version · src/main.py"]';
  const submit = ".git-commit-form button[type=submit]";
  try {
    setUiLanguage("en");
    await render();
    assert.equal(find(".git-commit-toggle").getAttribute("aria-expanded"), "false");
    await click(staged);
    await click(working);
    assert.equal(find(staged).checked, false);
    assert.equal(find(working).checked, true);
    assert.equal(find(".git-diff"), null);

    await click(".git-commit-toggle");
    assert.equal(find(submit).disabled, true);
    await act(async () => {
      const input = find(".git-commit-form textarea");
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(
        input,
        "fix: retain draft",
      );
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await render("/other");
    assert.equal(find(".git-commit-toggle").getAttribute("aria-expanded"), "false");
    await render("/repo", [{ directory: "/repo", path: "src/main.py" }]);
    assert.equal(find(".git-commit-form textarea").value, "fix: retain draft");
    assert.equal(find(submit).disabled, true);
    await render();
    await click('.git-file[data-mode="working"]');
    await click(".git-changes-view");
    assert.equal(find(working).checked, true);
    const treeRow = find('.git-file[data-mode="working"]');
    await act(async () =>
      treeRow.dispatchEvent(new window.KeyboardEvent("keydown", { key: " ", bubbles: true })),
    );
    assert.equal(find(working).checked, false);
    await click(working);
    await click(submit);
    assert.match(find(".git-commit-form [role=alert]").textContent, /hook refused/);
    assert.equal(find(".git-commit-form textarea").value, "fix: retain draft");
    assert.equal(find(working).checked, true);
    assert.deepEqual(requests[0].args, {
      directory: "/repo",
      branch: "release",
      head,
      choices: [{ change, version: "working" }],
      message: "fix: retain draft",
    });

    reject = false;
    await click(submit);
    assert.match(find(".git-commit-result").textContent, /Committed bbbbbbbb/);
    assert.equal(find(".git-commit-form textarea").value, "");
    assert.equal(find(working).checked, false);
    await click(".git-commit-controls .primary");
    assert.deepEqual(requests.at(-1), {
      command: "git_sync_commit_index",
      args: { directory: "/repo", oid },
    });
    assert.equal(requests.filter(({ command }) => command === "git_commit_selected").length, 2);

    stageToken = "first";
    await click('.git-file[data-mode="working"]');
    await click(".git-diff-actions > button:first-child");
    await click(".git-stage-tools button:first-child");
    assert.equal(document.querySelectorAll(".git-stage-check:checked").length, 2);
    stageToken = "second";
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(find(".git-stage-tools"), null);
    await click(".git-diff-actions > button:first-child");
    await click('.git-stage-check[aria-label="Select changed line +1"]');
    await click(".git-stage-tools button:last-child");
    assert.deepEqual(requests.at(-1), {
      command: "git_stage_lines",
      args: {
        directory: "/repo",
        selection: { path: change.path, branch: "release", head, token: "second", lines: ["+1"] },
      },
    });
    assert.equal(find(staged).checked, true);
    assert.equal(find(working).checked, false);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
