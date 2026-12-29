import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import { settingsKey } from "../../src/lib/settings";
import { devPages } from "../../src/lib/workbench/types";
import { checkChangeTools } from "./git-changes.mjs";
import {
  check,
  click,
  guide,
  input,
  key,
  pause,
  press,
  record,
  savedWorkspace,
  shot,
  visible,
  wait,
} from "./helpers.mjs";

export async function clean() {
  await shot("00-development");
  await click(".wb-find");
  await wait(".wb-sheet[open]");
  const links = visible("[data-jump]").map((node) => node.dataset.jump);
  check(
    links.length === devPages.length + 1 &&
      [...devPages, "threads"].every((id) => links.includes(id)),
    "Unexpected pages " + links,
  );
  await shot("01-features");
  await click('[data-jump="threads"]');
  await wait(".tw-box textarea");
  check(!visible(".wb-nav,.wb-page,.wb-compose").length, "Unexpected task UI");
  await shot("02-conversations");
  await press("返回开发工作台", ".wb-top");
  await wait(".wb-top");
  await click(".wb-history");
  await wait(".wb-sheet[open]");
  check(!visible(".wb-nav, .wb-notifications, .wb-task-row").length, "Unexpected notifications");
  await click(".wb-sheet[open] .wb-modal-heading button");
}

export async function navigation(options) {
  await clean();
  await guide("api");
  await wait(".api-target input");
  await input(".api-target input", options.url);
  await shot("03-api");
  check((await wait(".api-target input")).value === options.url, "Lost API request");
  await press("发送", ".api-target");
  await wait(".api-response", (el) => el.innerText.includes("missing"));
  await shot("04-api-error");
  await guide("logs");
  await wait(".developer-tools[open]");
  await shot("05-logs");
  await guide("services");
  await wait(".developer-tools[open]");
  await shot("06-services");
  await guide("git");
  await wait(".git-panel");
  await wait(".git-changes-refresh");
  checkChangeTools(document.querySelector(".git-panel"));
  await shot("07-git");
}

export async function fresh() {
  await wait(".local-session .terminal-status.running");
  const id = savedWorkspace().selectedSession;
  check(id && savedWorkspace().groups[0].terminals.length === 1, "Expected one first-run terminal");
  await wait(".sidebar-project-scope");
  await wait('.sidebar-rail [data-caption="Agent"]');
  check(!document.querySelector(".wb-sidebar-links"), "Project list contains duplicate tools");
  await shot("123-first");
  await guide("terminal");
  check(id === savedWorkspace().selectedSession, "Duplicate home shell");
  await click(".session-close");
  await wait(() => !visible(".local-session").length);
  check(savedWorkspace().groups[0].terminals.length === 0, "Failed to close first-run terminal");
  await wait(".welcome");
  await shot("124-welcome");
}

export async function empty() {
  check(!visible(".local-session").length, "A saved empty workspace must stay empty");
  await shot("120-no-project");
  await click("button.wb-switch");
  await wait(".wb-ai .wb-empty");
  await shot("121-start");
  await press("返回开发工作台", ".wb-top");
  await guide("terminal");
  await wait(".local-session .terminal-status.running");
  await press("AI 排障", ".local-session");
  await wait(".wb-sheet textarea.wb-mono");
  await shot("122-standalone");
  await press("关闭");
  document.querySelector(".session-close").click();
  await wait(() => !visible(".local-session").length);
}

export async function routes() {
  await click(".wb-top .project-search-trigger");
  await click(".project-search-dialog .dialog-close");
  check(
    key(document.body, "KeyF", { ctrlKey: true, altKey: true }),
    "Missing project search shortcut",
  );
  await click(".project-search-dialog .dialog-close");
  const pages = [
    ".local-session.active .terminal-status.running",
    ".wb-chat",
    ".file-panel",
    ".project-search-dialog",
    ".git-panel",
    ".git-history-dock",
    ".git-conflict-dialog",
    ".github-panel",
    ".ssh-connection-dialog",
    ".redis-dialog",
    ".database-dialog",
    ".api-target",
    ".run-dock .java-build-panel",
    ".service-workbench",
    ".log-center",
    ".notes-workbench",
    "#agent-config",
    ".agent-dialog",
    ".settings-dialog",
    ".wb-overview",
  ];
  check(pages.length === devPages.length, "Unexpected list of development pages");
  for (const [i, page] of devPages.entries()) {
    await record({ route: page });
    await guide(page);
    const target = await wait(pages[i]);
    await pause(250);
    if (page === "search") {
      await input(".project-search-query input", "port");
      await wait(".project-search-match");
    }
    if (["api", "services", "logs"].includes(page)) {
      const header = await wait(".developer-tools > header");
      check(
        header.textContent === header.querySelector(".flow-tabs").textContent,
        "Developer tools repeated the project name",
      );
    }
    await shot("route-" + page);
    if (target.matches("dialog")) await click(target.querySelector(".dialog-close"));
  }
  await guide("threads");
  await press("返回开发工作台", ".wb-top");
  await wait(".wb-overview");
  await shot("route-return");
}

