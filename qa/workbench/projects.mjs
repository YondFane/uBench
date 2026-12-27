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

export async function imports(options) {
  await guide("api");
  await press("导入请求", ".api-actions");
  const api = ".api-import";
  for (const [mode, body] of [
    ["openapi", "openapi: 3.0.0\npaths:\n  /catalog:\n    get:\n      summary: Catalog"],
    [
      "spring",
      '@RestController\n@RequestMapping("/users")\nclass Users {\n  @GetMapping("/{id}")\n  User get(@PathVariable String id) { }\n}',
    ],
    ["http", "### Find order\nGET " + options.url + "\nAccept: application/json"],
    ["curl", "curl '" + options.url + "' -H 'Accept: application/json'"],
  ]) {
    await input(api + " select", mode);
    await input(api + " textarea", body);
    await press("解析请求", api);
    await wait(api + " .api-templates button", (el) => el.innerText.includes("GET"));
    await record({ imported: mode });
  }
  await shot("135-import");
  await click(api + " .api-templates button");
  await wait(".api-target input", (e) => e.value === options.url);
  await press("发送", ".api-target");
  await wait(".api-response", (el) => el.innerText.includes("order missing"));
  await shot("136-imported");
}

export async function picker(options) {
  const headers = () => visible(".wb-workspace-toggle");
  const rows = () => visible(".wb-project-list .wb-selection button");
  const roots = () => rows().filter((button) => !button.hasAttribute("data-tree"));
  const selected = () => rows().filter((button) => button.getAttribute("aria-pressed") === "true");
  const search = ".wb-sheet[open] input[data-autofocus]";
  const client = options.language === "en" ? "Web clients" : "前端应用";
  await click(".wb-project");
  await wait(".wb-workspace-toggle");
  check(
    headers().length === 2 &&
      roots().length === 2 &&
      headers()[1].textContent.includes(client) &&
      headers()[0].querySelector("small").textContent === "2" &&
      selected().length === 1 &&
      selected()[0] === roots()[0],
    "Unexpected workspace grouping",
  );
  await shot("00-current");
  await click(headers()[1]);
  await wait(".wb-project-list [data-tree]", (e) => e.title === options.projects[1] + "-preview");
  check(
    roots().length === 3 && roots()[1].textContent.includes("order-api") && selected().length === 1,
    "Unexpected project order",
  );
  await shot("01-grouped");
  await click(headers()[1]);
  await input(search, client);
  check(headers().length === 1 && rows().length === 2, "Workspace search failed");
  await input(search, "unknown-xyz");
  check(
    !headers().length &&
      !rows().length &&
      visible(".wb-sheet")[0].innerText.includes(tx("没有匹配结果")),
    "False search match",
  );
  await input(search, "");
  check(
    roots().length === 2 && headers()[1].getAttribute("aria-expanded") === "false",
    "Lost expanded workspace state",
  );
  await input(search, "PREVIEW");
  check(
    rows().length === 2 && rows()[0].title === options.projects[1],
    "Missing parent for worktree",
  );
  await shot("02-search");
  await click(rows()[1]);
  await wait(
    () => savedWorkspace().selectedWorkspace === "client" && !!savedWorkspace().selectedWorktree,
  );
  await click(".wb-project");
  await wait(".wb-project-list [data-tree][aria-pressed=true]");
  check(
    headers()[0].textContent.includes(client) && rows().length === 2 && selected().length === 1,
    "Selected workspace is not first",
  );
  await shot("03-selected");
  await input(search, options.projects[0]);
  await click(rows()[0]);
  await wait(
    () =>
      savedWorkspace().selectedWorkspace === "local" &&
      savedWorkspace().selectedProject === "qa-0" &&
      !savedWorkspace().selectedWorktree,
  );
}

export async function projects(options) {
  const add = () => press("添加", "dialog[open]");
  await click(".sidebar-add");
  await shot("74-add");
  await press("批量添加项目", '[role="menu"]');
  const path = options.projects[0] + "/src",
    second = options.projects[1] + "/src";
  await input(".project-paths", path + "\n" + path + "/missing");
  await add();
  await wait(".project-path-error", (e) => e.innerText.includes("missing"));
  check(savedWorkspace().projects.length === 2, "Added a partial batch");
  await shot("75-invalid");
  await input(
    ".project-paths",
    path + "\r\n" + path + "/.\n \n" + second + "\n" + options.projects[0],
  );
  await add();
  await wait(() => savedWorkspace().projects.length === 4);
  check(savedWorkspace().selectedProject === "qa-0", "Ignored last project");
  await guide("terminal");
  await wait(".local-session.active .terminal-status.running");
  const id = savedWorkspace().selectedSession;
  const send = (text) => invoke("control_session", { id, action: "send", text: text + "\n" });
  await send("node -e 'setTimeout(()=>console.log(20260*7),1200)'");
  const tab = () => press("分离会话", ".local-session.active");
  await tab();
  await wait(".local-session.active .terminal-status.suspended");
  await pause(1450);
  let blocked = false;
  try {
    await send("echo resuming");
  } catch {
    blocked = true;
  }
  check(blocked, "Detached terminal accepted input");
  check(
    (await invoke("local_session_list")).sessions.some((s) => s.id === id),
    "Killed detached shell",
  );
  await shot("76-detached");
  await press("重新连接", ".local-session.active");
  await wait(".local-session.active .terminal-status.running");
  await pause(550);
  await press("AI 排障", ".local-session.active");
  await wait(".wb-sheet textarea.wb-mono", (el) => el.value.includes("141820"));
  await shot("77-resumed");
  await press("关闭");
  check(savedWorkspace().selectedSession === id, "Changed terminal identity");
  await guide("workspace");
  await wait(".wb-overview-sessions [data-session-state=running]");
  check(
    visible(".wb-overview-projects .wb-overview-item:not([data-tree])").length === 4,
    "Workspace project list is incomplete",
  );
  await press("发现会话", ".wb-overview-sessions");
  await wait(".wb-overview-sessions [role=status]");
  await wait(
    () => visible(".wb-resources b").filter((el) => el.innerText.includes("%")).length === 3,
  );
  await shot("78-workspace");
  await send("node -e 'setTimeout(()=>console.log(19271*9),1100)'");
  await press("分离会话", ".wb-overview-sessions");
  await wait(".wb-overview-sessions [data-session-state=suspended]");
  await pause(1320);
  await press("重新连接", ".wb-overview-sessions");
  await wait(".wb-overview-sessions [data-session-state=running]");
  await click('.wb-overview-sessions button[title="' + tx("打开会话") + '"]');
  await wait(".local-session.active .terminal-status.running");
  await press("AI 排障", ".local-session.active");
  await wait(".wb-sheet textarea.wb-mono", (el) => el.value.includes("173439"));
  await press("关闭");
  check(savedWorkspace().selectedSession === id, "Workspace resume opened another process");
  await tab();
  await wait(".local-session.active .terminal-status.suspended");
  document.querySelector(".session-close").click();
  await wait(async () => {
    const workspace = savedWorkspace();
    return (
      workspace.selectedSession !== id &&
      !workspace.projects.some((project) => project.sessions.some((s) => s.id === id)) &&
      !(await invoke("local_session_list")).sessions.some((s) => s.id === id)
    );
  });
}
