import test from "node:test";
import assert from "node:assert/strict";
import {
  activeDeveloperPage,
  commandEnabled,
  leavesTools,
} from "../src/lib/workbench/navigation.ts";
import { emptyWorkspace } from "../src/lib/workspace.ts";

test("developer navigation follows the focused pane and falls back to the visible document", () => {
  const panes = { documentOpen: true, gitDockVisible: true, session: "terminal" };
  assert.equal(activeDeveloperPage({ ...panes, panePage: "branches" }), "branches");
  assert.equal(activeDeveloperPage({ ...panes, panePage: "run" }), "files");
  assert.equal(activeDeveloperPage({ ...panes, gitDiffActive: true }), "git");
  assert.equal(activeDeveloperPage({ ...panes, database: true }), "database");
  assert.equal(
    activeDeveloperPage({ ...panes, settingsOpen: true, settingsFromWorkspace: true }),
    "workspace",
  );
  assert.equal(activeDeveloperPage({ toolPage: "sessions", chatOpen: false }), "terminal");
  assert.equal(activeDeveloperPage({ toolPage: "sessions", chatOpen: true }), "sessions");
  assert.equal(activeDeveloperPage({ session: "sessions", panePage: "terminal" }), "sessions");
});

test("commands stay scoped to the active editor, data connection and task output", () => {
  const base = {
    workspace: emptyWorkspace(),
    notes: { active: false },
    agentConfig: { active: false },
    activeSessionId: true,
    activeGroup: true,
    fontAvailable: () => true,
  };
  assert.ok(commandEnabled("splitRight", base));
  assert.equal(commandEnabled("splitRight", { ...base, runFocused: true }), false);
  assert.ok(commandEnabled("terminalSearch", { ...base, runFocused: true }));
  assert.equal(commandEnabled("link", { ...base, opened: true }), false);
  assert.equal(commandEnabled("next", { ...base, activeRedis: true }), false);
  assert.ok(commandEnabled("close", { ...base, activeDatabase: true }));
  assert.equal(
    commandEnabled("fontDecrease", { ...base, notes: { active: true, busy: true } }),
    false,
  );
  assert.ok(leavesTools("git"));
  assert.equal(leavesTools("settings"), false);
});
