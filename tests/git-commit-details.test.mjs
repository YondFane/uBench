import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("Git history shows full messages, metadata and files without stale commit responses", async (context) => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { GitPanel } = await server.ssrLoadModule("/src/components/GitPanel.tsx");
  const { GitHistoryDock } = await server.ssrLoadModule("/src/components/GitHistoryDock.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { gitChangesViewKey } = await server.ssrLoadModule("/src/lib/git-changes.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const message =
    "feat: commit details\n\nShow the full message.\n显示完整提交信息。\n\n<script>literal text</script>";
  const commits = [
    { id: "a".repeat(40), subject: "feat: commit details", message },
    { id: "b".repeat(40), subject: "Empty commit", message: "Empty commit" },
    {
      id: "c".repeat(40),
      subject: "Unavailable files",
      message: "Unavailable files\n\nKeep metadata visible.",
    },
  ].map((item) => ({
    ...item,
    parents: [],
    author: "Test Author",
    timestamp: "2026-10-18T12:34:56+08:00",
  }));
  const files = [
    { path: "new.txt", index: "A", working: " " },
    { path: "src/main/中文 file.ts", original: "old.js", index: "R", working: " " },
  ];
  const combinedFile = {
    ...files[1],
    before: "d".repeat(40),
    after: commits[0].id,
  };
  const calls = [];
  const copied = [];
  const opened = [];
  const sourceOpened = [];
  let checkoutRoot;
  let pending;
  let comparisonHead;
  let delayedReview;
  let delayedHistory;
  let olderHistory;
  const topic = "refs/heads/topic";
  const branch = (name, oid, current) => ({
    kind: "local",
    name,
    full_name: `refs/heads/${name}`,
    oid,
    current,
    upstream: null,
    ahead: null,
    behind: null,
    worktree: null,
    remote: null,
    branch: null,
  });
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text) => copied.push(text) },
  });
  mockIPC((command, args) => {
    if (command === "git_references")
      return {
        root: checkoutRoot ?? args.directory,
        repository: args.directory,
        current: "release",
        remotes: [],
        references: comparisonHead
          ? [branch("release", comparisonHead, true), branch("topic", commits[1].id, false)]
          : [],
      };
    if (command === "git_remote_branches") return { branches: [], errors: [] };
    calls.push({ command, args });
    if (command === "git_snapshot")
      return {
        root: checkoutRoot ?? args.directory,
        branch: "release",
        head: commits[0].id,
        references: [],
        changes: [],
        truncated: false,
      };
    if (command === "git_history_query") {
      if (args.filter.text === "delayed") return delayedHistory.promise;
      if (args.filter.text === "older") {
        const offset = args.cursor?.offset ?? 0;
        if (offset === 1000) return olderHistory.promise;
        return { items: [], next: { heads: [commits[0].id], offset: offset + 500 } };
      }
      if (args.filter.text === "[") throw Error("GIT_HISTORY_REGEX_INVALID");
    }
    if (command === "git_history" || command === "git_history_query") {
      const items =
        args.reference === topic
          ? [
              { ...commits[1], in_current_branch: comparisonHead === commits[1].id },
              { ...commits[0], in_current_branch: true },
            ]
          : commits;
      return command === "git_history_query" ? { items, next: null } : items;
    }
    if (command === "git_branch_review") {
      if (args.base === topic) return delayedReview.promise;
      return {
        left: commits[0].id,
        right: commits[1].id,
        before: args.fromFork ? combinedFile.before : commits[0].id,
        counts: [1, 0],
        files: [{ ...files[1], stats: [2, 1] }],
      };
    }
    if (command === "git_review_commits") return [commits[0]];
    if (command === "git_files") {
      if (args.reference === commits[0].id) return pending?.promise ?? files;
      if (args.reference === commits[2].id) throw Error("Commit file read failed");
      return [];
    }
    if (command === "git_selection_files")
      return args.commits.includes(commits[0].id) ? [combinedFile] : [];
    if (command === "git_source_line") return args.line + 4;
    if (command === "git_selection_diff")
      return { text: "@@ -1 +1 @@\n-before\n+combined file diff", truncated: false };
    if (command === "git_diff")
      return {
        text: args.fullFile
          ? "@@ -1,5 +1,5 @@\n first unchanged line\n-before\n+after\n context\n-previous\n+next\n last unchanged line"
          : "@@ -2,3 +2,3 @@\n-before\n+after\n context\n-previous\n+next",
        full_file: args.fullFile,
        truncated: false,
      };
    throw Error(command);
  });
  const render = (directory = "/repo", diffVisible = true) =>
    root.render(
      React.createElement(GitPanel, {
        directory,
        expanded: false,
        diffVisible,
        onExpandedChange() {},
        headerActions: null,
        resizeHandle: null,
      }),
    );
  const click = async (selector, modifiers) => {
    const button = document.querySelector(selector);
    assert.ok(button, selector);
    await act(async () => {
      if (modifiers)
        button.dispatchEvent(new window.MouseEvent("click", { bubbles: true, ...modifiers }));
      else button.click();
    });
  };
  try {
    setUiLanguage("en");
    await act(async () => render("/repo", false));
    await click('[role="tab"]:last-child');
    assert.equal(document.querySelector(".git-history-target"), null);
    assert.equal(document.querySelector(".git-changes-view"), null);
    assert.equal(calls.find((call) => call.command === "git_history").args.reference, "HEAD");
    const row = document.querySelector(".git-commit");
    assert.match(row.title, /显示完整提交信息。/);
    assert.match(row.title, new RegExp(commits[0].id));
    assert.match(row.title, /Test Author/);
    await click(".git-commit");
    assert.equal(document.querySelector(".git-commit-message").textContent, message);
    assert.match(document.querySelector(".git-commit-details").textContent, /Test Author/);
    assert.match(
      document.querySelector(".git-commit-details").textContent,
      new RegExp(commits[0].id),
    );
    assert.equal(document.querySelector(".git-commit-details script"), null);
    assert.equal(document.querySelectorAll(".git-file").length, 2);
    assert.match(document.body.textContent, /Changed files \(2\)/);
    const measure = window.HTMLElement.prototype.getBoundingClientRect;
    const clientHeight = Object.getOwnPropertyDescriptor(
      window.Element.prototype,
      "clientHeight",
    ).get;
    context.mock.getter(window.Element.prototype, "clientHeight", function () {
      return this.matches(".git-diff-scroll") ? 400 : clientHeight.call(this);
    });
    context.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function () {
      if (this.matches(".context-menu")) return new window.DOMRect(0, 0, 220, 84);
      if (this.matches(".git-diff-scroll")) return new window.DOMRect(0, 50, 600, 400);
      if (this.dataset.changeBlock === "0") {
        const viewport = this.closest(".git-diff-scroll");
        return new window.DOMRect(0, 950 - viewport.scrollTop, 600, 20);
      }
      return measure.call(this);
    });
    await click(".git-file");
    const diff = calls.filter((call) => call.command === "git_diff").at(-1);
    assert.equal(diff.args.reference, commits[0].id);
    assert.equal(diff.args.mode, "commit");
    assert.equal(diff.args.path, files[0].path);
    const diffElement = document.querySelector(".git-diff");
    assert.ok(diffElement.querySelector('[aria-keyshortcuts="Alt+ArrowDown"]'));
    assert.equal(diffElement.querySelectorAll("[data-change-block]").length, 2);
    const altArrow = async (element, key) => {
      const event = new window.KeyboardEvent("keydown", {
        key,
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => element.dispatchEvent(event));
      assert.equal(event.defaultPrevented, true);
    };
    const viewport = diffElement.querySelector(".git-diff-scroll");
    assert.equal(viewport.scrollTop, 0);
    await act(async () => render());
    assert.equal(viewport.scrollTop, 700);
    viewport.querySelector('[data-change-block="1"]').getBoundingClientRect = () => ({
      top: 180,
    });
    await altArrow(viewport, "ArrowDown");
    assert.equal(viewport.scrollTop, 822);
    await click(".git-changes-view");
    assert.equal(localStorage.getItem(gitChangesViewKey), "tree");
    assert.equal(document.querySelector(".git-diff"), diffElement);
    assert.equal(calls.filter((call) => call.command === "git_diff").at(-1), diff);
    assert.equal(
      document.querySelector('[data-folder="src"]').getAttribute("aria-expanded"),
      "false",
    );
    await altArrow(diffElement, "ArrowLeft");
    assert.equal(
      document.querySelector('[data-folder="src"]').getAttribute("aria-expanded"),
      "true",
    );
    assert.equal(document.querySelector(".git-file.selected").dataset.path, files[1].path);
    const nextViewport = diffElement.querySelector(".git-diff-scroll");
    assert.equal(nextViewport.scrollTop, 700);
    const renamed = document.querySelector(".git-file.selected");
    assert.equal(renamed.title, "old.js → src/main/中文 file.ts");
    assert.ok(renamed.querySelector('[data-file-icon="typescript"]'));
    assert.equal(
      calls.filter((call) => call.command === "git_diff").at(-1).args.original,
      "old.js",
    );
    assert.equal(
      calls.filter((call) => call.command === "git_diff").at(-1).args.reference,
      commits[0].id,
    );
    await click(".git-changes-view");
    assert.equal(localStorage.getItem(gitChangesViewKey), "list");
    assert.equal(document.querySelector(".git-file.selected").dataset.path, files[1].path);
    nextViewport.scrollTop = 900;
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(nextViewport.scrollTop, 900);
    assert.equal(document.querySelector(".git-commit-message").textContent, message);
    await click(".history-back");
    assert.equal(document.querySelector(".git-commit-details"), null);
    assert.equal(document.querySelectorAll(".git-commit").length, 3);
    pending = Promise.withResolvers();
    await click(".git-commit");
    assert.equal(document.querySelectorAll(".git-file").length, 0);
    await click(".history-back");
    await click(".git-commit:nth-child(2)");
    assert.match(document.body.textContent, /This commit has no changed files/);
    await act(async () => pending.resolve([{ path: "stale.txt", index: "M", working: " " }]));
    assert.doesNotMatch(document.body.textContent, /stale.txt/);
    pending = undefined;
    await click(".history-back");
    await click(".git-commit:nth-child(3)");
    assert.match(document.querySelector('[role="alert"]').textContent, /Commit file read failed/);
    assert.match(
      document.querySelector(".git-commit-message").textContent,
      /Keep metadata visible/,
    );
    await click(".history-back");
    await click(".git-commit");
    assert.equal(document.querySelector('[role="alert"]'), null);
    await act(async () => setUiLanguage("zh-Hans"));
    assert.match(document.querySelector(".git-commit-details").textContent, /提交信息/);
    assert.match(document.body.textContent, /变动文件（2）/);
    await act(async () => render("/other-repo"));
    assert.equal(document.querySelector(".git-commit-details"), null);
    await act(async () => render("/repo"));
    assert.equal(document.querySelector(".git-commit-details"), null);

    await context.test("branch and history menus stay usable during a guarded merge", async () => {
      await act(async () => setUiLanguage("en"));
      comparisonHead = commits[0].id;
      const comparisons = [];
      const noop = () => {};
      const renderDock = (disabled) =>
        act(async () =>
          root.render(
            React.createElement(GitHistoryDock, {
              directory: "/repo",
              name: "repo",
              filesView: "tree",
              revision: 0,
              disabled,
              dock: { expanded: false, toggleExpanded: noop, close: noop },
              beforeMutation: assert.fail,
              guardReset: assert.fail,
              onPick: assert.fail,
              onBusyChange: noop,
              onComparison: (request) => comparisons.push(request),
            }),
          ),
        );
      const mouse = (row, type, button = 2) =>
        act(async () => {
          row.dispatchEvent(
            new window.MouseEvent(type, {
              bubbles: true,
              cancelable: true,
              button,
              clientX: window.innerWidth - 2,
              clientY: window.innerHeight - 50,
            }),
          );
        });
      const labels = () =>
        Array.from(document.querySelectorAll('[role="menuitem"]'), (item) => item.textContent);
      const branchRow = () =>
        document.querySelector('[data-node="refs/heads/topic"] .git-tree-name');
      const commitRow = () =>
        document.querySelector(".git-commit:nth-child(2) .git-dock-commit-subject");
      await renderDock(true);
      assert.equal(branchRow().closest("button").title, "topic");
      await mouse(branchRow(), "contextmenu");
      assert.equal(branchRow().closest("button").title, "");
      assert.deepEqual(labels(), ["Preview history", "Copy name"]);
      const popup = document.querySelector(".git-reference-menu");
      assert.equal(popup.style.top, `${window.innerHeight - 50 - 84}px`);
      assert.equal(popup.style.left, `${window.innerWidth - 220 - 8}px`);
      await click(".git-reference-menu button:last-child");
      assert.equal(copied.at(-1), "topic");
      assert.equal(branchRow().closest("button").title, "topic");
      await mouse(commitRow(), "contextmenu");
      assert.equal(commitRow().closest("button").title, "");
      assert.deepEqual(labels(), ["View commit diff"]);
      await click(".context-menu button");
      assert.equal(comparisons[0].reference, commits[1].id);
      assert.match(commitRow().closest("button").title, /Empty commit/);
      await renderDock(false);
      await mouse(branchRow(), "mousedown", 0);
      assert.deepEqual(labels(), []);
      await mouse(branchRow(), "mousedown");
      assert.ok(labels().includes("Switch to this branch"));
      const first = document.activeElement;
      await mouse(branchRow(), "contextmenu");
      assert.equal(document.activeElement, first);
      await mouse(commitRow(), "pointerdown");
      await mouse(commitRow(), "mousedown");
      assert.ok(labels().includes("View commit diff"));
      assert.equal(document.querySelectorAll('[role="menu"]').length, 1);
      assert.ok(document.querySelectorAll('[role="menuitem"]').length > 1);
      await renderDock(true);
      assert.deepEqual(labels(), ["View commit diff"]);
      await mouse(branchRow(), "pointerdown");
      await mouse(branchRow(), "mousedown");
      assert.deepEqual(labels(), ["Preview history", "Copy name"]);
      await renderDock(false);
      assert.deepEqual(labels(), ["Preview history", "Copy name"]);
      await mouse(document.body, "pointerdown", 0);
      assert.deepEqual(labels(), []);
      comparisonHead = undefined;
    });

    await context.test(
      "the three-column dock combines selected commits into one file tree",
      async () => {
        const noop = () => {};
        function DockHarness({ directory }) {
          const [comparison, setComparison] = React.useState();
          const [activePath, setActivePath] = React.useState(null);
          const [filesView, setFilesView] = React.useState("tree");
          const [revision, setRevision] = React.useState(0);
          const [root, setRoot] = React.useState();
          return React.createElement(
            React.Fragment,
            null,
            React.createElement(GitHistoryDock, {
              key: directory,
              directory,
              checkoutRoot: root,
              onCheckoutRoot: setRoot,
              name: "repo",
              filesView,
              onFilesViewChange: setFilesView,
              revision,
              disabled: false,
              dock: { expanded: false, toggleExpanded: noop, close: noop },
              beforeMutation: noop,
              onBusyChange: noop,
              onChanged: () => setRevision((value) => value + 1),
              onWorktreeCreated: noop,
              onComparison: setComparison,
              activeCommitFile:
                comparison && activePath
                  ? { reference: comparison.reference, path: activePath }
                  : undefined,
              onOpenFile: (path) => opened.push(path),
            }),
            comparison &&
              React.createElement(GitPanel, {
                key: comparison.reference,
                directory,
                checkoutRoot: root,
                comparison,
                commitFilesView: filesView,
                onDiffPathChange: setActivePath,
                onCloseComparison: () => setComparison(undefined),
                expanded: false,
                onExpandedChange: noop,
                onOpenFile: (path, line) => sourceOpened.push({ path, line }),
              }),
          );
        }
        await act(async () => {
          setUiLanguage("en");
        });
        comparisonHead = commits[0].id;
        for (const [directory, displayed] of [
          [String.raw`\\?\D:\workspace\repo`, String.raw`D:\workspace\repo`],
          ["//?/UNC/server/share/repo", String.raw`\\server\share\repo`],
          ["/repo", "/repo"],
        ]) {
          await act(async () => root.render(React.createElement(DockHarness, { directory })));
          const path = document.querySelector(".git-history-dock .java-project-path");
          assert.equal(path.textContent, displayed);
          assert.equal(path.title, displayed);
          assert.equal(
            calls.filter((call) => call.command === "git_history_query").at(-1)?.args.directory,
            directory,
          );
        }
        assert.equal(
          document.querySelectorAll(".git-history-dock-body > [role=separator]").length,
          2,
        );
        const right = () =>
          document.querySelector('.git-dock-details[aria-label="Commit details"]');
        assert.match(right().textContent, /Select a commit/);
        const statuses = () =>
          [...document.querySelectorAll(".git-dock-commits .git-commit-branch-status")].map(
            (item) => item.textContent,
          );
        assert.deepEqual(statuses(), []);
        await click(`[data-node="${topic}"]`);
        assert.deepEqual(statuses(), ["Not merged", "Merged"]);
        comparisonHead = commits[1].id;
        await act(async () => window.dispatchEvent(new window.Event("focus")));
        assert.deepEqual(statuses(), ["Merged", "Merged"]);
        await click('[data-node="refs/heads/release"]');
        assert.deepEqual(statuses(), []);
        const first = ".git-dock-commits .git-commit:nth-child(1)";
        pending = Promise.withResolvers();
        await click(first);
        assert.match(right().textContent, /Loading/);
        await click(".git-dock-commits .git-commit:nth-child(2)");
        await act(async () =>
          pending.resolve([{ path: "stale-dock.txt", index: "M", working: " " }]),
        );
        assert.doesNotMatch(right().textContent, /stale-dock.txt/);
        assert.match(right().textContent, /This commit has no changed files/);
        await click(".git-dock-commits .git-commit:nth-child(3)");
        assert.match(
          right().querySelector('[role="alert"]').textContent,
          /Commit file read failed/,
        );
        pending = undefined;
        await click(first);
        assert.equal(right().querySelector("pre").textContent, message);
        assert.equal(document.querySelectorAll(".git-dock-commits .git-commit").length, 3);
        const renamedSelector = `.git-dock-details .git-file[data-path="${files[1].path}"]`;
        const summarySelector = '.git-dock-details summary[title="src/main"]';
        const folderDetails = () => document.querySelector(summarySelector).closest("details");
        assert.equal(right().querySelector(".git-directory-name").textContent, "src/main");
        assert.equal(right().querySelector(".git-change-count").textContent, "1");
        assert.equal(folderDetails().open, true);
        await click(summarySelector);
        assert.equal(folderDetails().open, false);
        await click(summarySelector);
        assert.equal(folderDetails().open, true);
        await click(renamedSelector);
        assert.equal(
          right().querySelector('.git-file[aria-pressed="true"]').title,
          "old.js → src/main/中文 file.ts",
        );
        const args = calls.filter((call) => call.command === "git_diff").at(-1).args;
        assert.deepEqual(args, {
          directory: "/repo",
          path: files[1].path,
          original: "old.js",
          mode: "commit",
          reference: commits[0].id,
          fullFile: true,
        });
        assert.equal(
          document.querySelector(".git-comparison-view .git-diff-path").textContent,
          files[1].path,
        );
        const central = () => document.querySelector(".git-comparison-view");
        const pathIcon = () => central().querySelector(".git-diff-path .file-type-icon");
        assert.equal(pathIcon()?.dataset.fileIcon, "typescript");
        assert.equal(central().querySelector(".git-file"), null);
        assert.equal(central().querySelector(".git-list-area").hidden, true);
        assert.equal(central().querySelector(".git-changes-view"), null);
        assert.equal(central().querySelectorAll(".git-linked-pane").length, 2);
        assert.ok(central().querySelector('[aria-label="Next change"]'));
        assert.equal(central().querySelector(".diff-hunk"), null);
        assert.match(central().textContent, /first unchanged line/);
        assert.match(central().textContent, /last unchanged line/);
        await click('.git-linked-pane[data-side="after"] [data-source-line="3"]');
        await click('.git-comparison-view [aria-label="Jump to Source"]');
        assert.deepEqual(calls.filter(({ command }) => command === "git_source_line").at(-1).args, {
          directory: "/repo",
          path: files[1].path,
          line: 3,
          reference: commits[0].id,
          fromIndex: false,
        });
        assert.deepEqual(sourceOpened.at(-1), { path: files[1].path, line: 7 });
        const shortcut = new window.KeyboardEvent("keydown", {
          key: "ArrowDown",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        });
        await act(async () => central().querySelector(".git-linked-pane").dispatchEvent(shortcut));
        assert.equal(shortcut.defaultPrevented, true);
        assert.deepEqual(sourceOpened.at(-1), { path: files[1].path, line: 7 });
        await click('.git-comparison-view [aria-label="Full file"]');
        assert.equal(
          calls.filter((call) => call.command === "git_diff").at(-1).args.fullFile,
          false,
        );
        assert.ok(central().querySelector(".diff-hunk"));
        assert.doesNotMatch(central().textContent, /last unchanged line/);
        await click('.git-comparison-view [aria-label="Full file"]');
        assert.match(central().textContent, /last unchanged line/);
        await altArrow(central().querySelector(".git-diff"), "ArrowRight");
        assert.equal(central().querySelector(".git-diff-path").textContent, files[0].path);
        assert.equal(pathIcon()?.dataset.fileIcon, "text");
        assert.equal(central().querySelectorAll(".git-linked-pane").length, 2);
        await click(summarySelector);
        assert.equal(folderDetails().open, false);
        await altArrow(central().querySelector(".git-diff"), "ArrowLeft");
        assert.equal(folderDetails().open, true);
        assert.equal(
          right().querySelector('.git-file[aria-pressed="true"]').dataset.path,
          files[1].path,
        );

        const fetchCount = calls.filter(({ command }) => command === "git_files").length;
        await click('.git-dock-details [aria-label="Switch to list view"]');
        assert.equal(right().querySelector(".git-changes-tree"), null);
        assert.equal(calls.filter(({ command }) => command === "git_files").length, fetchCount);
        assert.equal(
          right().querySelector('.git-file[aria-pressed="true"]').dataset.path,
          files[1].path,
        );
        await click('.git-comparison-view [aria-label="Switch to unified diff"]');
        await altArrow(central().querySelector(".git-diff"), "ArrowLeft");
        assert.equal(central().querySelector(".git-diff-path").textContent, files[0].path);
        assert.ok(central().querySelector(".git-unified-diff"));
        await click('.git-dock-details [aria-label="Group by extension"]');
        assert.equal(
          right().querySelector(".git-extension-groups .git-directory-name").textContent,
          ".ts",
        );
        assert.equal(right().querySelector(".git-file.selected").dataset.path, files[0].path);
        await altArrow(central().querySelector(".git-diff"), "ArrowLeft");
        assert.equal(central().querySelector(".git-diff-path").textContent, files[1].path);
        assert.equal(calls.filter(({ command }) => command === "git_files").length, fetchCount);
        await click('.git-dock-details [aria-label="Switch to tree view"]');
        await click('.git-comparison-view [aria-label="Close diff"]');
        assert.equal(central(), null);

        // Keep refs stable during the file-view checks, even when the branch poll fires.
        // 切换文件视图期间保持分支数据稳定，避免定时刷新触发额外的文件读取。
        comparisonHead = undefined;
        checkoutRoot = String.raw`\\?\D:\workspace\repo`;
        const directory = `${checkoutRoot}\\src`;
        await act(async () =>
          root.render(React.createElement(DockHarness, { key: directory, directory })),
        );
        await click(first);
        await click(renamedSelector);
        const showMenu = async (row, keyboard) =>
          act(async () =>
            row.dispatchEvent(
              keyboard
                ? new window.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true })
                : new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
            ),
          );
        const menuButtons = () => [...document.querySelectorAll(".git-file-menu [role=menuitem]")];
        const diffCount = calls.filter((call) => call.command === "git_diff").length;
        const renamedFile = right().querySelector('.git-file[title^="old.js"]');
        await showMenu(renamedFile, true);
        assert.deepEqual(
          menuButtons().map((button) => button.textContent),
          ["Open file", "Copy file name", "Copy file path"],
        );
        await act(async () => menuButtons()[1].click());
        assert.equal(copied.at(-1), "中文 file.ts");
        assert.equal(document.activeElement, renamedFile);
        await showMenu(renamedFile);
        await act(async () => menuButtons()[2].click());
        assert.equal(copied.at(-1), String.raw`D:\workspace\repo\src\main\中文 file.ts`);
        await showMenu(renamedFile);
        await act(async () => menuButtons()[0].click());
        assert.deepEqual(opened, ["main/中文 file.ts"]);

        const outside = right().querySelector('.git-file[title="new.txt"]');
        const middleClick = (row) =>
          act(async () =>
            row.dispatchEvent(new window.MouseEvent("auxclick", { button: 1, bubbles: true })),
          );
        await middleClick(renamedFile);
        await middleClick(outside);
        assert.deepEqual(opened, ["main/中文 file.ts", "main/中文 file.ts"]);
        assert.equal(menuButtons().length, 0);
        await showMenu(outside);
        assert.equal(menuButtons()[0].disabled, true);
        await act(async () => menuButtons()[2].click());
        assert.equal(copied.at(-1), String.raw`D:\workspace\repo\new.txt`);
        assert.equal(calls.filter((call) => call.command === "git_diff").length, diffCount);

        checkoutRoot = undefined;
        await act(async () =>
          root.render(React.createElement(DockHarness, { directory: "/repo" })),
        );
        const historyRow = (index) => `.git-dock-commits .git-commit:nth-child(${index + 1})`;
        const selectedSubjects = () =>
          [...document.querySelectorAll('.git-dock-commits [aria-pressed="true"]')].map(
            (button) => button.querySelector(".git-dock-commit-subject").textContent,
          );
        await click(historyRow(0));
        await showMenu(document.querySelector(historyRow(0)));
        await click('[role="menuitem"]');
        assert.equal(central().querySelector(".git-diff-path").textContent, files[1].path);
        assert.equal(central().querySelectorAll(".git-linked-pane").length, 2);
        assert.equal(
          right().querySelector('.git-file[aria-pressed="true"]').dataset.path,
          files[1].path,
        );
        await click(historyRow(2), { metaKey: true });
        assert.deepEqual(selectedSubjects(), [commits[0].subject, commits[2].subject]);
        assert.match(right().textContent, /2 commits selected/);
        assert.deepEqual(
          calls.filter((call) => call.command === "git_selection_files").at(-1).args.commits,
          [commits[0].id, commits[2].id],
        );
        assert.equal(right().querySelectorAll(".git-dock-commit-details article").length, 2);
        const folder = right().querySelector(".git-changes-tree summary");
        assert.equal(folder.title, "src/main");
        assert.equal(right().querySelectorAll(".git-file").length, 1);
        await click(".git-dock-details .git-file");
        assert.equal(central().querySelector(".git-file"), null);
        assert.equal(central().querySelectorAll(".git-linked-pane").length, 2);
        assert.equal(
          right().querySelector('.git-file[aria-pressed="true"]').title,
          "old.js → src/main/中文 file.ts",
        );
        assert.deepEqual(
          calls.filter((call) => call.command === "git_selection_diff").at(-1).args,
          {
            directory: "/repo",
            path: combinedFile.path,
            original: combinedFile.original,
            before: combinedFile.before,
            after: combinedFile.after,
            fullFile: true,
          },
        );
        assert.match(
          document.querySelector(".git-comparison-view .git-diff").textContent,
          /combined file diff/,
        );

        await showMenu(document.querySelector(historyRow(2)));
        assert.equal(selectedSubjects().length, 2);
        await click('[role="menuitem"]');
        assert.equal(
          calls.filter((call) => call.command === "git_files").at(-1).args.reference,
          commits[2].id,
        );
        await click(historyRow(2), { ctrlKey: true });
        assert.deepEqual(selectedSubjects(), [commits[0].subject]);
        assert.equal(right().querySelector("pre").textContent, message);

        await click(historyRow(0));
        await click(historyRow(2), { shiftKey: true });
        assert.deepEqual(
          selectedSubjects(),
          commits.map((commit) => commit.subject),
        );
        assert.deepEqual(
          calls.filter((call) => call.command === "git_selection_files").at(-1).args.commits,
          commits.map((commit) => commit.id),
        );
        await click(historyRow(0), { metaKey: true });
        assert.match(right().textContent, /The selected commits have no net file changes/);
        await click(historyRow(1));
        assert.deepEqual(selectedSubjects(), [commits[1].subject]);

        const toolbar = document.querySelector(".git-history-toolbar");
        const latestQuery = () =>
          calls.filter(({ command }) => command === "git_history_query").at(-1).args;
        function input(element, value) {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(
            element,
            value,
          );
          element.dispatchEvent(new window.Event("input", { bubbles: true }));
        }
        async function submit(form) {
          await act(async () =>
            form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
          );
        }
        const searchBox = toolbar.querySelector('input[type="search"]');
        let observedEnd;
        window.IntersectionObserver = class {
          constructor(callback, options) {
            this.callback = callback;
            assert.equal(options.root, document.querySelector(".git-dock-commits"));
          }
          observe(target) {
            assert.equal(target, document.querySelector(".git-history-end"));
            observedEnd = this;
          }
          disconnect() {
            if (observedEnd === this) observedEnd = undefined;
          }
        };
        delayedHistory = Promise.withResolvers();
        await act(async () => input(searchBox, "delayed"));
        await submit(searchBox.closest("form"));
        await act(async () => input(searchBox, "older"));
        await submit(searchBox.closest("form"));
        assert.equal(latestQuery().filter.text, "older");
        await act(async () => delayedHistory.resolve({ items: [commits[0]], next: null }));
        assert.equal(document.querySelectorAll(".git-dock-commits .git-commit").length, 0);
        assert.equal(document.querySelector(".git-dock-commits button"), null);
        await act(async () => observedEnd.callback([{ isIntersecting: false }]));
        assert.equal(latestQuery().cursor, null);
        await act(async () => observedEnd.callback([{ isIntersecting: true }]));
        assert.equal(latestQuery().cursor.offset, 500);
        assert.equal(document.querySelectorAll(".git-dock-commits .git-commit").length, 0);

        olderHistory = Promise.withResolvers();
        const nextPage = observedEnd.callback;
        await act(async () => {
          nextPage([{ isIntersecting: true }]);
          nextPage([{ isIntersecting: true }]);
        });
        const lastPageCalls = () =>
          calls.filter(
            ({ command, args }) => command === "git_history_query" && args.cursor?.offset === 1000,
          );
        assert.equal(lastPageCalls().length, 1);
        assert.match(
          document.querySelector(".git-dock-commits [role=status]").textContent,
          /Loading/,
        );
        await act(async () => olderHistory.resolve({ items: [commits[1]], next: null }));
        assert.equal(observedEnd, undefined);
        assert.equal(document.querySelector(".git-history-end"), null);
        assert.equal(
          document.querySelector(".git-dock-commits .git-dock-commit-subject").textContent,
          commits[1].subject,
        );
        assert.equal(document.querySelector(".git-dock-commits .commit-graph"), null);

        await act(async () => input(searchBox, "["));
        await click('.git-history-search [aria-label="Regular expression"]');
        assert.equal(searchBox.getAttribute("aria-invalid"), "true");
        assert.match(
          document.getElementById(searchBox.getAttribute("aria-describedby")).textContent,
          /regular expression is invalid/,
        );
        await act(async () => input(searchBox, ""));
        await submit(searchBox.closest("form"));
        assert.ok(document.querySelector(".git-dock-commits .commit-graph"));

        comparisonHead = commits[0].id;
        await act(async () => window.dispatchEvent(new window.Event("focus")));
        await click(".git-history-filter-buttons button:first-child");
        const select = toolbar.querySelector("select");
        await act(async () => {
          select.value = topic;
          select.dispatchEvent(new window.Event("change", { bubbles: true }));
        });
        await submit(toolbar.querySelector(".git-history-filter-panel"));
        assert.equal(latestQuery().reference, topic);
        assert.equal(
          document.querySelector(`[data-node="${topic}"]`).getAttribute("aria-selected"),
          "true",
        );
        await click(".git-history-filter-buttons button:first-child");
        await click('.git-history-filter-actions button[type="button"]');
        assert.equal(latestQuery().reference, null);
        assert.equal(document.querySelector('[data-node][aria-selected="true"]'), null);

        await click(".git-history-filter-buttons button:nth-child(2)");
        await act(async () =>
          input(toolbar.querySelector(".git-history-filter-panel input"), "Test Author"),
        );
        await submit(toolbar.querySelector(".git-history-filter-panel"));
        const beforeRefresh = calls.filter(({ command }) => command === "git_history_query").length;
        assert.equal(latestQuery().filter.author, "Test Author");
        await click('.git-history-toolbar [aria-label="Refresh commit history"]');
        assert.ok(
          calls.filter(({ command }) => command === "git_history_query").length > beforeRefresh,
        );
        assert.equal(latestQuery().filter.author, "Test Author");
      },
    );
    await context.test(
      "branch comparison discards an older response after swapping sides",
      async () => {
        comparisonHead = commits[0].id;
        delayedReview = Promise.withResolvers();
        const latest = (command) => calls.findLast((call) => call.command === command).args;
        await act(async () =>
          root.render(
            React.createElement(GitPanel, {
              directory: "/repo",
              comparison: { mode: "compare", reference: topic, title: "topic" },
              expanded: false,
              onExpandedChange() {},
            }),
          ),
        );
        assert.deepEqual(latest("git_branch_review"), {
          directory: "/repo",
          base: topic,
          target: "HEAD",
          fromFork: true,
        });
        await click('[aria-label="Swap branches"]');
        assert.deepEqual(latest("git_branch_review"), {
          directory: "/repo",
          base: "HEAD",
          target: topic,
          fromFork: true,
        });
        assert.equal(
          document
            .querySelector(".git-branch-review .git-extension-view")
            .getAttribute("aria-pressed"),
          "true",
        );
        assert.equal(
          document.querySelector(".git-branch-review .git-extension-groups .git-directory-name")
            .textContent,
          ".ts",
        );
        assert.equal(latest("git_selection_diff").before, combinedFile.before);
        assert.equal(latest("git_selection_diff").after, commits[1].id);
        assert.equal(latest("git_selection_diff").original, files[1].original);
        assert.equal(latest("git_review_commits").include, commits[0].id);
        await act(async () =>
          delayedReview.resolve({
            left: commits[1].id,
            right: commits[0].id,
            counts: [0, 0],
            files: [],
          }),
        );
        assert.equal(document.querySelector(".git-diff-path").textContent, files[1].path);
        await click(".git-review-modes button:last-child");
        assert.equal(latest("git_branch_review").fromFork, false);
        assert.equal(latest("git_selection_diff").before, commits[0].id);
        await click(".git-exclusive section:first-child button");
        assert.equal(latest("git_files").reference, commits[0].id);
        await click(".git-branch-review .inspector-header button");
        assert.equal(latest("git_selection_diff").after, commits[1].id);
        assert.match(
          document.querySelector(".git-branch-review .inspector-header").textContent,
          /Committed changes only/,
        );
      },
    );
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
