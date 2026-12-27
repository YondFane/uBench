import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import {
  check,
  click,
  guide,
  input,
  pause,
  press,
  record,
  savedWorkspace,
  shot,
  visible,
  wait,
} from "./helpers.mjs";

export async function terminalLinks(options) {
  await guide("terminal");
  await wait(".local-session.active .terminal-status.running");
  const id = savedWorkspace().selectedSession;
  const url = options.url + "/" + "a".repeat(122);
  await invoke("control_session", {
    id,
    action: "send",
    text: "echo 'ERROR traceId=order-17 " + url + "?token=private-value#fragment'\n",
  });
  await pause(520);
  const extract = async () => {
    await press("关联日志与 API", ".local-session.active");
    await wait(".wb-sheet input", (e) => e.value === "order-17");
    await wait(".wb-sheet input", (e) => e.value === url);
    check(
      !visible(".wb-sheet input").some((e) => e.value.includes("private-value")),
      "Terminal query leaked",
    );
  };
  await extract();
  await shot("148-terminal-links");
  await press("查看关联日志");
  await wait(".log-center input[aria-label=traceId]", (e) => e.value === "order-17");
  await shot("149-terminal-trace");
  await click(".developer-tools .dialog-close");
  await extract();
  await press("在 API 调试中打开");
  await wait(".api-target input", (e) => e.value === url);
  await shot("150-terminal-url");
  check(savedWorkspace().selectedSession === id, "Switched session");
}

export async function runner() {
  await guide("run");
  const select = (language) =>
    click(
      '.run-dock-list-header button[aria-label="' +
        (language === "前端" ? tx(language) : language) +
        '"]',
    );
  const config = ".run-configuration-dialog[open]";
  const live = async () => (await invoke("project_task_list")).filter((t) => t.running);
  const waitFor = async (language, before) =>
    wait(
      async () =>
        (await live()).find(
          (t) => t.task.action.startsWith(language + ":") && t.generation !== before,
        ),
      undefined,
      20000,
    );
  await select("前端");
  const front = ".frontend-run-panel";
  await press("配置", front);
  const folder = await wait(config + " .frontend-directories select", (el) => !el.disabled);
  if (folder.value !== ".") await input(folder, ".");
  const selectors = config + " .java-fields:not(.frontend-directories) select";
  await input(
    await wait(selectors, (el) => !el.disabled && el.querySelector("option[value=pnpm]")),
    "pnpm",
  );
  await input(visible(selectors)[1], "dev");
  await shot("137-frontend-config");
  await press("运行", config + " footer");
  const first = await waitFor("frontend");
  await pause(1800);
  await shot("138-frontend-log");
  await press("配置", front);
  await press("重启", config + " footer");
  const second = await waitFor("frontend", first.generation);
  check(
    !(await live()).some((t) => t.generation === first.generation),
    "Old process survived restart",
  );
  await select("Python");
  const python = ".python-run-panel";
  await press("配置", python);
  const target = (k) => config + ' input[aria-label="' + tx(k) + '"]';
  await input(target("Python 解释器"), "/usr/bin/python3");
  await input(target("启动脚本"), "main.py");
  await shot("139-python-config");
  await press("运行", config + " footer");
  const py = await waitFor("python");
  check(
    (await live()).some((t) => t.generation === second.generation),
    "Frontend task stopped on switch",
  );
  await pause(1200);
  await shot("140-python-log");
  await press("停止", python);
  await wait(async () => !(await live()).some((t) => t.generation === py.generation));
  await select("前端");
  await wait(front);
  await press("停止", front);
  await wait(async () => !(await live()).length);
  await shot("141-run-stop");
}

