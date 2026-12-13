import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer, waitForPanel } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("Git Worktree registration refreshes the owning project, preserves its selection and reports storage failures", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLDialogElement",
    "Node",
    "localStorage",
  ])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.isTauri = true;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createTestServer({
    plugins: [
      {
        name: "git-worktree-renderers",
        enforce: "pre",
        resolveId(id) {
          if (
            ["/GitHistoryDock", "/TerminalWorkspace", "/DeferredFileEditor", "/FileEditor"].some(
              (name) => id.endsWith(name),
            )
          )
            return "\0git-worktree:" + id.split("/").at(-1);
        },
        load(id) {
          if (id === "\0git-worktree:GitHistoryDock")
            return `export function GitHistoryDock(props) { globalThis.gitWorktreeAppProps = props; return null; }`;
          if (id === "\0git-worktree:TerminalWorkspace")
            return `export function TerminalWorkspace() { return null; }`;
          if (id === "\0git-worktree:DeferredFileEditor")
            return `export function DeferredFileEditor() { return null; }`;
          if (id === "\0git-worktree:FileEditor")
            return `export function CodeEditor() { return null; }`;
        },
      },
    ],
  });
  const { App } = await server.ssrLoadModule("/src/App.tsx");
  const { SettingsProvider } = await server.ssrLoadModule("/src/lib/SettingsContext.tsx");
  const { emptyWorkspace, sessionEntries, workspaceKey } =
    await server.ssrLoadModule("/src/lib/workspace.ts");
  const { defaults, settingsKey } = await server.ssrLoadModule("/src/lib/settings.ts");
  const state = emptyWorkspace();
  const existing = {
    id: "existing-tree",
    path: "/repo/tree",
    branch: "feature/existing",
    name: "Keep this name",
    missing: false,
  };
  const session = {
    id: "session",
    name: "Keep session",
    shell: "default",
    pinned: false,
    worktreeId: existing.id,
  };
  state.projects = [
    {
      id: "project",
      name: "Repository",
      directory: "/repo",
      workspaceId: state.selectedWorkspace,
      sessions: [session],
      worktrees: [existing],
    },
    {
      id: "another",
      name: "Another project",
      directory: "/another",
      workspaceId: state.selectedWorkspace,
      sessions: [],
    },
  ];
  state.selectedProject = "project";
  state.selectedWorktree = existing.id;
  state.selectedSession = session.id;
  localStorage.setItem(workspaceKey, JSON.stringify(state));
  localStorage.setItem(
    settingsKey,
    JSON.stringify({ ...defaults, language: "en", defaultShell: "cmd" }),
  );
  let created = false;
  let missing = false;
  let locked = false;
  let unlockError;
  let newWorktreeBranch = "feature/new";
  let pull;
  const calls = [];
  mockIPC((command, args) => {
    if (command === "project_run_summary") return { java: 0, python: 0 };
    calls.push({ command, args });
    if (command === "runtime_info")
      return {
        platform: "windows",
        home: "/home",
        agents: [],
        agent_definitions: [],
        version: "test",
        debug: true,
        chat_directory: "/home/chats",
      };
    if (command === "local_session_list" || command === "ssh_session_list")
      return { sessions: [], closed: [] };
    if (command === "delete_worktree" || command === "project_worktrees") {
      if (command === "delete_worktree") {
        if (locked && !args.confirmation)
          return {
            status: "confirm_unlock",
            token: "lock-token",
            path: "D:/测试 项目/.orca-preparing/new-tree",
            orca: true,
          };
        if (!args.missingOnly && !missing && !args.confirmation)
          return { status: "confirm_removal", token: "directory-token" };
        if (args.confirmation && unlockError) throw unlockError;
        if (missing || args.confirmation) created = false;
      }
      const worktrees =
        args.directory === "/repo"
          ? [
              existing,
              ...(created ? [{ path: "/repo/new-tree", branch: newWorktreeBranch, missing }] : []),
            ]
          : [];
      return command === "delete_worktree" ? { status: "updated", worktrees } : worktrees;
    }
    if (command === "files_list") return { entries: [], partial: false, skipped: 0 };
    if (command === "git_branches")
      return {
        current: "feature/existing",
        local: ["feature/existing"],
        upstream: "origin/feature/existing",
      };
    if (command === "git_branch_action") {
      pull = Promise.withResolvers();
      return pull.promise;
    }
    if (command === "update_status") return { enabled: false, version: "", downloaded: false };
    return null;
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    await act(async () =>
      root.render(React.createElement(SettingsProvider, null, React.createElement(App))),
    );
    await act(async () => document.querySelector(".git-history-launcher").click());
    await waitForPanel(act, () => globalThis.gitWorktreeAppProps);
    assert.equal(globalThis.gitWorktreeAppProps.directory, "/repo/tree");
    created = true;
    await act(async () => globalThis.gitWorktreeAppProps.onWorktreeCreated("/repo/tree"));
    assert.equal(
      calls.filter((call) => call.command === "project_worktrees").at(-1).args.directory,
      "/repo",
    );
    const saved = JSON.parse(localStorage.getItem(workspaceKey));
    assert.equal(saved.selectedProject, "project");
    assert.equal(saved.selectedWorktree, existing.id);
    assert.equal(saved.selectedSession, session.id);
    assert.equal(saved.projects[0].worktrees.length, 2);
    assert.equal(saved.projects[0].worktrees[0].name, existing.name);
    assert.deepEqual(saved.projects[0].sessions, [session]);
    assert.equal(
      calls.some((call) => call.command === "start_session"),
      false,
    );
    const stored = localStorage.getItem(workspaceKey);
    const setItem = dom.window.Storage.prototype.setItem;
    dom.window.Storage.prototype.setItem = function (key, value) {
      if (key === workspaceKey) throw new Error("Storage full");
      return setItem.call(this, key, value);
    };
    await act(async () => globalThis.gitWorktreeAppProps.onWorktreeCreated("/repo/tree"));
    newWorktreeBranch = "feature/renamed";
    await act(async () =>
      assert.rejects(
        globalThis.gitWorktreeAppProps.onWorktreeCreated("/repo/tree"),
        /project tree could not be saved/,
      ),
    );
    newWorktreeBranch = "feature/new";
    assert.equal(localStorage.getItem(workspaceKey), stored);
    dom.window.Storage.prototype.setItem = setItem;
    const row = (name) => document.querySelector('.folder-row .row-label[title^="' + name + ' —"]');
    const deleteAction = async (name) => {
      await act(async () =>
        row(name).dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true })),
      );
      return [...document.querySelectorAll('.context-menu [role="menuitem"]')].find(
        (item) => item.textContent === "Delete worktree",
      );
    };
    await t.test(
      "deleting a normal Worktree requires confirmation and keeps other sessions",
      async () => {
        assert.equal((await deleteAction(existing.name)).disabled, true);
        await act(async () => row(newWorktreeBranch).click());
        assert.equal(globalThis.gitWorktreeAppProps.directory, "/repo/new-tree");
        const action = await deleteAction(newWorktreeBranch);
        window.confirm = () => false;
        await act(async () => action.click());
        assert.ok(row(newWorktreeBranch));
        assert.deepEqual(
          calls
            .filter((call) => call.command === "delete_worktree")
            .map((call) => call.args.confirmation),
          [null],
        );
        window.confirm = () => true;
        const retry = await deleteAction(newWorktreeBranch);
        await act(async () => retry.click());
        assert.deepEqual(calls.findLast((call) => call.command === "delete_worktree").args, {
          directory: "/repo",
          path: "/repo/new-tree",
          missingOnly: false,
          confirmation: "directory-token",
        });
        assert.equal(row(newWorktreeBranch), null);
        const refreshed = JSON.parse(localStorage.getItem(workspaceKey));
        assert.equal(refreshed.selectedWorktree, null);
        assert.equal(refreshed.selectedProject, "project");
        assert.equal(globalThis.gitWorktreeAppProps.directory, "/repo");
        assert.deepEqual(refreshed.projects[0].sessions, [session]);
        assert.equal(refreshed.projects[0].worktrees[0].id, existing.id);
        await act(async () => row(existing.name).click());
      },
    );
    await t.test(
      "missing Worktrees skip reads and confirmation and can only clear a stale registration",
      async () => {
        created = true;
        missing = true;
        await act(async () => globalThis.gitWorktreeAppProps.onWorktreeCreated("/repo/tree"));
        assert.ok(row(newWorktreeBranch).querySelector(".missing-mark"));
        const before = calls.length;
        await act(async () => row(newWorktreeBranch).click());
        assert.ok(JSON.parse(localStorage.getItem(workspaceKey)).selectedWorktree);
        assert.equal(document.querySelector(".branch-trigger"), null);
        assert.deepEqual(
          calls.slice(before).filter((call) => call.args?.directory === "/repo/new-tree"),
          [],
        );
        const action = await deleteAction(newWorktreeBranch);
        assert.match(action.title, /keep the local branch/);
        let confirmations = 0;
        window.confirm = () => ++confirmations > 0;
        await act(async () => action.click());
        assert.equal(confirmations, 0);
        assert.deepEqual(calls.findLast((call) => call.command === "delete_worktree").args, {
          directory: "/repo",
          path: "/repo/new-tree",
          missingOnly: true,
          confirmation: null,
        });
        assert.equal(row(newWorktreeBranch), null);
        const refreshed = JSON.parse(localStorage.getItem(workspaceKey));
        assert.equal(refreshed.selectedWorktree, null);
        assert.equal(refreshed.selectedProject, "project");
        assert.equal(globalThis.gitWorktreeAppProps.directory, "/repo");
        assert.deepEqual(refreshed.projects[0].sessions, [session]);
        await act(async () => row(existing.name).click());
      },
    );
    await t.test(
      "a restored checkout is refreshed and requires confirmation to delete",
      async () => {
        created = true;
        missing = true;
        await act(async () => globalThis.gitWorktreeAppProps.onWorktreeCreated("/repo/tree"));
        const action = await deleteAction(newWorktreeBranch);
        missing = false;
        await act(async () => action.click());
        assert.equal(row(newWorktreeBranch).querySelector(".missing-mark"), null);
        assert.match(document.body.textContent, /worktree directory is available again/);
        const deleteCount = () =>
          calls.filter((call) => call.command === "delete_worktree" && call.args.confirmation)
            .length;
        const before = deleteCount();
        window.confirm = () => false;
        const retry = await deleteAction(newWorktreeBranch);
        await act(async () => retry.click());
        assert.equal(deleteCount(), before);
        created = false;
        await act(async () => globalThis.gitWorktreeAppProps.onWorktreeCreated("/repo/tree"));
      },
    );
    await t.test(
      "locked missing Worktrees require one explicit confirmation and preserve the row on cancel or failure",
      async () => {
        created = true;
        missing = true;
        locked = true;
        await act(async () => globalThis.gitWorktreeAppProps.onWorktreeCreated("/repo/tree"));
        await act(async () => row(newWorktreeBranch).click());
        const confirmed = () =>
          calls.filter(
            (call) => call.command === "delete_worktree" && call.args.confirmation === "lock-token",
          );
        let prompts = 0;
        window.confirm = () => ++prompts > 0;
        const open = async () => {
          const action = await deleteAction(newWorktreeBranch);
          await act(async () => action.click());
          const dialog = document.querySelector("dialog.worktree-unlock-dialog[open]");
          assert.ok(dialog);
          assert.match(dialog.textContent, /Orca/);
          assert.match(dialog.textContent, /Repository/);
          assert.ok(dialog.textContent.includes("D:\\测试 项目\\.orca-preparing\\new-tree"));
          assert.equal(document.activeElement.textContent, "Cancel");
          return dialog;
        };
        const canceled = await open();
        await act(async () => canceled.querySelector("button").click());
        const escaped = await open();
        await act(async () =>
          escaped.dispatchEvent(new window.Event("cancel", { cancelable: true })),
        );
        assert.equal(document.querySelector(".worktree-unlock-dialog"), null);
        assert.equal(confirmed().length, 0);
        assert.ok(row(newWorktreeBranch));
        unlockError = "清理未完成，已恢复原 Worktree 锁。";
        const failed = await open();
        await act(async () => failed.querySelector(".danger").click());
        assert.match(document.body.textContent, /original worktree lock was restored/);
        assert.ok(row(newWorktreeBranch));
        unlockError = undefined;
        const dialog = await open();
        assert.equal(dialog.querySelector(".danger").textContent, "Unlock and clean up");
        await act(async () => dialog.querySelector(".danger").click());
        assert.equal(prompts, 0);
        assert.equal(confirmed().length, 2);
        assert.deepEqual(confirmed().at(-1).args, {
          directory: "/repo",
          path: "/repo/new-tree",
          missingOnly: true,
          confirmation: "lock-token",
        });
        assert.equal(row(newWorktreeBranch), null);
        const refreshed = JSON.parse(localStorage.getItem(workspaceKey));
        assert.equal(refreshed.selectedWorktree, null);
        assert.equal(refreshed.selectedProject, "project");
        assert.deepEqual(refreshed.projects[0].sessions, [session]);
        locked = false;
        missing = false;
        await act(async () => row(existing.name).click());
      },
    );
    await t.test("Windows shell selection in Add applies only to new sessions", async () => {
      const click = (node) => act(async () => node.click());
      const key = (name) =>
        act(async () =>
          document.activeElement.dispatchEvent(
            new dom.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
          ),
        );
      const add = document.querySelector(".sidebar-add");
      const menu = () => document.querySelector('.sidebar-popover.add[role="menu"]');
      const selectedSession = () => {
        const workspace = JSON.parse(localStorage.getItem(workspaceKey));
        return sessionEntries(workspace).find(
          (entry) => entry.session.id === workspace.selectedSession,
        )?.session;
      };
      assert.equal(
        document.querySelector(".toolbar select[aria-label='Shell for new sessions']"),
        null,
      );
      await click(add);
      const terminal = menu().querySelector('button[role="menuitem"]');
      const [powerShell, commandPrompt] = menu().querySelectorAll('[role="menuitemradio"]');
      assert.equal(terminal.textContent, "New terminal");
      assert.equal(commandPrompt.getAttribute("aria-checked"), "true");
      await key("ArrowDown");
      assert.equal(document.activeElement, powerShell);
      await click(powerShell);
      assert.equal(powerShell.getAttribute("aria-checked"), "true");
      assert.equal(selectedSession().id, session.id);
      assert.equal(JSON.parse(localStorage.getItem(settingsKey)).defaultShell, "cmd");
      await click(terminal);
      assert.equal(menu(), null);
      const first = selectedSession();
      assert.equal(first.shell, "default");

      await click(add);
      await click(menu().querySelectorAll('[role="menuitemradio"]')[1]);
      await click(menu().querySelector('button[role="menuitem"]'));
      const second = selectedSession();
      assert.equal(second.shell, "cmd");
      assert.notEqual(second.id, first.id);
    });
    await t.test(
      "a pending Pull keeps the project list interactive and refreshes its own checkout",
      async () => {
        await act(async () =>
          document.querySelector('[data-project-id="project"] .row-label').click(),
        );
        const checkout = globalThis.gitWorktreeAppProps.directory;
        const trigger = document.querySelector(".branch-trigger");
        await act(async () =>
          trigger.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }),
          ),
        );
        const pullButton = [...document.querySelectorAll('.branch-menu [role="menuitem"]')].find(
          (item) => item.textContent === "Pull (fast-forward only)",
        );
        await act(async () => pullButton.click());
        assert.ok(pull);
        assert.deepEqual(calls.findLast((call) => call.command === "git_branch_action").args, {
          directory: checkout,
          expected: "feature/existing",
          action: "pull",
        });
        assert.equal(trigger.getAttribute("aria-busy"), "true");
        assert.equal(document.querySelector(".file-open-error"), null);
        const another = document.querySelector('[data-project-id="another"] .row-label');
        assert.equal(another.disabled, false);
        await act(async () => another.click());
        assert.equal(JSON.parse(localStorage.getItem(workspaceKey)).selectedProject, "another");
        assert.equal(globalThis.gitWorktreeAppProps.directory, "/another");
        const revision = globalThis.gitWorktreeAppProps.revision;
        await act(async () => pull.resolve());
        assert.equal(globalThis.gitWorktreeAppProps.directory, "/another");
        assert.equal(globalThis.gitWorktreeAppProps.revision, revision);
        assert.equal(document.querySelector(".branch-trigger").disabled, false);
      },
    );
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.gitWorktreeAppProps;
  }
});
