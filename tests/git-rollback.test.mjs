import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("Git file actions open the editor, preserve click diffs and protect rollback drafts", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const copied = [];
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (path) => copied.push(path) },
  });
  const measure = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return this.classList.contains("git-file-menu")
      ? new dom.window.DOMRect(0, 0, 220, 134)
      : measure.call(this);
  };
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  const server = await createTestServer();
  const { GitPanel } = await server.ssrLoadModule("/src/components/GitPanel.tsx");
  const { useFileDocument } = await server.ssrLoadModule("/src/lib/useFileDocument.ts");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const tracked = { path: "中文 file.txt", original: null, index: "M", working: "M" };
  const added = { path: "new.txt", original: null, index: "?", working: "?" };
  let changes = [tracked, added];
  let repositoryRoot = "/repo";
  let editor,
    finish,
    readFails = false,
    savedFails = false,
    rollbackFails = false,
    revealFails = false,
    changed = 0;
  const calls = [];
  mockIPC((command, args) => {
    if (command === "git_references")
      return { repository: args.directory, current: "release", remotes: [], references: [] };
    if (command === "git_remote_branches") return { branches: [], errors: [] };
    calls.push({ command, args });
    if (command === "git_snapshot")
      return {
        root: repositoryRoot,
        branch: "release",
        head: "a".repeat(40),
        references: ["release", "feature"],
        changes,
        truncated: false,
      };
    if (command === "git_diff") return { text: "file diff", truncated: false };
    if (command === "file_reveal" && revealFails) throw new Error("file is missing");
    if (command === "file_read") {
      if (readFails) throw new Error("file is missing");
      return {
        kind: "text",
        text: "original",
        version: "a".repeat(64),
        line_ending: "\n",
        bom: false,
        readonly: false,
        notice: null,
      };
    }
    if (command === "file_save") {
      if (savedFails) throw new Error("CONFLICT:File changed externally");
      return "b".repeat(64);
    }
    if (command === "git_rollback_preview") return "preview-version";
    if (command === "git_rollback_file" || command === "git_rollback_files") {
      if (rollbackFails) throw new Error("rollback failed");
      return new Promise((resolve) => {
        finish = () => {
          const targets = Array.isArray(args.expected) ? args.expected : [args.expected];
          changes = changes.filter(
            (change) => !targets.some((target) => target.path === change.path),
          );
          resolve();
        };
      });
    }
    if (command === "git_files") return [tracked];
    return null;
  });
  function Harness({ directory = "/repo", changesOnly = false }) {
    editor = useFileDocument();
    return React.createElement(GitPanel, {
      key: directory,
      directory,
      changesOnly,
      expanded: false,
      resizeHandle: null,
      headerActions: null,
      disabled: editor.pending || editor.transitioning,
      beforeMutation: (action) => void editor.closeDirectory(directory, action),
      onChanged: () => changed++,
      onOpenFile: (path) => void editor.open(directory, path),
      onExpandedChange() {},
    });
  }
  const rollbacks = () => calls.filter((call) => call.command === "git_rollback_file");
  const button = (label, within = document) =>
    [...within.querySelectorAll("button")].find(
      (item) => (item.textContent || item.getAttribute("aria-label")) === label,
    );
  const fileRow = (path) =>
    [...document.querySelectorAll(".git-file")].find((item) => item.title === path);
  const auxiliaryClick = async (row, button = 1) => {
    const event = new dom.window.MouseEvent("auxclick", {
      button,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => row.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const openMenu = async (path = tracked.path, keyboard = false) => {
    const row = fileRow(path);
    await act(async () =>
      row.dispatchEvent(
        keyboard
          ? new dom.window.KeyboardEvent("keydown", {
              key: "F10",
              shiftKey: true,
              bubbles: true,
              cancelable: true,
            })
          : new dom.window.MouseEvent("contextmenu", {
              bubbles: true,
              clientX: 9999,
              clientY: 9999,
              cancelable: true,
            }),
      ),
    );
    return row;
  };
  const confirm = () => act(async () => button("Confirm rollback").click());
  try {
    await act(async () => setUiLanguage("en"));
    await act(async () => root.render(React.createElement(Harness)));
    const row = await openMenu();
    const menu = document.querySelector('[role="menu"]');
    assert.equal(menu.getAttribute("aria-label"), "Git file actions");
    assert(Number.parseFloat(menu.style.left) <= window.innerWidth - 220);
    assert.equal(document.activeElement, button("Open file"));
    assert.equal(menu.querySelectorAll('[role="menuitem"]').length, 4);
    assert(Number.parseFloat(menu.style.top) + 134 <= window.innerHeight - 8);
    for (const [key, label] of [
      ["ArrowDown", "Copy file path"],
      ["ArrowDown", "Open in File Manager"],
      ["ArrowDown", "Roll back file"],
      ["ArrowDown", "Open file"],
      ["ArrowUp", "Roll back file"],
      ["Home", "Open file"],
      ["End", "Roll back file"],
    ]) {
      await act(async () =>
        menu.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, bubbles: true })),
      );
      assert.equal(document.activeElement, button(label));
    }
    await act(async () =>
      menu.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    assert.equal(document.querySelector('[role="menu"]'), null);
    assert.equal(document.activeElement, row);

    await openMenu();
    await act(async () => button("Copy file path").click());
    assert.deepEqual(copied, [`/repo/${tracked.path}`]);
    assert.equal(document.activeElement, row);
    await openMenu(added.path);
    await act(async () => button("Open in File Manager").click());
    assert.deepEqual(calls.find((call) => call.command === "file_reveal")?.args, {
      directory: "/repo",
      path: added.path,
    });
    assert.equal(document.querySelector('[role="menu"]'), null);

    await act(async () => row.click());
    assert.equal(editor.document, null);
    assert.equal(calls.filter((call) => call.command === "file_read").length, 0);
    assert.equal(calls.filter((call) => call.command === "git_diff").at(-1).args.mode, "staged");
    const diffCount = calls.filter((call) => call.command === "git_diff").length;
    assert.equal(await auxiliaryClick(row, 2), false);
    assert.equal(editor.document, null);
    assert.equal(await auxiliaryClick(row), true);
    assert.equal(document.querySelector('[role="menu"]'), null);
    assert.equal(editor.document.path, tracked.path);
    assert.deepEqual(calls.find((call) => call.command === "file_read").args, {
      directory: "/repo",
      path: tracked.path,
    });
    assert.equal(calls.filter((call) => call.command === "git_diff").length, diffCount);
    assert.equal(rollbacks().length, 0);
    const workingRow = [...document.querySelectorAll(".git-file")][1];
    await act(async () => workingRow.click());
    assert.equal(calls.filter((call) => call.command === "git_diff").at(-1).args.mode, "working");

    readFails = true;
    const addedRow = fileRow(added.path);
    assert.equal(await auxiliaryClick(addedRow), true);
    assert.equal(editor.document.path, tracked.path);
    assert.match(editor.error, /file is missing/);
    readFails = false;
    const workingDiffCount = calls.filter((call) => call.command === "git_diff").length;
    assert.equal(await auxiliaryClick(addedRow), true);
    assert.equal(editor.document.path, added.path);
    assert.equal(calls.filter((call) => call.command === "git_diff").length, workingDiffCount);
    await act(async () => editor.open("/repo", tracked.path));
    await openMenu(added.path, true);
    await act(async () => button("Open file").click());
    assert.equal(editor.document.path, added.path);
    await act(async () => editor.open("/repo", tracked.path));
    await act(async () => editor.change("unsaved"));
    savedFails = true;
    await openMenu(added.path);
    await act(async () => button("Open file").click());
    assert.equal(editor.document.path, tracked.path);
    assert.equal(editor.document.text, "unsaved");
    assert.equal(editor.pending, true);
    const countWhilePending = calls.length;
    await auxiliaryClick(addedRow);
    assert.equal(calls.length, countWhilePending);
    await openMenu(added.path);
    assert.equal(document.querySelector('[role="menu"]'), null);
    await act(async () => editor.cancel());
    savedFails = false;

    await openMenu(added.path, true);
    await act(async () => button("Roll back file").click());
    assert.match(document.querySelector("dialog").textContent, /deletes the added file/);
    assert.equal(document.activeElement, button("Cancel"));
    await act(async () => button("Cancel").click());
    assert.equal(rollbacks().length, 0);
    assert.equal(document.activeElement.title, added.path);
    await openMenu();
    await act(async () =>
      document.body.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true })),
    );
    assert.equal(document.querySelector('[role="menu"]'), null);

    await act(async () => editor.open("/repo", tracked.path));
    await act(async () => editor.change("draft"));
    savedFails = true;
    await openMenu();
    await act(async () => button("Roll back file").click());
    assert.match(
      document.querySelector("dialog").textContent,
      /staged and working changes to HEAD/,
    );
    await confirm();
    assert.equal(rollbacks().length, 0);
    assert.equal(editor.pending, true);
    assert.equal(editor.document.text, "draft");
    await act(async () => editor.cancel());
    savedFails = false;
    await openMenu();
    await act(async () => button("Roll back file").click());
    await confirm();
    assert.equal(editor.document, null);
    assert.equal(editor.transitioning, true);
    assert.equal(rollbacks().length, 1);
    assert.deepEqual(rollbacks()[0].args, {
      directory: "/repo",
      expected: tracked,
      fingerprint: "preview-version",
      head: "a".repeat(40),
    });
    assert.equal(
      calls.find((call) => call.command === "file_save" && call.args.text === "draft").args.text,
      "draft",
    );
    assert.match(document.querySelector('[role="status"]').textContent, /Rolling back/);
    await openMenu();
    assert.equal(document.querySelector('[role="menu"]'), null);
    await act(async () => finish());
    assert.equal(editor.transitioning, false);
    assert.equal(changed, 1);
    assert.equal(document.querySelectorAll(".git-file").length, 1);

    rollbackFails = true;
    await openMenu(added.path);
    await act(async () => button("Roll back file").click());
    await confirm();
    assert.match(document.querySelector('[role="alert"]').textContent, /rollback failed/);
    await act(async () => window.dispatchEvent(new dom.window.Event("focus")));
    assert.match(document.querySelector('[role="alert"]').textContent, /rollback failed/);
    assert.equal(changed, 2);
    await act(async () => setUiLanguage("zh-Hans"));
    await openMenu(added.path);
    assert.deepEqual(
      [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent),
      ["打开文件", "复制文件路径", "在文件管理器中打开", "回滚文件"],
    );
    await act(async () => button("回滚文件").click());
    assert.match(document.querySelector("dialog").textContent, /将删除此新增文件/);
    await act(async () =>
      document
        .querySelector("dialog")
        .dispatchEvent(new dom.window.Event("cancel", { cancelable: true })),
    );
    assert.equal(document.querySelector("dialog"), null);

    await act(async () => button("对比").click());
    await act(async () => {
      const picker = document.querySelector("select");
      picker.value = "feature";
      picker.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    await openMenu();
    assert.equal(document.querySelector('[role="menu"]'), null);
    const countInCompare = calls.length;
    assert.equal(await auxiliaryClick(fileRow(tracked.path)), false);
    assert.equal(calls.length, countInCompare);

    await act(async () => button("变更").click());
    await act(async () => editor.open("/repo", added.path));
    await act(async () => editor.change("recovered draft"));
    savedFails = true;
    await openMenu(added.path);
    await act(async () => button("回滚文件").click());
    await act(async () => button("确认回滚").click());
    assert.equal(editor.pending, true);
    const before = rollbacks().length;
    await act(async () => root.render(React.createElement(Harness, { directory: "/other" })));
    savedFails = false;
    await act(async () => editor.discard());
    assert.equal(rollbacks().length, before);
    const countOutside = calls.length;
    assert.equal(await auxiliaryClick(fileRow(added.path)), true);
    assert.equal(calls.length, countOutside);
    await openMenu(added.path);
    assert.equal(button("复制文件路径").disabled, true);
    assert.equal(button("在文件管理器中打开").disabled, true);

    repositoryRoot = "\\\\?\\UNC\\server\\share\\repo";
    const directory = `${repositoryRoot}\\sub`;
    const relative = "空 格.txt";
    const inside = { ...added, path: `sub/${relative}` };
    changes = [inside];
    await act(async () => root.render(React.createElement(Harness, { directory })));
    await openMenu(inside.path);
    await act(async () => button("复制文件路径").click());
    assert.equal(copied.at(-1), `\\\\server\\share\\repo\\sub\\${relative}`);
    await openMenu(inside.path);
    revealFails = true;
    await act(async () => button("在文件管理器中打开").click());
    assert.deepEqual(calls.filter((call) => call.command === "file_reveal").at(-1)?.args, {
      directory,
      path: relative,
    });
    assert.match(document.querySelector('[role="alert"]').textContent, /file is missing/);

    await act(async () => setUiLanguage("en"));
    const retained = { ...added, path: "keep.txt" };
    repositoryRoot = "/batch";
    changes = [tracked, added, retained];
    rollbackFails = false;
    await act(async () =>
      root.render(React.createElement(Harness, { directory: "/batch", changesOnly: true })),
    );
    const batchButton = button("Roll back selected");
    const batchCalls = () => calls.filter((call) => call.command === "git_rollback_files");
    const checkbox = (path) =>
      [...document.querySelectorAll(".git-commit-checkbox")].find((item) =>
        item.getAttribute("aria-label").endsWith(path),
      );
    assert.equal(batchButton.disabled, true);
    const mixedRows = [...document.querySelectorAll(".git-commit-checkbox")].filter((item) =>
      item.getAttribute("aria-label").endsWith(tracked.path),
    );
    await act(async () => mixedRows[1].click());
    await act(async () => button("Select All").click());
    assert.equal(document.querySelectorAll(".git-commit-checkbox:checked").length, 3);
    assert.equal(mixedRows[1].checked, true);
    assert.equal(batchCalls().length, 0);
    await act(async () => button("Deselect all").click());
    assert.equal(batchButton.disabled, true);
    await act(async () => checkbox(tracked.path).click());
    await act(async () => checkbox(added.path).click());
    assert.equal(batchButton.disabled, false);
    await act(async () => batchButton.click());
    assert.match(document.querySelector("dialog").textContent, /2 selected files/);
    assert.match(document.querySelector("dialog").textContent, /untracked files are deleted/);
    assert.deepEqual(
      [...document.querySelectorAll(".git-rollback-paths li")].map((item) => item.textContent),
      [tracked.path, added.path],
    );
    assert.equal(document.activeElement, button("Cancel"));
    await act(async () => button("Cancel").click());
    assert.equal(batchCalls().length, 0);
    assert.equal(document.activeElement, batchButton);

    await act(async () => editor.open("/batch", tracked.path));
    await act(async () => editor.change("batch draft"));
    savedFails = true;
    await act(async () => batchButton.click());
    await confirm();
    assert.equal(batchCalls().length, 0);
    assert.equal(editor.document.text, "batch draft");
    await act(async () => editor.cancel());
    savedFails = false;

    await act(async () => batchButton.click());
    await confirm();
    assert.deepEqual(
      batchCalls().map((call) => call.args),
      [
        {
          directory: "/batch",
          expected: [tracked, added],
          fingerprint: "preview-version",
          head: "a".repeat(40),
        },
      ],
    );
    assert.equal(batchButton.disabled, true);
    await act(async () => finish());
    assert.deepEqual(
      [...document.querySelectorAll(".git-file")].map((item) => item.title),
      [retained.path],
    );
    assert.equal(batchButton.disabled, true);
    assert.equal(document.querySelector('[role="alert"]'), null);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
