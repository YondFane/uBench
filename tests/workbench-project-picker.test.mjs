import assert from "node:assert/strict";
import test from "node:test";
import { projectPickerGroups } from "../src/lib/workbench/project-picker.ts";

const groups = [
  { id: "empty", name: "Unused" },
  { id: "local", name: "Backend" },
  { id: "team", name: "Clients" },
  { id: "extra", name: "Clients" },
];
const trees = [
  { id: "first", name: "Preview", path: "/outside/previews", branch: "feat/payments" },
  { id: "second", name: "Release", path: "/outside/release", branch: "release", missing: true },
];
const projects = [
  { id: "one", name: "Service", directory: "/work/service", sessions: [] },
  {
    id: "two",
    name: "Admin",
    directory: "/work/client",
    workspaceId: "team",
    sessions: [],
    worktrees: trees,
  },
  {
    id: "three",
    name: "API",
    directory: "/work/api",
    workspaceId: "local",
    sessions: [],
    directoryMissing: true,
  },
  { id: "four", name: "Admin", directory: "/work/client", workspaceId: "extra", sessions: [] },
];

test("project picker uses workspace IDs, keeping duplicate names and paths distinct", () => {
  const result = projectPickerGroups(groups, projects, "team", "");
  assert.deepEqual(
    result.map((g) => [g.id, g.projects.map((p) => p.id)]),
    [
      ["team", ["two"]],
      ["local", ["one", "three"]],
      ["extra", ["four"]],
    ],
  );
  assert.equal(result[1].projects[1].directoryMissing, true);
  assert.deepEqual(
    projectPickerGroups(groups, projects, "empty", "").map((g) => g.id),
    ["local", "team", "extra"],
  );
  assert.deepEqual(projectPickerGroups(groups, [], "local", ""), []);
});

test("project picker searches across workspaces and keeps only matching worktrees with their parent", () => {
  const find = (query) => projectPickerGroups(groups, projects, "local", query);
  assert.deepEqual(
    find("clients").map((g) => g.id),
    ["team", "extra"],
  );
  assert.equal(find("admin")[0].projects[0].worktrees.length, 2);
  assert.deepEqual(
    find("/work/api")[0].projects.map((p) => p.id),
    ["three"],
  );
  for (const keyword of ["preview", "payments", "/outside/previews"]) {
    const result = find(keyword);
    assert.equal(result.length, 1);
    assert.equal(result[0].projects[0].id, "two");
    assert.deepEqual(result[0].projects[0].worktrees, [trees[0]]);
  }
  assert.equal(find("release")[0].projects[0].worktrees[0].missing, true);
  assert.deepEqual(find("unknown"), []);
  assert.equal(projects[1].worktrees.length, 2);
  assert.deepEqual(
    groups.map((g) => g.id),
    ["empty", "local", "team", "extra"],
  );
});
