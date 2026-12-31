import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createTestServer, waitForPanel } from "./vite-server.mjs";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("the bottom run dock retains drafts and keeps the editor and inspector independently usable", async () => {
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
        name: "project-run-renderers",
        enforce: "pre",
        resolveId(id) {
          if (
            [
              "/JavaBuildPanel",
              "/PythonRunPanel",
              "/FrontendRunPanel",
              "/TerminalWorkspace",
              "/DeferredFileEditor",
              "/FileEditor",
            ].some((name) => id.endsWith(name))
          )
            return "\0project-run:" + id.split("/").at(-1);
        },
        load(id) {
          if (id.startsWith("\0project-run:") && id.endsWith("Panel")) {
            const name = id.split(":").at(-1);
            const language = name.replace(/(?:Build|Run)Panel$/, "").toLowerCase();
            return `import React from "react"; export function ${name}(props) {
            React.useEffect(() => { props.registerClose(() => globalThis.prepareProjectRun(${JSON.stringify(language)}, props.directory)); return () => props.registerClose(null); }, [props.directory, props.registerClose]);
            return React.createElement("section", {"data-run-panel":${JSON.stringify(language)}, "data-directory":props.directory, "data-requested-task":props.requestedTask, hidden:!props.visible}, React.createElement("button", {"data-test-run-close":true, onClick:props.dock.close}));
          }`;
          }
          if (id.endsWith(":TerminalWorkspace"))
            return "export function TerminalWorkspace() { return null; }";
          if (id.endsWith(":DeferredFileEditor"))
            return "export function DeferredFileEditor() { return null; }";
          if (id.endsWith(":FileEditor")) return "export function CodeEditor() { return null; }";
        },
      },
    ],
  });
  const { App } = await server.ssrLoadModule("/src/App.tsx");
  const { SettingsProvider } = await server.ssrLoadModule("/src/lib/SettingsContext.tsx");
  const { emptyWorkspace, workspaceKey, createWorkspaceGroup } =
    await server.ssrLoadModule("/src/lib/workspace.ts");
  const { findRunProject, runTaskDirectory, relativeRunDirectory } = await server.ssrLoadModule(
    "/src/lib/useProjectRunSummary.ts",
  );
  const { defaults, settingsKey } = await server.ssrLoadModule("/src/lib/settings.ts");
  const state = emptyWorkspace();
  state.groups.push(createWorkspaceGroup("other", "Other workspace"));
  const tree = {
    id: "tree",
    path: "/one/tree",
    branch: "feature/tree",
    name: "Tree",
    missing: false,
  };
  state.projects = [
    {
      id: "one",
      name: "One",
      directory: "/one",
      workspaceId: "local",
      sessions: [],
      worktrees: [tree],
    },
    { id: "two", name: "Two", directory: "/two", workspaceId: "local", sessions: [] },
    { id: "third", name: "Third", directory: "/third", workspaceId: "other", sessions: [] },
  ];
  state.selectedProject = "one";
  state.selectedSession = null;
  localStorage.setItem(workspaceKey, JSON.stringify(state));
  localStorage.setItem(settingsKey, JSON.stringify({ ...defaults, language: "en" }));
  const task = (id, root, action, running = true, created = 0) => ({
    spec: { id },
    generation: id,
    task: { root, action, name: id, created },
    running,
    code: null,
  });
  const tasks = [
    task("Java one", "/one", "run"),
    task("Java third", "/third", "run", true, 2),
    task("Python tree", "/one/tree", "python:run|http://127.0.0.1:8000"),
    task("Old run", "/two", "run", false, 10),
    task("Build", "/two", "build", true, 11),
    task("Build One", "/one", "package"),
    task("Build Third", "/third", "package"),
    task("Build Tree", "/one/tree", "package"),
    task("Install frontend", "/removed", "frontend:install", true, 12),
  ];
  const saves = [];
  let prepare = async () => true;
  globalThis.prepareProjectRun = (language, directory) => {
    saves.push({ language, directory });
    return prepare();
  };
  let listFailure = false;
  let listPending;
  let listValues = tasks;
  const stopped = [];
  let unsupportedProject;
  mockIPC((command, args) => {
    if (command === "python_stop") {
      stopped.push(args.id);
      return;
    }
    if (command === "project_run_capabilities") {
      const supported = args.directory !== unsupportedProject;
      return { java: supported, python: supported, frontend: supported, truncated: false };
    }
    if (command === "project_task_list") {
      if (listFailure) throw new Error("Host unavailable");
      return listPending ?? listValues;
    }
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
    if (command === "project_worktrees") return args.directory === "/one" ? [tree] : [];
    if (command === "files_list")
      return {
        entries: ["notes.txt", "missing.txt"].map((path) => ({
          path,
          name: path,
          directory: false,
          symlink: false,
        })),
        partial: false,
        skipped: 0,
      };
    if (command === "file_read") {
      if (args.path === "missing.txt") throw new Error("File unavailable");
      return {
        kind: "text",
        text: "notes",
        version: "a".repeat(64),
        line_ending: "\n",
        bom: false,
        readonly: false,
        notice: null,
      };
    }
    if (command === "git_snapshot")
      return {
        root: args.directory,
        branch: "main",
        references: ["main"],
        changes: [{ path: "notes.txt", original: null, index: " ", working: "M" }],
        truncated: false,
      };
    if (command === "git_diff") return { text: "-old\n+notes", truncated: false };
    if (command === "git_branches") return { current: "main", local: ["main"] };
    if (command === "update_status") return { enabled: false, version: "", downloaded: false };
    return null;
  });
  const root = createRoot(document.getElementById("root"));
  const button = () => document.querySelector(".wb-launch .toolbar-icon-play").closest("button");
  const panel = () => document.querySelector("[data-run-panel]:not([hidden])");
  const settlePanel = async () => {
    for (let attempt = 0; attempt < 50 && !panel(); attempt++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    assert.ok(panel(), "run panel finished loading");
  };
  const stored = () => JSON.parse(localStorage.getItem(workspaceKey));
  const resource = (name) =>
    [...document.querySelectorAll(".sidebar .folder-row .row-label")]
      .find((item) => item.title.startsWith(`${name} — `))
      .querySelector(".sidebar-resource-icon");
  const refreshRuns = () => act(async () => window.dispatchEvent(new dom.window.Event("focus")));
  const clickProject = (name) =>
    act(async () =>
      [...document.querySelectorAll("button[title]")]
        .find((item) => item.title.startsWith(`${name} — `))
        .click(),
    );
  const openList = () =>
    act(async () =>
      button().dispatchEvent(
        new dom.window.MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 1000,
          clientY: 700,
        }),
      ),
    );
  const key = (target, value) =>
    act(async () =>
      target.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }),
      ),
    );
  try {
    await act(async () =>
      root.render(React.createElement(SettingsProvider, null, React.createElement(App))),
    );
    assert.ok(resource("One").querySelector(".toolbar-icon-java.toolbar-icon-running"));
    assert.ok(resource("Tree").querySelector(".toolbar-icon-python.toolbar-icon-running"));
    assert.equal(resource("Two").querySelector(".toolbar-icon-running"), null);
    await act(async () =>
      resource("One")
        .closest("button")
        .dispatchEvent(
          new dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        ),
    );
    const projectMenu = document.querySelector('[role="menu"][aria-label="Sidebar actions"]');
    assert.deepEqual(
      [...projectMenu.querySelectorAll('[role="menuitem"]')].map((item) =>
        item.textContent.replace(/›$/, "").trim(),
      ),
      [
        "Rename",
        "Pin",
        "Temporary color group",
        "Open in File Manager",
        "Remove project",
        "Copy project path",
        "New worktree",
        "Move to workspace",
      ],
    );
    await key(projectMenu, "Escape");
    const files = () => document.querySelector(".file-panel");
    const click = (element) => act(async () => element.click());
    const dock = () => document.getElementById("workspace-run-dock");
    const activeTab = () => document.querySelector('.workspace-tabs [aria-selected="true"]');
    const rail = document.querySelector(".app-shell > .inspector-switcher");
    assert.deepEqual(
      [...rail.querySelectorAll("button")].map((node) => node.title),
      ["Files", "Git", "GitHub", "Working directory", "API client"],
    );
    assert.equal(document.querySelectorAll(".sidebar-top-actions button").length, 1);
    assert.equal(document.querySelector(".inspector-toggle"), null);
    const filesTool = rail.querySelector('[aria-label="Files"]');
    const chooseLanguage = async (language) => {
      if (dock().hidden) await click(button());
      const icon = dock().querySelector(`.run-dock-list-header .toolbar-icon-${language}`);
      await click(icon.closest("button"));
    };
    for (const language of ["java", "python", "frontend"]) {
      const previousInspector = files();
      assert.ok(previousInspector);
      await chooseLanguage(language);
      await settlePanel();
      const activePanel = panel();
      assert.equal(activePanel.dataset.runPanel, language);
      const stopAll = dock().querySelector(".run-stop-all");
      assert.equal(stopAll.disabled, language === "frontend");
      stopped.length = 0;
      await click(stopAll);
      assert.deepEqual(
        stopped.sort(),
        language === "java"
          ? ["Java one", "Java third"]
          : language === "python"
            ? ["Python tree"]
            : [],
      );
      assert.equal(button().getAttribute("aria-pressed"), "true");
      if (language === "frontend") assert.equal(button().hasAttribute("data-running"), true);
      assert.ok(dock().contains(activePanel));
      assert.equal(dock().hidden, false);
      assert.equal(document.querySelector("#workspace-content").hidden, false);
      assert.equal(files(), previousInspector, "opening a run keeps the file list mounted");
      await click(filesTool);
      assert.equal(filesTool.getAttribute("aria-pressed"), "false");
      assert.equal(files(), null);
      assert.equal(panel(), activePanel);
      await click(button());
      assert.equal(dock().hidden, true);
      await click(button());
      assert.equal(panel(), activePanel, "reopening preserves the mounted panel");
      await click(filesTool);
      assert.equal(filesTool.getAttribute("aria-pressed"), "true");
      assert.ok(files());
      assert.equal(panel(), activePanel);
    }
    const divider = dock().querySelector('[role="separator"]');
    Object.defineProperty(dock(), "offsetHeight", { value: 300 });
    await key(divider, "ArrowUp");
    assert.equal(
      document.querySelector(".app-shell").style.getPropertyValue("--run-dock-requested-height"),
      "324px",
    );
    await click(document.querySelector('.file-row[title="missing.txt"]'));
    assert.equal(panel().dataset.runPanel, "frontend");
    assert.match(document.querySelector('main [role="alert"]').textContent, /File unavailable/);
    await click(document.querySelector('.file-row[title="notes.txt"]'));
    assert.equal(panel().dataset.runPanel, "frontend");
    assert.equal(activeTab().textContent, "notes.txt");
    await chooseLanguage("java");
    await settlePanel();
    assert.equal(panel().dataset.directory, "/one");
    assert.equal(activeTab().textContent, "notes.txt", "opening a run leaves the editor selected");
    const taskList = dock().querySelector(".run-dock-task-list");
    const runningRows = [...taskList.querySelectorAll(".session-row .row-label")];
    assert.deepEqual(
      runningRows.map((row) => row.querySelector(".sidebar-row-name").textContent),
      ["Java · Java one", "Java · Java third"],
    );
    assert.equal(taskList.querySelector('section[aria-label="One / Tree"]'), null);
    await click(runningRows[1]);
    await settlePanel();
    assert.equal(panel().dataset.directory, "/third");
    assert.equal(panel().dataset.requestedTask, "Java third");
    assert.equal(runningRows[1].getAttribute("aria-current"), "true");
    assert.equal(stored().selectedProject, "one");
    assert.equal(activeTab().textContent, "notes.txt");
    await click(runningRows[0]);
    assert.equal(panel().dataset.directory, "/one");
    await click(rail.querySelector('[aria-label="Git"]'));
    await waitForPanel(act, () => document.querySelector(".git-file"));
    const change = document.querySelector(".git-file");
    await click(change);
    assert.equal(panel().dataset.runPanel, "java");
    assert.equal(document.querySelector(".git-main-diff").hidden, false);
    await chooseLanguage("python");
    assert.equal(document.querySelector(".git-file"), change);
    assert.equal(document.querySelector(".git-main-diff").hidden, false);
    assert.equal(panel().dataset.runPanel, "python");
    await click(rail.querySelector('[aria-label="Git"]'));
    assert.equal(document.querySelector(".git-panel"), null);
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "b",
          code: "KeyB",
          ctrlKey: true,
          altKey: true,
          bubbles: true,
        }),
      ),
    );
    assert.ok(document.querySelector(".git-panel"), "the shortcut reopens the previous tool");
    await chooseLanguage("java");
    const originalPanel = panel();
    assert.equal(document.querySelector('[id^="run-tab-"]'), null);
    await clickProject("Two");
    assert.equal(panel().dataset.directory, "/two");
    assert.ok(originalPanel.isConnected, "switching projects retains the draft panel");
    assert.equal(panel().dataset.directory, "/two");
    assert.equal(document.querySelectorAll('[data-run-panel="java"]').length, 3);
    await clickProject("One");
    assert.equal(panel(), originalPanel);
    assert.equal(stored().selectedProject, "one");
    assert.equal(panel(), originalPanel);
    prepare = async () => false;
    await click(panel().querySelector("[data-test-run-close]"));
    assert.equal(panel(), originalPanel, "failed draft save leaves the dock open");
    prepare = async () => true;
    await click(panel().querySelector("[data-test-run-close]"));
    assert.equal(dock().hidden, true);
    assert.equal(document.querySelectorAll('[data-run-panel="java"]').length, 3);
    await chooseLanguage("python");
    await settlePanel();
    assert.equal(panel().dataset.runPanel, "python");
    await clickProject("Two");
    assert.equal(panel().dataset.directory, "/two");
    assert.equal(document.querySelector('[data-run-panel="python"]').dataset.directory, "/one");
    assert.ok(
      document.querySelectorAll(".sidebar .session-row").length >= 2,
      "standalone builds appear as project children",
    );
    assert.ok(
      [...document.querySelectorAll(".sidebar .session-row")].every(
        (row) => !/Java third|Java one|Python tree/.test(row.textContent),
      ),
    );

    await openList();
    assert.deepEqual(
      [...document.querySelectorAll('.project-run-menu [role="menuitem"]')].map(
        (item) => item.textContent,
      ),
      ["Java third/third", "Java one/one", "Python tree/one/tree"],
    );
    await key(document.querySelector(".project-run-menu"), "ArrowUp");
    assert.match(document.activeElement.textContent, /Python tree/);
    await key(document.activeElement, "Escape");
    assert.equal(document.querySelector(".project-run-menu"), null);
    assert.equal(document.activeElement, button());
    await openList();
    await act(async () => document.querySelector('.project-run-menu [role="menuitem"]').click());
    assert.equal(stored().selectedWorkspace, "other");
    assert.equal(stored().selectedProject, "third");
    assert.ok(resource("Third").querySelector(".toolbar-icon-java.toolbar-icon-running"));
    assert.equal(panel().dataset.directory, "/third");
    assert.equal(panel().dataset.runPanel, "java");
    await openList();
    const liveItems = document.querySelectorAll('.project-run-menu [role="menuitem"]');
    assert.equal(liveItems.length, 3);
    await click(liveItems[2]);
    assert.equal(stored().selectedWorkspace, "local");
    assert.equal(stored().selectedWorktree, "tree");
    assert.equal(panel().dataset.directory, "/one/tree");
    assert.equal(panel().dataset.runPanel, "python");
    assert.equal(document.querySelector('[id^="run-tab-"]'), null);
    await clickProject("One");
    await chooseLanguage("python");
    assert.equal(panel().dataset.directory, "/one");

    listFailure = true;
    await openList();
    assert.match(
      document.querySelector('.project-run-menu [role="alert"]').textContent,
      /Could not read running projects/,
    );
    await act(async () =>
      document.body.dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true })),
    );
    assert.equal(document.querySelector(".project-run-menu"), null);
    listFailure = false;
    listValues = [];
    await openList();
    assert.match(
      document.querySelector('.project-run-menu [role="status"]').textContent,
      /No running projects/,
    );
    await key(document.querySelector(".project-run-menu"), "Escape");
    listValues = tasks;
    let finishList;
    listPending = new Promise((resolve) => {
      finishList = resolve;
    });
    await openList();
    await key(document.querySelector(".project-run-menu"), "Escape");
    await act(async () => finishList(tasks));
    listPending = undefined;
    assert.equal(document.querySelector(".project-run-menu"), null);

    listValues = [
      ...tasks.filter((value) => value.spec.id !== "Java one"),
      task("Java two", "/two", "run"),
    ];
    await refreshRuns();
    assert.ok(!resource("One").querySelector(".toolbar-icon-running"));
    assert.ok(resource("Two").querySelector(".toolbar-icon-java.toolbar-icon-running"));
    assert.ok(resource("Tree").querySelector(".toolbar-icon-python.toolbar-icon-running"));
    listFailure = true;
    await refreshRuns();
    assert.ok(resource("Two").querySelector(".toolbar-icon-java.toolbar-icon-running"));
    assert.match(resource("Two").title, /temporarily unavailable/);
    const runStatus = () => document.querySelector('.wb-foot .wb-run-status [role="status"]');
    assert.equal(runStatus()?.textContent, "Run status is temporarily unavailable");
    assert.equal(runStatus().title, runStatus().textContent);
    assert.doesNotMatch(
      document.querySelector(".app-shell > main").textContent,
      /Run status is temporarily unavailable/,
    );
    listFailure = false;
    listValues = tasks.filter((value) => !["Java one", "Python tree"].includes(value.spec.id));
    await refreshRuns();
    assert.equal(runStatus(), null);
    assert.ok(!resource("Two").querySelector(".toolbar-icon-running"));
    assert.ok(!resource("Tree").querySelector(".toolbar-icon-running"));

    unsupportedProject = "/two";
    await clickProject("Two");
    if (!files()) await click(filesTool);
    await click(document.querySelector('.file-row[title="notes.txt"]'));
    assert.equal(button().disabled, false);
    assert.ok(button().hasAttribute("data-running"));
    assert.equal(dock().hidden, false);
    for (const language of ["frontend", "java", "python"]) {
      await chooseLanguage(language);
      assert.equal(panel().dataset.runPanel, language);
      assert.equal(panel().dataset.directory, "/two");
    }
    assert.equal(button().getAttribute("aria-pressed"), "true");
    assert.equal(stored().selectedWorkspace, "local");
    assert.equal(stored().selectedProject, "two");
    assert.equal(activeTab().textContent, "notes.txt");
    await click(button());
    assert.equal(dock().hidden, true);
    assert.ok(button().hasAttribute("data-running"));
    await chooseLanguage("python");
    assert.equal(panel().dataset.directory, "/two");
    assert.equal(stored().selectedProject, "two");

    const selectCategory = (label) =>
      click(document.querySelector(`.sidebar-rail-items [aria-label="${label}"]`));
    const heading = () => document.querySelector(".wb-top .wb-view-title");
    const runPanel = panel();
    for (const category of ["SSH connections", "Redis connections", "Database connections"]) {
      await selectCategory(category);
      assert.equal(heading().textContent, category);
      assert.equal(document.querySelector(".project-search-trigger"), null);
      assert.equal(document.querySelector(".sidebar-rail-footer"), null);
      assert.equal(document.querySelector(".app-shell > .inspector-switcher"), null);
      assert.equal(dock().hidden, true);
      assert.equal(runPanel.isConnected, true);
      assert.equal(activeTab().textContent, "notes.txt");
      assert.equal(stored().selectedProject, "two");
    }
    await selectCategory("Projects and sessions");
    assert.equal(heading(), null);
    assert.equal(document.querySelector(".wb-project").title, "/two");
    assert.ok(document.querySelector(".project-search-trigger"));
    assert.ok(button());
    assert.ok(document.querySelector(".app-shell > .inspector-switcher"));
    assert.equal(dock().hidden, false);
    assert.equal(panel(), runPanel);
    assert.equal(activeTab().textContent, "notes.txt");

    const windows = {
      ...state,
      projects: [
        {
          ...state.projects[0],
          directory: "C:\\Repo",
          worktrees: [{ ...tree, path: "C:\\Repo tree" }],
        },
      ],
    };
    assert.equal(findRunProject(windows, String.raw`\\?\c:\repo` + "\\").project.id, "one");
    assert.equal(findRunProject(windows, "c:/repo tree/").worktree.id, "tree");
    assert.equal(findRunProject(state, "/ONE"), null);
    const nested = task(
      "dev",
      String.raw`\\?\c:\repo tree\apps\web`,
      "frontend:run|dev",
      true,
      123,
    );
    const owner = runTaskDirectory(windows, nested);
    assert.equal(owner, windows.projects[0].worktrees[0].path);
    assert.equal(relativeRunDirectory(owner, nested.task.root), "apps/web");
    assert.equal(relativeRunDirectory("C:/repo", nested.task.root), null);
    assert.equal(
      relativeRunDirectory(String.raw`\\host\share`, String.raw`\\?\UNC\host\share\apps\UI`),
      "apps/UI",
    );
    assert.equal(relativeRunDirectory("/one", "/ONE/apps"), null);
    assert.equal(relativeRunDirectory("/one", "/one-other/apps"), null);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.prepareProjectRun;
  }
});
