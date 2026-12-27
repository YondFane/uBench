import { invoke } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { createWorkspaceGroup, emptyWorkspace, workspaceKey } from "../../src/lib/workspace";
import { defaults, settingsKey } from "../../src/lib/settings";
import { devPages } from "../../src/lib/workbench/types";
import { tx, setUiLanguage } from "../../src/lib/i18n";

const record = (value, screen) => invoke("qa_event", { message: JSON.stringify(value), screen });
const pause = (ms = 110) => new Promise((resolve) => setTimeout(resolve, ms));
const visible = (selector) =>
  [...document.querySelectorAll(selector)].filter(
    (element) =>
      element.getBoundingClientRect().width &&
      element.getBoundingClientRect().height &&
      getComputedStyle(element).visibility === "visible",
  );
const check = (pass, message) => {
  if (!pass) throw Error(message);
};
const errors = [];
const savedWorkspace = () => JSON.parse(localStorage.getItem(workspaceKey));
async function wait(selector, predicate = () => true, limit = 10000) {
  const from = performance.now();
  do {
    const item =
      typeof selector === "function" ? await selector() : visible(selector).find(predicate);
    if (item) return item;
    await pause(80);
  } while (performance.now() - from < limit);
  throw Error(
    "Not found " + String(selector).slice(0, 120) + " " + String(predicate).slice(0, 130),
  );
}
async function click(selector) {
  const button = typeof selector === "string" ? await wait(selector, (e) => !e.disabled) : selector;
  check(button && !button.disabled, "Button is disabled " + selector);
  button.click();
  await pause();
}
async function press(name, scope = ".wb-sheet[open]") {
  const label = tx(name);
  const button = await wait(
    scope + " button",
    (e) =>
      !e.disabled && (e.textContent.trim() === label || e.getAttribute("aria-label") === label),
  ).catch((error) => {
    throw new Error(label + " " + error.message);
  });
  await click(button);
}
async function input(selector, text) {
  const element = typeof selector === "string" ? await wait(selector) : selector;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(element, text);
  element.dispatchEvent(
    new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }),
  );
  await pause();
}
async function shot(name) {
  // The document can update before WebKit has painted the new layer into the X11 window.
  // DOM 更新时 WebKit 可能还未将新图层绘制到 X11 窗口。
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await pause(710);
  const overflow = visible(
    ".wb-top,.wb-head,.wb-launch,.wb-foot,.wb-card,.wb-row,.wb-sheet,.wb-modal-body,.developer-tools",
  )
    .filter((el) => el.clientWidth + 3 < el.scrollWidth)
    .map((el) => el.className + " " + el.clientWidth + "/" + el.scrollWidth);
  if (name !== "99-error")
    check(
      !document.body.textContent.includes("[Missing translation]"),
      "Missing translated UI at " + name,
    );
  await record({ name, overflow }, name);
}
async function guide(id) {
  await click(".wb-find");
  await click('[data-jump="' + id + '"]');
}
async function clean() {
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
  await click(".tw-back, .tw-miniback");
  await wait(".wb-top");
  await click(".wb-history");
  await wait(".wb-sheet[open]");
  check(!visible(".wb-nav, .wb-notifications, .wb-task-row").length, "Unexpected notifications");
  await click(".wb-sheet[open] .wb-modal-heading button");
}
async function navigation(options) {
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
      threads_codex: threadCodex,
      threads_controls: threadControls,
      threads_queue: threadQueue,
      threads_images: threadImages,
      threads_review: threadReview,
      threads_layout: threadLayout,
      threads_spaces: threadSpaces,
      threads,
      fresh,
      clean,
      navigation,
      routes,
      chat,
      imports,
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
    workspace.projects[1].worktrees.push({
      id: "qa-preview",
      name: "preview",
      branch: "preview",
      path: options.projects[1] + "-preview",
    });
    workspace.projects.push({
      ...workspace.projects[0],
      id: "qa-api",
      name: "order-api",
      directory: options.projects[0] + "/src",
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

const book = async (options) =>
  JSON.parse((await invoke("workbench_read", { directory: options.projects[0] })).data);
async function assistance(options) {
  await guide("api");
  await input(".api-target input", options.url);
  await press("发送", ".api-target");
  await wait(".api-response", (el) => el.textContent.includes("missing"));
  await press("AI 排障", ".api-response");
  const evidence = await wait(".wb-sheet textarea.wb-mono");
  check(
    evidence.value.includes("missing") && !evidence.value.includes("private-value"),
    "API context is incomplete or unmasked",
  );
  await shot("30-diagnosis");
  await press("确认发送");
  await wait(".wb-sheet textarea[rows='12']", (e) => e.value.includes("node --test"));
  await press("关闭");
  check((await wait(".api-target input")).value === options.url, "Wrong request reopened");
  check(visible(".api-response")[0]?.textContent.includes("missing"), "Request was auto-replayed");
  await press("发送", ".api-target");
  await wait(".api-response", (el) => el.textContent.includes("recovered-order"));
  await shot("34-retest");
}

async function openComparison(options) {
  await guide("git");
  await click(".git-history-launcher");
  await click(".git-dock-commits .git-commit");
  const opened = performance.now();
  await click('.git-dock-details .git-file[data-path="src/order.ts"]');
  // The 10,000-line patch limit includes five Git header lines on a complete replacement.
  // 整体替换时，10,000 行补丁上限包含五行 Git 文件头。
  const count = Math.min(options.lines * 2, 9995);
  const rendered = (el) =>
    el.querySelectorAll(".git-diff-text").length === count &&
    (options.varied || !!el.querySelector(".git-diff-text span"));
  const linked = await wait(".git-linked-diff", rendered, 25000);
  const sides = [...linked.querySelectorAll(".git-linked-pane")].map(
    (p) => p.querySelectorAll(".git-diff-text").length,
  );
  await record({ sides, lines: options.lines, varied: options.varied });
  check(
    sides[0] === options.lines && sides[1] === count - options.lines,
    "Unexpected patch contents",
  );
  if (count < options.lines * 2)
    await wait(".inspector-message", (el) => el.innerText.includes("10,000"));
  return { initialMs: performance.now() - opened, rendered };
}

async function wrappedReflow(view, panes, profile) {
  const left = panes[0];
  const frame = view.closest(".git-diff-frame");
  const size = () => [left.clientWidth, left.clientHeight];
  const initial = size();
  const top = () => {
    const box = left.getBoundingClientRect();
    return document.elementFromPoint(box.left + box.width / 2, box.top + 2)?.closest("tr")
      ?.rowIndex;
  };
  const font = view.style.fontSize;
  try {
    frame.style.maxWidth = Math.floor(frame.clientWidth * 0.75) + "px";
    frame.style.maxHeight = Math.floor(frame.clientHeight * 0.75) + "px";
    await pause(1400);
    const narrow = size();
    const offsets = panes.map((p) => p.scrollHeight - p.scrollTop - p.clientHeight);
    await record({ initial, narrow, offsets });
    check(
      narrow.every((n, i) => n > 0 && n < initial[i]) && offsets.every((n) => Math.abs(n) <= 2),
      "Wrapped diff lost the last line after resize",
    );
    frame.style.removeProperty("max-width");
    frame.style.removeProperty("max-height");
    await pause(1400);
    left.scrollTop = left.scrollHeight / 2;
    await pause(1000);
    function verifyFont(pixels) {
      for (const pane of panes) {
        const rect = pane.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        check(
          hit?.closest("tr") &&
            !hit.closest("[data-skipped]") &&
            getComputedStyle(hit.closest("tr")).fontSize === pixels + "px",
          "Visible text retained the wrong size",
        );
      }
    }
    for (const pixels of profile ? [18, 12, 24, 14] : [18]) {
      const before = top();
      const start = performance.now();
      const frames = [];
      const paints = [];
      let handle;
      let finished = false;
      const observe = () => {
        frames.push([
          Math.round(performance.now() - start),
          top(),
          ...panes.flatMap((p) => [p.scrollTop, p.scrollHeight]),
        ]);
        // A resize observer can restore the row after rAF but still before paint. Check again on the next turn.
        // 尺寸观察器可以在帧回调之后、绘制之前恢复当前行。下一次任务中再核对是否仍为空。
        if (frames.at(-1)[1] === undefined) {
          setTimeout(() => {
            if (!finished) paints.push([Math.round(performance.now() - start), top()]);
          }, 0);
        }
        handle = requestAnimationFrame(observe);
      };
      if (profile) observe();
      view.style.fontSize = pixels + "px";
      await pause(1300);
      finished = true;
      if (profile) cancelAnimationFrame(handle);
      const after = top();
      await record({
        before,
        after,
        pixels,
        skipped: view.querySelectorAll("[data-skipped]").length,
        positions: panes.map((pane) => {
          const rect = pane.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 2);
          return [pane.scrollTop, pane.scrollHeight, rect.height, hit?.tagName, hit?.className];
        }),
        frames: profile ? frames : undefined,
        paints: profile ? paints : undefined,
      });
      verifyFont(pixels);
      check(
        Number.isInteger(before) &&
          Math.abs(before - after) <= 1 &&
          paints.every(([, row]) => Number.isInteger(row)),
        "Wrapped diff moved after a font change",
      );
    }
    if (profile) {
      view.style.fontSize = "20px";
      await pause(1300);
      const start = top();
      left.scrollTop = left.scrollHeight * 0.2;
      await pause(1200);
      verifyFont(20);
      const revealed = top();
      check(Number.isInteger(revealed) && revealed < start - 40, "Cannot reveal a distant section");
      await record({ start, revealed, font: 20 });
    }
  } finally {
    frame.style.removeProperty("max-width");
    frame.style.removeProperty("max-height");
    view.style.fontSize = font;
    await pause(800);
  }
}

async function dragging(options) {
  const { initialMs, rendered } = await openComparison(options);
  const linkedAt = performance.now();
  if (options.layout === "wrap") await press("自动换行", ".git-diff-actions");
  if (options.layout === "unified" || options.layout === "split")
    await press("切换统一 Diff", ".git-diff-actions");
  if (options.layout === "split") await press("切换左右对比", ".git-diff-actions");
  const mode = {
    linked: ".git-linked-diff",
    wrap: ".git-linked-diff[data-wrap]",
    split: ".git-side-diff",
    unified: ".git-unified-diff",
  };
  const view = await wait(mode[options.layout], rendered, 25000);
  await record({
    layout: options.layout,
    initialMs: Math.round(initialMs),
    switchMs: Math.round(performance.now() - linkedAt),
  });
  await record({
    grid: getComputedStyle(document.querySelector(".app-shell")).gridTemplateRows,
    shell: document.querySelector(".app-shell").getBoundingClientRect(),
    dock: document.querySelector(".run-dock").getBoundingClientRect(),
  });
  await shot("40-diff");
  const spanCount = (el) => el.querySelectorAll(".git-diff-text span:not(.git-diff-inline)").length;
  const syntaxCount = spanCount(view);
  await record({
    syntaxCount,
    pending: view.querySelectorAll("[data-pending-syntax]").length,
    skipped: view.querySelectorAll("tbody[data-skipped]").length,
    sections: view.querySelectorAll("tbody[data-segment]").length,
    visibilityEvents: "oncontentvisibilityautostatechange" in view,
  });
  if (options.lines === 2000 || (options.lines === 4000 && !options.varied))
    check(syntaxCount > 0, "Missing syntax near first viewport");
  const token = view.querySelector(".git-diff-text span:not(.git-diff-inline)");
  await record({
    highlight: token?.className,
    colors: token
      ? [getComputedStyle(token).color, getComputedStyle(token.parentElement).color]
      : [],
  });
  check(view.isConnected, "Git diff was unmounted");
  for (const [selector, dx, dy] of [
    [".sidebar-resizer", 45, 0],
    [".inspector-resizer", -45, 0],
    [".run-dock-divider", 0, 42],
    [".git-dock-divider", 40, 0],
    [".git-diff-divider", -35, 0],
  ]) {
    if (selector === ".git-diff-divider" && options.layout === "unified") continue;
    const target = await wait(selector);
    const r = target.getBoundingClientRect();
    let x = Math.round(r.left + r.width / 2);
    let y = Math.round(
      selector === ".git-diff-divider"
        ? view.getBoundingClientRect().top + 55
        : r.top + Math.min(r.height / 2, 70),
    );
    for (const d of [0, -1, 1, -2, 2, -3, 3]) {
      if (
        document.elementFromPoint(x + (dx ? d : 0), y + (dy ? d : 0))?.closest(selector) === target
      ) {
        if (dx) x += d;
        else y += d;
        break;
      }
    }
    await record({
      selector,
      r,
      x,
      y,
      hit: document.elementFromPoint(x, y)?.className,
      offset: screen.height - innerHeight,
    });
    check(
      document.elementFromPoint(x, y)?.closest(selector) === target,
      "Hidden resize handle " + selector,
    );
    const timings = {};
    function profile(event) {
      const start = performance.now();
      const row = (timings[event.type] = {});
      window.addEventListener(
        event.type,
        () => {
          row.handlers = performance.now() - start;
          view.getBoundingClientRect();
          row.layout = performance.now() - start;
        },
        { once: true },
      );
      requestAnimationFrame(() => {
        row.first = performance.now() - start;
        requestAnimationFrame(() => (row.second = performance.now() - start));
      });
    }
    if (options.profile) {
      target.addEventListener("pointerdown", profile, { once: true });
      target.addEventListener("pointerup", profile, { once: true });
    }
    await invoke("qa_resize", { x, y: y + screen.height - innerHeight, dx, dy });
    await pause(360);
    if (options.profile) await record({ selector, timings });
    const after = target.getBoundingClientRect();
    const delta = dx ? after.left - r.left : after.top - r.top;
    await record({ selector, delta });
    check(Math.abs(delta - (dx || dy)) <= 5, "Panel missed its target " + selector);
  }
  if (view.matches(".git-linked-diff")) {
    const panes = [...view.querySelectorAll(".git-linked-pane")];
    const pane = panes[0];
    pane.scrollTop = pane.scrollHeight;
    await pause(800);
    if (syntaxCount > 0) {
      for (const area of panes)
        if (spanCount(area))
          await wait(
            () =>
              spanCount([...area.querySelectorAll(".git-diff-text")].at(-2).closest("tbody")) > 0,
          );
    }
    const bottom = panes.map((p) => p.scrollHeight - p.clientHeight - p.scrollTop);
    check(
      bottom.every((n) => Math.abs(n) <= 2),
      "Linked end offsets " + bottom.join(","),
    );
    if (options.layout === "wrap") await wrappedReflow(view, panes, options.profile);
    pane.scrollTop = 0;
    await pause(500);
    const source = pane.querySelectorAll(".git-diff-text");
    const range = document.createRange();
    const end = Math.min(1970, source.length - 1);
    range.setStartBefore(source[4]);
    range.setEndAfter(source[end]);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const count = selection.toString().match(/export const value\d+ =/g)?.length;
    selection.removeAllRanges();
    await record({ bottom, lines: options.lines, count, layout: options.layout });
    check(count === end - 3, "Selection omitted rows " + count);
    check(view.querySelector(".git-linked-bands path[d]"), "Missing connectors");
  } else {
    view.scrollTop = view.scrollHeight;
    await pause(600);
    const source = view.querySelectorAll(".git-diff-text");
    const last = source[source.length - 1];
    const bottom = view.scrollHeight - view.clientHeight - view.scrollTop;
    check(
      Math.abs(bottom) <= 2 &&
        last.textContent.includes(
          "value" +
            (options.layout === "unified" ? source.length - options.lines - 1 : options.lines - 1) +
            " ",
        ),
      "Missing final row",
    );
    if (options.lines === 8000) {
      const after =
        options.layout === "split"
          ? [...view.querySelectorAll('td[data-side="after"] .git-diff-text')].at(-1)
          : last;
      check(after?.textContent.includes("value1994 "), "Missing last in-budget new line");
      if (options.layout === "split") {
        const empty = view.querySelectorAll("td.diff-empty");
        check(
          empty.length === 6005 && [...empty].every((cell) => !cell.firstChild),
          "Unexpected filler rows",
        );
      }
      after.scrollIntoView({ block: "center" });
      await wait(() => spanCount(after.closest("tbody")) > 0);
      view.scrollTop = view.scrollHeight;
      await pause(480);
    } else if (syntaxCount > 0) await wait(() => spanCount(last.closest("tbody")) > 0);
    const position = last.getBoundingClientRect().bottom;
    check(
      Math.abs(position - view.getBoundingClientRect().bottom) < 34,
      "Hidden final row " + position,
    );
    if (options.layout === "split") {
      const header = view.querySelector("th").getBoundingClientRect();
      const cell = last.closest("td").getBoundingClientRect();
      const handle = view.querySelector(".git-diff-divider").getBoundingClientRect();
      await record({ header, cell, handle });
      if (view.hasAttribute("data-large")) {
        check(
          Math.abs(handle.top - view.getBoundingClientRect().top) < 3 &&
            Math.abs(handle.height - view.clientHeight) <= 2 &&
            Math.abs(handle.x + handle.width / 2 - header.right) < 2,
          "Divider must follow the visible column boundary",
        );
        check(
          document
            .elementFromPoint(handle.x + handle.width / 2, handle.bottom - 12)
            ?.closest(".git-diff-divider"),
          "Cannot grab divider on last page",
        );
      }
      check(
        Math.abs(header.right - (options.lines === 8000 ? cell.right : cell.left)) <= 2,
        "Code columns lost alignment",
      );
      check(
        Math.abs(header.top - view.getBoundingClientRect().top) < 3,
        "Column header scrolled away",
      );
    }
    view.scrollTop = 0;
    await pause(500);
    const range = document.createRange();
    range.setStartBefore(source[4]);
    range.setEndAfter(source[source.length - 2]);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const count = selection.toString().match(/export const value\d+ =/g)?.length;
    selection.removeAllRanges();
    await record({ bottom, lines: options.lines, count, layout: options.layout });
    check(count === source.length - 5, "Selection omitted rows " + count + " " + source.length);
  }
}
async function hosting(options) {
  await guide("hosting");
  await wait(".github-items button", (el) => el.textContent.includes("Test order service"));
  await press("工作流", ".github-panel");
  await click(".hosting-runs .git-commit");
  await wait(".hosting-runs", (el) => el.textContent.includes("Test Desktop"));
  await shot("50-github");
  await input(".hosting-head select", "gitlab");
  await press("合并请求", ".github-panel");
  await click(".github-items button");
  await wait(".github-detail", (el) => el.textContent.includes("Ready for review."));
  await press("查看 Diff", ".github-panel");
  await wait(".github-diff", (el) => el.textContent.includes("+const rev=2"));
  await shot("51-gitlab");
  await press("工作流", ".github-panel");
  await click(".hosting-runs .git-commit");
  await wait(".hosting-runs", (el) => el.textContent.includes("Verify orders"));
  await shot("52-pipeline");
  await press("关联仓库", ".github-panel");
  await input(".hosting-link input", "team/sub/order");
  await press("保存", ".hosting-link");
  await guide("api");
  await input(".api-target input", options.url + "?token=exclude-this&test=ok");
  await press("发送", ".api-target");
  await wait(".api-response", (el) => el.innerText.includes("missing"));
  await press("导出请求", ".api-actions");
  const preview = await wait(".api-export textarea");
  check(
    preview.value.includes("curl") && !preview.value.includes("exclude-this"),
    "Secret in cURL",
  );
  await press("当前请求 .http", ".api-export");
  check(
    preview.value.includes("GET ") && !preview.value.includes("exclude-this"),
    "Secret in .http",
  );
  await shot("53-export");
  await press("响应原文", ".api-export");
  check(preview.value.includes("order missing"), "Missing original response");
  await guide("hosting");
  await wait(".hosting-head select", (el) => el.value === "gitlab");
}

function checkChangeTools(root) {
  const bar = root.querySelector(".inspector-header[data-changes]");
  const buttons = [...bar.querySelectorAll("button")];
  const box = buttons[0].getBoundingClientRect();
  check(
    buttons.length === 5 &&
      buttons.every((button) => {
        const rect = button.getBoundingClientRect();
        return (
          button.title &&
          button.getAttribute("aria-label") &&
          button.querySelector("svg") &&
          Math.abs(rect.y - box.y) < 1 &&
          rect.width === box.width &&
          rect.height === box.height
        );
      }),
    "Changes controls missing or misaligned",
  );
  check(
    !root.querySelector(".wb-git-actions,.git-commit-branch, .inspector-header strong[title]"),
    "Unexpected AI actions or branch",
  );
}
async function largeChanges() {
  await guide("git");
  const pages = ".git-change-pages";
  const page = (index) =>
    wait(
      pages,
      (el) => el.getAttribute("aria-busy") === "false" && el.innerText.includes(index + " / 2"),
    );
  const count = () => document.querySelectorAll(".git-commit-checkbox:checked").length;
  const checkWidths = () => {
    for (const selector of [
      pages,
      ".git-panel .inspector-header",
      ".git-batch-actions",
      ".git-commit-toggle",
    ]) {
      const node = document.querySelector(selector);
      check(node.scrollWidth <= node.clientWidth + 1, "Overflow in " + selector);
    }
    check(document.querySelector(pages).clientHeight <= 60, "Excessive pager wrapping");
  };
  const first = await page(1);
  checkChangeTools(document.querySelector(".git-panel"));
  check(first.innerText.includes("2,004"), "Incomplete status");
  checkWidths();
  check(first.querySelector("button").disabled, "Unexpected previous page");
  await shot("160-large-changes");
  const list = document.querySelector(".git-panel .git-list-area");
  check(list.querySelectorAll(".git-file").length < 500, "Mounted the entire page");
  await click(".git-changes-select-all");
  await wait(".git-commit-count", (element) => element.innerText.includes("2000"));
  for (const position of [0.5, 1]) {
    list.scrollTop = list.scrollHeight * position;
    await wait(() => {
      const bounds = list.getBoundingClientRect();
      return [...list.querySelectorAll(".git-checkable-row")].find((row) => {
        const rect = row.getBoundingClientRect();
        return (
          rect.top >= bounds.top &&
          rect.bottom <= bounds.bottom &&
          row.querySelector("input").checked
        );
      });
    });
  }
  list.scrollTop = 0;
  await click(".git-changes-select-all");
  await click(".git-commit-checkbox");
  check(count() === 1, "First page not selected");
  await click(pages + " button:last-child");
  const last = await page(2);
  check(last.querySelector("button:last-child").disabled, "Unexpected next page");
  check(count() === 0, "Selection leaked from the first page");
  await click(".git-changes-select-all");
  check(count() === 4, "Selection not limited to current page");
  await click(".git-changes-refresh");
  await pause(900);
  await page(2);
  check(count() === 4, "Refresh lost page selection");
  await click('.git-file[data-path="订单.sql"]');
  await wait(".git-side-diff", (el) => el.innerText.includes("orders"));
  checkWidths();
  await shot("161-last-page");
  const start = performance.now();
  await click(pages + " button:first-of-type");
  await page(1);
  await record({ pageReturnMs: Math.round(performance.now() - start) });
  check(!count() && !visible(".git-side-diff").length, "Stale state after paging");
}

async function extensions() {
  await guide("git");
  const control = ".git-panel .git-extension-view";
  await wait(control, (e) => e.getAttribute("aria-pressed") === "true");
  const find = (path) => '.git-panel .git-file[data-path="' + path + '"]';
  await wait(find("src/OrderCard.tsx"));
  const ignored = find("target/classes/App.class");
  check(!visible(ignored).length, "Tracked output visible in development");
  await click(".git-panel .git-ignored-toggle");
  await wait(ignored);
  await click(".git-panel .git-ignored-toggle");
  await wait(() => !visible(ignored).length);
  const group = (path) => document.querySelector(find(path)).closest("details");
  const suffix = group("src/order.ts");
  check(suffix === group("src/lookup.ts"), "Typescript group split");
  check(suffix.querySelector(".git-change-count").innerText === "2", "Wrong suffix count");
  await click(suffix.querySelector("summary"));
  check(!suffix.open, "Cannot collapse group");
  await click(suffix.querySelector("summary"));
  check(
    group("Dockerfile").querySelector(".git-directory-name").innerText === tx("无扩展名"),
    "Missing extensionless group",
  );
  for (const [path, language] of [
    ["src/lookup.sql", /SQL/i],
    ["src/orders.css", /CSS/i],
    ["src/OrderCard.tsx", /TSX|TypeScript/i],
  ]) {
    await click(find(path));
    await wait(".git-diff-type", (e) => language.test(e.innerText));
    await wait(".git-side-diff .git-diff-text span:not(.git-diff-inline)");
    await record({ path, language: visible(".git-diff-type")[0].innerText });
  }
  await shot("155-extension-diff");
  await click(control);
  await wait(control, (e) => e.getAttribute("aria-pressed") === "false");
  check(
    document.querySelector(find("src/OrderCard.tsx")).classList.contains("selected"),
    "Lost file after ungroup",
  );
  check(!visible(".git-extension-groups").length, "Extension groups stayed open");
  await press("切换统一 Diff", ".git-diff-actions");
  await wait(".git-unified-diff");
  await click(control);
  await wait(".git-extension-groups");
  await wait(".git-unified-diff");
  await shot("156-extension-unified");
}

async function terminalLinks(options) {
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

async function skills(options) {
  const inventory = () => invoke("agent_config_list");
  const root =
    options.projects[0].slice(0, options.projects[0].lastIndexOf("/")) + "/home/.agents/";
  const listing = await inventory();
  check(
    listing.locations.find((item) => item.area === "codexSkill")?.path === root + "skills" &&
      listing.locations.find((item) => item.area === "codexDisabledSkill")?.path ===
        root + ".ubench-disabled-skills",
    "Refuse to modify a non-fixture skill directory",
  );
  await guide("config");
  const dialog = ".agent-config-dialog[open]",
    header = ".agent-config-detail header";
  const name = "qa-project-check";
  await press("新建", ".agent-config-toolbar");
  await input(dialog + " select", "codexSkill");
  await input(dialog + " form input", name);
  await input(visible(dialog + " form input")[1], "Review local checks");
  await press("新建", dialog + " footer");
  await wait(header + " h2", (e) => e.innerText === name);
  const editor = async () => EditorView.findFromDOM(await wait(".agent-config-editor .cm-content"));
  const view = await editor();
  const addition = "\n## Verified in a new session\n";
  view.dispatch({ changes: { from: view.state.doc.length, insert: addition } });
  await wait(header + " button", (e) => e.innerText === tx("停用技能") && e.disabled);
  await press("保存", ".agent-config-detail footer");
  await wait(header + " button", (e) => e.innerText === tx("停用技能") && !e.disabled);
  await shot("142-skill-edit");
  await press("停用技能", header);
  await press("取消", dialog + " footer");
  await press("停用技能", header);
  await shot("143-skill-toggle");
  await press("停用技能", dialog + " footer");
  await wait(header + " small", (e) => e.innerText.includes(tx("已停用技能")));
  const verify = async (area) => {
    const matches = (await inventory()).resources.filter((r) => r.key.name === name);
    check(matches.length === 1 && matches[0].key.area === area, "Skill in wrong location");
    check((await editor()).state.doc.toString().includes(addition), "Lost skill data");
  };
  await verify("codexDisabledSkill");
  await shot("144-disabled");
  await press("启用技能", header);
  await press("启用技能", dialog + " footer");
  await wait(header + " button", (e) => e.innerText === tx("停用技能"));
  await verify("codexSkill");
  await shot("145-enabled");
}

async function runner() {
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

async function services(options) {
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

function key(target, code, options = {}) {
  const e = new KeyboardEvent("keydown", {
    code,
    key: code.startsWith("Key") ? code.slice(3).toLowerCase() : code,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}
async function chat(options) {
  const root = ".wb-chat",
    compose = ".wb-chat-compose",
    field = compose + " textarea",
    selection = root + " select";
  check(key(document.body, "KeyK", { ctrlKey: true }), "Missing project search shortcut");
  await input(".wb-sheet input[data-autofocus]", "server.js");
  await click(await wait(".wb-selection button", (el) => el.innerText.includes("server.js")));
  const area = await wait(".file-editor .cm-content");
  const view = EditorView.findFromDOM(area);
  const inserted = "const QA_PRIVATE_FILE = 'sample';";
  const start = view.state.doc.length;
  view.dispatch({
    changes: { from: start, insert: inserted },
    selection: { anchor: start, head: start + inserted.length },
  });
  await click("#workspace-chat");
  await input(selection, "codex");
  await input(field, "QA_CHAT_1 · check order 101\ntoken=chat-secret");
  await press("添加上下文", compose);
  await press("项目文件");
  check((await wait(".wb-sheet textarea")).value.includes(inserted), "Missing editor selection");
  await press("附加");
  await press("预览", compose);
  const prompt = await wait(".wb-sheet .wb-output");
  check(
    !prompt.innerText.includes("chat-secret") && !prompt.innerText.includes("const port"),
    "Incorrect attachment or leaked secret",
  );
  await shot("133-chat-prompt");
  await press("发送");
  const answer = await wait(".wb-chat-answer", (e) => e.innerText.includes("QA_ANSWER_1"));
  check(answer.querySelector("strong") && answer.querySelector("code"), "Markdown missing");
  check(
    !answer.querySelector("img,a[href]") && !answer.innerText.includes("reply-secret"),
    "Unsafe chat reply",
  );
  await input(field, "QA_CHAT_2 · follow up");
  await input(selection, "claude");
  check(
    !(await wait(field)).value && !visible(".wb-chat-answer").length,
    "Conversation crossed Agents",
  );
  await input(field, "Separate draft");
  await input(selection, "codex");
  check((await wait(field)).value.includes("QA_CHAT_2"), "Lost draft");
  await press("预览", compose);
  const follow = await wait(".wb-sheet .wb-output");
  check(
    follow.innerText.includes("QA_ANSWER_1") && !follow.innerText.includes("QA_PRIVATE_FILE"),
    "Unexpected follow-up context",
  );
  await press("取消");
  await shot("134-chat");
  check(key(await wait(field), "Enter"), "Enter did not send");
  await wait(".wb-chat-answer", (e) => e.innerText.includes("QA_ANSWER_2"));
  check(!(await book(options))?.advice?.length, "Chat persisted without confirmation");
  await input(field, "QA_CANCEL");
  await click(".wb-chat-compose input[type=checkbox]");
  await press("发送", compose);
  await wait(".wb-chat-progress");
  await press("停止", compose);
  await wait(".wb-chat-log [role=alert]");
  check((await wait(field)).value === "QA_CANCEL", "Lost cancelled draft");
  await press("新建对话", root + " header");
  await press("清空并新建");
  check(!(await wait(field)).value && !visible(".wb-chat-answer").length, "Chat reset failed");
  await input(selection, "claude");
  check((await wait(field)).value === "Separate draft", "Reset crossed agents");
  await click('.workspace-tabs [id^="workspace-file-"]');
  await wait(".file-editor .cm-content");
  check(
    area.isConnected &&
      view.state.selection.main.from === start &&
      view.state.selection.main.to === start + inserted.length,
    "Lost selected editor range",
  );
  await guide("terminal");
  await guide("sessions");
  check((await wait(field)).value === "Separate draft", "Switching tabs lost draft");
  await click('.workspace-tabs [id^="workspace-file-"]');
  const reopened = await wait(".file-editor .cm-content");
  check(
    EditorView.findFromDOM(reopened)?.state.doc.toString().includes(inserted),
    "Editor draft lost after chat",
  );
}

async function imports(options) {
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

async function editor() {
  check(key(document.body, "KeyK", { ctrlKey: true }), "Missing Ctrl+K");
  await input(".wb-sheet input[data-autofocus]", "server.js");
  await click(await wait(".wb-selection button", (el) => el.innerText.includes("server.js")));
  const area = await wait(".file-editor .cm-content");
  const view = EditorView.findFromDOM(area);
  check(view && !view.state.readOnly, "File editor is not editable");
  const insert = "const unsaved = 'new value';";
  const length = view.state.doc.length;
  view.focus();
  view.dispatch({
    changes: { from: length, insert },
    selection: { anchor: length, head: length + insert.length },
  });
  await pause(180);
  check(key(area, "KeyA", { altKey: true }), "Alt+A not handled");
  await wait(".tw-box textarea");
  check(key(document.body, "KeyA", { altKey: true }), "Could not return to editor");
  await wait(".file-editor .cm-content");
  await wait(".file-editor .cm-content");
  check(area.isConnected && view.state.doc.toString().includes(insert), "Lost file edits");
  check(
    view.state.selection.main.from === length &&
      view.state.selection.main.to === length + insert.length,
    "Lost text selection",
  );
  check(document.activeElement === area, "Lost editor focus");
  await record({
    displaySaveState: visible(".editor-save-state")[0]?.innerText,
    tabs: visible(".workspace-tab").map((t) => t.innerText),
  });
  await shot("70-file");
  await press("解释代码", ".editor-header");
  const source = await wait(".wb-sheet textarea.wb-mono");
  check(
    source.value.includes(insert) && !source.value.includes("const port"),
    "Only selected text should be attached",
  );
  await input(".wb-sheet .wb-agent-select select", "codex");
  await press("确认发送");
  await wait(".wb-sheet textarea[rows='12']", (el) => el.value.includes("order.ts"));
  await press("关闭");
  await press("文件操作", ".editor-header");
  await click(await wait(".wb-sheet button", (e) => e.innerText === "VS Code"));
  await wait(() => !visible(".wb-sheet").length);
  await press("文件操作", ".editor-header");
  await input('.wb-sheet input[name="copy"]', "server.js");
  await press("创建并打开副本");
  await wait(".wb-sheet [role=alert]");
  await shot("73-collision");
  await input('.wb-sheet input[name="copy"]', "copy-server.js");
  await press("创建并打开副本");
  await wait(".editor-header strong", (e) => e.textContent === "copy-server.js");
  await wait(".file-tree .file-row[data-path='copy-server.js']");
  await wait(".file-editor .cm-content", (el) => el.innerText.includes(insert));
  await click(
    await wait(
      '.workspace-tabs button[id^="workspace-file-"]',
      (el) => el.innerText.includes("server.js") && !el.innerText.includes("copy-"),
    ),
  );
  await wait(".editor-save-state", (e) => e.innerText === tx("已保存"));
  check(
    visible(".file-editor .cm-content")[0].innerText.includes(insert),
    "Copy erased source draft",
  );
  await shot("74-duplicate");
  await guide("terminal");
  await wait(".terminal");
  const first = savedWorkspace().selectedSession;
  check(
    first && !savedWorkspace().projects[0].sessions.find((s) => s.id === first).agent,
    "Expected a local terminal",
  );
  await guide("sessions");
  await press("新建交互会话", ".wb-chat header");
  await wait(() =>
    savedWorkspace().projects[0].sessions.find(
      (s) => s.id === savedWorkspace().selectedSession && s.agent,
    ),
  );
  await guide("terminal");
  check(savedWorkspace().selectedSession === first, "Created another shell instead of reusing it");
  const tabs = () => visible('.workspace-tabs [id^="workspace-session-"]');
  check(tabs().length === 2, "Expected terminal and assistant tabs");
  await click(tabs().find((tab) => tab.id !== "workspace-session-" + first));
  await wait(() => savedWorkspace().selectedSession !== first);
  await click(tabs().find((tab) => tab.id === "workspace-session-" + first));
  await wait(() => savedWorkspace().selectedSession === first);
  await shot("72-terminal");
  await click(".workspace-tabs .workspace-plus");
  await wait(() => savedWorkspace().projects[0].sessions.length === 3 && tabs().length === 3);
}

async function conflicts() {
  const dialog = ".git-conflict-dialog[open]";
  await guide("conflicts");
  await wait(".merge-workspace");
  await press("共同祖先", ".merge-toolbar");
  await wait(".merge-ancestor");
  await shot("80-merge");
  await press("采用当前", ".merge-panes");
  await wait(
    ".merge-result .cm-content",
    (e) => e.innerText.includes("8081") && !e.innerText.includes("8080"),
  );
  await press("撤销", ".merge-navigation");
  await press("采用传入", ".merge-panes");
  await wait(
    ".merge-result .cm-content",
    (e) => e.innerText.includes("8080") && !e.innerText.includes("8081"),
  );
  await press("撤销", ".merge-navigation");
  await press("AI 建议", ".merge-navigation");
  const prompt = await wait(".wb-sheet textarea.wb-mono");
  check(prompt.value.includes("8081") && prompt.value.includes("8080"), "Wrong conflict context");
  await input(".wb-sheet .wb-agent-select select", "codex");
  await press("确认发送");
  await wait(".wb-sheet textarea[rows='12']", (e) => e.value.includes("9080"));
  await shot("81-merge-advice");
  await press("替换当前冲突块");
  await wait(
    ".merge-result .cm-content",
    (e) => e.innerText.includes("9080") && !e.innerText.includes("<<<"),
  );
  await press("保存并标记已解决", dialog + " footer");
  await wait(".merge-overview");
  await shot("82-merge-staged");
  await press("继续合并", dialog + " footer");
  await press("确认", ".merge-confirm");
  await wait(() => !visible(dialog).length);
}
async function database(options) {
  await guide("database");
  const connection = '.sidebar-row button[title*="orders_prod"]';
  key(await wait(connection), "ContextMenu");
  await press("编辑数据库连接", ".context-menu");
  const port = "dialog[open] input[name=port]";
  await input(port, "0");
  await press("测试连接", "dialog[open]");
  await wait(".db-feedback[role=alert]", (e) => e.innerText.includes("65535"));
  check((await wait(port)).getAttribute("aria-invalid") === "true", "Bad port not marked");
  await shot("105-port");
  await input(port, String(options.dbPort));
  await press("测试连接", "dialog[open]");
  await wait(".db-feedback[role=status]", () => true, 16000);
  await shot("106-connected");
  await press("取消", "dialog[open]");
  await click(connection);
  await press("连接", ".database-connection-bar");
  await wait('.db-live[data-connected="true"]', () => true, 16000);
  await wait(".db-protection-state", (el) => el.innerText.includes("只读"));
  const query = async (text) => {
    const el = await wait(".database-sql-editor .cm-content");
    const view = EditorView.findFromDOM(el);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: 0 },
    });
    await pause(220);
    await click(".database-run");
  };
  const prompt = ".db-protection-dialog";
  await query("SELECT id,code,'user-local' AS email FROM orders");
  await wait(
    ".database-results",
    (e) =>
      e.textContent.includes("old") &&
      e.textContent.includes("•••") &&
      !e.textContent.includes("user-local"),
  );
  await shot("100-masked");
  await press("显示敏感字段", ".db-protection");
  await input(prompt + " input", "orders_prod");
  await press("显示 60 秒", prompt);
  await wait(".database-results", (e) => e.textContent.includes("user-local"));
  await wait(
    ".database-results",
    (e) => !e.textContent.includes("user-local") && e.textContent.includes("•••"),
  );
  const toolbar = await wait(".database-query-actions");
  check(!toolbar.querySelector(".wb-assist"), "Unexpected SQL assistant button");
  await press("新建查询", ".database-view-tabs");
  await wait(() => visible(".database-query-tab").length === 2);
  await query("SELECT 1 AS answer");
  await wait(
    ".database-results",
    (e) => e.textContent.includes("answer") && e.textContent.includes("1"),
  );
  await shot("101-sql");
  await query("UPDATE orders SET code = 'new' WHERE id = 1");
  await press("申请临时写入", ".database-workspace .redis-error");
  await input(prompt + " input", "orders_prod");
  check(visible(prompt + " button.primary")[0].disabled, "Empty purpose allowed");
  await input(prompt + " input[name='purpose']", "QA rollback");
  await shot("102-purpose");
  await press("授权 10 分钟", prompt);
  await wait(".db-protection-state", (e) => e.innerText.includes("允许写入"));
  await query("UPDATE orders SET code = 'new'");
  await wait(".database-workspace .redis-error", (e) => e.innerText.includes("WHERE"));
  await shot("103-protected");
  await press("恢复只读", ".db-protection");
  await wait(".db-protection-state", (el) => el.innerText.includes("只读"));
  await press("操作记录", ".db-protection");
  await wait(".db-audit", (e) => e.textContent.includes("恢复只读"));
  check(
    !visible(".db-audit")[0].textContent.includes("QA rollback"),
    "Purpose is in the audit log",
  );
  await shot("104-audit");
  await press("关闭", prompt);
  await query("SELECT pg_sleep(9)");
  await press("活动查询", ".database-query-actions");
  const activity = await wait(".db-query-activity", (e) => e.textContent.includes("SELECT"));
  const el = activity.querySelector("time"),
    value = el.innerText;
  await wait(() => el.innerText !== value);
  await shot("108-active");
  await press("取消查询", ".db-query-activity");
  await wait('.db-live[data-connected="false"]');
  await wait(".database-workspace .redis-error", (e) => e.innerText.includes("取消"));
  await shot("109-cancel");
  for (const tab of visible(".database-query-tab button[role='tab']")) {
    await wait(() => tab.isConnected && !tab.disabled);
    await click(tab);
    await wait(() => tab.getAttribute("aria-selected") === "true");
    await press("放弃 SQL 修改", ".database-query-actions");
    await press("确认", ".database-confirm-dialog[open]");
    await wait(() => !tab.disabled && !tab.innerText.includes("•"));
  }
  await wait(() => visible(".database-query-tab").every((e) => !e.innerText.includes("•")));
}

async function rightClickRow(row) {
  row.scrollIntoView({ block: "nearest" });
  await pause();
  const rect = row.getBoundingClientRect();
  const x = Math.round(
    rect.left + (row.matches(".git-commit") ? rect.width / 2 : Math.min(rect.width / 2, 65)),
  );
  const y = Math.round(rect.top + rect.height / 2);
  check(row.contains(document.elementFromPoint(x, y)), "Git row is covered");
  await invoke("qa_right_click", { x, y: y + screen.height - innerHeight });
}
async function checkHistoryMenus(name, readOnly = false) {
  const branch = await wait('.git-history-dock .git-tree-row[aria-current="true"]');
  await rightClickRow(branch);
  const actions = await wait(".git-reference-menu");
  check(actions.innerText.includes(tx("复制名称")), "Cannot copy the branch name");
  check(actions.innerText.includes(tx("新建分支")) === !readOnly, "Unexpected branch write access");
  if (readOnly) {
    await shot("during-merge-branch");
    await press("预览历史", ".git-reference-menu");
    await wait(() => !visible(".git-reference-menu").length);
  }
  const commit = await wait(".git-history-dock .git-commit");
  await rightClickRow(commit);
  const menu = await wait(".context-menu", (e) => e.innerText.includes(tx("查看提交差异")));
  check(!visible(".git-reference-menu").length, "Two Git menus are open");
  check(commit.getAttribute("aria-pressed") === "true", "Menu did not select the commit");
  check(menu.contains(document.activeElement), "Missing commit menu focus");
  await shot(name);
  if (readOnly) {
    check(menu.querySelectorAll("button").length === 1, "Unexpected commit write access");
    await press("查看提交差异", ".context-menu");
    await wait(".git-main-diff .git-diff-path", (el) => el.innerText.includes("changes.md"));
    return;
  }
  key(document.activeElement, "Escape");
  await wait(() => !visible(".context-menu").length && document.activeElement === commit);
}
async function historyGraph() {
  await click(".git-history-launcher");
  const list = await wait(".git-dock-commits");
  const rows = () => [...list.querySelectorAll(".git-commit")];
  const active = (label) =>
    wait('.git-commit[aria-pressed="true"]', (r) => r.innerText.includes(label));
  const settings = ".git-history-toolbar .git-graph-settings";
  const arrow = (row) => row.closest(".git-graph-row").querySelector(".git-graph-arrow");
  const option = async (name) => {
    await click(settings);
    await press(name, ".git-graph-options");
  };
  await wait(".git-graph-arrow");
  check(rows().length < 60, "Unexpected number of rendered commits");
  const first = rows()[0];
  check(first.innerText.includes("Merge orders 140"), "Unexpected graph head");
  check(first.querySelector(".commit-graph").clientWidth <= 64, "Graph is too wide");
  check(first.querySelector(".git-dock-commit-subject").clientWidth > 80, "Missing subject");
  arrow(first).dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  await wait(".git-graph-tooltip", (el) => el.innerText.includes("Order lookup 140"));
  await shot("171-compact");
  await click(arrow(first));
  const parent = await active("Order lookup 140");
  check(document.activeElement === parent, "Parent did not receive focus");
  check(list.scrollTop > 2000, "Cross-page jump did not scroll");
  check(
    arrow(parent).getAttribute("aria-label").includes("Merge orders 140"),
    "Missing child preview",
  );
  await shot("172-parent");
  await click(arrow(parent));
  await active("Merge orders 140");
  await click(settings);
  await shot("173-options");
  await press("显示长连线", ".git-graph-options");
  check(!list.querySelector(".git-graph-arrow"), "Unexpanded connection");
  check(rows()[0].querySelector(".commit-graph").clientWidth <= 104, "Global width leaked");
  await option("显示长连线");
  await option("线性化合并");
  check(!list.querySelector(".git-graph-arrow"), "Merge was not linearized");
  check(rows()[1].innerText.includes("Merge orders 139"), "Linearized commit missing");
  await option("仅第一父提交");
  await wait(() => rows()[1]?.innerText.includes("Order lookup 140"));
  await shot("174-first");
  await option("拓扑顺序");
  await wait(".git-graph-arrow");
  await checkHistoryMenus("175-context");
}

async function branchMenu() {
  await click(".git-history-launcher");
  await checkHistoryMenus("170-commit");
  const inspect = async (ref, present, absent, shotName, keyboard = false) => {
    const row = await wait('.git-history-dock .git-tree-row[data-node="' + ref + '"]');
    if (keyboard) key(row, "F10", { shiftKey: true });
    else await rightClickRow(row);
    const menu = await wait(".git-reference-menu");
    const entries = [...menu.children];
    check(
      entries.every((e) => e.matches('button[role="menuitem"]:enabled')),
      "Unexpected title or disabled entry",
    );
    const labels = entries.map((e) => e.innerText.trim());
    for (const item of present) check(labels.includes(tx(item)), "Missing " + item);
    for (const item of absent) check(!labels.includes(tx(item)), "Unavailable " + item);
    check(document.activeElement === entries[0], "First action must receive focus");
    await shot(shotName);
    key(document.activeElement, "Escape");
    await wait(() => !visible(".git-reference-menu").length && document.activeElement === row);
  };
  await inspect(
    "refs/heads/feature/teacher-performance-evaluation-20261222",
    ["新建分支", "与工作目录比较", "更新分支", "重命名分支", "复制名称"],
    ["切换到此分支", "与当前分支对比", "合入到当前分支…", "删除分支…"],
    "171-current",
  );
  await inspect(
    "refs/heads/review",
    ["切换到此分支", "与当前分支对比", "合入到当前分支…", "删除分支…", "设置上游"],
    ["强制推送…", "更新分支", "切换后更新…", "取消上游"],
    "172-local",
    true,
  );
  await inspect(
    "refs/remotes/origin/incoming",
    ["切换并跟踪", "更新分支", "与当前分支对比", "复制名称"],
    ["删除分支…", "重命名分支", "推送分支"],
    "173-remote",
  );
  await inspect(
    "refs/remotes/origin/release",
    ["更新分支", "与当前分支对比", "复制名称"],
    ["切换并跟踪"],
    "174-remote-name-conflict",
  );
}

async function cherry() {
  await guide("branches");
  await click('.git-tree-row[data-node="refs/heads/incoming"]');
  const commit = await wait(".git-commit", (e) => e.innerText.includes("Alternate port"));
  commit.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 720,
      clientY: 560,
    }),
  );
  await press("拣选到当前分支…", ".context-menu");
  await wait(".git-pick-paths", (el) => el.innerText.includes("server.js"));
  await shot("110-pick");
  await press("确认拣选", ".git-rewrite-dialog");
  await wait(".merge-workspace");
  await press("采用传入", ".merge-panes");
  await press("保存并标记已解决", ".git-conflict-dialog footer");
  await wait(".merge-overview");
  await press("继续拣选", ".git-conflict-dialog footer");
  await shot("111-continue");
  await press("确认", ".merge-confirm");
  await wait(() => !visible(".git-conflict-dialog[open]").length);
}

async function picker(options) {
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

async function projects(options) {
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

async function redis(options) {
  await guide("redis");
  await click('.sidebar-row button[title*="qa-cache"]');
  await press("连接", ".redis-toolbar");
  await click('.redis-key[title="order:qa-sensitive"]');
  const ttl = () => wait(".redis-workspace button", (e) => e.innerText.includes("TTL ·"));
  check((await ttl()).disabled, "TTL not protected by read-only connection");
  await shot("110-redis");
  check(!document.querySelector(".redis-toolbar .wb-assist"), "Unexpected Redis AI action");
  await click('.redis-toolbar input[type="checkbox"]');
  await click(await ttl());
  await input('dialog[open] input[aria-label="' + tx("TTL（秒）") + '"]', "300");
  await press("确认", "dialog[open]");
  await wait(() => !visible("dialog[open]").length);
  await shot("112-ttl");
  await press("断开", ".redis-toolbar");
  check(
    !/qa-cache-value|qa-sensitive/.test(JSON.stringify(await book(options))),
    "Redis data persisted",
  );
}

async function notes(options) {
  await guide("notes");
  await press("新建 Markdown", ".notes-empty");
  const area = await wait(".notes-edit-area .cm-content");
  const view = EditorView.findFromDOM(area);
  check(view && !view.state.readOnly, "Notes editor not available");
  const draft = "# API guidelines\nKeep /v1/orders stable\npassword=local-only";
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: draft } });
  await pause(400);
  await shot("115-note");
  check(view.state.doc.toString() === draft, "Unexpected note change");
}

async function fresh() {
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
async function empty() {
  check(!visible(".local-session").length, "A saved empty workspace must stay empty");
  await shot("120-no-project");
  await click("button.wb-switch");
  await wait(".wb-ai .wb-empty");
  await shot("121-start");
  await press("返回开发工作台", ".tw-empty");
  await guide("terminal");
  await wait(".local-session .terminal-status.running");
  await press("AI 排障", ".local-session");
  await wait(".wb-sheet textarea.wb-mono");
  await shot("122-standalone");
  await press("关闭");
  document.querySelector(".session-close").click();
  await wait(() => !visible(".local-session").length);
}

async function ssh(options) {
  await guide("ssh");
  await click(".ssh-connection button.row-label");
  await wait(".ssh-context");
  await press("端口转发", ".ssh-context");
  const form = ".ssh-forward-form";
  const probe = (port) =>
    invoke("service_probe", { port, path: "/qa-tunnel", available: false, budgetMs: 1000 });
  for (const reverse of [false, true]) {
    const port = reverse ? options.ssh.remote : options.ssh.local;
    await input(form + " select", reverse ? "remote" : "local");
    const fields = visible(form + " input");
    await input(fields[0], String(reverse ? options.target : port));
    await input(fields[2], String(reverse ? port : options.target));
    await press("添加转发", form);
    const row = ".ssh-forward:" + (reverse ? "last-child" : "first-child");
    await press("启动转发", row);
    if (reverse) {
      await press("取消", row);
      check(!(await probe(port)).ready, "Remote forward started without confirmation");
      await press("启动转发", row);
      await press("确认远端转发", row);
    }
    await wait(row + " [role=status]", (s) =>
      s.innerText.includes(tx(reverse ? "远端转发已确认" : "本地端口正在监听")),
    );
    const response = await probe(port);
    check(response.ready && response.status === 204, "No HTTP response through SSH");
    await record({ reverse, status: response.status });
    await shot(reverse ? "82-remote" : "81-local");
    await press("停止转发", row);
    await wait(async () => !(await probe(port)).ready);
  }
  await press("远程文件", ".ssh-context");
  await press("连接文件", ".remote-file-status");
  await click('.file-tree .file-row[data-path="qa-document.txt"]');
  const area = await wait(".file-editor .cm-content");
  const view = EditorView.findFromDOM(area);
  check(view.state.doc.toString().includes("qa workspace over SFTP"), "Unexpected remote data");
  view.dispatch({ changes: { from: 0, insert: "verified " } });
  await press("保存", ".editor-header");
  await wait(".editor-save-state", (e) => e.innerText === tx("已保存"));
  await shot("83-sftp");
}

async function routes() {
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
  await click(".tw-back, .tw-miniback");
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

async function toolbar() {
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

async function sidebarDock() {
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

async function titlebar(options) {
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

async function threadCodex(options) {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  await click(".tw-model");
  await wait(".tw-model-search button", (e) => !e.disabled, 18000);
  const model = visible(".tw-model-list button").find(
    (e) => e.getAttribute("aria-pressed") === "false",
  );
  if (model) {
    await click(model);
    await click(".tw-model");
    await wait(
      ".tw-model-list button",
      (e) => e.title === model.title && e.getAttribute("aria-pressed") === "true",
    );
    const slider = await wait(".tw-slider input");
    await input(".tw-slider input", slider.max);
  }
  await shot("00-catalog");
  key(await wait(".tw-model-search input"), "Escape");
  await input(editor, "QA_LOOPBACK QA_PUBLIC_STEPS");
  await click(".tw-send");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("QA_RESULT"), 30000);
  check(
    visible(".tw-note").some((e) => e.textContent.includes("QA_CHECKING")),
    "Missing intermediate Codex message",
  );
  check(
    !visible(".tw-note").some((e) => e.textContent.includes("QA_RESULT")),
    "Duplicated final Codex message",
  );
  await shot("06-codex");
  const select = async (index) => {
    await click(await wait(".tw-project-row", (e) => e.title === options.projects[index]));
    await wait(".tw-where", (e) => e.title === options.projects[index]);
  };
  await input(editor, "continue from the original conversation");
  await select(1);
  check(!visible(".tw-turn,.tw-thread").length, "Cross-project transcript");
  await input(editor, "second project draft");
  await select(0);
  check(
    (await wait(editor)).value === "continue from the original conversation",
    "Lost project draft",
  );
  await click(".tw-send");
  await wait(
    ".tw-turn > .wb-chat-answer",
    (e) => e.textContent.includes("QA_SESSION_RESTORED"),
    30000,
  );
  await click(".tw-reply-actions button:last-child");
  check(
    visible(".tw-turn").length === 1 && visible(".tw-thread").length === 2,
    "Fork included later messages",
  );
  await select(1);
  check((await wait(editor)).value === "second project draft", "Wrong project draft");
  await shot("07-project-switch");
}

async function checkDocumentPreview() {
  const frame = await wait(".tw-body[data-preview]");
  const panel = await wait(".tw-doc");
  const body = await wait(".tw-doc-body");
  const table = await wait(".tw-doc-body table");
  const cell = await wait(".tw-doc-body td");
  check(cell.clientWidth >= 65, "Table columns too narrow");
  check(body.scrollWidth <= body.clientWidth + 1, "Table overflowed the whole document");
  if (body.clientWidth < 800) {
    check(table.scrollWidth > table.clientWidth, "Wide table must scroll independently");
  }
  const isFull = () =>
    Math.abs(panel.clientWidth - frame.clientWidth) < 2 &&
    frame.querySelector(".tw-conversation").inert;
  if (frame.clientWidth < 900) {
    check(
      isFull() && !visible(".tw-grip-preview,.tw-doc-width").length,
      "Expected compact reading layout",
    );
    return;
  }
  const start = panel.clientWidth;
  check(Math.abs(start - frame.clientWidth / 2) <= 2, "Expected equal widths");
  const grip = await wait(".tw-grip-preview");
  const box = grip.getBoundingClientRect();
  await invoke("qa_resize", {
    x: Math.round(box.left + box.width / 2),
    y: Math.round(box.top + box.height / 2 + screen.height - innerHeight),
    dx: -56,
    dy: 0,
  });
  await wait(
    () => panel.clientWidth > start + 25 && localStorage.getItem("ubench.ai.panel.preview"),
  );
  const resized = panel.clientWidth;
  await click(".tw-doc-width");
  check(isFull() && !visible(".tw-grip-preview").length, "Full view did not fill the pane");
  await shot("02-reading");
  await click(".tw-doc-width");
  check(panel.clientWidth === resized, "Width lost when returning to split view");
  (await wait(".tw-grip-preview")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(() => panel.clientWidth === start);
}

async function checkFileWindows(doc) {
  await click(doc);
  await wait(".tw-doc-body h1");
  const tab = ".tw-file-strip [role=tab]";
  await click(".tw-file-strip .tw-add-tab");
  const files = await wait('.tw-explorer [role=tab]:first-child[aria-selected="true"]');
  check(document.activeElement === files, "File picker lost keyboard focus");
  check(key(files, "Escape"), "Could not cancel file picker");
  await wait(".tw-doc-body h1");
  await click(".tw-file-strip .tw-add-tab");
  await click(await wait(".tw-node button", (e) => e.title === "server.js"));
  await wait(".tw-source");
  check(visible(tab).length === 2, "Opening a file from the tree lost the previous tab");
  check(key(await wait(tab, (e) => e.title === "server.js"), "ArrowLeft"), "File tab shortcut");
  const markdown = await wait(
    tab,
    (e) => e.title === "PORT.md" && e.getAttribute("aria-selected") === "true",
  );
  check(document.activeElement === markdown, "ArrowLeft moved focus away from file tabs");
  await wait(".tw-doc-body h1");
  const width = innerWidth;
  const top = screen.height - innerHeight;
  if (width >= 1450) {
    const box = (await wait(".tw-file-slot")).getBoundingClientRect();
    check(
      Math.abs(box.x - (await wait(".tw-doc")).getBoundingClientRect().x) < 2,
      "Split and tab bars are not aligned",
    );
    const a = (await wait(tab, (e) => e.title === "PORT.md")).getBoundingClientRect();
    const b = (await wait(tab, (e) => e.title === "server.js")).getBoundingClientRect();
    await invoke("qa_resize", {
      x: Math.round(a.left + 22),
      y: Math.round(a.top + a.height / 2 + top),
      dx: Math.round(b.left - a.left),
      dy: 0,
    });
    await wait(() => visible(tab)[0]?.title === "server.js");
    await shot("02-tabs");
    await invoke("qa_reader_windows", { width: 1200 });
    // ResizeObserver updates the split and its tab strip after the native window resizes.
    // 原生窗口缩放后，等待 ResizeObserver 同步分栏和标签位置再拖动。
    await wait(() => {
      const frame = visible(".tw-body[data-preview]")[0];
      const doc = visible(".tw-doc")[0];
      const strip = visible(".tw-file-slot")[0];
      return (
        innerWidth === 1200 &&
        frame &&
        doc &&
        strip &&
        Math.abs(frame.clientWidth / 2 - doc.clientWidth) < 2 &&
        Math.abs(strip.getBoundingClientRect().x - doc.getBoundingClientRect().x) < 2
      );
    });
  }
  (await wait(".tw-doc-body")).scrollTop = 113;
  if (width >= 1450) {
    const box = (await wait(tab, (e) => e.title === "PORT.md")).getBoundingClientRect();
    const x = Math.round(box.left + 22);
    await invoke("qa_resize", {
      x,
      y: Math.round(box.top + box.height / 2 + top),
      dx: width - 30 - x,
      dy: 110,
    });
  } else await click(".tw-detach");
  await wait(
    async () => visible(tab).length === 1 && (await invoke("qa_reader_windows")).length === 1,
  );
  await wait(".tw-source");
  await pause(750);
  await shot("02-window");
  const [[left, topEdge, w, h]] = await invoke("qa_reader_windows");
  check(
    left >= 0 && topEdge >= 0 && left + w <= screen.width && topEdge + h <= screen.height,
    "Detached reader extends outside the screen",
  );
  if (width >= 1450) {
    const x = left + 42;
    await invoke("qa_resize", {
      x,
      y: topEdge + top + 18,
      dx: (left > 200 ? 130 : 1080) - x,
      dy: 74,
    });
  } else await invoke("qa_reader_windows", { sendBack: true });
  await wait(".tw-doc-body h1");
  await wait(".tw-doc-body", (e) => e.scrollTop === 113);
  await wait(
    async () => visible(tab).length === 2 && (await invoke("qa_reader_windows")).length === 0,
  );
  await click(".tw-doc-title button:last-child");
  await wait(".tw-source");
  await click(".tw-doc-title button:last-child");
  await wait(".tw-explorer");
  await toggleThreadSidebar();
  if (width >= 1450) {
    await invoke("qa_reader_windows", { width });
    await wait(() => innerWidth === width);
  }
}

async function threads(options) {
  const directory = options.projects[0];
  const old = {
    id: crypto.randomUUID(),
    title: "",
    agent: "codex",
    settings: { model: "", effort: "" },
    readOnly: false,
    branch: "",
    at: Date.now(),
    directory,
    turns: [],
    draft: "",
    attachments: [],
    queue: [],
    unread: false,
    done: false,
  };
  await invoke("workbench_threads_save", {
    directory,
    revision: "",
    data: JSON.stringify({ version: 1, active: old.id, threads: [old] }),
  });
  await guide("api");
  await input(".api-target input", options.url);
  const toggle = "button.wb-switch";
  await click(toggle);
  const editor = ".tw-box textarea";
  await wait(editor);
  const small = innerWidth <= 880;
  const side = async () => {
    if (small && !visible(".tw aside").length) await click(".tw-mini .tw-fold");
  };
  const menu = ".tw main>header .tw-thread-actions";
  const message = async (text) => {
    await input(editor, text);
    const field = await wait(editor);
    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Enter",
        code: "Enter",
      }),
    );
  };
  check(!visible(".wb-nav,.wb-foot,.wb-top,.wb-compose").length, "Unexpected task controls");
  check(visible(".tw-bar .wb-agent")[0].textContent.includes("Codex"), "Missing default agent");
  check(visible(".tw main>header")[0].clientHeight <= 44, "Header is too tall");
  check(visible(".tw-compose .tw-where").length === 1, "Working directory not in composer");
  await click(".tw-where");
  await wait(".tw-compose-pop button", (el) => el.textContent.includes(options.projects[0]));
  await click(".tw-where");
  await wait(() => !visible(".tw-compose-pop").length);
  await shot("01-new");
  await click(".tw-access");
  await press("只读", ".tw-compose-pop");
  check((await wait(".tw-access")).textContent.includes(tx("只读")), "Did not switch to read-only");
  await click(".tw-model");
  await input(".tw-model-search input", "sonnet");
  await click(
    await wait(
      ".tw-model-list button",
      (b) => b.title === "sonnet" && b.querySelector("small")?.textContent.includes("Claude"),
    ),
  );
  await wait(".tw-model", (e) => e.textContent.includes("sonnet"));
  check((await wait(".tw-access")).textContent.includes(tx("只读")), "Agent switch widened access");
  await click(".tw-model");
  await input(".tw-model-search input", "qa-model");
  await click(
    await wait(
      ".tw-model-list button",
      (e) => e.title === "qa-model" && e.textContent.includes("QA Model"),
    ),
  );
  check(
    (await wait(".tw-access")).textContent.includes(tx("只读")),
    "Return to Codex widened access",
  );
  await click(".tw-access");
  await press("目录写入", ".tw-compose-pop");
  await click(".tw-model");
  await input(".tw-model-search input", "qa-model");
  await click(
    await wait(
      ".tw-model-list button",
      (e) => e.title === "qa-model" && e.textContent.includes("QA Model"),
    ),
  );
  await click(".tw-model");
  await click(".tw-effort button");
  await click(".tw-effort button");
  await click(await wait(".tw-model-list button", (b) => b.title === tx("CLI 默认模型")));
  await click(".tw-model");
  await click(await wait(".tw-model-list button", (b) => b.title === "qa-model"));
  await click(".tw-model");
  check(
    (await wait(".tw-effort button")).getAttribute("aria-pressed") === "false",
    "Fast unexpectedly restored",
  );
  await click(".tw-effort button");
  await input(".tw-slider input", "4");
  const popover = (await wait(".tw-compose-pop")).getBoundingClientRect();
  check(popover.bottom <= innerHeight && popover.top >= 0, "Clipped model picker");
  if (innerHeight >= 650)
    check(
      popover.top > (await wait(".tw-box")).getBoundingClientRect().bottom,
      "Draft covered by menu",
    );
  await shot("01-model");
  key(await wait(".tw-model-search input"), "Escape");
  const modifier = options.titlebar === "macos" ? { metaKey: true } : { ctrlKey: true };
  check(!key(await wait(editor), "Enter", { shiftKey: true }), "Shift+Enter sent a message");
  await input(editor, "@");
  await input(".tw-compose-pop input", "server.js");
  await click(await wait(".tw-compose-pop button", (b) => b.textContent.includes("server.js")));
  await wait(".tw-attachments");
  const en = options.language === "en";
  const label = en ? "Server port" : "调整服务端口";
  const queued = en ? "Check deployment settings" : "再看一下部署环境的配置。";
  await message(
    en ? "Configure the server port" : "让服务支持通过环境变量配置端口，保留原来的默认值。",
  );
  await wait(".tw-files");
  await wait('.tw-group-title[aria-expanded="false"]', (e) => e.textContent.includes("git branch"));
  check(!visible(".tw-branch").length, "Successful commands not collapsed");
  check(visible(".tw-box")[0].clientHeight < 110, "Input takes too much space");
  await click(".tw-group-title");
  check(visible(".tw-step-title").length === 4, "Command lifecycle not paired");
  await click(".tw-step-title");
  await wait(".tw-detail pre", (e) => e.textContent.includes("M server.js"));
  await shot("02-activity");
  await click(".tw-tools button");
  check((await wait(".tw-detail pre")).textContent.length > 2600, "Output did not expand");
  check(!document.body.textContent.includes("QA_PRIVATE_COMMAND"), "Unmasked output");
  await click(".tw-step-title");
  await click(await wait(".tw-step-title", (b) => b.textContent.includes("server.js")));
  await click(".tw-step-file");
  await wait(".tw-source", (e) => e.textContent.includes("process.env.PORT"));
  await click(".tw-doc-title button:last-child");
  await click(".tw-group-title");
  await click(".tw-files");
  check(visible(".tw-file").length === 2, "Missing changes");
  await click(await wait(".tw-file button", (e) => e.textContent.includes("server.js")));
  await wait(".tw-patch .added", (e) => e.textContent.includes("process.env.PORT"));
  await shot("02-changes");
  await click(".tw-patch .added .tw-open-line");
  await wait(".tw-source mark", (e) => e.textContent.includes("process.env.PORT"));
  await click(".tw-doc-title button:last-child");
  await click(".tw-files");
  const doc = await wait('.tw-turn a[data-thread-link="./PORT.md"]');
  check(!doc.hasAttribute("href"), "Raw link exposed to the webview");
  await click(doc);
  await wait(".tw-doc-body h1");
  check(
    (await wait(".tw-doc-tools")).getBoundingClientRect().right <= innerWidth,
    "File tools clipped",
  );
  await shot("02-document");
  await checkDocumentPreview();
  await click(".tw-doc-modes button:last-child");
  await wait(".tw-source", (e) => e.textContent.includes("[server.js]"));
  await click(".tw-doc-modes button:first-child");
  (await wait(".tw-doc-body")).scrollTop = 80;
  await click(".tw-doc-body a[data-thread-link]");
  await wait(".tw-source mark", (e) => e.textContent.includes("process.env.PORT"));
  await click(".tw-doc-title button:first-child");
  await wait(".tw-doc-body h1");
  await wait(".tw-doc-body", (e) => e.scrollTop === 80);
  check(key(await wait(".tw-doc-body"), "Escape"), "Preview didn't handle Escape");
  await wait(() => !visible(".tw-doc").length);
  check(document.activeElement === doc, "Preview did not restore focus");
  key(doc, "Enter");
  await wait(".tw-doc-body h1");
  check(key(await wait(".tw-doc-body"), "KeyW", modifier), "Preview missed the close shortcut");
  await wait(() => !visible(".tw-doc").length && document.activeElement === doc);
  await checkFileWindows(doc);
  await message(en ? "How do I start it on port 8080?" : "怎么临时用 8080 端口启动？");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("8080"));
  await shot("03-chat");
  await click(menu);
  await press("执行日志", ".tw-pop");
  const log = await wait(".tw-output pre");
  check(
    log.textContent.includes("v22.18.0") && !log.textContent.includes(tx("本轮没有命令记录")),
    "Wrong log empty state",
  );
  check(!document.body.textContent.includes("QA_PRIVATE_COMMAND"), "Leaked tool payload");
  if (log.scrollHeight > log.clientHeight + 48) {
    const atBottom = () => log.scrollHeight - log.clientHeight - log.scrollTop < 2;
    await wait(atBottom);
    log.scrollTop = 0;
    await wait(".tw-output button");
    await pause();
    check(log.scrollTop === 0, "Execution log stole the scroll position");
    await click(".tw-output button");
    await wait(atBottom);
  }
  await shot("04-output");
  await click(".wb-sheet[open] .wb-modal-heading button");
  const transcript = await wait(".tw-stream");
  if (transcript.scrollHeight > transcript.clientHeight + 48) {
    transcript.scrollTop = 0;
    await click(".tw-jump");
    await wait(
      () =>
        !visible(".tw-jump").length &&
        transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 2,
    );
  }
  await wait(() => !visible(".tw-output").length);
  await click(".tw-model");
  await input(".tw-model-search input", "Claude");
  await click(await wait(".tw-model-list button", (e) => e.textContent.includes("Claude")));
  await press("取消");
  check(visible(".tw-turn").length === 2, "Lost the original conversation");
  await click(menu);
  await press("重命名", ".tw-pop");
  await input("#tw-record input", label);
  await press("保存");
  await wait(".tw main>header strong", (e) => e.textContent === label);
  check(key(await wait(editor), "KeyN", modifier), "New conversation shortcut not handled");
  await wait(".tw-welcome");
  await message(en ? "Inspect the configuration" : "检查配置文件，看看还有哪些参数可以提取出来。");
  await wait(".tw-stop");
  await message(queued);
  await wait(".tw-queue");
  await wait(".tw-step[data-state=running]");
  await shot("05-running");
  await click(".tw-stop");
  await wait(editor, (e) => e.value === queued);
  await side();
  check(visible(".tw-thread").length === 2, "Missing project conversations");
  check(!visible(".tw-row-label small").length, "Branch names should be opt-in");
  await click(".tw-label > button:last-child");
  const branchButton = await wait(".tw-pop button", (b) => b.textContent.includes(tx("分支名称")));
  await click(branchButton);
  await wait(() => visible(".tw-row-label small").length === 2);
  await click(branchButton);
  check(key(await wait(".tw-pop button"), "Escape"), "List options did not close");
  if (!small) {
    await click(".tw aside .tw-fold");
    await wait(".tw-mini .tw-fold");
    check(!visible(".tw aside").length, "Could not hide conversation list");
    await click(".tw-mini .tw-fold");
  }
  check(key(await wait(editor), "KeyK", modifier), "Search shortcut not handled");
  await input(".tw-search input", "8080");
  await wait(() => visible(".tw-thread").length === 1);
  check(visible(".tw-thread").length === 1, "Search included unrelated messages");
  await click(".tw-thread");
  await click(menu);
  await press("移到已完成", ".tw-pop");
  await side();
  await click(".tw-archive");
  await shot("06-done");
  await click(await wait(".tw-thread", (e) => e.textContent.includes(label)));
  await click(menu);
  await press("移回会话列表", ".tw-pop");
  await click(menu);
  await press("删除会话", ".tw-pop");
  await press("删除");
  await wait(async () => {
    const data = (await invoke("workbench_threads_read", { directory: options.projects[0] })).data;
    return data && !data.includes(label);
  });
  const file = await invoke("file_read", { directory: options.projects[0], path: "server.js" });
  check(file.text.includes("process.env.PORT"), "Deleting a conversation changed project files");
  await side();
  check(!visible(".tw aside > .tw-back").length, "Duplicate sidebar return button");
  await press("返回开发工作台", ".tw-toolbar");
  check((await wait(".api-target input")).value === options.url, "Development state lost");
}

async function threadFontSize() {
  const field = await wait(".tw-box textarea");
  const targets = [await wait(".tw-prompt > div"), await wait(".tw-turn .wb-chat-answer p"), field];
  const code = await wait(".tw-turn .wb-chat-answer pre code");
  const command = await wait(".tw-group-title em");
  const sidebar = await wait(".tw-thread");
  const sidebarSize = getComputedStyle(sidebar).fontSize;
  const verify = (size) => {
    for (const target of targets)
      check(getComputedStyle(target).fontSize === size + "px", "Wrong size for " + target.tagName);
    check(
      getComputedStyle(code).fontSize === size - 1 + "px",
      "Code font size did not follow chat",
    );
    check(
      getComputedStyle(command).fontSize === size - 2 + "px",
      "Command font did not follow chat",
    );
    check(getComputedStyle(sidebar).fontSize === sidebarSize, "Chat font resized the sidebar");
  };
  verify(14);
  const draft = "first line\nsecond line";
  await input(field, draft);
  const height = field.clientHeight;
  for (const size of [20, 14]) {
    await click(".tw-settings");
    await press("外观", ".settings-layout nav");
    const label = await wait(
      ".settings-content label",
      (el) => el.textContent.trim() === tx("AI 对话字号"),
    );
    const control = label.querySelector("input");
    control.scrollIntoView({ block: "center" });
    control.focus();
    if (size === 20) await shot("01-font-setting");
    await input(control, String(size));
    if (size === 20) key(control, "Enter");
    else control.blur();
    await wait(() => JSON.parse(localStorage.getItem(settingsKey)).aiChatFontSize === size);
    await click(".settings-close");
    verify(size);
    check(field.value === draft, "Font change lost draft");
    check(
      size === 20 ? field.clientHeight > height : field.clientHeight === height,
      "Draft did not reflow",
    );
    if (size === 20) await shot("01-font-large");
  }
  await input(field, "");
}

async function threadLayout(options) {
  const directory = options.projects[0];
  const titles = [
    "订单列表分页与筛选",
    "修复订单重复提交",
    "核对库存扣减逻辑",
    "整理接口文档",
    "排查支付回调超时",
    "补充订单取消测试",
    "检查数据库索引",
    "分析本地启动日志",
    "清理过期配置",
    "梳理项目结构",
  ];
  const threads = titles.map((title, i) => ({
    id: crypto.randomUUID(),
    title,
    directory,
    at: Date.now() - i * i * 7 * 60000,
    branch: i === 1 ? "feature/checkout-" + "retry-".repeat(35) : "release",
    agent: i % 3 === 2 ? "claude" : "codex",
    settings: { model: i === 1 ? "local/" + "large-".repeat(18) : "gpt-6.2-sol", effort: "high" },
    readOnly: false,
    unread: i === 2,
    done: i > 7,
    draft: "",
    queue: [],
    attachments: [],
    turns: [
      {
        id: crypto.randomUUID(),
        prompt: title,
        status: "complete",
        answer: "已完成。",
        log: "",
        events: [],
        references: [],
        files: [],
        elapsedMs: 37200,
      },
    ],
  }));
  const commands = ["git status --short", "node --test src/order.test.mjs", "git diff --check"];
  const steps = commands.map((title, id) => ({
    id,
    title,
    kind: "command",
    state: "done",
    input: "",
    output: "",
    durationMs: 160,
    exitCode: 0,
    startedMs: id * 180,
    truncated: false,
  }));
  const turn = threads[0].turns[0];
  turn.prompt = "给订单列表增加分页，并支持按订单状态筛选。";
  turn.steps = steps;
  turn.answer =
    "已更新 `GET /orders`，支持按状态筛选和分页。未传参数时默认返回前 20 条订单。\n\n- 先筛选再分页，总数只统计符合条件的订单。\n- 保留原来的排序，并补充了空结果和末页测试。\n\n订单接口的 12 项测试全部通过。";
  turn.files = ["server.js", "src/order.test.mjs"].map((path, i) => ({
    path,
    added: i ? 24 : 18,
    removed: i ? 0 : 5,
    patch: "",
  }));
  threads[0].turns.push({
    ...turn,
    id: crypto.randomUUID(),
    files: [],
    elapsedMs: 3200,
    prompt: "怎么查询第二页已付款的订单？",
    steps: [],
    answer:
      "可以这样请求，每页返回 20 条记录。\n\n```http\nGET /orders?status=paid&page=2&pageSize=20\n```",
  });
  threads[1].turns[0].steps = [
    ...steps.slice(0, 2),
    { ...steps[2], title: "git diff --check " + "src/".repeat(100), state: "failed", exitCode: 1 },
  ];
  const pages = Array.from({ length: 145 }, (_, i) => ({
    ...threads[3].turns[0],
    id: crypto.randomUUID(),
    prompt: "核对接口文档 " + (i + 1),
    additions: i === 1 ? ["补充项目分页示例"] : [],
  }));
  threads[3].turns = pages.map(({ id, prompt, status }) => ({
    id,
    prompt,
    status,
    archived: true,
    answer: "",
    events: [],
    files: [],
    log: "",
    references: [],
  }));
  await invoke("workbench_threads_save", {
    directory,
    revision: "",
    data: JSON.stringify({ version: 2, active: threads[0].id, threads }),
    pages,
  });
  await click("button.wb-switch");
  await wait(".tw-files");
  check(visible(".tw-thread").length === 8, "Unexpected conversation count");
  await shot("01-history");
  await threadFontSize();
  await click(visible(".tw-thread")[1]);
  await wait('.tw-step[data-state="failed"]');
  check(visible(".tw-branch").length === 1, "Failed command group collapsed");
  for (const el of visible(".tw-bar,.tw-thread,.tw-step-title,.tw-stream,.tw main>header")) {
    check(el.scrollWidth <= el.clientWidth + 1, "Overflow in " + el.className);
  }
  await shot("02-long");
  await click(".tw-new");
  await wait(".tw-welcome");
  await shot("03-empty");
  const tab = ".tw-chat-tab [role=tab]";
  const editor = ".tw-box textarea";
  check(visible(tab).length === 3, "Expected three open conversations");
  await input(editor, "Draft in the third tab");
  await click(visible(tab)[0]);
  const command = async (label) =>
    click(
      await wait(
        ".tw-chat-menu > button",
        (el) => el.querySelector("span")?.textContent === tx(label),
      ),
    );
  await rightClickRow(await wait(".tw-turn"));
  await wait(".tw-chat-menu");
  await shot("04-chat-menu");
  await command("在聊天中查找");
  await input(".tw-find input", "orders");
  await wait(".tw-turn[data-match]");
  await wait(".tw-find small", (el) => el.textContent.endsWith("/2"));
  await shot("05-find");
  key(await wait(".tw-find input"), "Escape");
  await rightClickRow(visible(tab)[2]);
  await command("向右拆分");
  await wait('.tw-panes[data-split="right"]');
  check(visible(editor).length === 2, "Missing split editors");
  check(document.activeElement === visible(editor)[1], "Split did not focus the new conversation");
  await input(visible(editor)[1], "Separate draft");
  visible(editor)[0].focus();
  await input(visible(editor)[0], "Updated draft");
  check(visible(editor)[1].value === "Separate draft", "Draft crossed panes");
  await shot("06-split");
  key(visible(editor)[0], "KeyD", { ctrlKey: true, shiftKey: true });
  await wait('.tw-panes[data-split="down"]');
  check(document.activeElement === visible(editor)[0], "Changing direction switched panes");
  await rightClickRow(visible(tab)[2]);
  await command("快捷命令");
  await wait(".tw-submenu");
  await shot("07-commands");
  await click(".tw-submenu button");
  await wait(editor, (el) => el.value.startsWith("Updated draft\n"));
  key(visible(editor)[0], "KeyW", { ctrlKey: true });
  await wait(() => visible(editor).length === 1 && visible(editor)[0].value === "Separate draft");
  await click(await wait(".tw-thread", (el) => el.textContent.includes("Updated draft")));
  await wait(editor, (el) => el.value.startsWith("Updated draft\n"));
  await click(".tw-add-tab");
  await wait(editor, (el) => !el.value);
  check(visible(tab).length === 5, "Unexpected tab count");
  const [first, second] = visible(tab);
  first.scrollIntoView({ inline: "start" });
  await pause();
  const a = first.getBoundingClientRect();
  const b = second.getBoundingClientRect();
  await invoke("qa_resize", {
    x: Math.round(a.left + 20),
    y: Math.round(a.top + a.height / 2 + screen.height - innerHeight),
    dx: Math.round(b.left - a.left),
    dy: 0,
  });
  await wait(() => visible(tab)[0] === second && visible(tab)[1] === first);
  check(
    visible(tab)[4].getAttribute("aria-selected") === "true",
    "Drag selected a different conversation",
  );
  await rightClickRow(first);
  await command("交接给智能体");
  await click(await wait(".tw-submenu button", (el) => el.textContent.includes("Claude")));
  await wait(() => visible(tab).length === 6 && visible(".tw-turn").length === 2);
  check(!visible(".tw-stop").length, "Hand-off sent a prompt without confirmation");
  check(
    visible(".tw-byline").every((el) => el.textContent.includes("Codex")),
    "Handoff relabeled the original replies",
  );
  await shot("08-handoff");
  const order = () =>
    visible(".tw-chat-tab")
      .map((el) => el.dataset.id)
      .join(",");
  const saved = order();
  await click(".tw-back");
  await click("button.wb-switch");
  await wait(() => order() === saved);
  await wait(() => visible(".tw-turn").length === 2);
  await click(".tw-toolbar button[aria-expanded]");
  await input(".tw-search input", "补充项目分页示例");
  await wait(() => visible(".tw-thread").length === 1);
  await click(await wait(".tw-thread", (el) => el.textContent.includes(titles[3])));
  await wait(`[data-turn="${pages.at(-1).id}"]`);
  key(await wait(editor), "KeyF", { ctrlKey: true });
  await input(".tw-find input", "补充项目分页示例");
  await wait(`[data-turn="${pages[1].id}"][data-match] .tw-addition`);
  check(visible(".tw-turn").length === 12, "Searching expanded intermediate pages");
  await shot("09-history-page");
  await click(".tw-jump");
  await wait(`[data-turn="${pages.at(-1).id}"]`);
  check(visible(".tw-turn").length === 12, "Search changed the normal history window");
}

async function checkContextTip(percent) {
  const tip = await wait('.tw-usage [role="tooltip"]', (el) => el.textContent.includes(percent));
  const bounds = tip.getBoundingClientRect();
  check(bounds.left >= 0 && bounds.right <= innerWidth, "Usage tooltip outside the window");
  for (const button of visible(".tw-request > div button")) {
    check(
      button.getBoundingClientRect().bottom <= bounds.top,
      "Usage tooltip covers approval buttons",
    );
  }
}

async function threadImages(options) {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  const field = await wait(editor);
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 240;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#202334";
  ctx.fillRect(0, 0, 480, 240);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText("API latency", 24, 40);
  [32, 55, 38, 72, 150, 79, 66, 30, 42, 38, 25, 23].forEach((value, i) => {
    ctx.fillStyle = i === 4 ? "#ff987b" : "#8c8af7";
    ctx.fillRect(26 + 36 * i, 218 - value, 27, value);
  });
  const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  async function paste(native = false) {
    field.focus();
    if (native) {
      await record({ nativePaste: true });
      await wait(".tw-thumb", () => true, 18000);
      return;
    }
    const data = new DataTransfer();
    data.items.add(new File([png], "sample.png", { type: "image/png" }));
    data.setData("text/plain", "unwanted clipboard fallback");
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    field.dispatchEvent(event);
    check(event.defaultPrevented, "Image paste left a text fallback");
    await wait(".tw-thumb");
  }
  await paste(options.nativePaste);
  check(!field.value, "Unexpected pasted text");
  await click(".tw-attachments button:first-child");
  await wait(".tw-picture-preview");
  await shot("01-preview");
  await click(".wb-sheet[open] .wb-modal-heading button");
  await click(".tw-attachments button:last-child");
  check(
    !visible(".tw-thumb").length && visible(".tw-send:disabled").length,
    "Attachment not removed",
  );
  await paste(options.nativePaste);
  await wait(".tw-send:not(:disabled)");
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(".wb-chat-answer", (e) => e.textContent.includes("IMAGE_ONLY"), 20000);
  await wait(".tw-where", (e) => e.textContent.includes("qa-picture"));
  await wait(() => !visible(".tw-stop,.tw-branch-change").length);
  await input(editor, "Explain the spike in this chart");
  await paste();
  await invoke("git_switch_branch", {
    directory: options.projects[0],
    expected: "qa-picture",
    branch: "release",
  });
  await wait(".tw-branch-change button");
  check(visible(".tw-send:disabled").length, "Sending allowed before branch confirmation");
  await shot("02-branch");
  await click(".tw-branch-change button");
  await wait(".tw-send:not(:disabled)");
  check(
    field.value === "Explain the spike in this chart" && visible(".tw-thumb").length === 1,
    "Lost the screenshot or the question on branch confirmation",
  );
  await shot("02-draft");
  await click(".tw-send:not(:disabled)");
  await wait(".wb-chat-answer", (e) => e.textContent.includes("WITH_TEXT"), 20000);
  check(visible(".tw-sent-images img").length === 2, "Missing image previews");
  await shot("03-sent");
  await click(".tw-sent-images button");
  await wait(".tw-picture-preview");
  await click(".wb-sheet[open] .wb-modal-heading button");
  await input(editor, "continue");
  await click(".tw-send:not(:disabled)");
  await wait(".tw-stop");
  await paste();
  await wait(".tw-steer:enabled");
  await shot("04-image-steer");
  await click(".tw-steer:enabled");
  await wait(".tw-addition img");
  check(!visible(".tw-thumb").length, "Steered image left in the draft");
  await input(editor, "check the spike");
  await paste();
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(".tw-guide:enabled");
  await input(editor, "keep this draft");
  await click(".tw-guide:enabled");
  await wait(".wb-chat-answer", (e) => e.textContent.includes("IMAGES_STEERED"), 20000);
  check(
    field.value === "keep this draft" && !visible(".tw-queue").length,
    "Changed the draft or queue",
  );
  check(visible(".tw-addition img").length === 2, "Missing steered pictures");
  await shot("05-steered");
  await click(".tw-addition .tw-sent-images button");
  await wait(".tw-picture-preview");
  await click(".wb-sheet[open] .wb-modal-heading button");
  // The answer can be visible before the final turn is saved.
  // 最后一轮写入历史之前，界面可能已显示回复。
  await wait(async () => {
    const { data } = await invoke("workbench_threads_read", { directory: options.projects[0] });
    const turns = data && JSON.parse(data).threads[0]?.turns;
    return turns?.length === 3 && turns.every((turn) => turn.status === "complete");
  });
  await rightClickRow(await wait(".tw-chat-tab [role=tab]"));
  await wait(".tw-chat-menu button", (el) => el.textContent.includes(tx("在终端中打开副本")));
  await shot("06-codex-menu");
  await press("在终端中打开副本", ".tw-chat-menu");
  await wait(".tw-pty .terminal-status.running", () => true, 45000);
  const readFork = async () =>
    (
      await invoke("file_read", { directory: options.projects[0], path: "qa-fork.txt" }).catch(
        () => null,
      )
    )?.text;
  const expected = "10210110-1111-4921-b812-123456789012\n";
  await wait(async () => (await readFork()) === expected);
  await click(".tw-tabs>button:last-child");
  await openThreadTerminal();
  await wait(".tw-pty .terminal-status.running", () => true, 45000);
  await pause(600);
  check((await readFork()) === expected, "Replayed terminal command");
  await click(".tw-end");
  await wait(() => !visible(".tw-pty").length);
}
async function threadQueue() {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  await input(editor, "review");
  await click(".tw-send:not(.tw-stop)");
  await wait(".tw-request pre", (e) => e.textContent.includes("git diff"));
  for (const text of ["last", "first", "include tests"]) {
    await input(editor, text);
    await click(".tw-enqueue");
  }
  await input(editor, "unsent draft");
  const order = () =>
    visible(".tw-queue span[title]:not(.tw-queue-handle)")
      .map((e) => e.title)
      .join(",");
  await click(".tw-queue > div:first-child .tw-move-down");
  check(order() === "first,last,include tests", "Could not move down");
  await click(".tw-queue > div:nth-child(2) .tw-move-up");
  check(order() === "last,first,include tests", "Could not move up");
  const handles = visible(".tw-queue-handle").map((el) => el.getBoundingClientRect());
  const grip = handles[0];
  await invoke("qa_resize", {
    x: Math.round(grip.left + grip.width / 2),
    y: Math.round(grip.top + grip.height / 2 + screen.height - innerHeight),
    dx: 0,
    dy: Math.round(handles[2].top - grip.top),
  });
  await wait(() => order() === "first,include tests,last");
  check(!visible(".tw-guide:enabled").length, "Cannot steer during approval");
  await click(".tw-access");
  await shot("01-access");
  check(visible(".tw-request").length === 1, "Opening the menu interrupted the turn");
  await click(".tw-compose-pop button[data-full]");
  check(!visible(".wb-sheet[open]").length, "Full access opened an extra confirmation");
  await wait(".tw-access[data-full]");
  await wait(".tw-guide:enabled");
  check(order() === "first,include tests,last", "Lost queue during upgrade");
  await shot("02-queue");
  await click(".tw-queue > div:nth-child(2) .tw-guide");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("DONE_last"));
  await wait(".tw-send:not(.tw-stop)");
  check(visible(".tw-turn").length === 4 && !visible(".tw-queue").length, "Turn replayed");
  check(
    visible(".tw-addition").some((e) => e.textContent.includes("include tests")),
    "Lost steer",
  );
  check((await wait(editor)).value === "unsent draft", "Draft overwritten");
  await shot("03-finished");
}

async function threadControls() {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  const send = async (text) => {
    await input(editor, text);
    await click(".tw-send:not(.tw-stop)");
  };
  await send("review");
  await wait(".tw-usage", (e) => e.getAttribute("aria-label").includes("42%"));
  await wait(".tw-request pre", (e) => e.textContent.includes("git diff"));
  await click(".tw-usage");
  await checkContextTip("42%");
  await shot("01-permission");
  await click(".tw-usage");
  await click(".tw-request .tw-decision");
  await click(await wait(".tw-request fieldset button", (e) => e.textContent === "Chinese"));
  await shot("02-questions");
  await click(".tw-request .tw-decision");
  await wait(".tw-note", (e) => e.textContent.includes("Waiting for your changes"));
  await input(editor, "include tests");
  await wait(".tw-retry", (e) => e.textContent.includes("5/5"));
  check(
    visible(".tw-retry").length === 1 && visible(".tw-steer:disabled").length === 1,
    "Retry grouping or steering guard",
  );
  check(
    visible(".tw-step").length === 13 &&
      visible('.tw-step[data-state="running"]').length === 1 &&
      visible('.tw-step[data-state="noMatch"]').length === 1 &&
      visible('.tw-step[data-state="different"]').length === 1 &&
      visible('.tw-step[data-state="declined"]').length === 1 &&
      visible('.tw-step[data-state="failed"]').length === 3,
    "Incorrect command counts",
  );
  await shot("03-steer");
  const denied = await wait('.tw-step[data-state="failed"] .tw-step-title', (e) =>
    e.textContent.includes("EPERM"),
  );
  check(denied.textContent.includes(tx("运行 Node.js 脚本")), "Missing Node script label");
  await click(denied);
  const help = await wait(".tw-pnpm-help");
  check(
    help.textContent.includes("--config.package-import-method=copy"),
    "Missing copy-install guidance",
  );
  help.scrollIntoView({ block: "center" });
  await pause(180);
  await shot("03-permission-error");
  await click(denied);
  await click(".tw-retry button");
  check(visible(".tw-retry .tw-branch > div").length === 4, "Missing retry details");
  await record({ retryDetailsOpen: true });
  await wait(".tw-steer:not(:disabled)");
  check(!visible(".tw-retry .tw-branch").length, "Retry group did not collapse");
  await shot("03-restored");
  await click(".tw-steer");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("STEERED"));
  check(
    visible(".tw-turn").length === 1 &&
      visible(".tw-prompt").some((e) => e.textContent.includes("include tests")),
    "Steer lost or duplicated",
  );
  await send("interrupt");
  await wait(".tw-note", (e) => e.textContent.includes("Checking the workspace"));
  await click(".tw-stop");
  await wait(".tw-send:not(.tw-stop)");
  await send("continue");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("RESUMED"));
  await send("recover");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("RESTORED"));
  await shot("04-recovered");
  await send("writer");
  await wait(".tw-activity", (e) =>
    e.textContent.includes(tx("正在等待 Codex 释放会话，稍后自动重试连接")),
  );
  await wait(".tw-error", (e) =>
    e.textContent.includes(tx("Codex 会话仍被占用。本轮未发送，请在其他窗口结束操作后重试。")),
  );
  await shot("05-writer");
  await press("重新发送", ".tw-reply-actions");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("WRITER_READY"));
  await shot("06-resumed");
  await click(await wait(".tw-turn a[data-thread-link]", (e) => e.textContent === "WRITER_READY"));
  await wait(".tw-source mark", (e) => e.textContent.includes("const port"));
  await click(".tw-doc-edit");
  await wait(".file-editor .cm-content", (e) => e.textContent.includes("const port"));
  await shot("07-editor");
}

