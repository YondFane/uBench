import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import { settingsKey } from "../../src/lib/settings";
import {
  check,
  click,
  input,
  key,
  pause,
  press,
  rightClickRow,
  shot,
  visible,
  wait,
} from "./helpers.mjs";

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

export async function threadLayout(options) {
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
  await press("返回开发工作台", ".wb-top");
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

export async function splitFiles(options) {
  const mod = options.titlebar === "macos" ? { metaKey: true } : { ctrlKey: true };
  await click("button.wb-switch");
  const editor = await wait(".tw-box textarea");
  await click(".tw-panels");
  await click('.tw-node button[data-thread-path="README.md"]');
  const reader = await wait(".tw-doc-body");
  key(reader, "KeyD", mod);
  await wait('.tw-panes[data-split="right"]');
  const pane = (side) => visible(".tw-pane")[side];
  const frame = () =>
    [pane(0), pane(1), reader, ...visible(".tw-explorer")].map((el) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    });
  const overlay = document.querySelector(".tw main").clientWidth <= 820;
  const tree = visible(".tw-explorer")[0];
  check(!!tree !== overlay, "Splitting left the file drawer over the composer");
  const right = await wait(".tw-pane[data-current] .tw-box textarea");
  check(right !== editor && document.activeElement === right, "New pane did not get focus");
  const draft = options.language === "en" ? "Check the order API" : "帮我检查一下订单接口";
  await input(right, draft);
  await shot("right-active");
  const initial = frame();
  reader.focus();
  await click(reader);
  await wait(() => pane(0).hasAttribute("data-current"));
  await shot("left-active");
  const next = frame();
  check(
    JSON.stringify(initial) === JSON.stringify(next),
    "Layout moved: " + JSON.stringify([initial, next]),
  );
  check(tree === visible(".tw-explorer")[0], "Replaced the explorer when focusing a pane");
  check(
    overlay ||
      Math.abs(
        tree.getBoundingClientRect().right -
          document.querySelector(".tw main").getBoundingClientRect().right,
      ) < 2,
    "Panel is not at the outer edge",
  );
  check(Math.abs(initial[0][2] - initial[1][2]) < 2, "Unequal split");
  right.focus();
  await wait(() => pane(1).hasAttribute("data-current"));
  if (overlay) await click(".tw-panels");
  await click('.tw-node button[data-thread-path="server.js"]');
  const source = await wait(() => pane(1).querySelector(".tw-doc-body .tw-source"));
  await wait(() => source.querySelector("span"));
  check(
    source.textContent.includes("const port = 3000;"),
    "Source text changed during highlighting",
  );
  await shot("right-source");
  check(pane(0).querySelector(".tw-doc-body") === reader, "Opened in the wrong pane");
  check(!!visible(".tw-explorer").length !== overlay, "Wrong sidebar state after opening a file");
  await click(pane(1).querySelector(".tw-file-tab button:last-child"));
  await wait(() => !pane(1).querySelector(".tw-doc-body"));
  check(right.value === draft, "Lost the other draft");
  if (overlay) await click(".tw-panels");
  const sidebar = await wait(".tw-explorer");
  await click(".tw-explorer [role=tab]:last-child");
  await click('.tw-git .git-file[data-path="server.js"]');
  const diff = await wait(".tw-pane[data-current] .tw-git-preview .git-diff");
  reader.focus();
  await wait(() => pane(0).hasAttribute("data-current"));
  check(pane(1).contains(diff) && visible(".tw-doc-body")[0] === reader, "Diff followed focus");
  await press("关闭差异", ".tw-git-preview .git-diff-actions");
  await wait(() => !diff.isConnected);
  await click(".tw-explorer [role=tab]:first-child");
  await click(".tw-explorer-tools > button");
  await press("移到左侧", ".tw-explorer-menu");
  await wait(".tw-explorer[data-left]");
  check(
    sidebar.getBoundingClientRect().left ===
      document.querySelector(".tw main").getBoundingClientRect().left,
    "Left panel moved inside split",
  );
  right.focus();
  await wait(() => pane(1).hasAttribute("data-current"));
  key(right, "KeyD", { ...mod, shiftKey: true });
  await wait('.tw-panes[data-split="down"]');
  check(!!visible(".tw-explorer").length !== overlay, "Drawer covered the vertical split");
  // The reader's ResizeObserver switches between full width and split view after the axis changes.
  // 拆分方向改变后，阅读器的 ResizeObserver 会切换全宽和分栏布局。
  await shot("down-initial");
  const vertical = frame();
  reader.focus();
  await click(reader);
  await wait(() => pane(0).hasAttribute("data-current"));
  await shot("down-active");
  const focused = frame();
  check(
    JSON.stringify(vertical) === JSON.stringify(focused),
    "Vertical layout moved: " + JSON.stringify([vertical, focused]),
  );
}
