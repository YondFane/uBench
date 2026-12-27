import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createTestServer } from "./vite-server.mjs";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("frontend panel preserves literal arguments, protects pending launches, extracts URLs and restarts after stop", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer({
    plugins: [
      {
        name: "frontend-terminal",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith("/TerminalView")) return "\0frontend-terminal";
        },
        load(id) {
          if (id === "\0frontend-terminal")
            return 'import React from "react";export function TerminalView(props){globalThis.frontendLog=props;return React.createElement("div",{"data-output":props.session.id});}';
        },
      },
    ],
  });
  const { FrontendRunPanel } = await server.ssrLoadModule("/src/components/FrontendRunPanel.tsx");
  const { useRunTasks } = await server.ssrLoadModule("/src/lib/useRunTasks.ts");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  setUiLanguage("en");
  const directory = String.raw`\\?\D:\Projects\Web`;
  const displayPath = String.raw`D:\Projects\Web`;
  const tasks = [],
    calls = [];
  let finish,
    prepare,
    launchError = "",
    statusTimedOut = true;
  mockIPC((cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === "frontend_project")
      return {
        scripts: { dev: "vite", build: "vite build" },
        manager: "pnpm",
        managers: ["pnpm", "npm"],
        node_version: "Node.js",
      };
    if (cmd === "project_task_list") {
      if (statusTimedOut) throw new Error("connection timed out");
      return structuredClone(tasks);
    }
    if (cmd === "frontend_start") {
      if (launchError) throw new Error(launchError);
      return new Promise((resolve) => {
        finish = () => {
          const task = {
            spec: { id: `task${tasks.length}`, directory: args.directory },
            generation: "g",
            task: {
              root: args.directory === directory ? displayPath : args.directory,
              action: `frontend:${args.script ?? "install"}`,
              name: args.script ?? "install",
              created: Date.now(),
            },
            running: true,
            code: null,
          };
          tasks.push(task);
          resolve(task);
        };
      });
    }
    if (cmd === "python_stop") {
      tasks.forEach((task) => {
        if (task.spec.id === args.id) task.running = false;
      });
      return;
    }
    return null;
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const registerClose = (value) => {
    prepare = value;
  };
  function Harness(props) {
    return React.createElement(FrontendRunPanel, { ...props, runTasks: useRunTasks(true) });
  }
  const render = (props) =>
    act(async () =>
      root.render(
        React.createElement(Harness, {
          directory,
          visible: true,
          close: () => {},
          registerClose,
          ...props,
        }),
      ),
    );
  const button = (text, parent = document) =>
    [...parent.querySelectorAll("button")].find((b) => b.textContent === text);
  const input = (label, value) =>
    act(async () => {
      const el = [...document.querySelectorAll("label")]
        .find((l) => l.textContent.startsWith(label))
        .querySelector("input,textarea");
      const setter = Object.getOwnPropertyDescriptor(
        el.tagName === "TEXTAREA"
          ? dom.window.HTMLTextAreaElement.prototype
          : dom.window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(el, value);
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  try {
    await render();
    const path = () => document.querySelector(".java-project-path");
    assert.equal(path().textContent, displayPath);
    assert.equal(path().title, displayPath);
    assert.equal(calls.find(([cmd]) => cmd === "frontend_project")[1].directory, directory);
    assert.equal(document.querySelector("select").value, "pnpm");
    const statusError = () => document.querySelector('.error[role="status"]');
    assert.match(
      statusError().textContent,
      /Timed out reading local background task status. Retrying/,
    );
    statusTimedOut = false;
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(statusError(), null);
    await input("Extra arguments", '--port 5173 "literal & 中文"');
    await act(async () => button("Start").click());
    assert.equal(await prepare(), false);
    assert.equal(button("Start").disabled, true);
    const launch = calls.find(([cmd]) => cmd === "frontend_start")[1];
    assert.deepEqual(launch.arguments, ["--port", "5173", "literal & 中文"]);
    assert.equal(launch.script, "dev");
    assert.equal(launch.directory, directory);
    await act(async () => finish());
    assert.equal(await prepare(), true);
    await act(async () =>
      globalThis.frontendLog.onLogData("\x1b[32mLocal: http://localhost:5173/\n"),
    );
    assert.match(document.body.textContent, /http:\/\/localhost:5173\//);
    await act(async () => button("Open in browser").click());
    assert.equal(calls.find(([cmd]) => cmd === "open_external")[1].url, "http://localhost:5173/");
    await act(async () => button("Restart").click());
    await act(async () => new Promise((r) => setTimeout(r, 300)));
    assert.ok(calls.some(([cmd]) => cmd === "python_stop"));
    assert.equal(calls.filter(([cmd]) => cmd === "frontend_start").length, 2);
    await act(async () => finish());
    await act(async () => {
      const select = document.querySelectorAll("select")[1];
      Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value").set.call(
        select,
        "build",
      );
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    assert.equal(button("Start").disabled, false, "another script may start while dev is running");
    await act(async () => button("Start").click());
    assert.equal(calls.filter(([cmd]) => cmd === "frontend_start").at(-1)[1].script, "build");
    await act(async () => finish());
    assert.equal(tasks.filter((task) => task.running).length, 2);
    assert.equal(button("Install dependencies").disabled, true);
    const [history, dev, build] = tasks;
    const selectOutput = (task) =>
      act(async () => {
        const log = document.querySelector(".frontend-log-history select");
        log.value = task.spec.id;
        log.dispatchEvent(new window.Event("change", { bubbles: true }));
      });
    await selectOutput(history);
    assert.equal(button("Stop").disabled, true);
    await selectOutput(dev);
    assert.equal(globalThis.frontendLog.session.id, dev.spec.id);
    await act(async () => button("Stop").click());
    assert.deepEqual(calls.filter(([cmd]) => cmd === "python_stop").at(-1)[1], {
      id: dev.spec.id,
      generation: dev.generation,
      force: true,
    });
    assert.equal(build.running, true);
    assert.equal(dev.running, false);
    await selectOutput(build);
    await render({ visible: false });
    assert.ok(document.querySelector("[data-output]"), "switching tabs retains output");
    await act(async () => button("Stop").click());
    assert.equal(build.running, false);
    launchError = "FRONTEND_MANAGER_MISSING";
    await act(async () => new Promise((r) => setTimeout(r, 1100)));
    await act(async () => button("Start").click());
    assert.match(document.querySelector('[role="alert"]').textContent, /Package manager not found/);
    assert.equal(JSON.parse(localStorage.getItem(`frontend:${directory}`)).environment, undefined);

    launchError = "connection timed out";
    await act(async () => button("Start").click());
    const actionError = () => document.querySelector('[role="alert"]')?.textContent;
    assert.match(actionError(), /local background service timed out.*Check the task status/i);
    await act(async () => new Promise((r) => setTimeout(r, 1050)));
    assert.match(actionError(), /local background service timed out/i);

    const unc = String.raw`\\?\UNC\server\share\Web`;
    await render({ directory: unc });
    assert.equal(path().textContent, String.raw`\\server\share\Web`);
    assert.equal(path().title, String.raw`\\server\share\Web`);
    assert.equal(calls.filter(([cmd]) => cmd === "frontend_project").at(-1)[1].directory, unc);

    const dock = { expanded: false, toggleExpanded() {}, close() {} };
    await render({ dock, directory: unc });
    const configure = button("Configure");
    const dialog = document.getElementById(configure.getAttribute("aria-controls"));
    assert.equal(dialog.open, false);
    await act(async () => configure.click());
    assert.equal(dialog.open, true);
    assert.equal(dialog.parentElement, document.body);
    await input("Extra arguments", "--port 5199");
    await act(async () =>
      dialog.dispatchEvent(new dom.window.Event("cancel", { cancelable: true })),
    );
    assert.equal(dialog.open, false);
    assert.equal(document.activeElement, configure);

    await act(async () => configure.click());
    assert.ok([...dialog.querySelectorAll("input")].some((el) => el.value === "--port 5199"));
    await act(async () => button("Run", dialog).click());
    assert.equal(dialog.open, true);
    assert.match(
      dialog.querySelector('[role="alert"]').textContent,
      /local background service timed out/i,
    );
    launchError = "";
    await act(async () => button("Run", dialog).click());
    assert.equal(dialog.open, true);
    await act(async () => finish());
    assert.equal(dialog.open, false);
    assert.equal(document.querySelector("[data-output]").dataset.output, tasks.at(-1).spec.id);
    await act(async () => configure.click());
    await render({ dock, visible: false });
    assert.equal(dialog.open, false);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    delete globalThis.frontendLog;
    await server.close();
    dom.window.close();
  }
});

test("nested frontend folders isolate scripts, pending reads, settings, tasks and manual picks", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer({
    plugins: [
      {
        name: "nested-frontend-terminal",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith("/TerminalView")) return "\0nested-terminal";
        },
        load(id) {
          if (id === "\0nested-terminal")
            return 'import React from "react";export function TerminalView({session}){return React.createElement("div",{"data-log":session.id});}';
        },
      },
    ],
  });
  const { FrontendRunPanel } = await server.ssrLoadModule("/src/components/FrontendRunPanel.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  setUiLanguage("en");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const base = "/repo";
  let folders = [],
    requestedTask,
    finishRead,
    picked,
    rescans = 0;
  const tasks = [],
    launches = [];
  mockIPC((cmd, args) => {
    if (cmd === "select_project_directory") {
      assert.equal(args.single, true);
      return picked ? [picked] : null;
    }
    assert.equal(args.directory, base);
    const folder = args.workingDirectory;
    if (cmd === "frontend_project") {
      const info = {
        manager: folder === "apps/web" ? "pnpm" : "npm",
        managers: ["npm", "pnpm"],
        scripts: { dev: folder + " dev", build: folder + " build" },
      };
      if (folder === "apps/slow")
        return new Promise((resolve) => {
          finishRead = () => resolve(info);
        });
      if (folder === "invalid") throw new Error("FRONTEND_PACKAGE_MISSING");
      return info;
    }
    if (cmd === "frontend_start") {
      launches.push(args);
      const id = folder + " " + args.script;
      const path = base + "/" + folder;
      const task = {
        spec: { id, directory: path },
        task: {
          root: path,
          action: args.script ? "frontend:run|" + args.script : "frontend:install",
          name: args.script ?? "install",
          created: Date.now(),
        },
        running: true,
      };
      tasks.push(task);
      return task;
    }
    throw new Error(cmd);
  });
  function Harness() {
    const [selected, select] = React.useState();
    requestedTask = select;
    return React.createElement(FrontendRunPanel, {
      directory: base,
      visible: true,
      registerClose() {},
      requestedTask: selected,
      onTaskSelected: select,
      packages: { directories: folders, truncated: true },
      rescan() {
        rescans++;
      },
      runTasks: { ready: true, tasks },
    });
  }
  const draw = () => act(async () => root.render(React.createElement(Harness)));
  const button = (text) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === text);
  const click = (text) => act(async () => button(text).click());
  const select = (label) =>
    [...document.querySelectorAll("label")]
      .find((l) => l.textContent.startsWith(label))
      .querySelector("select");
  const change = (label, v) =>
    act(async () => {
      const el = select(label);
      el.value = v;
      el.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
  const dir = "Working directory";
  try {
    await draw();
    assert.ok(button("Start").disabled);
    assert.match(document.body.textContent, /Some directories were skipped/);
    picked = "/repo-sibling/ui";
    await click("Choose folder");
    assert.match(document.querySelector('[role="alert"]').textContent, /inside this project/);
    picked = "/repo/one/two/three/four/five/six/seven/eight/nine";
    await click("Choose folder");
    assert.equal(select(dir).value, picked.slice(base.length + 1));
    await click("Rescan");
    assert.equal(rescans, 1);
    folders = ["apps/admin", "apps/web", "apps/slow", "invalid"];
    await draw();
    await change(dir, "apps/slow");
    assert.equal(button("Start").disabled, true);
    await change(dir, "apps/admin");
    await act(async () => finishRead());
    assert.equal(document.querySelector("input[readonly]").value, "apps/admin dev");
    await change("Package manager", "pnpm");
    await act(async () => {
      const el = document.querySelector("input:not([readonly])");
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        el,
        "--port 4001",
      );
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await click("Start");
    assert.equal(button("Start").disabled, true);
    await change(dir, "apps/web");
    assert.equal(select("Package manager").value, "pnpm");
    assert.equal(document.querySelector("input:not([readonly])").value, "");
    assert.equal(document.querySelector("[data-log]"), null);
    await click("Start");
    assert.deepEqual(
      launches.map((l) => [l.workingDirectory, l.script, l.arguments]),
      [
        ["apps/admin", "dev", ["--port", "4001"]],
        ["apps/web", "dev", []],
      ],
    );
    await act(async () => requestedTask("apps/admin dev"));
    assert.equal(select(dir).value, "apps/admin");
    assert.equal(document.querySelector("[data-log]").dataset.log, "apps/admin dev");
    assert.equal(document.querySelector("input:not([readonly])").value, "--port 4001");
    assert.equal(select("Package manager").value, "pnpm");
    await change("Run script", "build");
    await change(dir, "invalid");
    assert.ok(button("Start").disabled);
    assert.ok(button("Install dependencies").disabled);
    await change(dir, "apps/admin");
    assert.equal(select("Run script").value, "build");
    await change(dir, "apps/web");
    assert.equal(select("Run script").value, "dev");
    assert.equal(localStorage.getItem("frontend-directory:/repo"), "apps/web");
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
