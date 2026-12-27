import { tx } from "../../src/lib/i18n";
import { check, click, guide, key, press, rightClickRow, shot, visible, wait } from "./helpers.mjs";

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

export async function historyGraph() {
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

export async function branchMenu() {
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

export async function cherry() {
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