function checkModeSwitch() {
  const button = document.querySelector(".wb-top > button.wb-switch");
  const shortcut = button.closest(".dual-workbench").dataset.os === "macos" ? "⌥ A" : "Alt+A";
  check(button.offsetWidth === 32 && button.offsetHeight === 32, "AI button changed size");
  check(
    !button.textContent.trim() && button.querySelectorAll("svg").length === 1,
    "Expected one AI icon",
  );
  check(button.getAttribute("aria-label") === tx("AI 工作台"), "Missing AI workbench label");
  check(button.title === `${tx("AI 工作台")} (${shortcut})`, "Wrong AI workbench tooltip");
}

export async function projectFont() {
  const label = ".sidebar .folder-row";
  const verify = async (selector, size, weight) => {
    const el = await wait(selector);
    const style = getComputedStyle(el);
    const values = [style.fontSize, style.fontWeight];
    check(values[0] === size + "px" && values[1] === String(weight), selector + ": " + values);
    return values;
  };
  const development = async (size) => {
    const normal = await verify(label + '[data-project-id="qa-1"] .sidebar-row-name', size, 400);
    const selected = await verify(label + ".selected .sidebar-row-name", size, 550);
    const worktree = await verify(label + ":not([data-project-id]) .sidebar-row-name", size, 400);
    await record({
      theme: document.documentElement.dataset.interfaceTheme,
      normal,
      selected,
      worktree,
    });
  };
  await development(12);
  await verify(".welcome h2", 20, 500);
  await verify(".welcome-description", 12, 400);
  await verify(".welcome-action strong", 13, 500);
  await verify(".welcome-action small", 11, 400);
  await verify(".welcome-connections strong", 13, 500);
  await verify(".welcome-footer button", 11, 400);
  await click(".wb-global-settings");
  await press("外观", ".settings-layout nav");
  await click(
    await wait(
      ".interface-theme-option",
      (el) => el.querySelector("strong").textContent.trim() === tx("暗黑"),
    ),
  );
  await wait(() => document.documentElement.dataset.interfaceTheme === "black");
  await click(".settings-close");
  await development(12);
  await shot("development");
  await click(".wb-switch");
  await verify('.tw-project-row[aria-current="false"] span', 12, 400);
  await verify('.tw-project-row[aria-current="true"] span', 12, 550);
  await shot("ai");
  await click(".wb-switch");
  for (const size of [16, 13]) {
    await click(".wb-global-settings");
    await press("外观", ".settings-layout nav");
    const row = await wait(
      ".settings-content label",
      (el) => el.textContent.trim() === tx("界面字号"),
    );
    const field = row.querySelector("input");
    field.focus();
    await input(field, String(size));
    field.blur();
    await wait(() => JSON.parse(localStorage.getItem(settingsKey)).interfaceSize === size);
    await click(".settings-close");
    await development(size === 13 ? 12 : size);
  }
}

