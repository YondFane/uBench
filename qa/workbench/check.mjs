import { invoke } from "@tauri-apps/api/core";
import { setUiLanguage } from "../../src/lib/i18n";
import { defaults, settingsKey } from "../../src/lib/settings";
import { createWorkspaceGroup, emptyWorkspace, workspaceKey } from "../../src/lib/workspace";
import { assistance, chat, skills } from "./assistance.mjs";
import { database, redis } from "./database.mjs";
import { editor, notes, ssh } from "./editing.mjs";
import { conflicts, extensions, hosting, largeChanges } from "./git-changes.mjs";
import { dragging } from "./git-diff.mjs";
import { branchMenu, cherry, historyGraph } from "./git-history.mjs";
import { check, pause, record, shot, wait } from "./helpers.mjs";
import {
  clean,
  empty,
  fresh,
  navigation,
  projectFont,
  routes,
  sidebarDock,
  switchPosition,
  titlebar,
  toolbar,
} from "./navigation.mjs";
import { cloneProjects, imports, picker, projects } from "./projects.mjs";
import { runner, services, terminalLinks } from "./services.mjs";
import {
  threadCodex,
  threadControls,
  threadImages,
  threadQueue,
  threadReview,
} from "./thread-controls.mjs";
import { splitFiles, threadLayout } from "./thread-layout.mjs";
import { threadSpaces } from "./thread-spaces.mjs";
import { threads } from "./threads.mjs";

const errors = [];

async function main(options) {
  try {
    await wait(".wb-top");
    await wait(
      ".wb-project",
      (e) => ["empty", "fresh"].includes(options.suite) || e.textContent.includes("order-service"),
    );
    await pause(1100);
    await record({ startup: document.body.innerText.slice(0, 440), w: innerWidth, h: innerHeight });
    const scenarios = {
      clone_projects: cloneProjects,
      threads_codex: threadCodex,
      threads_controls: threadControls,
      threads_queue: threadQueue,
      threads_images: threadImages,
      threads_review: threadReview,
      threads_layout: threadLayout,
      split_files: splitFiles,
      threads_spaces: threadSpaces,
      threads,
      fresh,
      clean,
      navigation,
      routes,
      chat,
      imports,
      project_font: projectFont,
      switch_position: switchPosition,
      titlebar,
      toolbar,
      assistance,
      dragging,
      hosting,
      services,
      runner,
      extensions,
      branch_menu: branchMenu,
      history_graph: historyGraph,
      sidebar_dock: sidebarDock,
      large_changes: largeChanges,
      terminal_links: terminalLinks,
      skills,
      editor,
      conflicts,
      database,
      cherry,
      projects,
      picker,
      redis,
      notes,
      empty,
      ssh,
    };
    await scenarios[options.suite](options);
    check(!errors.length, errors.join("\n"));
    await record({ result: "passed" });
  } catch (e) {
    await shot("99-error");
    await record({
      result: "failed",
      reason: String(e),
      stack: e.stack?.slice(0, 320),
      body: document.body.innerText.slice(-1700),
    });
  } finally {
    await invoke("qa_finish");
  }
}

export async function launch() {
  if (window.__TAURI_INTERNALS__?.metadata.currentWindow.label.startsWith("reader-")) return;
  window.addEventListener("error", (event) => {
    errors.push(String(event.message));
    void record({ error: event.message, stack: event.error?.stack?.slice(0, 300) });
  });
  window.addEventListener("unhandledrejection", (event) => {
    errors.push(String(event.reason));
    void record({ unhandled: String(event.reason) });
  });
  const options = JSON.parse(await invoke("qa_settings"));
  window.qaTitle = options.titlebar;
  setUiLanguage(options.language);
  const workspace = emptyWorkspace();
  workspace.projects = options.projects.map((directory, i) => ({
    id: "qa-" + i,
    name: i ? "web" : "order-service",
    directory,
    workspaceId: workspace.selectedWorkspace,
    sessions: [],
    worktrees: [],
  }));
  if (options.suite === "picker" || options.suite === "threads_spaces") {
    const en = options.language === "en";
    workspace.groups[0].name = en ? "Backend" : "后端服务";
    workspace.groups.push(
      createWorkspaceGroup("client", en ? "Web clients" : "前端应用"),
      createWorkspaceGroup("empty", "Empty"),
    );
    workspace.projects[1].workspaceId = "client";
    workspace.projects.push({
      ...workspace.projects[0],
      id: "qa-api",
      name: "order-api",
      directory: options.projects[0] + "/src",
    });
  }
  if (["picker", "threads_spaces", "project_font"].includes(options.suite)) {
    workspace.projects[1].worktrees.push({
      id: "qa-preview",
      name: "preview",
      branch: "preview",
      path: options.projects[1] + "-preview",
    });
  }
  if (options.suite === "database")
    workspace.groups[0].databaseConnections = [
      {
        id: crypto.randomUUID(),
        name: "orders_prod",
        environment: "production",
        kind: "postgresql",
        host: "127.0.0.1",
        port: options.dbPort,
        database: "postgres",
        username: "qa",
        tls: false,
        ca_file: "",
        credential_id: null,
      },
    ];
  if (options.suite === "redis")
    workspace.groups[0].redisConnections = [
      {
        id: crypto.randomUUID(),
        name: "qa-cache",
        db: 0,
        port: options.redisPort,
        host: "127.0.0.1",
        username: "",
        tls: false,
        ca_file: "",
        server_name: "",
        ssh_host: "",
        credential_id: null,
      },
    ];
  if (options.suite === "ssh") {
    const { username, port, identity_file, root } = options.ssh;
    workspace.groups[0].sshConnections = [
      {
        id: crypto.randomUUID(),
        name: "qa-host",
        os: "posix",
        username,
        port,
        identity_file,
        root,
        host: "127.0.0.1",
        mode: "direct",
        authentication: "key",
        sessions: [],
      },
    ];
  }
  if (options.suite === "clone_projects") {
    workspace.groups.push(createWorkspaceGroup("clones", "Directory QA", options.cloneRoot));
  }
  if (options.suite === "sidebar_dock") {
    for (let i = 1; i <= 32; i++) {
      workspace.projects.push({
        ...workspace.projects[1],
        id: "service-" + i,
        name: "service-" + i,
        directory: options.projects[1] + "/service-" + i,
      });
    }
  }
  if (options.suite === "empty") workspace.projects = [];
  workspace.selectedProject = workspace.projects[0]?.id ?? null;
  workspace.groups[0].selectedProject = workspace.selectedProject;
  if (options.suite !== "fresh") localStorage.setItem(workspaceKey, JSON.stringify(workspace));
  localStorage.setItem(
    settingsKey,
    JSON.stringify({
      ...defaults,
      automaticUpdates: false,
      language: options.language,
      appearance: options.theme,
      enabledAgents: ["codex", "claude", "opencode"],
    }),
  );
  setTimeout(() => main(options), 950);
}
