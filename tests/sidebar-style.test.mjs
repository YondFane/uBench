import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

test("sidebar navigation filters existing lists without changing sessions, profiles or selection", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const setItem = dom.window.Storage.prototype.setItem;
  try {
    const { Sidebar } = await server.ssrLoadModule("/src/components/Sidebar.tsx");
    const { SettingsProvider, useSettings } = await server.ssrLoadModule(
      "/src/lib/SettingsContext.tsx",
    );
    const { defaults, settingsKey } = await server.ssrLoadModule("/src/lib/settings.ts");
    const { emptyWorkspace } = await server.ssrLoadModule("/src/lib/workspace.ts");
    const { translate } = await server.ssrLoadModule("/src/lib/i18n.ts");
    let workspace = emptyWorkspace();
    const group = workspace.groups[0];
    workspace.projects = [
      {
        id: "project",
        name: "Project",
        directory: "D:/fixture",
        workspaceId: group.id,
        colorGroup: "yellow",
        pinned: true,
        sessions: [{ id: "shell", name: "Shell", shell: "default" }],
      },
    ];
    workspace.selectedProject = "project";
    workspace.selectedSession = "shell";
    group.sshConnections = [
      { id: "ssh", name: "Remote", host: "example.invalid", os: "posix", root: "", sessions: [] },
    ];
    group.redisConnections = [
      { id: "redis", name: "Redis fixture", host: "localhost", port: 6379 },
    ];
    group.databaseConnections = [
      { id: "database", name: "Database fixture", host: "localhost", port: 3306, kind: "mysql" },
    ];
    workspace.groups.push({
      ...group,
      id: "other",
      name: "Other",
      sshConnections: [],
      redisConnections: [],
      databaseConnections: [],
    });
    workspace.groups.push({
      ...group,
      id: "empty",
      name: "Empty",
      sshConnections: [],
      redisConnections: [],
      databaseConnections: [],
    });
    workspace.projects.push({
      id: "other-project",
      name: "Project",
      directory: "D:/other",
      workspaceId: "other",
      pinned: true,
      colorGroup: "red",
      sessions: [],
      worktrees: [{ id: "review", path: "D:/review", name: "Review", branch: "review" }],
    });
    const changed = new Set(["D:/fixture", "D:/review"]);
    const checked = [];
    mockIPC((command, { directory }) => {
      assert.equal(command, "git_file_status");
      checked.push(directory);
      return {
        changes: changed.has(directory) ? [{ path: "README.md", index: "?", working: "?" }] : [],
      };
    });
    const original = JSON.stringify(workspace);
    const actions = [];
    const opened = [];
    const menus = [];
    const record = () => actions.push("action");
    let updateWorkspace = record;
    let context;
    let key = 0;
    function Harness() {
      context = useSettings();
      return React.createElement(Sidebar, {
        visible: true,
        toggleVisibility: record,
        closeSession: record,
        workspace,
        runtime: { platform: "windows", agents: [], agent_definitions: [] },
        update: (change) => updateWorkspace(change),
        focus: record,
        menu: (value) => menus.push(value),
        addProject: record,
        newWorkspace: record,
        renameWorkspace: record,
        addLoose: record,
        addSession: record,
        agentStates: {},
        detectedAgents: {},
        unreadCompletedSessions: new Set(),
        onSessionViewed: record,
        onActivitySession: (id) => opened.push(id),
        onSelectProject: (project, worktree) => opened.push([project, worktree]),
        addSsh: record,
        editSsh: record,
        canRemoveSsh: () => true,
        removeSsh: record,
        addRedis: record,
        editRedis: record,
        addDatabase: record,
        editDatabase: record,
        redisStatuses: { redis: { connected: true } },
        databaseStatuses: { database: { connected: true } },
      });
    }
    const render = () =>
      act(async () =>
        root.render(React.createElement(SettingsProvider, { key }, React.createElement(Harness))),
      );
    const save = (patch) => act(async () => context.save({ ...context.settings, ...patch }, false));
    const nav = (name) =>
      document.querySelector(`.sidebar-rail [aria-label="${translate("en", name)}"]`);
    const click = (element) => act(async () => element.click());
    const contextMenu = (element) =>
      act(async () =>
        element.dispatchEvent(new dom.window.MouseEvent("contextmenu", { bubbles: true })),
      );
    const section = (name) =>
      document.querySelector(`#sidebar-sections section[aria-label="${translate("en", name)}"]`);
    localStorage.setItem(
      settingsKey,
      JSON.stringify({ ...defaults, language: "en", sidebarStyle: "classic" }),
    );
    await render();
    assert.ok(document.querySelector(".sidebar-rail"));
    assert.deepEqual(
      [...document.querySelectorAll("#sidebar-sections > section")]
        .slice(0, 5)
        .map((section) => section.getAttribute("aria-label")),
      ["Red", "Yellow", "Pinned", "Active", "Git changes"],
    );
    const localRow = '.row-label[title$="D:\\\\fixture"]';
    for (const label of ["黄色", "已固定", "活动", "Git 改动"])
      assert.ok(section(label)?.querySelector(localRow), label);
    assert.equal(document.querySelector(`[data-workspace-group="local"] ${localRow}`), null);
    assert.equal(document.querySelectorAll("[data-color-group]").length, 2);
    await contextMenu(section("黄色").querySelector(localRow));
    assert.equal(menus.at(-1).id, "project");
    assert.equal(menus.at(-1).allowColorGroup, true);
    await click(section("黄色").querySelector(".section-toggle"));
    assert.equal(section("黄色").querySelector(".row-label"), null);
    assert.ok(section("红色").querySelector(".row-label"));
    await click(section("黄色").querySelector(".section-toggle"));
    await click(section("红色").querySelector(".row-label"));
    const activeSession = section("活动").querySelector(".session-row > .row-label");
    assert.equal(activeSession.textContent, "Shell");
    await click(activeSession);
    await click(section("Git 改动").querySelector('.row-label[title^="Project / Review"]'));
    assert.deepEqual(opened, [["other-project", undefined], "shell", ["other-project", "review"]]);
    changed.clear();
    await act(async () => window.dispatchEvent(new dom.window.Event("focus")));
    assert.equal(section("Git 改动"), null);
    const other = document.querySelector('[data-workspace-group="other"]');
    assert.ok(other.querySelector('[data-project-id="other-project"]'));
    assert.match(
      document.querySelector('[data-workspace-group="empty"]').textContent,
      /No projects/,
    );
    await click(other.querySelector(".section-toggle"));
    assert.equal(other.querySelector('[data-project-id="other-project"]'), null);
    assert.ok(section("活动").querySelector('[data-project-id="project"]'));
    const scope = (name) => document.querySelector(`.sidebar-project-scope [title="${name}"]`);
    await click(scope("Current workspace"));
    assert.equal(document.querySelectorAll("[data-color-group]").length, 0);
    await contextMenu(section("活动").querySelector(localRow));
    assert.equal(menus.at(-1).allowColorGroup, undefined);
    assert.equal(document.querySelector('[data-project-id="other-project"]'), null);
    const reads = checked.length;
    await act(async () => window.dispatchEvent(new dom.window.Event("focus")));
    assert.equal(checked.length, reads);
    await click(scope("All workspaces"));
    assert.equal(
      document
        .querySelector('[data-workspace-group="other"] .section-toggle')
        .getAttribute("aria-expanded"),
      "false",
    );
    assert.equal(context.settings.sidebarStyle, "navigation");
    const hiddenConnections = {
      showSshConnections: false,
      showRedisConnections: false,
      showDatabaseConnections: false,
    };
    await save(hiddenConnections);
    for (const name of ["SSH", "Redis", "数据库"]) assert.equal(section(name), null);
    assert.equal(document.querySelectorAll(".sidebar-rail-items button").length, 4);
    assert.equal(scope("All workspaces").getAttribute("aria-pressed"), "true");
    assert.equal(document.querySelector('.sidebar-header [aria-label="Settings"]'), null);
    assert.equal(document.querySelector(".sidebar-footer"), null);
    assert.equal(document.querySelector(".sidebar-connection-toggles"), null);
    assert.equal(document.querySelectorAll(".sidebar-add").length, 1);
    const add = document.querySelector(".sidebar-top-actions .sidebar-add");
    assert.ok(add);
    await click(add);
    assert.ok(document.querySelector('[aria-label="Add menu"]'));
    for (const name of ["Add SSH connection", "Add Redis connection", "Add database connection"])
      assert.ok(
        [...document.querySelectorAll('[aria-label="Add menu"] button')].some(
          (button) => button.textContent === name,
        ),
      );
    assert.equal(add.getAttribute("aria-expanded"), "true");
    await act(async () =>
      window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" })),
    );
    assert.equal(document.querySelector('[aria-label="Add menu"]'), null);
    assert.equal(document.activeElement, add);
    await click(nav("SSH 连接"));
    assert.ok(section("SSH"));
    assert.equal(section("活动"), null);
    assert.equal(section("Redis"), null);
    await act(async () =>
      section("SSH")
        .querySelector(".sidebar-row")
        .dispatchEvent(new dom.window.MouseEvent("contextmenu", { bubbles: true })),
    );
    assert.ok(document.querySelector('[role="menu"]'));
    assert.ok(document.querySelector('[role="menuitem"]:not(:disabled)'));
    await act(async () =>
      document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" })),
    );
    await click(section("SSH").querySelector(".row-close"));
    assert.ok(document.querySelector("dialog[open]"));
    assert.equal(document.querySelector('dialog button[type="submit"]').disabled, false);
    await click(document.querySelector('dialog button[type="button"]'));
    assert.equal(document.querySelector("dialog"), null);
    await click(nav("项目与会话"));
    assert.ok(section("活动").querySelector('.session-row [aria-current="true"]'));
    assert.equal(section("SSH"), null);
    for (const [label, name] of [
      ["Redis 连接", "Redis"],
      ["数据库连接", "数据库"],
    ]) {
      await click(nav(label));
      assert.ok(section(name));
      assert.equal(section("活动"), null);
      await act(async () =>
        section(name)
          .querySelector(".sidebar-row")
          .dispatchEvent(new dom.window.MouseEvent("contextmenu", { bubbles: true })),
      );
      assert.ok(document.querySelector('[role="menu"]'));
      await act(async () =>
        document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" })),
      );
    }
    assert.equal(nav("数据库连接").getAttribute("aria-pressed"), "true");
    assert.ok(section("数据库"));
    for (const [name, value] of Object.entries(hiddenConnections))
      assert.equal(context.settings[name], value);
    await click(nav("Redis 连接"));
    dom.window.Storage.prototype.setItem = () => {
      throw Error("Storage denied");
    };
    assert.throws(
      () => context.save({ ...context.settings, showRedisConnections: true }, false),
      /Storage denied/,
    );
    assert.ok(section("Redis"));
    assert.equal(nav("Redis 连接").getAttribute("aria-pressed"), "true");
    dom.window.Storage.prototype.setItem = setItem;
    key++;
    await render();
    assert.ok(document.querySelector(".sidebar-rail"));
    assert.equal(scope("All workspaces").getAttribute("aria-pressed"), "true");
    assert.equal(context.settings.sidebarStyle, "navigation");
    for (const name of ["SSH", "Redis", "数据库"]) assert.equal(section(name), null);
    for (const [name, value] of Object.entries(hiddenConnections))
      assert.equal(context.settings[name], value);
    assert.equal(JSON.stringify(workspace), original);
    assert.deepEqual(actions, []);

    workspace = {
      ...workspace,
      projects: [
        ...workspace.projects,
        {
          id: "other-yellow",
          name: "Another project",
          directory: "D:/another",
          workspaceId: "other",
          colorGroup: "yellow",
          sessions: [],
        },
      ],
    };
    let saves = 0;
    updateWorkspace = (change) => {
      saves++;
      workspace = change(workspace);
      return true;
    };
    await render();
    const yellow = section("黄色");
    assert.equal(yellow.querySelectorAll(".row-label").length, 2);
    await click(yellow.querySelector(".section-toggle"));
    assert.equal(yellow.querySelector(".row-label"), null);
    const clear = yellow.querySelector('[aria-label="Clear all marks in the Yellow group"]');
    await act(async () => clear.focus());
    await click(clear);
    assert.equal(saves, 1);
    assert.equal(document.activeElement, scope("All workspaces"));
    await render();
    assert.equal(section("黄色"), null);
    assert.ok(section("红色").querySelector(".row-label"));
    assert.ok(section("活动").querySelector(".session-row"));
    assert.ok(section("已固定").querySelector(localRow));
    assert.equal(workspace.projects.length, 3);
    assert.deepEqual(
      workspace.projects.map(({ colorGroup }) => colorGroup),
      [undefined, "red", undefined],
    );
    assert.equal(workspace.selectedWorkspace, group.id);
    assert.equal(workspace.selectedProject, "project");
    assert.equal(workspace.selectedSession, "shell");
  } finally {
    dom.window.Storage.prototype.setItem = setItem;
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