export async function switchPosition() {
  checkModeSwitch();
  const button = await wait(".wb-top .wb-switch");
  const start = button.getBoundingClientRect();
  const windowControls = visible(".windows-window-controls button").map((control) => [
    control,
    control.getBoundingClientRect(),
  ]);
  const icon = button.querySelector("svg").getBoundingClientRect();
  const center = (rect) => [rect.left + rect.width / 2, rect.top + rect.height / 2];
  const hit = (rect) => document.elementFromPoint(...center(rect))?.closest("button");
  const verify = async (state, neighbor) => {
    const rect = button.getBoundingClientRect();
    const glyph = button.querySelector("svg").getBoundingClientRect();
    for (const [control, bounds] of windowControls) {
      check(hit(bounds) === control, "Window action moved or obstructed");
    }
    check(hit(start) === button && rect.width === 32 && rect.height === 32, "Lost switch target");
    check(
      center(glyph).every((v, i) => v === center(icon)[i]),
      "Switch icon moved",
    );
    check(button.getAttribute("aria-label") === tx("返回开发工作台"), "Wrong return label");
    const next = await wait(neighbor);
    const bounds = next.getBoundingClientRect();
    check(bounds.left >= rect.right && hit(bounds) === next, "Adjacent action obstructed");
    await record({ state, center: center(glyph), target: [rect.width, rect.height] });
  };
  await shot("switch-development");
  await click(button);
  await wait(".tw-box textarea");
  if (!visible(".tw > aside").length) await click(".tw-mini .tw-fold");
  await verify("expanded", ".tw-toolbar button[aria-expanded]");
  await shot("switch-expanded");
  if (innerWidth > 880) {
    const panel = await wait(".tw > aside");
    panel.style.setProperty("--tw-size", "206px");
    await verify("resized", ".tw-toolbar button[aria-expanded]");
  }
  await click(".tw-toolbar .tw-fold");
  await verify("collapsed", ".tw-mini .tw-fold");
  await shot("switch-collapsed");
  await click(hit(start));
  await wait(".wb-top .wb-project");
  checkModeSwitch();
}

export async function toolbar() {
  await wait(
    ".wb-readings",
    (node) => node.textContent.includes("%") && node.textContent.includes("GB"),
  );
  const verify = async (style) => {
    await wait(() => document.documentElement.dataset.toolbarStyle === style);
    const labels = style === "labels";
    const rails = visible(
      ".sidebar-rail button[data-caption],.inspector-switcher button[data-caption]",
    );
    check(visible(".sidebar-rail button[data-caption]").length >= 8, "Missing sidebar buttons");
    check(visible(".inspector-switcher button").length === 5, "Unexpected project tools");
    for (const button of rails) {
      const content = getComputedStyle(button, "::after").content;
      check(
        (content !== "none" && content !== "normal") === labels,
        "Rail style mismatch " + button.title,
      );
      check(button.title && button.hasAttribute("aria-label"), "Missing accessible rail name");
    }
    const right = await wait(".inspector-switcher");
    if (innerHeight >= 500)
      check(right.scrollHeight <= right.clientHeight + 1, "Right rail clipped");
    const launch = await wait(".wb-launch");
    check(visible(".wb-launch button").length === 5, "Missing launchers");
    if (launch.clientWidth > 820 || !labels)
      check(
        visible(".wb-launch > button > span").length === (labels ? 5 : 0),
        "Footer style mismatch",
      );
    for (const area of visible(".wb-launch, .wb-foot, .inspector-switcher, .sidebar-rail-items")) {
      check(area.scrollWidth <= area.clientWidth + 1, "Overflow in " + area.className);
    }
    const readings = visible(".wb-readings > span");
    check(
      readings.length === 3 && readings.every((entry) => /[0-9]/.test(entry.innerText)),
      "Missing numeric values",
    );
    check(
      !document.querySelector(".wb-foot progress,.wb-quick,.wb-all,.wb-pager,.wb-sidebar-links"),
      "Unexpected duplicate controls",
    );
    await shot("toolbar-" + style);
  };
  await verify("labels");
  for (const style of ["icons", "labels"]) {
    await click(".wb-global-settings");
    await press("外观", ".settings-layout nav");
    const picker = await wait('select[aria-label="' + tx("工具栏样式") + '"]');
    picker.scrollIntoView({ block: "center" });
    if (style === "icons") await shot("toolbar-appearance");
    picker.value = style;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(() => JSON.parse(localStorage.getItem(settingsKey))?.toolbarStyle === style);
    await click(".settings-close");
    await verify(style);
  }
  await click(".git-history-launcher");
  await wait(".git-history-dock");
  await click(".git-history-launcher");
  await wait(() => !visible(".git-history-dock").length);
}

