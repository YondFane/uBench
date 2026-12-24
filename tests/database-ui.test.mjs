import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("database workbench confirms writes, retains failed SQL and keeps hidden connections", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createTestServer({
    plugins: [
      {
        name: "database-test-editor",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith("/FileEditor")) return "\0database-editor";
        },
        load(id) {
          if (id === "\0database-editor")
            return "export function CodeEditor(props) { globalThis.databaseEditorProps = props; return null; }";
        },
      },
    ],
  });
  const { DeskContext, ResourceContext } = await server.ssrLoadModule(
    "/src/components/workbench/Bridge.tsx",
  );
  const asked = [];
  const resources = new Map();
  const databaseDetail = () => JSON.parse(resources.get("database").attachment().text);
  const { DatabaseWorkspace } = await server.ssrLoadModule("/src/components/DatabaseWorkspace.tsx");
  const { SettingsProvider } = await server.ssrLoadModule("/src/lib/SettingsContext.tsx");
  const { defaults, settingsKey } = await server.ssrLoadModule("/src/lib/settings.ts");
  localStorage.setItem(settingsKey, JSON.stringify({ ...defaults, language: "en" }));
  const config = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "MySQL QA",
    kind: "mysql",
    host: "127.0.0.1",
    port: 3306,
    database: "",
    username: "qa",
    tls: true,
    ca_file: "",
    credential_id: null,
  };
  const calls = [];
  let failQuery = false;
  let suspend = false;
  let rejectPending;
  let finishMetadata;
  let cellReads = 0;
  const binaryCell = {
    get binary() {
      cellReads++;
      return "YmluYXJ5";
    },
    truncated: false,
  };
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (command === "database_connect") return { handle: "database-qa", info: { version: "QA" } };
    if (command === "database_disconnect" && rejectPending) {
      rejectPending(new Error("DB_DISCONNECTED"));
      rejectPending = null;
    }
    if (command === "database_request") {
      if (args.request.op === "query" && suspend)
        return new Promise((resolve, reject) => {
          rejectPending = reject;
        });
      if (["query", "explain"].includes(args.request.op) && failQuery)
        throw new Error(String(failQuery));
      if (args.request.op === "query")
        return {
          columns: [{ name: args.request.sql === "SELECT 2" ? "second" : "value", type: "BINARY" }],
          rows: [[binaryCell]],
          more: args.request.sql === "SELECT 2" && args.request.offset === 0,
        };
      if (args.request.op === "browse" && args.request.view === "catalogs")
        return {
          columns: [{ name: "TABLE_CAT", type: "VARCHAR" }],
          rows: [["metadata_db"], ["information_schema"]],
        };
      if (args.request.op === "browse" && args.request.view === "table")
        return {
          columns: [{ name: "preview", type: "VARCHAR" }],
          rows: [["table data"]],
          table: { columns: [{ name: "preview" }], keys: [], editable: false },
          more: args.request.offset === 0,
        };
      if (args.request.op === "browse" && args.request.view === "columns") {
        if (args.request.table === "restricted") throw new Error("DB_SQL:1142:42000");
        if (args.request.table === "slow_table")
          return new Promise((resolve) => {
            finishMetadata = resolve;
          });
        if (args.request.table === "tb_resources")
          return {
            columns: ["TABLE_CAT", "TABLE_NAME", "COLUMN_NAME", "TYPE_NAME", "COLUMN_DEF"].map(
              (name) => ({ name, type: "VARCHAR" }),
            ),
            rows: [
              ["ai_resource", "tb_resources", "resource_id", "BIGINT", "private-default"],
              ["ai_resource", "tb_resources", "title", "VARCHAR", null],
              ["other_db", "tb_resources", "unrelated", "VARCHAR", null],
            ],
          };
        return { columns: [{ name: "COLUMN_NAME", type: "VARCHAR" }], rows: [["id"]] };
      }
      if (args.request.op === "browse" && args.request.view === "tables")
        return {
          columns: [
            { name: "TABLE_NAME", type: "VARCHAR" },
            { name: "TABLE_CAT", type: "VARCHAR" },
          ],
          rows: [
            ["qa_table", "metadata_db"],
            ["other_table", "metadata_db"],
          ],
        };
      if (args.request.op === "writable") return { writable: args.request.enabled };
      return { columns: [], rows: [], pending: false };
    }
    return null;
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const render = (active) =>
    act(async () =>
      root.render(
        React.createElement(
          SettingsProvider,
          null,
          React.createElement(
            DeskContext.Provider,
            { value: { host: { active: false }, ask: (v) => asked.push(v) } },
            React.createElement(
              ResourceContext.Provider,
              { value: resources },
              React.createElement(DatabaseWorkspace, { config, active, password: "" }),
            ),
          ),
        ),
      ),
    );
  const button = (text) =>
    [...document.querySelectorAll("button")].find((button) => button.textContent === text);
  const click = (text) => act(async () => button(text).click());
  try {
    const change = async (control, value) =>
      act(async () => {
        const input = control.tagName === "INPUT";
        Object.getOwnPropertyDescriptor(
          input ? window.HTMLInputElement.prototype : window.HTMLSelectElement.prototype,
          "value",
        ).set.call(control, value);
        control.dispatchEvent(new window.Event(input ? "input" : "change", { bubbles: true }));
      });
    await render(true);
    assert.equal(document.querySelector(".database-query-menu"), null);
    for (const text of ["Copy SQL", "Discard SQL changes"])
      assert.ok(button(text).closest(".database-query-actions"));
    await click("Connect");
    assert.ok(button("Disconnect"));
    const editorDeadline = Date.now() + 5000;
    while (!globalThis.databaseEditorProps && Date.now() < editorDeadline)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    assert.ok(globalThis.databaseEditorProps, "The lazy SQL editor must finish loading");
    await click("Execute SQL");
    const toggle = document.querySelector(".db-result-toggle");
    await act(async () => toggle.click());
    assert.equal(document.querySelector(".database-query").hidden, true);
    const requestCount = calls.length;
    await act(async () =>
      toggle.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }),
      ),
    );
    assert.equal(calls.length, requestCount);
    await act(async () =>
      toggle.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    assert.equal(document.querySelector(".database-query").hidden, false);
    const reads = cellReads;
    assert.ok(reads > 0);
    await act(async () => globalThis.databaseEditorProps.change("SELECT 'draft'"));
    assert.equal(cellReads, reads, "Editing SQL must not rerender unchanged result cells");
    await act(async () =>
      document.querySelector('.database-tree-scope[title="metadata_db"]').click(),
    );
    await click("qa_table");
    const menu = document.querySelector(".database-object-menu");
    await act(async () => menu.click());
    assert.equal(menu.getAttribute("aria-expanded"), "true");
    await act(async () =>
      document
        .querySelector(".database-object-popup")
        .dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true })),
    );
    assert.equal(menu.getAttribute("aria-expanded"), "true");
    await act(async () =>
      button("Copy SQL").dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true })),
    );
    assert.equal(menu.getAttribute("aria-expanded"), "false");
    await act(async () => menu.click());
    await act(async () => {
      document.activeElement.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    assert.equal(menu.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, menu);
    assert.equal(globalThis.databaseEditorProps.document.text, "SELECT 'draft'");
    const originalResult = document.querySelector(".database-results td").textContent;
    await act(async () =>
      button("qa_table").dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })),
    );
    assert.equal(document.querySelector(".database-results td").textContent, "table data");
    assert.equal(globalThis.databaseEditorProps.document.text, "SELECT 'draft'");
    await click("Structure");
    assert.equal(document.querySelector(".database-results td").textContent, "id");
    await click("Data");
    await click("Next page");
    assert.equal(
      calls.filter((call) => call.args?.request?.view === "table").at(-1).args.request.offset,
      200,
    );
    assert.match(document.querySelector(".db-row-range").textContent, /201/);
    const filterColumn = document.querySelector(".database-table-filter select");
    const filterValue = document.querySelector(".database-table-filter input");
    await change(filterColumn, "preview");
    await change(filterValue, "draft");
    await click("Apply filter");
    assert.equal(
      calls.filter((call) => call.args?.request?.view === "table").at(-1).args.request.filters[0]
        .value,
      "draft",
    );
    await act(async () => document.querySelectorAll(".database-object-menu")[1].click());
    await click("View structure");
    await click("Data");
    assert.deepEqual(
      calls.filter((call) => call.args?.request?.view === "table").at(-1).args.request.filters,
      [],
    );
    assert.equal(document.querySelector(".database-table-filter input").value, "");
    assert.equal(databaseDetail().table, "other_table");
    assert.equal(databaseDetail().columns[0].name, "preview");
    assert.doesNotMatch(resources.get("database").attachment().text, /table data/);
    await act(async () => document.querySelector('[role="tab"]').click());
    assert.equal(document.querySelector(".database-results td").textContent, originalResult);
    assert.equal(databaseDetail().columns, undefined);
    await act(async () =>
      globalThis.databaseEditorProps.change(
        "SELECT * FROM `ai_resource`.`tb_resources` WHERE title='private-title'",
      ),
    );
    const beforeGeneration = calls.length;
    await click("Generate query");
    const generated = asked.at(-1).source;
    assert.equal(generated.title, "MySQL · ai_resource.tb_resources");
    const context = JSON.parse(generated.text);
    assert.equal(context.database, "ai_resource");
    assert.equal(context.table, "tb_resources");
    assert.deepEqual(context.columns, [
      { name: "resource_id", type: "BIGINT" },
      { name: "title", type: "VARCHAR" },
    ]);
    assert.doesNotMatch(generated.text, /other_table|preview|table data|private-|unrelated|SELECT/);
    assert.deepEqual(
      calls
        .slice(beforeGeneration)
        .filter(({ command }) => command === "database_request")
        .map(({ args }) => args.request),
      [
        {
          op: "browse",
          view: "columns",
          catalog: "ai_resource",
          schema: "",
          table: "tb_resources",
        },
      ],
    );
    assert.equal(databaseDetail().table, undefined);
    await act(async () =>
      globalThis.databaseEditorProps.change("SELECT * FROM metadata_db.other_table"),
    );
    const beforeCache = calls.length;
    await click("Generate query");
    assert.deepEqual(JSON.parse(asked.at(-1).source.text).columns, [
      { name: "preview", type: "VARCHAR" },
    ]);
    assert.equal(
      calls.slice(beforeCache).some(({ command }) => command === "database_request"),
      false,
    );
    assert.doesNotMatch(asked.at(-1).source.text, /table data/);
    await act(async () =>
      globalThis.databaseEditorProps.change("SELECT * FROM other_db.other_table"),
    );
    await click("Generate query");
    assert.equal(JSON.parse(asked.at(-1).source.text).database, "other_db");
    assert.doesNotMatch(asked.at(-1).source.text, /preview|table data/);
    await act(async () =>
      globalThis.databaseEditorProps.change("SELECT * FROM metadata_db.restricted"),
    );
    await click("Generate query");
    assert.equal(JSON.parse(asked.at(-1).source.text).table, "restricted");
    assert.doesNotMatch(asked.at(-1).source.text, /DB_SQL|1142|columns|preview/);
    assert.match(document.querySelector('[role="alert"]').textContent, /1142/);
    await act(async () =>
      globalThis.databaseEditorProps.change("SELECT * FROM metadata_db.slow_table"),
    );
    const beforeSwitch = asked.length;
    await click("Generate query");
    assert.ok(finishMetadata);
    await act(async () =>
      document.querySelector('.database-view-tabs [title="metadata_db.other_table"]').click(),
    );
    await act(async () => finishMetadata({ columns: [], rows: [] }));
    assert.equal(asked.length, beforeSwitch, "A delayed lookup must not open on the object tab");
    await act(async () => document.querySelector('[role="tab"]').click());
    await act(async () =>
      globalThis.databaseEditorProps.change(
        "SELECT value FROM audit_events WHERE name='customer' AND id=321",
      ),
    );
    await click("Execute SQL");
    await click("Analyze query");
    const analyzed = asked.at(-1).source.text;
    assert.match(analyzed, /SELECT value FROM audit_events/);
    assert.match(analyzed, /"name": "value"/);
    assert.doesNotMatch(
      analyzed,
      /other_table|preview|metadata_db|table data|customer|321|binaryCell/,
    );
    assert.equal(databaseDetail().table, undefined);
    assert.equal(databaseDetail().columns[0].name, "value");
    await click("Generate query");
    const executedContext = JSON.parse(asked.at(-1).source.text);
    assert.equal(executedContext.table, "audit_events");
    assert.equal(executedContext.columns[0].name, "value");
    assert.doesNotMatch(asked.at(-1).source.text, /customer|321|binaryCell|other_table/);
    await act(async () => globalThis.databaseEditorProps.change("SELECT 'draft'"));
    await click("Generate query");
    assert.doesNotMatch(asked.at(-1).source.text, /table|columns|preview|audit_events|draft|value/);
    await click("Analyze query");
    assert.doesNotMatch(asked.at(-1).source.text, /columns|duration|rowsShown|other_table|preview/);
    assert.equal(databaseDetail().columns, undefined);
    await act(async () => menu.click());
    await click("Generate SELECT");
    await click("Cancel");
    assert.equal(globalThis.databaseEditorProps.document.text, "SELECT 'draft'");
    await act(async () => menu.click());
    await click("Generate SELECT");
    await click("Confirm");
    assert.equal(
      globalThis.databaseEditorProps.document.text,
      "SELECT * FROM `metadata_db`.`qa_table`",
    );
    await click("Generate query");
    const fromMenu = JSON.parse(asked.at(-1).source.text);
    assert.equal(fromMenu.database, "metadata_db");
    assert.equal(fromMenu.table, "qa_table");
    assert.deepEqual(fromMenu.columns, [{ name: "id" }]);
    const checkbox = [...document.querySelectorAll('input[type="checkbox"]')][0];
    assert.equal(checkbox.checked, false);
    await act(async () => checkbox.click());
    await act(async () => globalThis.databaseEditorProps.change("SET @qa_value = 1"));
    const before = calls.filter((call) => call.args?.request?.op === "query").length;
    await click("Execute SQL");
    assert.equal(calls.filter((call) => call.args?.request?.op === "query").length, before);
    assert.equal(document.querySelector(".database-confirm-dialog").open, true);
    failQuery = "DB_SQL:1064:42000";
    await click("Confirm");
    assert.match(document.querySelector('[role="alert"]').textContent, /1064/);
    assert.equal(databaseDetail().columns, undefined);
    await click("Analyze query");
    assert.doesNotMatch(asked.at(-1).source.text, /columns|duration|rowsShown|other_table|preview/);
    assert.equal(globalThis.databaseEditorProps.document.text, "SET @qa_value = 1");
    assert.equal(button("Commit transaction").disabled, false);
    assert.equal(checkbox.disabled, true);
    const transactions = calls.filter((call) =>
      ["commit", "rollback"].includes(call.args?.request?.op),
    ).length;
    await act(async () => menu.click());
    await click("View data");
    await click("Structure");
    assert.equal(
      calls.filter((call) => ["commit", "rollback"].includes(call.args?.request?.op)).length,
      transactions,
    );
    assert.equal(button("Commit transaction").disabled, false);
    await act(async () => document.querySelector('[role="tab"]').click());
    await click("Roll back transaction");
    await click("Confirm");
    assert.equal(button("Commit transaction").disabled, true);
    const disconnects = calls.filter((call) => call.command === "database_disconnect").length;
    await render(false);
    assert.equal(document.querySelector('section[aria-label="Database workbench"]').hidden, true);
    assert.equal(
      calls.filter((call) => call.command === "database_disconnect").length,
      disconnects,
    );
    assert.equal(globalThis.databaseEditorProps.document.text, "SET @qa_value = 1");
    assert.ok(calls.some((call) => call.command === "database_guard" && call.args.dirty));
    await render(true);
    const executions = calls.filter((call) => call.args?.request?.op === "query").length;
    await click("Query history");
    const search = document.querySelector(".database-history-dialog input");
    await change(search, "no such statement");
    assert.equal(document.querySelector(".database-history-entry"), null);
    await change(search, "select 1");
    await click("Open in new query");
    assert.equal(document.querySelectorAll(".database-query-tab").length, 2);
    assert.equal(globalThis.databaseEditorProps.document.text, "SELECT 1");
    assert.equal(calls.filter((call) => call.args?.request?.op === "query").length, executions);
    await act(async () => document.querySelector('[aria-label="Close query 2"]').click());
    assert.equal(globalThis.databaseEditorProps.document.text, "SET @qa_value = 1");
    const revision = globalThis.databaseEditorProps.document.id;
    await click("Discard SQL changes");
    await click("Confirm");
    assert.equal(globalThis.databaseEditorProps.document.text, "SELECT 1");
    assert.notEqual(globalThis.databaseEditorProps.document.id, revision);
    await act(async () => checkbox.click());
    failQuery = false;
    suspend = true;
    await click("Execute SQL");
    assert.ok(button("Cancel query"));
    await click("Cancel query");
    assert.match(document.querySelector('[role="alert"]').textContent, /cancelled.*closed/i);
    assert.ok(button("Connect"));
    assert.equal(document.querySelector(".database-results td"), null);
    suspend = false;
    await click("Connect");
    failQuery = "DB_TIMEOUT";
    await click("Execute SQL");
    assert.ok(button("Connect"));
    assert.equal(button("Disconnect"), undefined);
    assert.match(document.querySelector('[role="alert"]').textContent, /timed out.*closed/i);
    assert.equal(globalThis.databaseEditorProps.document.text, "SELECT 1");
    failQuery = false;
    assert.equal(resources.has("database"), false);
    await click("Connect");
    assert.equal(databaseDetail().columns, undefined);
    await act(async () => globalThis.databaseEditorProps.change("SELECT 1; SELECT 2"));
    await change(document.querySelector(".database-query-actions select"), "all");
    await click("Execute SQL");
    const resultChoice = document.querySelector(".database-result-tabs select");
    assert.equal(resultChoice.value, "1");
    assert.equal(databaseDetail().columns[0].name, "second");
    assert.equal(button("Next page").disabled, false);
    await click("Next page");
    assert.equal(resultChoice.value, "1");
    assert.equal(databaseDetail().columns[0].name, "second");
    assert.equal(
      calls.filter((call) => call.args?.request?.op === "query").at(-1).args.request.sql,
      "SELECT 2",
    );
    await change(resultChoice, "0");
    assert.equal(databaseDetail().columns[0].name, "value");
    assert.equal(button("Previous page").disabled, true);
    await change(resultChoice, "1");
    failQuery = "DB_SQL:1064:42000";
    await click("Next page");
    assert.equal(databaseDetail().columns, undefined);
    await click("Analyze query");
    assert.doesNotMatch(asked.at(-1).source.text, /columns|duration|rowsShown/);
    failQuery = false;
    await act(async () => globalThis.databaseEditorProps.change("SELECT 1"));
    await click("Execute SQL");
    assert.equal(databaseDetail().columns[0].name, "value");
    failQuery = "DB_SQL:1064:42000";
    await click("Explain plan");
    assert.equal(databaseDetail().columns, undefined);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.databaseEditorProps;
  }
});