async function toggleThreadSidebar() {
  const opening = !visible(".tw-explorer").length;
  const button = await wait("header > button.tw-panels");
  check(button.getAttribute("aria-expanded") === String(!opening), "Wrong sidebar state");
  await click(button);
  await wait(() => !!visible(".tw-explorer").length === opening);
  check(button.getAttribute("aria-expanded") === String(opening), "Sidebar state did not update");
  check(!visible(".tw main > header [role=menu]").length, "Unexpected panels menu");
}

async function openThreadTerminal() {
  if (!visible(".tw-explorer").length) await toggleThreadSidebar();
  const overlay = getComputedStyle(await wait(".tw-explorer")).position === "absolute";
  await click(await wait(".tw-rail-icons button", (button) => button.title === tx("终端")));
  await wait(".tw-pty");
  check(!!visible(".tw-explorer").length !== overlay, "Sidebar blocked the terminal");
}

async function threadSpaces(options) {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  const side = async () => {
    if (!visible(".tw aside").length) await click(".tw-mini .tw-fold");
  };
  const workspace = async (name) => {
    await side();
    await click(".tw aside .tw-project");
    await click(await wait(".tw-groups button", (b) => b.title === name));
  };
  const access = async (name) => {
    await click(".tw-access");
    await click(await wait(".tw-compose-pop button", (b) => b.textContent.includes(tx(name))));
  };
  const initial = options.projects[0];
  await wait(".tw-where", (e) => e.textContent.includes("release"));
  await input(editor, "test draft 77");
  const gear = await wait(".tw-settings");
  gear.focus();
  await click(gear);
  const settings = await wait(".settings-dialog[open]");
  check(settings.contains(document.activeElement), "Settings did not receive focus");
  await shot("00-settings");
  await click(".settings-close");
  await wait(editor, (el) => el.value === "test draft 77");
  check(!visible(".settings-dialog").length, "Settings did not close");
  check(document.activeElement === gear, "Settings did not restore keyboard focus");
  await wait(".tw-access", (b) => b.textContent.includes(tx("请我批准")));
  await click(".tw-access");
  await shot("01-access");
  await click(".tw-access");
  check(
    (await wait(".tw-access")).textContent.includes(tx("请我批准")),
    "Dismissal changed access",
  );
  await access("替我批准");
  await wait(".tw-access", (b) => b.textContent.includes(tx("替我批准")));
  await access("完全访问");
  check(!visible(".wb-sheet[open]").length, "Full access opened an extra confirmation");
  await wait(".tw-access[data-full]");
  await access("请我批准");
  await side();
  await click(".tw aside .tw-project");
  await shot("02-workspaces");
  await click(
    await wait(
      ".tw-groups button",
      (b) => b.title === (options.language === "en" ? "Web clients" : "前端应用"),
    ),
  );
  await wait(".tw-where", (e) => e.title === options.projects[1]);
  check(!(await wait(editor)).value, "Draft crossed workspaces");
  if (visible(".tw-mask").length) await click(".tw-mask");
  await toggleThreadSidebar();
  await click(".tw-explorer [role=tab]:last-child");
  await wait(".tw-empty-changes[data-centered]");
  await toggleThreadSidebar();
  await toggleThreadSidebar();
  await wait(".tw-empty-changes[data-centered]");
  await shot("02-panels");
  check(!visible(".tw-git .inspector-header,.tw-selection-bar").length, "Empty Git actions");
  await shot("02-empty");
  await click(".tw-empty-changes button");
  await click(await wait(".tw-node button", (el) => el.title === "src"));
  await click(await wait(".tw-node button", (el) => el.title === "src/order.ts"));
  await wait(".tw-doc-body", (el) => el.textContent.includes("calculate"));
  await toggleThreadSidebar();
  check(!visible(".tw-doc").length, "Files action left the document over the tree");
  await wait(".tw-file-panel .tw-recent");
  await click(".tw-explorer [role=tab]:last-child");
  await wait(".tw-empty-changes .tw-recent", (el) => el.title === "src/order.ts");
  await shot("02-recent");
  await click(".tw-explorer [role=tab]:first-child");
  await toggleThreadSidebar();
  await workspace("Empty");
  await wait(".tw-empty .tw-project");
  await click(".tw-empty .tw-settings");
  await wait(".settings-dialog[open]");
  await click(".settings-close");
  await wait(".tw-empty .tw-project");
  check(
    !visible(".tw-box,.tw-pty,.tw-git").length,
    "Previous project panes leaked into empty workspace",
  );
  await click(".tw-empty .tw-project");
  await click(
    await wait(
      ".tw-groups button",
      (b) => b.title === (options.language === "en" ? "Web clients" : "前端应用"),
    ),
  );
  await wait(".tw-where", (e) => e.title === options.projects[1]);
  await workspace(options.language === "en" ? "Backend" : "后端服务");
  await wait(editor, (e) => e.value === "test draft 77");
  await side();
  await click(await wait(".tw-project-row", (e) => e.title === initial + "/src"));
  await wait(".tw-where", (e) => e.title === initial + "/src");
  await side();
  await click(await wait(".tw-toolbar button", (e) => e.title === tx("搜索工作区会话")));
  await input(".tw-search input", "test draft");
  await click(".tw-hit");
  await wait(editor, (e) => e.value === "test draft 77");
  if (visible(".tw-mask").length) await click(".tw-mask");
  await toggleThreadSidebar();
  let tabs = visible(".tw-explorer [role=tab]");
  check(
    tabs.length === 2 &&
      tabs[0].textContent === tx("文件") &&
      tabs[1].textContent === tx("变更文件") &&
      !visible(".tw aside [role=tab]").length,
    "File tabs must share the right sidebar",
  );
  const bar = await wait(".tw-explorer-bar");
  const grip = await wait(".tw-grip-right");
  for (let n = 0; n < 5; n++) {
    key(grip, "ArrowRight");
    await pause(35);
  }
  await wait(() => grip.getAttribute("aria-valuenow") === "220");
  check(bar.scrollWidth <= bar.clientWidth, "File controls overflow the narrow sidebar");
  for (const tab of tabs) check(tab.scrollWidth <= tab.clientWidth, "Clipped file tab");
  grip.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(() => grip.getAttribute("aria-valuenow") === "286");
  await wait(".tw-node");
  await shot("03-tree");
  await click(tabs[1]);
  const row = '.tw-git .git-file[data-path="server.js"]';
  const ignored = '.tw-git .git-file[data-path="target/classes/App.class"]';
  await wait(row);
  for (let n = 0; n < 5; n++) {
    key(grip, "ArrowRight");
    await pause(35);
  }
  await wait(() => grip.getAttribute("aria-valuenow") === "220");
  check(!visible(".tw-recent").length, "Recent file leaked across projects");
  check(!visible(".tw-selection-bar").length, "No files selected yet");
  check(bar.scrollWidth <= bar.clientWidth, "Changed files tab overflow");
  await wait(".tw-view-picker select", (el) => el.value === "list");
  for (const stat of visible(".tw-git .git-line-stats")) {
    check(stat.scrollWidth <= stat.clientWidth + 1, "Clipped change statistics");
  }
  await shot("04-compact");
  for (const selector of [".inspector-header", ".git-batch-actions", ".git-ignored-toggle"]) {
    const el = await wait(".tw-git " + selector);
    check(el.scrollWidth <= el.clientWidth + 1, "Git toolbar overflow at 220px: " + selector);
  }
  await click(".tw-git .git-changes-select-all");
  const bulk = await wait(".tw-selection-bar");
  check(bulk.scrollWidth <= bulk.clientWidth, "Batch actions clipped at 220px");
  await shot("04-selection");
  await click(".tw-selection-bar .git-commit-toggle");
  await input(".tw-git .git-commit-form textarea", "Draft only");
  await click(".tw-selection-bar .git-commit-toggle");
  await click(".tw-git .git-changes-select-all");
  grip.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(() => grip.getAttribute("aria-valuenow") === "286");
  check(!visible(".tw-file-panel input").length, "File search covers changes");
  check(bar.scrollWidth <= bar.clientWidth, "Default header overflow");
  if (innerWidth >= 1400) {
    for (let n = 0; n < 15; n++) {
      key(grip, "ArrowLeft");
      await pause(35);
    }
    await wait(() => grip.getAttribute("aria-valuenow") === "520");
    await shot("04-wide");
    grip.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await wait(() => grip.getAttribute("aria-valuenow") === "286");
  }
  check(!visible(ignored).length, "Tracked build output was not filtered");
  await click(".tw-git .git-ignored-toggle");
  await wait(ignored);
  await click(".tw-git .git-changes-select-all");
  check(visible(".tw-git .git-commit-checkbox:checked").length === 5, "Missing tracked changes");
  await click(".tw-git .git-ignored-toggle");
  await wait(() => !visible(ignored).length);
  check(
    !visible(".tw-git .git-commit-checkbox:checked").length,
    "Stale selection after hiding files",
  );
  await click(".tw-git .git-changes-select-all");
  await click(".tw-selection-bar .git-commit-toggle");
  await wait(".tw-git .git-commit-form textarea", (e) => e.value === "Draft only");
  await click(".tw-selection-bar .git-commit-toggle");
  await shot("03-batch");
  await click(".tw-git .git-changes-rollback");
  await wait(
    ".git-rollback-paths",
    (e) => e.textContent.includes("server.js") && !e.textContent.includes("App.class"),
  );
  await press("取消", ".git-rollback-dialog");
  await click(".tw-git .git-changes-select-all");
  await input(".tw-git .tw-view-picker select", "tree");
  await wait(".tw-git .git-changes-tree");
  await input(".tw-git .tw-view-picker select", "extension");
  await wait(".tw-git details .git-file");
  await shot("03-changes");
  await rightClickRow(await wait(row));
  await press("回滚文件", ".git-file-menu");
  await press("取消", ".git-rollback-dialog");
  await click(row);
  await wait(".tw-git-preview .git-diff", (e) => e.textContent.includes("3000"));
  await shot("03-diff");
  await press("切换统一 Diff", ".tw-git-preview .git-diff-actions");
  await press("关闭差异", ".tw-git-preview .git-diff-actions");
  await wait(".tw-conversation");
  await click(row);
  await wait(".tw-git-preview .git-diff");
  if (!visible(".tw-explorer").length) await shot("03-covered");
  await openThreadTerminal();
  const shellId = (await wait(".tw-pty .session-panel")).dataset.sessionId;
  await wait(".tw-pty .terminal-status.running", () => true, 45000);
  if (!visible(".tw-explorer").length) await toggleThreadSidebar();
  await click(row);
  await wait(".tw-git-preview .git-diff");
  await openThreadTerminal();
  await wait(".tw-pty .session-panel", (el) => el.dataset.sessionId === shellId);
  await click(".tw-tabs > button:last-child");
  await wait(() => !visible(".tw-pty").length);
  if (!visible(".tw-explorer").length) await toggleThreadSidebar();
  tabs = visible(".tw-explorer [role=tab]");
  key(tabs[1], "ArrowLeft");
  await wait(() => document.activeElement === tabs[0]);
  await click(".tw-explorer-tools > button");
  await press("移到左侧", ".tw-explorer-menu");
  const left = await wait(".tw-explorer[data-left]");
  check(
    left.getBoundingClientRect().left <=
      (await wait(".tw-conversation")).getBoundingClientRect().left,
    "Explorer did not move to left",
  );
  await shot("04-left");
  await click(".tw-explorer-tools > button");
  await press("移到右侧", ".tw-explorer-menu");
  await wait(".tw-explorer:not([data-left])");
  const fileButton = await wait(".tw-node button", (e) => e.title === "server.js");
  await click(fileButton);
  await wait(".tw-doc-body", (e) => e.textContent.includes("3000"));
  await click(".tw-doc-title button:last-child");
  await wait(".tw-file-panel .tw-recent", (el) => el.title === "server.js");
  check(document.activeElement === fileButton, "Preview did not restore file tree focus");
  await shot("04-recent-files");
  await click(".tw-rail-tools button[aria-expanded]");
  await input(".tw-file-panel input", "server");
  await wait(".tw-node button", (e) => e.title === "server.js");
  await click(".tw-node .tw-ref");
  await wait(".tw-attachments");
  await shot("04-files");
  await click(tabs[1]);
  await wait(".tw-git .git-file");
  await toggleThreadSidebar();
  await wait(() => !visible(".tw-explorer").length);
  await toggleThreadSidebar();
  await wait(".tw-git .git-file");
  await click(".tw-explorer [role=tab]:first-child");
  await wait(".tw-file-panel input", (e) => e.value === "server");
  await openThreadTerminal();
  if (visible(".tw-explorer").length) await toggleThreadSidebar();
  const first = await wait(".tw-pty .session-panel");
  const id = first.dataset.sessionId;
  await wait(".tw-pty .terminal-status.running", () => true, 45000);
  const send = (text) => invoke("control_session", { id, action: "send", text: text + "\n" });
  check(
    (await wait(".tw-compose")).getBoundingClientRect().bottom <= first.getBoundingClientRect().top,
    "Composer overlaps terminal",
  );
  await send("export UBENCH_DOCK_TEST=AI_DOCK_OK");
  await pause(300);
  await shot("05-shell");
  await click(".tw-tabs > button:first-of-type");
  await wait(".tw-pty .session-panel", (e) => e.dataset.sessionId !== id);
  await click(".tw-end");
  await wait(".tw-pty .session-panel", (e) => e.dataset.sessionId === id);
  await click(".tw-tabs>button:last-child");
  await wait(() => !visible(".tw-pty").length);
  await openThreadTerminal();
  await wait(".tw-pty .session-panel", (e) => e.dataset.sessionId === id);
  await wait(".tw-pty .terminal-status.running", () => true, 45000);
  await send('printf "%s" "$UBENCH_DOCK_TEST" > qa-shell.txt');
  await wait(async () => {
    const data = await invoke("file_read", { directory: initial, path: "qa-shell.txt" }).catch(
      () => null,
    );
    return data?.text === "AI_DOCK_OK";
  });
  await send("git switch -c qa-shell-branch");
  await wait(
    async () => (await invoke("git_branch", { directory: initial })) === "qa-shell-branch",
  );
  await click(".tw-end");
  await wait(() => !visible(".tw-pty").length);
  await side();
  await click(".tw-new");
  await wait(".tw-where", (e) => e.textContent.includes("qa-shell-branch"));
  await wait(editor, (e) => !e.value);
  await side();
  await click(".tw-back");
  await wait(".wb-top");
}

async function threadReview() {
  await click("button.wb-switch");
  await click(".tw-access");
  await click(await wait(".tw-compose-pop button", (b) => b.textContent.includes(tx("替我批准"))));
  await input(".tw-box textarea", "inspect");
  await click(".tw-send");
  await wait(".tw-request pre", (e) => e.textContent.includes("git status"));
  await wait(".tw-request p", (e) => e.textContent.includes("Check scope"));
  await click(".tw-usage[data-critical]");
  await checkContextTip("90%");
  await shot("01-review");
  await click(".tw-request .tw-decision");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("APPROVED_ONCE"));
  await wait(".tw-usage:not([data-critical])", (e) => e.textContent.includes("6%"));
  check(!visible(".tw-request").length, "Completed grant remained actionable");
  await click(".tw-denial summary");
  await shot("02-approved");
}