export async function sidebarDock() {
  await click(".sidebar-project-scope button:last-child");
  const list = await wait(".project-list");
  const box = (node) => node.getBoundingClientRect();
  async function measure(stage) {
    await pause(200);
    const edge = box(visible(".run-dock")[0] ?? document.querySelector(".wb-foot")).top;
    const panel = box(list.parentElement);
    const grip = box(await wait(".sidebar-resizer"));
    const bottom = box(list).bottom;
    await record({ stage, edge, panel: panel.bottom, bottom, grip: grip.bottom });
    check(
      Math.abs(box(await wait(".sidebar-rail")).bottom - box(await wait(".wb-foot")).top) <= 1,
      "Navigation rail shrank",
    );
    check(
      Math.abs(panel.bottom - edge) <= 1 && Math.abs(grip.bottom - edge) <= 1,
      "Sidebar and Git panel misaligned at " + stage,
    );
    check(
      Math.abs(bottom + parseFloat(getComputedStyle(list.parentElement).paddingBottom) - edge) <= 1,
      "Project list leaves unused space at " + stage,
    );
  }
  await measure("closed");
  await click(".git-history-launcher");
  await wait(".git-history-dock");
  const divider = await wait(".run-dock-divider");
  await measure("open");
  const initial = box(divider);
  await invoke("qa_resize", {
    x: Math.round(initial.left + initial.width / 2),
    y: Math.round(initial.top + initial.height / 2 + screen.height - innerHeight),
    dx: 0,
    dy: -72,
  });
  await measure("dragged");
  check(Math.abs(initial.top - box(divider).top - 72) <= 3, "Git divider did not move");
  for (const key of ["End", "Home"]) {
    divider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await measure(key);
  }
  list.scrollTop = list.scrollHeight;
  await pause();
  const last = list.querySelector('[data-project-id="service-32"]');
  const row = box(last);
  check(
    row.bottom <= box(list).bottom + 1 &&
      last.contains(document.elementFromPoint(row.x + 30, row.bottom - 5)),
    "Last project is obscured",
  );
  await shot("sidebar-git");
  await press("展开 Git 面板", ".git-history-dock");
  await wait(".app-shell[data-run-dock-expanded]");
  await press("还原 Git 面板", ".git-history-dock");
  await measure("unmaximized");
  await click(".sidebar-rail-button[aria-pressed=true]");
  await wait(() => list.parentElement.hidden);
  await click(".sidebar-rail-button[aria-pressed=true]");
  await measure("reopened");
  await click(".git-history-launcher");
  await measure("restored");
}

export async function titlebar(options) {
  const top = document.querySelector(".wb-top");
  const foot = document.querySelector(".wb-foot");
  const windows = options.titlebar === "windows";
  const root = top.closest(".dual-workbench");
  check(root.dataset.os === options.titlebar, "Missing title bar layout");
  checkModeSwitch();
  const mode = "development";
  const controls = [...document.querySelectorAll(".windows-window-controls button")];
  check(controls.length === (windows ? 3 : 0), "Window controls duplicated");
  if (!windows)
    check(
      top.querySelector(".wb-switch").getBoundingClientRect().left >= 74,
      "No space for macOS window controls",
    );
  await shot("title-" + options.titlebar + "-" + mode);
  const bounds = (element) => element.getBoundingClientRect();
  const viewport = bounds(root.querySelector(".wb-viewport"));
  await record({
    mode,
    header: bounds(top).height,
    footer: bounds(foot).height,
    viewport: viewport.height,
  });
  check(viewport.top === 42 && innerHeight - viewport.bottom === 34, "Extra workbench rows");
  check(top.scrollWidth <= top.clientWidth + 1, "Title bar clipped");
  check(foot.scrollWidth <= foot.clientWidth + 1, "Status bar clipped");
  {
    check(bounds(root.querySelector(".app-shell > main")).top === viewport.top, "Extra toolbar");
    check(bounds(top.querySelector(".wb-drag")).width >= 20, "Window drag area lost");
    const branch = top.querySelector(".branch-trigger");
    if (branch) check(bounds(branch).width >= 28, "Branch trigger squeezed");
    const launch = foot.querySelector(".wb-launch");
    check(launch.scrollWidth <= launch.clientWidth + 1, "Launcher clipped");
    check(visible(".wb-launch button").length === 5, "Missing project tools");
    check(visible(".inspector-switcher button").length === 5, "Unexpected project tools");
  }
  for (const button of visible(".wb-top button, .wb-foot button")) {
    if (button.closest(".branch-menu")) continue;
    const r = button.getBoundingClientRect(),
      x = r.x + r.width / 2,
      y = r.y + r.height / 2;
    check(
      document.elementFromPoint(x, y)?.closest("button") === button,
      "Workbench bar hit test " + button.outerHTML.slice(0, 155),
    );
  }
  if (windows)
    check(
      Math.abs(controls.at(-1).getBoundingClientRect().right - innerWidth) <= 1,
      "Close button is not at the window edge",
    );
  {
    await press("Git 分支", ".wb-launch");
    await wait(".git-history-dock");
    const dock = await wait(".run-dock");
    await shot("title-" + options.titlebar + "-branches");
    check(Math.abs(bounds(dock).bottom - bounds(foot).top) <= 1, "Gap or overlap below Git dock");
  }
}
