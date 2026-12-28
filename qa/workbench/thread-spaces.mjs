import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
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
import { openThreadTerminal, toggleThreadSidebar } from "./thread-panels.mjs";

export async function threadSpaces(options) {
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
  const reader = await wait(".tw-doc-body", (el) => el.textContent.includes("calculate"));
  if (visible(".tw-explorer").length) await toggleThreadSidebar();
  await toggleThreadSidebar();
  check(visible(".tw-doc-body")[0] === reader, "Files action replaced the reader");
  await wait(".tw-file-panel .tw-recent");
  await click(".tw-explorer [role=tab]:last-child");
  await wait(".tw-empty-changes .tw-recent", (el) => el.title === "src/order.ts");
  await shot("02-recent");
  await click(".tw-explorer [role=tab]:first-child");
  await toggleThreadSidebar();
  check(visible(".tw-doc-body")[0] === reader, "Closing the sidebar lost the document");
  await click(".tw-doc-title button:last-child");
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
  await press("返回开发工作台", ".wb-top");
  await wait(".wb-top");
}
