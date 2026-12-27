import test from "node:test";
import assert from "node:assert/strict";
import {
  readWorkspace,
  nextSessionToClose,
  removeSession,
  replaceExitedSession,
  reconcileLocalSessionSnapshot,
  createWorkspaceGroup,
  selectSession,
  switchWorkspace,
  sessionRosters,
} from "../src/lib/workspace.ts";

test("repeated local restarts preserve pinned worktree tabs, nested split positions and selection", () => {
  const base = readWorkspace(null);
  const leaf = (session) => ({ kind: "leaf", session });
  const split = (id, first, second) => ({
    kind: "split",
    id,
    axis: "horizontal",
    ratio: 0.4,
    first,
    second,
  });
  const layout = (id) => [split("left", leaf("sibling"), split("right", leaf(id), leaf("third")))];
  const shell = {
    id: "old",
    name: "backend",
    pinned: true,
    worktreeId: "feature",
    shell: "default",
  };
  const workspace = {
    ...base,
    selectedProject: "project",
    selectedWorktree: "feature",
    selectedSession: shell.id,
    projects: [
      {
        id: "project",
        workspaceId: base.selectedWorkspace,
        sessions: [{ id: "sibling" }, shell, { id: "third" }],
        splitGroups: layout(shell.id),
      },
    ],
  };
  const first = replaceExitedSession(workspace, shell.id, "next");
  const second = replaceExitedSession(first, "next", "again");
  assert.equal(second.selectedSession, "again");
  assert.deepEqual(second.projects[0].splitGroups, layout("again"));
  assert.deepEqual(second.projects[0].sessions, [
    { id: "sibling" },
    { ...shell, id: "again" },
    { id: "third" },
  ]);
  assert.deepEqual(workspace.projects[0].splitGroups, layout("old"));
  assert.equal(
    reconcileLocalSessionSnapshot(second, { sessions: [], closed: ["old", "next"] }),
    second,
  );
  assert.equal(replaceExitedSession(second, "again", "sibling"), second);
  assert.equal(replaceExitedSession(second, "old", "unrelated"), second);
});

test("restarting a standalone session preserves an unrelated selection and its saved workspace", () => {
  const base = readWorkspace(null);
  const group = {
    ...createWorkspaceGroup("secondary", "Other"),
    selectedSession: "old",
    terminals: [{ id: "old", directory: "/tmp" }],
  };
  const next = replaceExitedSession({ ...base, groups: [...base.groups, group] }, "old", "next");
  assert.equal(next.selectedSession, base.selectedSession);
  assert.equal(next.groups.at(-1).selectedSession, "next");
  assert.deepEqual(next.groups.at(-1).terminals, [{ id: "next", directory: "/tmp" }]);
});

test("close prioritizes selected project then drains all projects and loose sessions", () => {
  const base = readWorkspace(null);
  let workspace = {
    ...base,
    selectedProject: "b",
    selectedSession: "b2",
    projects: [
      { id: "a", workspaceId: base.selectedWorkspace, sessions: [{ id: "a1" }] },
      { id: "b", workspaceId: base.selectedWorkspace, sessions: [{ id: "b1" }, { id: "b2" }] },
      { id: "c", workspaceId: "other", sessions: [{ id: "c1" }] },
    ],
    groups: base.groups.map((group) => ({ ...group, terminals: [{ id: "loose" }] })),
  };
  const closed = [];
  while (nextSessionToClose(workspace)) {
    const id = nextSessionToClose(workspace);
    closed.push(id);
    workspace = removeSession(workspace, id);
  }
  assert.deepEqual(closed, ["b2", "b1", "a1", "c1", "loose"]);
});

test("close switches to background workspaces and drains project, worktree and loose sessions", () => {
  const base = readWorkspace(null);
  let workspace = {
    ...base,
    groups: [
      ...base.groups,
      {
        ...createWorkspaceGroup("other", "Other"),
        terminals: [{ id: "terminal" }],
        chats: [{ id: "chat" }],
      },
    ],
    projects: [
      {
        id: "project",
        workspaceId: "other",
        sessions: [{ id: "project-session" }, { id: "worktree-session", worktreeId: "wt" }],
      },
    ],
  };
  const closed = [];
  while (nextSessionToClose(workspace)) {
    const id = nextSessionToClose(workspace);
    const roster = sessionRosters(workspace).find((item) =>
      item.sessions.some((session) => session.id === id),
    );
    workspace = selectSession(switchWorkspace(workspace, roster.workspaceId), id);
    assert.equal(workspace.selectedWorkspace, "other");
    assert.equal(workspace.selectedSession, id);
    assert.equal(nextSessionToClose(workspace), id, "A failed close keeps the same retry target");
    if (id === "worktree-session") assert.equal(workspace.selectedWorktree, "wt");
    closed.push(id);
    workspace = removeSession(workspace, id);
  }
  assert.deepEqual(closed, ["project-session", "worktree-session", "terminal", "chat"]);
  assert.equal(nextSessionToClose(workspace), undefined);
});