export async function services(options) {
  await click(".wb-global-settings");
  await press("开发工具", ".settings-layout nav");
  await click(
    await wait(".development-settings-tabs button", (e) => e.innerText.includes("Node.js")),
  );
  const prefs = ".runtime-defaults",
    node = prefs + " input[name=node]";
  await input(node, "/no/such/node");
  await press("检测", prefs);
  await wait(prefs + " [role=alert]");
  await input(node, "/usr/local/bin/node");
  await input(prefs + " select", "pnpm");
  await press("保存设置", prefs);
  await wait(prefs + " [role=status]", (e) => e.innerText.includes("node"));
  await press("仅当前项目", prefs);
  await input(prefs + " input[name=python]", "/usr/bin/python3");
  await input(prefs + " input[name=pythonFolder]", "../src");
  await press("保存设置", prefs);
  await wait(prefs + " [role=alert]");
  await input(prefs + " input[name=pythonFolder]", "src");
  await press("保存设置", prefs);
  await wait(prefs + " [role=status]", (e) => e.innerText.includes("Python 3."));
  check((await wait(node)).placeholder === "/usr/local/bin/node", "Missing global fallback");
  await shot("65-runtime");
  await click(".settings-close");
  await guide("services");
  const panel = ".service-workbench";
  await input(".service-run-controls input", "Local API + Web");
  await input('.service-run-controls [aria-label="' + tx("启动策略") + '"]', "parallel");
  for (const directory of options.projects) {
    await input(".service-list select", directory);
    await press("添加服务", ".service-list");
    await wait(".service-editor .service-hint code", (el) => el.textContent.includes("service.js"));
    await input(
      '.service-checks input[max="65535"]',
      String(options.ports[options.projects.indexOf(directory)]),
    );
    await input('.service-checks input[placeholder="/health"]', "/health");
  }
  await press("保存", ".service-tools");
  await shot("60-services");
  await press("一键启动", panel);
  await wait(".service-run-controls", (el) => el.textContent.includes("2/2"), 20000);
  await wait(".service-rows button [data-status='ok']");
  await wait(
    () =>
      visible(".service-metrics .task-cpu").length === 2 &&
      visible(".service-metrics .task-cpu").every((e) => e.innerText.endsWith("%")),
  );
  check(
    visible(".service-metrics .task-rss").every((e) => parseFloat(e.innerText) > 0),
    "Memory unavailable",
  );
  await record({
    rss: visible(".service-metrics .task-rss").map((e) => e.innerText),
    cpu: visible(".service-metrics .task-cpu").map((e) => e.innerText),
  });
  await press("检查健康状态", ".service-monitor");
  await wait(() => {
    const health = visible('.service-metrics .flow-pill[data-status="ok"]');
    return health.length === 2 && health.every((el) => el.innerText === tx("健康") + " · 200");
  });
  await shot("61-launched");
  await click('.service-metrics button[title="' + tx("在 API 调试中打开") + '"]');
  await wait(
    ".api-target input",
    (el) => el.value === "http://127.0.0.1:" + options.ports[0] + "/health",
  );
  check(
    !visible(".api-response").some((el) => el.textContent.includes("200")),
    "Opening a service sent a request",
  );
  await press("发送", ".api-target");
  await wait(".api-response", (el) => el.innerText.includes("200"));
  await shot("67-api");
  await guide("services");
  await guide("terminal");
  await wait(".task-overview .task-rss", (e) => parseFloat(e.innerText) > 0);
  await wait(() => visible(".task-overview .task-port").length === 2);
  check(
    visible(".task-overview .task-port").every((e) => options.ports.includes(Number(e.innerText))),
    "Unexpected service ports",
  );
  await wait(() => visible(".task-overview .task-cpu").every((e) => e.innerText.endsWith("%")));
  await shot("66-overview");
  const row = await wait(".task-usage-row", (e) => e.innerText.includes("web"));
  await click(row.querySelector("button:last-child"));
  await wait(".log-scroller", (e) => e.innerText.includes("online-web"));
  check(
    !visible(".log-scroller")[0].innerText.includes("online-order-service"),
    "Wrong overview log target",
  );
  await guide("terminal");
  await click(".task-overview [aria-expanded]");
  check(!visible(".task-overview .task-rss").length, "Cannot collapse overview");
  await guide("services");
  await click(
    await wait(".service-rows button", (el) => el.querySelector("b")?.innerText === "web"),
  );
  await press("此服务日志", ".service-list");
  await wait(".log-scroller", (el) => el.innerText.includes("online-web"));
  check(
    !visible(".log-scroller")[0].innerText.includes("online-order-service"),
    "Single service filter leaked",
  );
  await shot("62-single");
  await input('.log-tools [aria-label="' + tx("筛选服务") + '"]', "");
  await wait(
    ".log-scroller",
    (el) => el.innerText.includes("online-order-service") && el.innerText.includes("online-web"),
  );
  await input('.log-filters [aria-label="traceId"]', "order-17");
  await wait(
    ".log-scroller",
    (el) => el.innerText.includes("online-order-service") && el.innerText.includes("online-web"),
  );
  await shot("63-logs");
  await guide("services");
  await click(
    await wait(
      ".service-rows button",
      (el) => el.querySelector("b")?.innerText === "order-service",
    ),
  );
  await press("此服务日志", ".service-list");
  await wait(".log-scroller", (el) => el.innerText.includes("online-order-service"));
  check(
    !visible(".log-scroller")[0].innerText.includes("online-web"),
    "Previously selected service leaked",
  );
  await guide("services");
  await wait(".service-monitor");
  await click(".service-metrics button:not(:disabled)");
  await press("停止", ".service-monitor .service-confirm");
  await wait(".service-run-controls", (el) => el.textContent.includes("1/2"));
  await press("停止", ".service-run-controls");
  await wait(".service-run-controls", (el) => el.textContent.includes("0/2"), 20000);
  const saved = JSON.parse(localStorage.getItem("ubench.services.v1.local"));
  check(saved.groups[0].strategy === "parallel", "Missing strategy");
  await wait(async () => !(await invoke("project_task_list")).some((t) => t.running));
  await shot("64-stopped");
  await press("编辑编排", ".service-tools");
  await click(await wait(".service-rows button", (e) => e.querySelector("b")?.innerText === "web"));
  await press("上移", ".service-list");
  await wait(".service-rows button:first-child b", (e) => e.innerText === "web");
  await click(".service-dependencies input");
  await press("保存", ".service-tools");
  const dependency = JSON.parse(localStorage.getItem("ubench.services.v1.local")).groups[0]
    .services;
  check(
    dependency[0].name === "web" && dependency[0].dependsOn[0] === dependency[1].id,
    "Lost order or dependency",
  );
  await shot("151-dependency");
  const started = async () => {
    await wait(".service-run-controls", (el) => el.textContent.includes("2/2"), 20000);
    await wait(
      ".service-run-controls button",
      (el) => el.innerText === tx("重启") && !el.disabled,
      20000,
    );
    return (await invoke("project_task_list")).filter((t) => t.running).map((t) => t.generation);
  };
  await press("一键启动", panel);
  const previous = await started();
  await press("重启", panel);
  const current = await started();
  check(
    current.length === 2 && previous.length === 2 && current.every((g) => !previous.includes(g)),
    "A service was not restarted",
  );
  await shot("152-restart");
  await press("停止", panel);
  await wait(".service-run-controls", (el) => el.innerText.includes("0/2"), 20000);
  await wait(async () => !(await invoke("project_task_list")).some((t) => t.running));
}
