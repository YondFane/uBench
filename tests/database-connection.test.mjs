import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("Database connection setup, validation and test feedback", async (context) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  const server = await createTestServer();
  const { DatabaseConnectionDialog } = await server.ssrLoadModule(
    "/src/components/DatabaseConnectionDialog.tsx",
  );
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const calls = [];
  const saved = [];
  const config = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "",
    kind: "elasticsearch",
    host: "127.0.0.1",
    port: 9200,
    database: "",
    username: "elastic",
    tls: false,
    ca_file: "",
    credential_id: null,
  };
  const credential = "22222222-2222-4222-8222-222222222222";
  let failure;
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (command === failure?.command) throw new Error(failure.code);
    if (command === "database_connect") return { handle: "qa" };
    if (command === "database_disconnect") return null;
    if (command === "database_credential") return credential;
    assert.fail(command);
  });
  const inputFor = (label) =>
    [...document.querySelectorAll("label")]
      .find((item) => item.textContent === label)
      ?.querySelector("input");
  const setInput = async (input, value) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(
        input,
        value,
      );
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };
  const button = (label) =>
    [...document.querySelectorAll("button")].find((item) => item.textContent === label);
  const render = async (language, patch = {}) =>
    act(async () => {
      setUiLanguage(language);
      root.render(
        React.createElement(DatabaseConnectionDialog, {
          key: `${language}:${JSON.stringify(patch)}`,
          connection: { ...config, ...patch },
          ssh: [],
          workspaceId: "qa",
          save(next, password) {
            saved.push({ next, password });
            return true;
          },
          close() {},
          report() {},
        }),
      );
    });
  try {
    await context.test("each database type pairs its name with a distinct icon", async () => {
      await render("en");
      const labels = [...document.querySelectorAll(".db-engines label")];
      const paths = new Set();
      for (const label of labels) {
        const kind = label.querySelector("input").value;
        const icon = label.querySelector("svg.database-icon");
        assert.equal(icon.dataset.engine, kind);
        assert.equal(icon.getAttribute("aria-hidden"), "true");
        assert.equal(label.textContent.trim().toLowerCase(), kind);
        const path = icon.querySelector("path").getAttribute("d");
        assert.ok(path);
        paths.add(path);
      }
      assert.equal(paths.size, 5);
    });
    await context.test(
      "Elasticsearch normalizes addresses before tests and credential saves in both languages",
      async () => {
        for (const language of ["zh-Hans", "en"]) {
          const labels =
            language === "en"
              ? {
                  host: "Host address",
                  port: "Port",
                  tls: "Enable TLS",
                  test: "Test connection",
                  password: "Password",
                  remember: "Remember password (system credential store)",
                }
              : {
                  host: "主机地址",
                  port: "端口",
                  tls: "启用 TLS",
                  test: "测试连接",
                  password: "密码",
                  remember: "记住密码（系统凭据库）",
                };
          await render(language);
          const host = inputFor(labels.host);
          await setInput(host, "https://es.example.com");
          await act(async () =>
            host.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })),
          );
          assert.equal(host.value, "es.example.com");
          assert.equal(inputFor(labels.port).value, "443");
          assert.equal(inputFor(labels.tls).checked, true);
          await setInput(inputFor(labels.port), "9243");
          await act(async () => button(labels.test).click());
          const connect = calls.findLast((call) => call.command === "database_connect");
          assert.deepEqual(connect.args.config, {
            ...config,
            name: "Elasticsearch es.example.com:9243",
            host: "es.example.com",
            port: 9243,
            tls: true,
          });
          assert.equal(calls.at(-1).command, "database_disconnect");
          assert.match(document.querySelector('[role="status"]').textContent, /\d+ (ms|毫秒)/);

          await setInput(host, "https://user:secret@es.example.com");
          assert.equal(document.querySelector('[role="status"]'), null);
          const count = calls.length;
          await act(async () => button(labels.test).click());
          assert.equal(calls.length, count);
          assert.match(document.querySelector('[role="alert"]').textContent, /HTTP\/HTTPS/);
          assert.doesNotMatch(document.querySelector('[role="alert"]').textContent, /secret/);
          await setInput(host, "es.example.com");
          await setInput(inputFor(labels.port), "0");
          await act(async () => button(labels.test).click());
          assert.match(document.querySelector('[role="alert"]').textContent, /65535/);
          assert.equal(calls.length, count);

          await setInput(host, "http://127.0.0.1:9200/");
          await setInput(inputFor(labels.password), "fixture-password");
          await act(async () => inputFor(labels.remember).click());
          await act(async () =>
            document
              .querySelector("form")
              .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
          );
          const stored = calls.at(-1);
          assert.equal(stored.command, "database_credential");
          assert.equal(stored.args.config.host, "127.0.0.1");
          assert.equal(stored.args.config.port, 9200);
          assert.equal(stored.args.config.tls, false);
          assert.equal(saved.at(-1).next.credential_id, credential);
          assert.equal(saved.at(-1).password, "");
          assert.equal(saved.at(-1).next.name, "Elasticsearch 127.0.0.1:9200");
        }
        await render("en", { kind: "mysql", port: 3306, host: "https://sql.example.com" });
        const count = calls.length;
        await act(async () => button("Test connection").click());
        assert.equal(calls.length, count);
        assert.match(
          document.querySelector('[role="alert"]').textContent,
          /Invalid database connection/,
        );
      },
    );
    const click = async (label) => act(async () => button(label).click());
    const selectKind = async (kind) =>
      act(async () => document.querySelector(`input[value="${kind}"]`).click());
    const field = (name) => document.querySelector(`[name="${name}"]`);
    const alert = () => document.querySelector('[role="alert"]')?.textContent;
    await context.test(
      "Production protection survives engine switches and requires the old name to remove",
      async () => {
        await render("en", { name: "Customer data", environment: "production" });
        await selectKind("mysql");
        assert.equal(field("environment").value, "production");
        await selectKind("elasticsearch");
        await act(async () => {
          field("environment").value = "test";
          field("environment").dispatchEvent(new window.Event("change", { bubbles: true }));
        });
        const approval = document.querySelector(".db-environment-setting input");
        assert.equal(button("Save connection").disabled, true);
        await setInput(approval, "Wrong");
        assert.equal(button("Save connection").disabled, true);
        await setInput(approval, "Customer data");
        assert.equal(button("Save connection").disabled, false);
        await click("Save connection");
        assert.equal(saved.at(-1).next.environment, "test");
      },
    );
    await context.test(
      "Switching engines isolates credentials and restores drafts, including custom ports",
      async () => {
        await render("en", { credential_id: credential });
        await setInput(field("port"), "9243");
        await setInput(field("password"), "private");
        await selectKind("postgresql");
        assert.equal(field("port").value, "5432");
        assert.equal(field("password").value, "");
        await click("Test connection");
        const connect = calls.at(-2).args;
        assert.equal(connect.config.credential_id, null);
        assert.equal(connect.config.username, "");
        assert.equal(connect.password, null);
        await selectKind("oracle");
        assert.equal(document.querySelector('[role="status"]'), null);
        const before = calls.length;
        await click("Save connection");
        assert.match(alert(), /Oracle service/);
        assert.equal(document.activeElement, field("database"));
        assert.equal(field("database").getAttribute("aria-invalid"), "true");
        await selectKind("mongodb");
        await setInput(field("auth_source"), "");
        await click("Test connection");
        assert.match(alert(), /admin/);
        assert.equal(document.activeElement, field("auth_source"));
        assert.equal(calls.length, before);
        await selectKind("elasticsearch");
        assert.equal(field("port").value, "9243");
        assert.equal(field("password").value, "private");
        assert.equal(inputFor("Remember password (system credential store)").checked, true);
      },
    );
    await context.test(
      "Switching auth mode never sends a basic password as an API key",
      async () => {
        await render("en", { name: "elastic auth", credential_id: credential });
        await setInput(field("password"), "secret");
        await act(async () => {
          const mode = field("auth_mode");
          mode.value = "api_key";
          mode.dispatchEvent(new window.Event("change", { bubbles: true }));
        });
        assert.equal(field("password").value, "");
        assert.equal(inputFor("Username"), undefined);
        const before = calls.length;
        await click("Test connection");
        assert.equal(calls.length, before);
        assert.match(alert(), /API key/i);
        await setInput(field("password"), "fixture-key");
        await click("Test connection");
        assert.equal(calls.at(-2).args.config.credential_id, null);
        assert.equal(calls.at(-2).args.password, "fixture-key");
      },
    );
    await context.test(
      "Errors replace success, focus the field and offer component management",
      async () => {
        await render("en", { kind: "mysql", port: 3306, credential_id: credential });
        await act(async () => inputFor("Remember password (system credential store)").click());
        await click("Test connection");
        assert.equal(calls.at(-2).args.config.credential_id, null);
        failure = { command: "database_disconnect", code: "fixture-secret" };
        await click("Test connection");
        assert.equal(document.querySelector('[role="status"]'), null);
        assert.match(alert(), /could not be closed/);
        assert.doesNotMatch(alert(), /fixture-secret/);
        failure = { command: "database_connect", code: "DB_SQL:1045:28000" };
        await click("Test connection");
        assert.equal(document.activeElement, field("password"));
        await setInput(field("password"), "revised");
        assert.equal(alert(), undefined);
        failure = { command: "database_connect", code: "DB_COMPONENT_MISSING" };
        await click("Test connection");
        assert.ok(button("Database components"));
        assert.match(alert(), /Java/);
      },
    );
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
