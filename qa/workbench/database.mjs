import { EditorView } from "@codemirror/view";
import { tx } from "../../src/lib/i18n";
import {
  book,
  check,
  click,
  guide,
  input,
  key,
  pause,
  press,
  shot,
  visible,
  wait,
} from "./helpers.mjs";

export async function database(options) {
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

export async function redis(options) {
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
