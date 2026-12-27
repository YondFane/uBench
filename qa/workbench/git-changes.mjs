import { tx } from "../../src/lib/i18n";
import {
  check,
  click,
  guide,
  input,
  pause,
  press,
  record,
  shot,
  visible,
  wait,
} from "./helpers.mjs";

export async function hosting(options) {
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

export function checkChangeTools(root) {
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

export async function largeChanges() {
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

export async function extensions() {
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

export async function conflicts() {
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
