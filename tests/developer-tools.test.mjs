import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act, useState } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { createTestServer, waitForPanel } from "./vite-server.mjs";
import { newService, newGroup, serviceBookPrefix } from "../src/lib/service-groups.ts";

async function withTools(scenario, setup) {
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
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createTestServer();
  const { DeveloperTools } = await server.ssrLoadModule("/src/components/DeveloperTools.tsx");
  const { DeskContext } = await server.ssrLoadModule("/src/components/workbench/Bridge.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  setUiLanguage("zh-Hans");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const calls = [];
  let tasks = [];
  let launchError;
  const directory = "/tmp/catalog";
  const web = "/tmp/catalog-web";
  const slowScript = Promise.withResolvers();
  const workspace = {
    selectedWorkspace: "local",
    projects: [
      { name: "Shop API", directory, workspaceId: "local", worktrees: [] },
      { name: "Shop Web", directory: web, workspaceId: "local", worktrees: [] },
    ],
  };
  const address = "http://localhost:8031/catalog";
  const body = '{"id":9007199254740993}';
  const task = {
    spec: { id: "api-task" },
    generation: "first",
    running: true,
    task: { name: "Shop API", root: directory, created: 100, action: "python:run|main.py" },
  };
  if (setup) {
    setup(workspace, task);
    tasks = [task];
  }
  mockIPC((command, args) => {
    calls.push({ command, args });
    switch (command) {
      case "project_run_capabilities":
        return {
          java: false,
          frontend: args.directory === web,
          python: args.directory === directory,
          truncated: false,
        };
      case "frontend_project":
        return slowScript.promise;
      case "python_configuration":
        return { configured: true, project: { mode: "script", target: "main.py" } };
      case "project_task_list":
        return tasks;
      case "service_probe":
        return { ready: true, status: args.available ? null : 200 };
      case "python_check_launch":
        if (launchError) throw Error(launchError);
        return null;
      case "python_start":
        tasks = [task];
        return task;
      case "java_stop":
        tasks = [];
        return;
      case "service_logs":
        return [
          {
            id: task.spec.id,
            generation: task.generation,
            sequence: 1,
            exited: true,
            gap: false,
            chunks: [
              [
                1,
                Buffer.from(
                  "INFO traceId=c1 " + address + "\nWARN traceId=c2 another log\n",
                ).toString("base64"),
              ],
            ],
          },
        ];
      case "service_export":
        return true;
      case "api_send":
        return {
          status: 200,
          reason: "OK",
          size: body.length,
          elapsedMs: 3,
          headers: [["Content-Type", "application/json"]],
          body,
          truncated: false,
          binary: false,
        };
      default:
        throw Error(command);
    }
  });
  const requests = (name) => calls.filter((c) => c.command === name).map((c) => c.args);
  function Host() {
    const [page, switchPage] = useState("api");
    const [current, setCurrent] = useState(tasks);
    return React.createElement(DeveloperTools, {
      page,
      close: () => switchPage(null),
      switchPage,
      workspace,
      directory,
      runTasks: { tasks: current, ready: true, refresh: () => setCurrent([...tasks]) },
      file: null,
      configure: () => {},
      source: () => {},
    });
  }
  const get = (selector) => document.querySelector(selector);
  const click = async (selector, name) => {
    const button = name
      ? [...document.querySelectorAll(selector + " button")].find(
          (e) => e.textContent.trim() === name,
        )
      : get(selector);
    assert.ok(button, name ?? selector);
    assert.equal(button.disabled, false, name ?? selector);
    await act(async () => button.click());
  };
  const enter = async (selector, value) =>
    act(async () => {
      const el = get(selector);
      assert.ok(el, selector);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
      el.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  try {
    const desk = { host: { directory }, resources: new Map() };
    await act(async () =>
      root.render(
        React.createElement(DeskContext.Provider, { value: desk }, React.createElement(Host)),
      ),
    );
    const pick = async (selector, value) =>
      act(async () => {
        const select = get(selector);
        assert.ok(select, selector);
        select.value = String(value);
        assert.equal(select.value, String(value));
        select.dispatchEvent(new window.Event("change", { bubbles: true }));
      });
    await scenario({
      enter,
      click,
      get,
      pick,
      requests,
      directory,
      web,
      slowScript,
      address,
      tasks: () => tasks,
      failLaunch: (reason) => {
        launchError = reason;
      },
    });
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
}

test("API favorites persist the preview and require confirmation for opaque request bodies", async () => {
  await withTools(async ({ enter, click, get, requests }) => {
    const save = async (body, name) => {
      await click(".api-actions", "导入请求");
      await enter(".api-import textarea", "curl -d '" + body + "' https://example.org/orders");
      await click(".api-import", "解析请求");
      await click(".api-templates button");
      await click('.api-target [aria-label="收藏请求"]');
      await enter('.api-drawer [aria-label="收藏名称"]', name);
      return JSON.parse(get(".api-drawer pre").textContent);
    };
    const key = "ubench.api.favorites.v1";
    const form = await save("password=secret-one&id=42", "form");
    assert.equal(form.text, "password=&id=42");
    await click(".api-drawer", "保存收藏");
    assert.deepEqual(JSON.parse(localStorage.getItem(key))[0].draft, form);
    const opaque = await save("unstructured data", "plain");
    assert.equal(get(".api-drawer .primary").disabled, true);
    await click(".api-drawer input[type=checkbox]");
    await click(".api-drawer", "保存收藏");
    assert.deepEqual(JSON.parse(localStorage.getItem(key))[0].draft, opaque);
    await click('.api-target [aria-label="收藏请求"]');
    assert.equal(get(".api-drawer .primary").disabled, true);
    assert.equal(requests("api_send").length, 0);
  });
});

test("developer tools keep requests explicit, group launches scoped and log exports filtered", async () => {
  await withTools(
    async ({ enter, click, get, pick, requests, web, slowScript, address, tasks }) => {
      const header = get(".developer-tools > header");
      assert.equal(header.textContent, header.querySelector(".flow-tabs").textContent);
      assert.ok(header.querySelector(".dialog-close"));
      assert.match(get(".api-actions").textContent, /导出请求/);
      assert.doesNotMatch(get(".api-actions").textContent, /生成测试用例/);
      await click(".api-actions", "导入请求");
      await enter(
        ".api-import textarea",
        "curl -H 'Authorization: Bearer sample-value' https://example.org/orders",
      );
      await click(".api-import", "解析请求");
      await click(".api-templates button");
      assert.equal(requests("api_send").length, 0);
      assert.doesNotMatch(get(".api-actions").textContent, /生成测试用例/);
      await click(".api-target", "发送");
      assert.deepEqual(requests("api_send")[0].request.headers, [
        ["Authorization", "Bearer sample-value"],
      ]);
      assert.match(get(".api-response pre").textContent, /9007199254740993/);
      await click('.api-target [aria-label="收藏请求"]');
      assert.doesNotMatch(get(".api-drawer pre").textContent, /sample-value/);
      await enter('.api-drawer [aria-label="收藏名称"]', "Orders");
      await click(".api-drawer", "保存收藏");
      const saved = localStorage.getItem("ubench.api.favorites.v1");
      assert.doesNotMatch(saved, /sample-value/);
      assert.equal(JSON.parse(saved)[0].draft.headers[0].enabled, false);
      await click('.api-target [aria-label="收藏请求"]');
      await enter('.api-drawer [aria-label="收藏名称"]', "Another request");
      const elsewhere = JSON.stringify([{ ...JSON.parse(saved)[0], name: "Elsewhere" }]);
      localStorage.setItem("ubench.api.favorites.v1", elsewhere);
      await click(".api-drawer", "保存收藏");
      assert.match(get(".api-workbench [role=alert]").textContent, /其他窗口/);
      assert.equal(localStorage.getItem("ubench.api.favorites.v1"), elsewhere);
      await click(".api-drawer", "保存收藏");
      assert.deepEqual(
        JSON.parse(localStorage.getItem("ubench.api.favorites.v1")).map((s) => s.name),
        ["Another request", "Elsewhere"],
      );

      await click(".flow-tabs", "服务组");
      await enter(".service-run-controls input", "Catalog");
      await click(".service-list", "添加服务");
      await enter(".service-checks input", "8031");
      await enter(".service-editor textarea", "LOCAL_SECRET=session-only");
      await click(".service-run-controls", "保存并启动");
      assert.equal(requests("python_start")[0].environment.LOCAL_SECRET, "session-only");
      assert.doesNotMatch(localStorage.getItem("ubench.services.v1.local"), /session-only/);
      assert.equal(requests("service_probe").at(-1).available, false);
      await click(".flow-tabs", "聚合日志");
      await waitForPanel(act, () => document.querySelectorAll(".log-line-text").length === 2);
      assert.doesNotMatch(get(".log-tools").textContent, /AI 排障/);
      await enter('.log-filters input[aria-label="traceId"]', "c1");
      assert.equal(document.querySelectorAll(".log-line-text").length, 1);
      await click(".log-tools", "导出日志");
      const text = requests("service_export")[0].data;
      assert.match(text, /localhost:8031/);
      assert.doesNotMatch(text, /another log/);
      await click(".log-line-text");
      await click(".log-detail", "转到 API 调试");
      assert.equal(get(".api-target input").value, address);
      assert.equal(requests("api_send").length, 1);
      await click(".api-target", "发送");
      assert.deepEqual(requests("api_send").at(-1).request.headers, []);
      await click(".flow-tabs", "服务组");
      await click(".service-run-controls", "停止");
      assert.deepEqual(requests("java_stop")[0], {
        id: "api-task",
        generation: "first",
        force: false,
      });
      assert.deepEqual(tasks(), []);
      await pick(".service-list select", web);
      await click(".service-list", "添加服务");
      await click(".service-dependencies input");
      await enter(".service-checks input", "8123");
      await enter(".service-run-controls input", "Edited while scanning");
      await act(async () =>
        slowScript.resolve({
          managers: ["npm"],
          manager: "npm",
          scripts: { dev: "node server.js" },
        }),
      );
      assert.equal(get(".service-checks input").value, "8123");
      assert.equal(get(".service-dependencies input").checked, true);
      assert.equal(get(".service-run-controls input").value, "Edited while scanning");
      assert.match(get(".service-hint code").textContent, /server.js/);
      await click(".service-tools", "保存");
      const group = JSON.parse(localStorage.getItem("ubench.services.v1.local")).groups[0];
      assert.deepEqual(group.services[1].dependsOn, [group.services[0].id]);
      assert.equal(group.services[1].script, "dev");
    },
  );
});

const bearer = ({ request }) =>
  request.headers.find(([name]) => name.toLowerCase() === "authorization")?.[1];

test("restoring a request requires approval for the current environment and expanded origin", async () => {
  await withTools(async ({ enter, click, get, pick, requests }) => {
    const orders = "https://orders.invalid/v1";
    const sends = () => requests("api_send").map(bearer);
    await enter(".api-target input", orders);
    await click(".api-edit", "认证");
    await click(".api-edit input[type=checkbox]");
    await enter(".api-edit input[type=password]", "demo-a");
    await click(".api-target", "发送");
    await click('.api-target [aria-label="收藏请求"]');
    await enter('.api-drawer [aria-label="收藏名称"]', "orders");
    await click(".api-drawer", "保存收藏");
    assert.doesNotMatch(localStorage.getItem("ubench.api.favorites.v1"), /demo-a/);
    await click(".api-actions", "新建请求");
    await pick(".api-actions select", 1);
    await enter(".api-target input", "https://billing.invalid/v1");
    await click(".api-edit", "认证");
    await enter(".api-edit input[type=password]", "demo-b");
    for (const entry of ["请求历史", "我的收藏"]) {
      await click(".api-actions", entry);
      await click(".api-templates button");
      assert.match(get(".api-token-review").textContent, /orders\.invalid/);
      await click(".api-target", "发送");
      await act(async () =>
        get(".api-target input").dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }),
        ),
      );
      assert.deepEqual(sends(), ["Bearer demo-a"]);
    }
    await pick(".api-actions select", 0);
    await click(".api-token-review", "确认授权");
    assert.deepEqual(sends(), ["Bearer demo-a"]);
    await click(".api-target", "发送");
    await enter(".api-target input", orders + "/detail");
    await click(".api-target", "发送");
    await enter(".api-target input", "https://orders.invalid:8443/detail");
    await click(".api-target", "发送");
    assert.match(get(".api-token-review").textContent, /orders\.invalid:8443/);
    assert.deepEqual(sends(), Array(3).fill("Bearer demo-a"));
    await click(".api-token-review", "不使用令牌");
    await click(".api-target", "发送");
    assert.equal(sends().length, 4);
    assert.equal(sends().at(-1), undefined);
  });
});

test("changing a shared token revokes other tabs and removing an environment never selects a fallback", async () => {
  await withTools(async ({ enter, click, get, pick, requests }) => {
    await click(".api-edit", "认证");
    await enter(".api-edit input[type=password]", "demo-a");
    await click(".api-actions", "新建请求");
    await pick(".api-actions select", 1);
    await enter(".api-target input", "https://billing.invalid/v1");
    await click(".api-edit", "认证");
    await click(".api-edit input[type=checkbox]");
    await enter(".api-edit input[type=password]", "demo-b");
    await click(".api-target", "发送");
    await click(".api-actions", "新建请求");
    await click(".api-edit", "认证");
    await enter(".api-edit input[type=password]", "rotated");
    await click(".api-tabs>div:nth-child(2)>button");
    await click(".api-target", "发送");
    assert.ok(get(".api-token-review"));
    await click(".api-tabs>div:nth-child(3)>button");
    await click(".api-edit", "环境");
    await click(".api-edit", "移除环境");
    await click(".api-tabs>div:nth-child(2)>button");
    await click(".api-target", "发送");
    assert.equal(get(".api-actions select").value, "");
    assert.equal(document.activeElement, get(".api-actions select"));
    assert.match(get(".api-workbench .flow-error").textContent, /环境已移除/);
    await pick(".api-actions select", 0);
    await click(".api-target", "发送");
    assert.ok(get(".api-token-review"));
    assert.deepEqual(requests("api_send").map(bearer), ["Bearer demo-b"]);
  });
});

test("service draft variables stay with their profile and target, and a failed restart preserves the live task", async () => {
  await withTools(
    async ({ enter, click, get, pick, requests, web, directory, failLaunch, tasks }) => {
      const variables = ".service-editor textarea";
      const target = ".service-editor select[title]";
      const profile = ".service-run-controls select";
      const controls = ".service-run-controls";
      await click(".flow-tabs", "服务组");
      await enter(".service-run-controls input", "Sample");
      await click(".service-list", "添加服务");
      await enter(".service-checks input", "8031");
      await enter(variables, "SAMPLE_OWNER=project-A");
      await click(".service-tools", "保存");
      await pick(profile, "test");
      assert.equal(get(variables).value, "");
      await enter(variables, "SAMPLE_OWNER=test-A");
      await pick(profile, "development");
      await pick(target, web);
      assert.equal(get(variables).value, "");
      await enter(variables, "SAMPLE_OWNER=project-B");
      await click(".service-tools", "放弃更改");
      assert.equal(get(variables).value, "SAMPLE_OWNER=project-A");
      await click(controls, "一键启动");
      const launch = requests("python_start")[0];
      assert.equal(launch.directory, directory);
      assert.deepEqual({ ...launch.environment }, { SAMPLE_OWNER: "project-A" });
      const original = structuredClone(tasks());
      failLaunch("PYTHON_TARGET_INVALID");
      await click(controls, "重启");
      assert.deepEqual(requests("python_check_launch"), [launch]);
      assert.deepEqual(requests("java_stop"), []);
      assert.deepEqual(tasks(), original);
      assert.match(get(".service-workbench .flow-error").textContent, /Shop API.*启动入口无效/);
      assert.match(get(".service-list").textContent, /仍在运行/);
      await click(controls, "停止");
      assert.ok(get(".service-monitor"));
      await click(".service-tools", "编辑编排");
      await pick(profile, "test");
      assert.equal(get(variables).value, "SAMPLE_OWNER=test-A");
      await pick(profile, "development");
      await click(".service-tools", "复制组");
      assert.equal(get(variables).value, "");
      await click(".service-tools", "放弃更改");
      await pick(target, web);
      assert.equal(get(variables).value, "");
      await enter(variables, "SAMPLE_OWNER=project-B");
      await click(".service-tools", "保存");
      assert.equal(get(variables).value, "SAMPLE_OWNER=project-B");
      await pick(target, directory);
      assert.equal(get(variables).value, "");
      await click(".service-tools", "放弃更改");
      assert.equal(get(variables).value, "SAMPLE_OWNER=project-B");
      assert.doesNotMatch(JSON.stringify(localStorage), /SAMPLE_OWNER|project-A|project-B|test-A/);
    },
  );
});

test("a different origin entered through a shared variable also requires authorization", async () => {
  await withTools(async ({ enter, click, get, requests }) => {
    await enter(".api-target input", "{{baseUrl}}/v1");
    await click(".api-edit", "认证");
    await click(".api-edit input[type=checkbox]");
    await enter(".api-edit input[type=password]", "local-only");
    await click(".api-target", "发送");
    assert.equal(bearer(requests("api_send")[0]), "Bearer local-only");
    await click(".api-actions", "新建请求");
    await click(".api-edit", "环境");
    await enter('.api-field input[aria-label="第 1 行值"]', "https://elsewhere.invalid/api");
    await click(".api-tabs>div:first-child>button");
    await click(".api-target", "发送");
    assert.match(get(".api-token-review").textContent, /https:\/\/elsewhere\.invalid/);
    assert.equal(requests("api_send").length, 1);
    await click(".api-token-review", "不使用令牌");
    await click(".api-target", "发送");
    assert.equal(requests("api_send")[1].request.url, "https://elsewhere.invalid/api/v1");
    assert.equal(bearer(requests("api_send")[1]), undefined);
  });
});

test("an owner linked in another window removes the cached log, detail, bookmark and export", async () => {
  const service = {
    ...newService({ directory: "/tmp", label: "Web" }, "frontend"),
    folder: "catalog",
    manager: "npm",
    script: "dev",
  };
  const group = { ...newGroup(), name: "Shop", services: [service] };
  const key = serviceBookPrefix + "shop";
  await withTools(
    async ({ click, get, requests }) => {
      await click(".flow-tabs", "聚合日志");
      await waitForPanel(act, () => document.querySelectorAll(".log-line-text").length === 2);
      await click('.log-center button[aria-label="收藏此行"]');
      await click(".log-line-text");
      assert.ok(get(".log-detail"));
      const newValue = JSON.stringify({
        groups: [group],
        bindings: { [service.id]: { id: "api-task", generation: "first" } },
      });
      localStorage.setItem(key, newValue);
      await act(async () =>
        window.dispatchEvent(new window.StorageEvent("storage", { key, newValue })),
      );
      assert.equal(get(".log-line-text"), null);
      assert.equal(get(".log-detail"), null);
      assert.match(get(".log-tools").textContent, /收藏行 0/);
      const exportButton = [...document.querySelectorAll(".log-tools button")].find(
        (e) => e.textContent === "导出日志",
      );
      assert.equal(exportButton.disabled, true);
      assert.equal(requests("service_export").length, 0);
      assert.equal(requests("service_logs").length, 1);
    },
    (workspace, task) => {
      workspace.projects.push({
        name: "Shop",
        directory: "/tmp",
        workspaceId: "shop",
        worktrees: [],
      });
      task.task = { ...task.task, name: "dev", action: "frontend:run|dev" };
    },
  );
});
