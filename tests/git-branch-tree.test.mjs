import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("branch tree previews without switching, isolates late history and applies menus to their target", async (t) => {
  const dom = new JSDOM('<div id="root"></div><div id="diff-target"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { GitPanel } = await server.ssrLoadModule("/src/components/GitPanel.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const oid = "a".repeat(40);
  const updatedRemoteOid = "e".repeat(40);
  const ref = (kind, name, extra = {}) => ({
    kind,
    name,
    full_name:
      kind === "head"
        ? "HEAD"
        : `refs/${kind === "local" ? "heads" : kind === "remote" ? "remotes" : "tags"}/${name}`,
    oid,
    current: false,
    upstream: null,
    ahead: null,
    behind: null,
    worktree: null,
    remote: null,
    branch: null,
    ...extra,
  });
  let catalog = {
    repository: "/repo/.git",
    current: "main",
    remotes: ["origin", "upstream"],
    references: [
      ref("head", "HEAD"),
      ref("local", "main", {
        current: true,
        upstream: "refs/remotes/origin/main",
        ahead: 2,
        behind: 1,
      }),
      ref("local", "feature/中文/deep", { upstream: "refs/remotes/origin/main" }),
      ref("local", "occupied", {
        worktree: "C:/other tree",
        upstream: "refs/remotes/origin/main",
      }),
      ref("remote", "origin/main", { remote: "origin", branch: "main" }),
      ref("tag", "versions/v1"),
    ],
  };
  const calls = [];
  const registeredWorktrees = [];
  let worktreeRefreshFails = false;
  let remoteErrors = [];
  const unmergedBranch = "refs/heads/feature/中文/deep";
  let delayed,
    delayedPage,
    pendingRemoteUpdate,
    failAction = false,
    saveConflict = false,
    guarded = 0,
    changed = 0;
  const commit = (reference, index = 0) => ({
    id: `${reference}-${index}`,
    parents: [],
    subject: `${reference} commit ${index}`,
    author: "Tester",
    timestamp: "2026-10-29T13:00:00Z",
  });
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (command === "git_references") return catalog;
    if (command === "git_remote_branches")
      return {
        branches: [
          { remote: "origin", branch: "unfetched" },
          { remote: "upstream", branch: "main" },
        ],
        errors: remoteErrors,
      };
    if (command === "git_snapshot")
      return {
        root: "/repo",
        branch: "main",
        head: catalog.references.find((item) => item.full_name === "HEAD").oid,
        references: ["main"],
        changes: [
          { path: "tracked.txt", original: null, index: "M", working: "M" },
          { path: "untracked.txt", original: null, index: "?", working: "?" },
        ],
        truncated: false,
      };
    if (command === "git_history") {
      if (args.reference === "refs/heads/feature/中文/deep") {
        delayed = Promise.withResolvers();
        return delayed.promise;
      }
      if (args.reference === "refs/tags/versions/v1" && args.skip) {
        delayedPage = Promise.withResolvers();
        return delayedPage.promise;
      }
      const remote = catalog.references.find(
        (item) => item.full_name === args.reference && item.oid === updatedRemoteOid,
      );
      if (remote && !args.skip)
        return [{ ...commit(args.reference), id: remote.oid, subject: `Newest on ${remote.name}` }];
      return Array.from({ length: args.skip ? 1 : 100 }, (_, index) =>
        commit(args.reference, index + args.skip),
      );
    }
    if (command === "git_working_comparison")
      return [
        { path: "tracked.txt", index: "M", working: " " },
        { path: "untracked.txt", index: "?", working: "?" },
      ];
    if (command === "git_diff") return { text: `diff ${args.mode}`, truncated: false };
    if (command === "git_files") return [];
    if (command === "worktree_suggestion")
      return { branch: "new-worktree-1", path: "C:/temp/new-worktree-1" };
    if (command === "create_worktree") return [];
    if (command === "git_reference_action") {
      if (failAction) throw new Error("Git operation failed");
      const { action, branch, remote, reference } = args.target;
      if (action === "fetch" && branch) {
        const update = () => {
          catalog = {
            ...catalog,
            references: [
              ...catalog.references.filter((item) => item.full_name !== reference),
              ref("remote", `${remote}/${branch}`, { oid: updatedRemoteOid, remote, branch }),
            ],
          };
        };
        if (pendingRemoteUpdate) return pendingRemoteUpdate.promise.then(update);
        update();
      }
      if (args.target.action === "create")
        catalog = {
          ...catalog,
          references: [...catalog.references, ref("local", args.target.name)],
        };
      if (action === "delete" && reference === unmergedBranch) return "branch_unmerged";
      if (action === "delete" || action === "force_delete")
        catalog = {
          ...catalog,
          references: catalog.references.filter((item) => item.full_name !== reference),
        };
      return null;
    }
    throw new Error(`Unexpected command ${command}`);
  });
  const mutationCalls = () =>
    calls.filter(
      (call) => call.command === "git_reference_action" || call.command === "create_worktree",
    );
  const row = (name) =>
    [...document.querySelectorAll('[role="treeitem"]')].find(
      (button) => button.dataset.node === name,
    );
  const click = async (element) => {
    assert.ok(element);
    await act(async () => element.click());
  };
  const key = async (element, value, extra = {}) => {
    await act(async () =>
      element.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: value,
          bubbles: true,
          cancelable: true,
          ...extra,
        }),
      ),
    );
  };
  async function menu(name) {
    assert.ok(row(name), name);
    await act(async () =>
      row(name).dispatchEvent(
        new window.MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 9999,
          clientY: 9999,
        }),
      ),
    );
    const popup = document.querySelector(".git-reference-menu");
    assert.ok(popup, name);
    assert.ok(popup.children.length);
    assert.ok([...popup.children].every((item) => item.matches('button[role="menuitem"]:enabled')));
    assert.equal(document.activeElement, popup.firstElementChild);
  }
  const action = (label) =>
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (button) => button.textContent === label,
    );
  async function input(label, value) {
    const element = document.querySelector(`input[aria-label="${label}"]`);
    assert.ok(element, label);
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(
        element,
        value,
      );
      element.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  }
  const tab = (label) =>
    [...document.querySelectorAll('[role="tab"]')].find((item) => item.textContent === label);
  async function refreshReferences(names, nextOid) {
    catalog = {
      ...catalog,
      references: catalog.references.map((item) =>
        names.includes(item.full_name) ? { ...item, oid: nextOid } : item,
      ),
    };
    await act(async () => window.dispatchEvent(new window.Event("focus")));
  }
  function Harness() {
    const [expanded, setExpanded] = React.useState(false);
    return React.createElement(GitPanel, {
      directory: "/repo",
      resizeHandle: null,
      headerActions: null,
      expanded,
      diffTarget: document.getElementById("diff-target"),
      onExpandedChange: setExpanded,
      onChanged: () => changed++,
      onWorktreeCreated: async (root) => {
        registeredWorktrees.push(root);
        if (worktreeRefreshFails) throw new Error("Worktree registration failed");
      },
      beforeMutation: async (run) => {
        guarded++;
        if (!saveConflict) await run();
      },
    });
  }
  try {
    await act(async () => {
      setUiLanguage("en");
      root.render(React.createElement(Harness));
    });
    assert.ok(row("refs/remotes/origin/unfetched"));
    assert.equal(row("local").nextElementSibling, row("refs/heads/main"));
    assert.equal(row("refs/heads/main").getAttribute("aria-current"), "true");
    assert.match(row("refs/heads/main").textContent, /↑2.*↓1/);
    assert.match(row("refs/heads/occupied").title, /C:\/other tree/);
    await click(document.querySelector(".git-file"));
    const changesDiff = document.querySelector("#diff-target .git-diff");
    assert.ok(changesDiff);
    const historyReadsBeforeChangesRefresh = calls.filter(
      (call) => call.command === "git_history",
    ).length;
    await refreshReferences(["HEAD", "refs/heads/main"], "b".repeat(40));
    assert.equal(tab("Changes").getAttribute("aria-selected"), "true");
    assert.equal(document.querySelector("#diff-target .git-diff"), changesDiff);
    assert.match(changesDiff.textContent, /diff staged/);
    assert.equal(document.querySelector(".git-file.selected").title, "tracked.txt");
    assert.equal(
      calls.filter((call) => call.command === "git_history").length,
      historyReadsBeforeChangesRefresh,
    );
    await click(row("refs/heads/feature/中文/deep"));
    assert.equal(tab("History").getAttribute("aria-selected"), "true");
    assert.equal(document.querySelector(".git-history-target").textContent, "feature/中文/deep");
    assert.equal(document.querySelector("#diff-target .git-diff"), null);
    await act(async () =>
      row("refs/heads/feature/中文/deep").dispatchEvent(
        new window.MouseEvent("dblclick", { bubbles: true }),
      ),
    );
    assert.equal(mutationCalls().length, 0);
    await click(row("refs/tags/versions/v1"));
    const pending = delayed;
    await act(async () => pending.resolve([commit("stale")]));
    assert.doesNotMatch(document.body.textContent, /stale commit/);
    assert.match(document.querySelector(".git-commit").textContent, /refs\/tags\/versions\/v1/);
    assert.ok(document.querySelector(".commit-graph"));
    await click(document.querySelector(".git-commit"));
    const commitDetails = document.querySelector(".git-commit-details");
    await refreshReferences(["refs/tags/versions/v1"], "d".repeat(40));
    assert.equal(document.querySelector(".git-commit-details"), commitDetails);
    assert.equal(tab("History").getAttribute("aria-selected"), "true");
    await click(document.querySelector(".history-back"));
    await click(
      [...document.querySelectorAll("button")].find(
        (button) => button.textContent === "Load earlier commits",
      ),
    );
    assert.equal(calls.filter((call) => call.command === "git_history").at(-1).args.skip, 100);
    await click(row("refs/remotes/origin/unfetched"));
    await act(async () => delayedPage.resolve([commit("stale-page")]));
    assert.doesNotMatch(document.body.textContent, /stale-page/);
    assert.match(document.body.textContent, /Fetch to preview/);
    assert.equal(document.querySelector(".git-commit"), null);
    assert.equal(mutationCalls().length, 0);
    await click(row("refs/heads/main"));
    await menu("refs/remotes/origin/unfetched");
    assert.equal(action("New branch"), undefined);
    assert.equal(action("Compare with working directory"), undefined);
    assert.ok(action("Switch and track"));
    assert.ok(action("Copy name"));
    await click(action("Update branch"));
    assert.equal(mutationCalls().at(-1).args.target.reference, "refs/remotes/origin/unfetched");
    assert.equal(mutationCalls().at(-1).args.target.action, "fetch");
    assert.equal(row("refs/remotes/origin/unfetched").getAttribute("aria-selected"), "true");
    assert.match(document.querySelector(".git-commit").textContent, /Newest on origin\/unfetched/);
    await menu("refs/remotes/origin/main");
    assert.equal(action("Switch and track"), undefined);
    await click(action("Update branch"));
    assert.equal(mutationCalls().at(-1).args.target.reference, "refs/remotes/origin/main");
    assert.match(document.querySelector(".git-commit").textContent, /Newest on origin\/main/);
    assert.equal(row("refs/heads/main").getAttribute("aria-current"), "true");
    assert.equal(guarded, 0);
    pendingRemoteUpdate = Promise.withResolvers();
    await menu("refs/remotes/origin/main");
    await click(action("Update branch"));
    await click(row("refs/heads/main"));
    await act(async () => pendingRemoteUpdate.resolve());
    pendingRemoteUpdate = undefined;
    assert.equal(row("refs/heads/main").getAttribute("aria-selected"), "true");
    await menu("refs/heads/main");
    await click(action("Favorite branch"));
    assert.deepEqual(JSON.parse(window.localStorage.getItem("uterm.git.favorites:/repo/.git")), [
      "refs/heads/main",
    ]);
    await click(row("local/feature"));
    assert.equal(row("refs/heads/feature/中文/deep"), undefined);
    async function switchCheckout(name) {
      catalog = {
        ...catalog,
        current: name,
        references: catalog.references.map((item) => ({
          ...item,
          current: item.kind === "local" && item.name === name,
        })),
      };
      await act(async () => window.dispatchEvent(new window.Event("focus")));
    }
    await switchCheckout("feature/中文/deep");
    await menu("refs/remotes/origin/main");
    assert.ok(action("Switch and track"));
    await menu("refs/remotes/upstream/main");
    assert.equal(action("Switch and track"), undefined);
    assert.ok(action("Update branch"));
    await key(document.activeElement, "Escape");
    const pinned = row("local").nextElementSibling;
    assert.equal(pinned.dataset.node, unmergedBranch);
    assert.equal(pinned.querySelector(".git-tree-name").textContent, "feature/中文/deep");
    assert.equal(pinned.getAttribute("aria-current"), "true");
    assert.equal(row("local/feature"), undefined);
    await key(pinned, "ArrowLeft");
    assert.equal(document.activeElement, row("local"));
    await menu(unmergedBranch);
    assert.equal(
      document.querySelector(".git-reference-menu").getAttribute("aria-description"),
      "feature/中文/deep",
    );
    assert.equal(document.activeElement, action("New branch"));
    assert.ok(action("Compare with working directory"));
    assert.ok(action("Update branch"));
    assert.ok(action("Rename branch"));
    assert.ok(action("Force push…"));
    assert.equal(action("Switch to this branch"), undefined);
    assert.equal(action("Delete branch…"), undefined);
    await key(document.activeElement, "Escape");
    await switchCheckout("main");
    assert.equal(row("local").nextElementSibling, row("refs/heads/main"));
    assert.equal(row("local/feature").getAttribute("aria-expanded"), "false");
    assert.equal(row(unmergedBranch), undefined);
    await input("Search branches or tags", "FEATURE/中文");
    assert.ok(row("refs/heads/feature/中文/deep"));
    await input("Search branches or tags", "");
    assert.equal(row("refs/heads/feature/中文/deep"), undefined);
    await key(row("local/feature"), "ArrowRight");
    await key(row("local/feature"), "ArrowRight");
    assert.equal(document.activeElement.dataset.node, "local/feature/中文");
    await key(row("refs/heads/main"), "F10", { shiftKey: true });
    assert.equal(
      document.querySelector('[role="menu"]').getAttribute("aria-label"),
      "Reference actions",
    );
    await key(document.activeElement, "End");
    assert.equal(document.activeElement.textContent, "Copy name");
    await key(document.activeElement, "ArrowDown");
    assert.equal(document.activeElement, action("New branch"));
    await key(document.activeElement, "Escape");
    assert.equal(document.activeElement, row("refs/heads/main"));
    await menu("refs/heads/occupied");
    assert.ok(action("Compare with working directory"));
    assert.ok(action("Push branch"));
    assert.equal(action("Rename branch"), undefined);
    assert.equal(action("Delete branch…"), undefined);
    assert.equal(action("Switch to this branch"), undefined);
    assert.equal(action("Update branch"), undefined);
    await menu("refs/tags/versions/v1");
    assert.equal(action("Delete branch…"), undefined);
    await click(action("New branch"));
    await input("Branch name", "created/中文");
    await act(async () =>
      document
        .querySelector("dialog form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.equal(mutationCalls().at(-1).args.target.reference, "refs/tags/versions/v1");
    assert.equal(mutationCalls().at(-1).args.target.action, "create");
    assert.equal(row("refs/heads/created/中文").getAttribute("aria-selected"), "true");
    assert.equal(catalog.current, "main");
    await menu("refs/heads/created/中文");
    assert.equal(action("Update branch"), undefined);
    assert.equal(action("Switch and update…"), undefined);
    assert.equal(action("Force push…"), undefined);
    assert.ok(action("Switch to this branch"));
    assert.ok(action("Push branch"));
    assert.ok(action("Set upstream"));
    assert.ok(action("Delete branch…"));
    await input("Search branches or tags", "FEATURE/中文");
    await menu("refs/heads/feature/中文/deep");
    assert.ok(action("Switch and update…"));
    saveConflict = true;
    await click(action("Update branch"));
    assert.equal(mutationCalls().at(-1).args.target.action, "update_without_switch");
    assert.equal(mutationCalls().at(-1).args.target.reference, "refs/heads/feature/中文/deep");
    assert.equal(guarded, 0);
    assert.equal(document.querySelector("dialog"), null);
    assert.equal(catalog.current, "main");
    saveConflict = false;
    await input("Search branches or tags", "");
    await menu("refs/heads/main");
    await click(action("Compare with working directory"));
    await click(document.querySelector(".git-file"));
    assert.equal(
      calls.filter((call) => call.command === "git_diff").at(-1).args.mode,
      "reference-working",
    );
    const workingDiff = document.querySelector("#diff-target .git-diff");
    const historyReadsBeforeWorkingRefresh = calls.filter(
      (call) => call.command === "git_history",
    ).length;
    await refreshReferences(["HEAD", "refs/heads/main"], "c".repeat(40));
    assert.equal(tab("Working directory comparison").getAttribute("aria-selected"), "true");
    assert.equal(document.querySelector("#diff-target .git-diff"), workingDiff);
    assert.match(workingDiff.textContent, /diff reference-working/);
    assert.equal(document.querySelector(".git-file.selected").title, "tracked.txt");
    assert.equal(
      calls.filter((call) => call.command === "git_history").length,
      historyReadsBeforeWorkingRefresh,
    );
    await click(
      [...document.querySelectorAll(".git-file")].find((button) =>
        button.textContent.includes("untracked.txt"),
      ),
    );
    assert.equal(calls.filter((call) => call.command === "git_diff").at(-1).args.mode, "working");
    await menu("refs/heads/main");
    await click(action("New worktree"));
    assert.equal(
      document.querySelector('input[aria-label="Worktree directory"]').value,
      "C:/temp/new-worktree-1",
    );
    await act(async () =>
      document
        .querySelector("dialog form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.equal(mutationCalls().at(-1).command, "create_worktree");
    assert.equal(mutationCalls().at(-1).args.reference, "refs/heads/main");
    assert.deepEqual(registeredWorktrees, ["/repo"]);
    worktreeRefreshFails = true;
    await menu("refs/heads/main");
    await click(action("New worktree"));
    await act(async () =>
      document
        .querySelector("dialog form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
    );
    assert.match(
      document.querySelector(".git-tree-error").textContent,
      /Worktree registration failed/,
    );
    const treeError = () => document.querySelector(".git-tree-error");
    await click(treeError().querySelector('button[aria-label="Close"]'));
    assert.equal(treeError(), null);
    assert.equal(document.activeElement, row("refs/heads/main"));
    assert.equal(guarded, 0);
    saveConflict = true;
    await menu("refs/heads/created/中文");
    const before = mutationCalls().length;
    await click(action("Switch to this branch"));
    assert.equal(guarded, 1);
    assert.equal(mutationCalls().length, before);
    saveConflict = false;
    failAction = true;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await menu("refs/heads/created/中文");
    catalog = { ...catalog, current: "external-change" };
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    await click(action("Switch to this branch"));
    assert.equal(mutationCalls().at(-1).args.target.current, "main");
    assert.match(treeError().textContent, /Git operation failed/);
    await act(async () => t.mock.timers.tick(11_999));
    assert.ok(treeError());
    await act(async () => treeError().querySelector('[role="alert"]').focus());
    await act(async () => t.mock.timers.tick(1));
    assert.ok(treeError());
    await act(async () => row("refs/heads/created/中文").focus());
    await act(async () => t.mock.timers.tick(12_000));
    assert.equal(treeError(), null);
    await menu("refs/heads/created/中文");
    await click(action("Switch to this branch"));
    assert.match(treeError().textContent, /Git operation failed/);
    const refreshBranches = document.querySelector(
      '.git-tree-tools [aria-label="Refresh branches"]',
    );
    await click(refreshBranches);
    assert.equal(treeError(), null);

    remoteErrors = ["upstream: SSL connection failed"];
    await click(refreshBranches);
    assert.match(treeError().textContent, /upstream: SSL connection failed/);
    assert.ok(row("refs/heads/main"));
    assert.ok(row("refs/remotes/origin/unfetched"));
    await act(async () => t.mock.timers.tick(12_000));
    assert.equal(treeError(), null);
    const remoteReads = calls.filter(({ command }) => command === "git_remote_branches").length;
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(treeError(), null);
    assert.equal(
      calls.filter(({ command }) => command === "git_remote_branches").length,
      remoteReads,
    );
    await click(refreshBranches);
    assert.match(treeError().textContent, /upstream: SSL connection failed/);
    await click(treeError().querySelector('button[aria-label="Close"]'));
    assert.equal(treeError(), null);
    assert.equal(document.activeElement, refreshBranches);
    remoteErrors = [];
    t.mock.timers.reset();
    assert.ok(changed >= 4);
    failAction = false;
    catalog = { ...catalog, current: "main" };
    const mergeHead = "f".repeat(40);
    await refreshReferences(["HEAD", "refs/heads/main"], mergeHead);
    const mergeLabel = "Merge into current branch…";
    await menu("refs/heads/main");
    assert.equal(action(mergeLabel), undefined);
    assert.equal(action("Delete branch…"), undefined);
    await key(document.activeElement, "Escape");
    await menu("refs/remotes/upstream/main");
    assert.equal(action(mergeLabel), undefined);
    await key(document.activeElement, "Escape");
    await menu("refs/remotes/origin/main");
    await click(action(mergeLabel));
    assert.match(document.querySelector("dialog").textContent, /origin\/main → main/);
    const beforeMerge = mutationCalls().length;
    await click(document.querySelector('dialog button[type="button"]'));
    assert.equal(mutationCalls().length, beforeMerge);
    await menu("refs/remotes/origin/main");
    await click(action(mergeLabel));
    const beforeGuard = guarded;
    await click(document.querySelector('dialog button[type="submit"]'));
    assert.equal(guarded, beforeGuard + 1);
    assert.equal(mutationCalls().at(-1).args.target.action, "merge");
    assert.equal(mutationCalls().at(-1).args.target.reference, "refs/remotes/origin/main");
    assert.equal(mutationCalls().at(-1).args.target.current, "main");
    assert.equal(mutationCalls().at(-1).args.target.head, mergeHead);
    catalog = { ...catalog, merge_in_progress: true };
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.match(document.querySelector(".git-branch-tree").textContent, /git merge --abort/);
    await menu("refs/heads/created/中文");
    assert.equal(action("Switch to this branch"), undefined);
    assert.ok(action("Compare with working directory"));
    await menu("refs/remotes/origin/main");
    assert.equal(action(mergeLabel), undefined);
    assert.equal(action("Delete branch…"), undefined);
    await key(document.activeElement, "Escape");

    const deletedBranch = "refs/heads/created/中文";
    await click(row(deletedBranch));
    await menu(deletedBranch);
    await click(action("Favorite branch"));
    await menu(deletedBranch);
    const beforeDelete = mutationCalls().length;
    await click(action("Delete branch…"));
    assert.equal(document.querySelector("dialog h2").textContent, "Delete branch");
    assert.equal(
      document.querySelector("dialog .git-reference-target").textContent,
      "created/中文",
    );
    assert.equal(document.activeElement.textContent, "Cancel");
    await click(document.activeElement);
    assert.equal(mutationCalls().length, beforeDelete);
    assert.ok(document.activeElement === row(deletedBranch), "Cancel restores branch focus");

    await menu(deletedBranch);
    await click(action("Delete branch…"));
    const beforeDeleteGuard = guarded;
    await click(document.querySelector('dialog button[type="submit"]'));
    assert.equal(mutationCalls().length, beforeDelete + 1);
    assert.equal(mutationCalls().at(-1).args.target.action, "delete");
    assert.equal(mutationCalls().at(-1).args.target.reference, deletedBranch);
    assert.equal(mutationCalls().at(-1).args.target.oid, oid);
    assert.equal(guarded, beforeDeleteGuard);
    assert.equal(row(deletedBranch), undefined);
    assert.equal(row("refs/heads/main").getAttribute("aria-selected"), "true");
    assert.ok(document.activeElement === refreshBranches, "Deletion focuses Refresh branches");
    assert.ok(
      !JSON.parse(window.localStorage.getItem("uterm.git.favorites:/repo/.git")).includes(
        deletedBranch,
      ),
    );

    await click(row(unmergedBranch));
    const beforeUnmerged = mutationCalls().length;
    for (const cancel of [true, false]) {
      await menu(unmergedBranch);
      await click(action("Delete branch…"));
      await click(document.querySelector('dialog button[type="submit"]'));
      assert.equal(mutationCalls().at(-1).args.target.action, "delete");
      assert.ok(row(unmergedBranch));
      assert.equal(document.querySelector("dialog h2").textContent, "Force delete branch");
      assert.equal(
        document.querySelector("dialog .git-reference-target").textContent,
        "feature/中文/deep",
      );
      assert.match(document.querySelector("dialog").textContent, /has unmerged commits/);
      assert.equal(document.activeElement.textContent, "Cancel");
      await click(
        cancel ? document.activeElement : document.querySelector('dialog button[type="submit"]'),
      );
      assert.equal(document.querySelector("dialog"), null);
      if (cancel) assert.equal(mutationCalls().length, beforeUnmerged + 1);
    }
    assert.equal(mutationCalls().length, beforeUnmerged + 3);
    assert.equal(mutationCalls().at(-1).args.target.action, "force_delete");
    assert.equal(mutationCalls().at(-1).args.target.reference, unmergedBranch);
    assert.equal(mutationCalls().at(-1).args.target.oid, oid);
    assert.equal(row(unmergedBranch), undefined);
    assert.equal(row("refs/heads/main").getAttribute("aria-selected"), "true");

    await act(async () => setUiLanguage("zh-Hans"));
    await menu("refs/heads/main");
    assert.ok(action("与工作目录比较"));
    assert.ok(action("设置上游") || action("更换上游"));
    await key(document.activeElement, "Escape");
    catalog = { ...catalog, remotes: [] };
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    await menu("refs/heads/main");
    for (const label of ["推送分支", "强制推送…", "更换上游", "设置上游", "更新分支"]) {
      assert.equal(action(label), undefined);
    }
    assert.ok(action("复制名称"));
  } finally {
    t.mock.timers.reset();
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
