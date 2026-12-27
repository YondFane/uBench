import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

const config = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Redis QA",
  host: "127.0.0.1",
  port: 6379,
  db: 0,
  username: "",
  tls: false,
  ca_file: "",
  server_name: "",
  ssh_host: "",
  credential_id: null,
};
async function setup() {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLDialogElement",
    "Node",
    "localStorage",
  ])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const focus = dom.window.HTMLElement.prototype.focus;
  dom.window.HTMLElement.prototype.focus = function (...args) {
    const modal = document.querySelector("dialog[open]");
    if (!modal || modal.contains(this)) focus.apply(this, args);
  };
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createTestServer({
    plugins: [
      {
        name: "redis-test-editor",
        enforce: "pre",
        resolveId(id) {
          if (id.endsWith("/FileEditor")) return "\0redis-editor";
        },
        load(id) {
          if (id === "\0redis-editor")
            return `import React from 'react'; export function CodeEditor(props) { globalThis.redisEditorProps = props; return React.createElement('textarea', { readOnly: props.document.readonly, value: props.document.text, onChange: event => props.change(event.target.value) }); }`;
        },
      },
    ],
  });
  const { RedisWorkspace } = await server.ssrLoadModule("/src/components/RedisWorkspace.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  setUiLanguage("en");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  return {
    dom,
    server,
    root,
    RedisWorkspace,
    async cleanup() {
      await act(async () => root.unmount());
      clearMocks();
      await server.close();
      dom.window.close();
      delete globalThis.redisEditorProps;
    },
  };
}
function button(text, scope = document) {
  const result = [...scope.querySelectorAll("button")].find((item) => item.textContent === text);
  assert.ok(
    result,
    `Missing button ${text}; available: ${[...scope.querySelectorAll("button")].map((item) => item.textContent).join(" | ")}`,
  );
  return result;
}
test("Redis workbench starts read-only, retains hidden drafts and prevents conflicting saves or accidental disconnects", async () => {
  const view = await setup();
  const key = {
    data: Buffer.from("key").toString("base64"),
    text: "key",
    size: 3,
    truncated: false,
  };
  const calls = [];
  let conflict = true;
  let binaryStage = false;
  const binaryKey = {
    data: Buffer.from([0, 255]).toString("base64"),
    text: null,
    size: 2,
    truncated: false,
  };
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (command === "redis_connect") return { handle: "connection", db: 0 };
    if (command === "redis_reconnect") return { handle: "reconnected", db: 0 };
    if (command === "redis_request") {
      if (args.request.op === "console")
        return { result: { text: "redis_version:7.4.0", data: "", size: 20, truncated: false } };
      if (args.request.op === "scan")
        return {
          cursor: "0",
          entries: [
            { key, kind: "string", ttl: 50000 },
            { key, kind: "string", ttl: 50000 },
            ...(binaryStage ? [{ key: binaryKey, kind: "hash", ttl: -1 }] : []),
          ],
        };
      if (args.request.op === "read" && args.request.key === binaryKey.data)
        return { kind: "hash", ttl: -1, db: 0, size: 1, items: [], cursor: "0" };
      if (args.request.op === "read")
        return {
          kind: "string",
          ttl: 50000,
          db: 0,
          size: 8,
          value: {
            data: Buffer.from("original").toString("base64"),
            text: "original",
            size: 8,
            truncated: false,
          },
          version: "a".repeat(64),
        };
      if (args.request.op === "save") {
        if (conflict) throw new Error("REDIS_CONFLICT");
        return { version: "b".repeat(64) };
      }
    }
    if (
      ["redis_writable", "redis_guard", "redis_disconnect"].includes(command) ||
      command.startsWith("plugin:event|")
    )
      return null;
    throw new Error(`Unexpected command ${command}`);
  });
  const { DeskContext, ResourceContext } = await view.server.ssrLoadModule(
    "/src/components/workbench/Bridge.tsx",
  );
  const resources = new Map();
  const render = (active) => {
    const props = { config, active, password: "temporary-secret", consumed() {} };
    const panel = React.createElement(view.RedisWorkspace, props);
    const content = React.createElement(ResourceContext.Provider, { value: resources }, panel);
    return act(async () => {
      view.root.render(React.createElement(DeskContext.Provider, { value: {} }, content));
    });
  };
  try {
    await render(true);
    assert.equal(document.querySelectorAll(".redis-toolbar .wb-assist").length, 0);
    assert.equal(
      calls.filter((call) => call.command === "redis_connect").length,
      0,
      "Restoring a profile never connects automatically",
    );
    await act(async () => button("Connect").click());
    assert.equal(
      calls.find((call) => call.command === "redis_connect").args.password,
      "temporary-secret",
    );
    assert.equal(
      document.querySelectorAll(".redis-key").length,
      1,
      "SCAN duplicates are deduplicated",
    );
    assert.equal(document.querySelector('input[type="checkbox"]').checked, false);
    await act(async () => document.querySelector(".redis-key").click());
    for (let attempt = 0; attempt < 30 && !globalThis.redisEditorProps; attempt++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    assert.equal(globalThis.redisEditorProps.document.readonly, true);
    assert.equal(document.querySelectorAll(".redis-toolbar .wb-assist").length, 0);
    assert.deepEqual(JSON.parse(resources.get("redis").attachment().text), {
      db: 0,
      connected: true,
      scanned: 1,
      kind: "string",
      ttlMs: 50000,
      size: 8,
    });
    assert.equal(button("Save").disabled, true);
    await act(async () => document.querySelector('input[type="checkbox"]').click());
    assert.equal(globalThis.redisEditorProps.document.readonly, false);
    await act(async () => globalThis.redisEditorProps.change("retained edit"));
    await act(async () => button("Save").click());
    assert.match(document.body.textContent, /Redis data changed/);
    assert.equal(globalThis.redisEditorProps.document.text, "retained edit");
    assert.equal(localStorage.length, 0, "Redis values and passwords never enter local storage");
    await render(false);
    assert.equal(document.querySelector(".redis-workspace").hidden, true);
    await render(true);
    assert.equal(globalThis.redisEditorProps.document.text, "retained edit");
    await act(async () => button("Disconnect").click());
    const dialog = document.querySelector("dialog[open]");
    assert.ok(dialog);
    assert.equal(calls.filter((call) => call.command === "redis_disconnect").length, 0);
    await act(async () => button("Cancel", dialog).click());
    conflict = false;
    await act(async () => button("Save").click());
    const save = calls.find(
      (call) => call.command === "redis_request" && call.args.request.op === "save",
    );
    assert.equal(save.args.request.db, 0);
    assert.equal(save.args.request.expected, "a".repeat(64));
    assert.equal(save.args.request.value, Buffer.from("retained edit").toString("base64"));
    assert.equal(button("Save").disabled, true);
    binaryStage = true;
    await act(async () => button("Reconnect").click());
    assert.equal(
      calls.find((call) => call.command === "redis_reconnect").args.handle,
      "connection",
    );
    assert.equal(document.querySelector('input[type="checkbox"]').checked, false);
    await act(async () => document.querySelector('input[type="checkbox"]').click());
    await act(async () => document.querySelector('button[title="00 ff"]').click());
    await act(async () => button("Add field").click());
    await act(async () => button("Create").click());
    await act(async () => button("Save").click());
    const binaryWrite = calls
      .filter((call) => call.command === "redis_request" && call.args.request.op === "save")
      .at(-1);
    assert.equal(
      binaryWrite.args.request.key,
      binaryKey.data,
      "Adding a field retains the binary key identity",
    );
    assert.equal(binaryWrite.args.request.field, "");
    await act(async () => button("Disconnect").click());
    assert.equal(calls.filter((call) => call.command === "redis_disconnect").length, 1);
    assert.ok(button("Connect"));
  } finally {
    await view.cleanup();
  }
});
test("a Redis connection completed after unmount is immediately disconnected", async () => {
  const view = await setup();
  let resolve;
  const closed = [];
  mockIPC((command, args) => {
    if (command === "redis_connect")
      return new Promise((done) => {
        resolve = done;
      });
    if (command === "redis_disconnect") closed.push(args.handle);
    return null;
  });
  try {
    await act(async () =>
      view.root.render(
        React.createElement(view.RedisWorkspace, {
          config,
          active: true,
          password: "",
          consumed() {},
        }),
      ),
    );
    await act(async () => button("Connect").click());
    await act(async () => view.root.unmount());
    await act(async () => resolve({ handle: "late-connection", db: 0 }));
    assert.deepEqual(closed, ["late-connection"]);
  } finally {
    await view.cleanup();
  }
});

test("binary Redis values show descriptors and readable text without enabling edits or rendering markup", async () => {
  const view = await setup();
  const bytes = Buffer.concat([
    Buffer.from(
      readFileSync(new URL("./fixtures/redis-auth-info.base64", import.meta.url), "utf8").trim(),
      "base64",
    ),
    Buffer.from('<img src="x" onerror="alert(1)">'),
  ]);
  const key = { data: "YmluYXJ5", text: "binary", size: 6, truncated: false };
  const writes = [];
  mockIPC((command, args) => {
    if (command === "redis_connect") return { handle: "binary", db: 0 };
    if (command === "redis_request") {
      const op = args.request.op;
      if (op === "console")
        return { result: { text: "", data: "", size: 0, truncated: false }, elapsed: 0 };
      if (op === "scan") return { cursor: "0", entries: [{ key, kind: "string", ttl: -1 }] };
      if (op === "read")
        return {
          kind: "string",
          ttl: -1,
          db: 0,
          size: bytes.length,
          value: {
            data: bytes.toString("base64"),
            text: null,
            size: bytes.length,
            truncated: false,
          },
        };
      if (op === "save") writes.push(args.request);
    }
    return null;
  });
  try {
    await act(async () =>
      view.root.render(
        React.createElement(view.RedisWorkspace, {
          config,
          active: true,
          password: "",
          consumed() {},
        }),
      ),
    );
    await act(async () => button("Connect").click());
    await act(async () => document.querySelector(".redis-key").click());
    const section = document.querySelector('[aria-label="Serialization information"]');
    assert.ok(section);
    assert.match(section.textContent, /com.core.AuthInfo/);
    assert.match(section.textContent, /java.lang.String\[\]/);
    assert.match(section.textContent, /示例用户/);
    assert.match(section.querySelector("pre").textContent, /<img/);
    assert.equal(section.querySelector("img"), null);
    assert.match(document.querySelector(".redis-binary-preview pre").textContent, /^ac ed 00 05/);
    assert.equal(document.querySelector(".redis-editor"), null);
    await act(async () => document.querySelector('input[type="checkbox"]').click());
    assert.equal(document.querySelector(".redis-editor"), null);
    assert.deepEqual(writes, []);
  } finally {
    await view.cleanup();
  }
});

const blob = (text) => ({
  data: Buffer.from(text).toString("base64"),
  text,
  size: Buffer.byteLength(text),
  truncated: false,
});
async function inputValue(view, label, text) {
  const input = document.querySelector(`input[aria-label="${label}"], input[id="${label}"]`);
  assert.ok(input, `Missing input ${label}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(view.dom.window.HTMLInputElement.prototype, "value").set.call(
      input,
      text,
    );
    input.dispatchEvent(new view.dom.window.Event("input", { bubbles: true }));
  });
}
async function mountConnected(view, request) {
  mockIPC((command, args) => {
    if (command === "redis_connect") return { handle: "layout", db: 0 };
    if (command === "redis_request") {
      if (args.request.op === "console") return { result: blob(""), elapsed: 1 };
      return request(args.request);
    }
    return null;
  });
  await act(async () =>
    view.root.render(
      React.createElement(view.RedisWorkspace, {
        config,
        active: true,
        password: "",
        consumed() {},
      }),
    ),
  );
  await act(async () => button("Connect").click());
}
async function waitEditor() {
  for (let attempt = 0; attempt < 30 && !globalThis.redisEditorProps; attempt++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  assert.ok(globalThis.redisEditorProps);
}

test("Java-serialized Hash values and collection members show readable previews using their original bytes", async () => {
  const view = await setup();
  const binary = (data) => ({
    data,
    text: null,
    size: Buffer.from(data, "base64").length,
    truncated: false,
  });
  const interval = binary(
    "rO0ABXNyABFqYXZhLmxhbmcuSW50ZWdlchLioKT3gYc4AgABSQAFdmFsdWV4cgAQamF2YS5sYW5nLk51bWJlcoaslR0LlOCLAgAAeHAAAAcI",
  );
  const auth = binary(
    readFileSync(new URL("./fixtures/redis-auth-info.base64", import.meta.url), "utf8").trim(),
  );
  const expiration = binary("rO0ABXQAFWV4cGlyZXM6bG9jYWwtZml4dHVyZQ==");
  const field = blob("maxInactiveInterval");
  const items = {
    hash: [field, interval, blob("sessionAttr"), auth],
    set: [expiration],
    list: [expiration],
    zset: [expiration, blob("42")],
  };
  const keys = Object.keys(items).map((kind) => ({ key: blob(kind), kind, ttl: -1 }));
  const calls = [];
  const table = () => document.querySelector(".redis-members tbody");
  const selectKey = (kind) =>
    act(async () => document.querySelector(`.redis-key[title="${kind}"]`).click());
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan") return { cursor: "0", entries: keys };
      assert.equal(request.op, "read");
      const kind = Buffer.from(request.key, "base64").toString();
      if (request.field) {
        assert.equal(request.field, field.data);
        return { kind, ttl: -1, db: 0, value: interval, version: "v1" };
      }
      return {
        kind,
        ttl: -1,
        db: 0,
        size: kind === "hash" ? 2 : 1,
        items: items[kind],
        cursor: "0",
      };
    });
    await selectKey("hash");
    assert.deepEqual(
      [...table().querySelectorAll("td:nth-child(2)")].map((cell) => cell.textContent),
      ["1800", "Java · AuthInfo"],
    );
    await act(async () => button("maxInactiveInterval").click());
    assert.match(document.querySelector(".redis-binary-preview").textContent, /Decoded value1800/);
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    assert.equal(document.querySelector(".redis-editor"), null);

    for (const kind of ["set", "list", "zset"]) {
      await selectKey(kind);
      const summary = table().querySelector("summary");
      assert.equal(summary.textContent, "expires:local-fixture");
      const details = summary.parentElement;
      assert.equal(details.open, false);
      await act(async () => summary.click());
      assert.equal(details.open, true);
      assert.match(details.querySelector("pre").textContent, /^ac ed 00 05/);
      assert.equal(button("Edit member", table()).disabled, true);
    }
    assert.equal(table().querySelector("td:nth-child(2)").textContent, "42");
    assert.deepEqual([...new Set(calls.map((request) => request.op))], ["scan", "read"]);
  } finally {
    await view.cleanup();
  }
});

test("key refresh retains dirty values and grouping while empty scan batches remain resumable", async () => {
  const view = await setup();
  const key = blob("user:中文");
  const scans = [];
  let batches = 0;
  try {
    await mountConnected(view, (request) => {
      if (request.op === "scan") {
        scans.push(request);
        return ++batches === 1
          ? { cursor: "8", entries: [{ key, kind: "string", ttl: -1 }] }
          : batches === 2
            ? { cursor: "9", entries: [] }
            : batches === 3
              ? { cursor: "10", entries: [], skipped: 2 }
              : {
                  cursor: "0",
                  entries: [{ key, kind: "string", ttl: -1 }],
                  skipped: batches === 4 ? 1 : 0,
                };
      }
      if (request.op === "read")
        return { kind: "string", ttl: -1, db: 0, size: 0, value: blob(""), version: "v1" };
      throw new Error(`Unexpected ${request.op}`);
    });
    await act(async () => document.querySelector(".redis-key").click());
    await waitEditor();
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    await act(async () => globalThis.redisEditorProps.change("草稿"));
    const group = document.querySelector(".redis-key-list details");
    await act(async () => {
      group.open = false;
      group.dispatchEvent(new view.dom.window.Event("toggle"));
    });
    await act(async () => document.querySelector('[aria-label="Refresh keys"]').click());
    assert.equal(globalThis.redisEditorProps.document.text, "草稿");
    assert.equal(document.querySelector("dialog[open]"), null);
    assert.match(
      document.querySelector(".redis-scan-status").textContent,
      /Scan incomplete.*No matches/,
    );
    assert.equal(button("Load more").disabled, false);
    await act(async () => button("Load more").click());
    assert.equal(scans.at(-1).cursor, "9");
    assert.match(document.querySelector(".redis-scan-status").textContent, /Skipped 2 keys/);
    assert.equal(button("Load more").disabled, false);
    await act(async () => button("Load more").click());
    assert.equal(scans.at(-1).cursor, "10");
    assert.match(document.querySelector(".redis-scan-status").textContent, /Skipped 3 keys/);
    assert.equal(document.querySelector(".redis-key-list details").open, false);
    assert.equal(globalThis.redisEditorProps.document.text, "草稿");
    assert.match(document.querySelector(".redis-value-meta").textContent, /0 bytes/);
    assert.match(document.querySelector(".redis-scan-status").textContent, /Scan complete/);
    assert.equal(button("Load more").disabled, true);
    await act(async () => document.querySelector('[aria-label="Refresh keys"]').click());
    assert.doesNotMatch(document.querySelector(".redis-scan-status").textContent, /Skipped/);
  } finally {
    await view.cleanup();
  }
});

test("Hash keeps its batch and pattern while field switches and close honor save, discard and cancel", async () => {
  const view = await setup();
  const key = blob("用户:1");
  const fields = [blob("name"), blob("张三"), blob("profile"), blob('{"city":"上海"}')];
  const calls = [];
  let conflict = true;
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan")
        return { cursor: "0", entries: [{ key, kind: "hash", ttl: 65000 }] };
      if (request.op === "read")
        return request.field
          ? {
              kind: "hash",
              ttl: 65000,
              db: 0,
              value: request.field === fields[0].data ? fields[1] : fields[3],
              version: "v1",
            }
          : { kind: "hash", ttl: 65000, db: 0, size: 12, items: fields, cursor: "37" };
      if (request.op === "save") {
        if (conflict) throw new Error("REDIS_CONFLICT");
        return { version: "v2" };
      }
      throw new Error(`Unexpected ${request.op}`);
    });
    await act(async () => document.querySelector(".redis-key").click());
    await inputValue(view, "Member pattern", "*");
    await act(async () => button("name").click());
    await waitEditor();
    assert.equal(document.querySelectorAll(".redis-members tbody tr").length, 2);
    assert.match(document.querySelector(".redis-value-meta").textContent, /12 members/);
    assert.match(document.querySelector(".redis-editor-actions").textContent, /6 bytes/);
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    await act(async () => globalThis.redisEditorProps.change("李四"));
    await act(async () => button("profile").click());
    await act(async () => button("Cancel", document.querySelector("dialog[open]")).click());
    assert.equal(globalThis.redisEditorProps.document.text, "李四");
    await act(async () => document.querySelector('[aria-label="Close field editor"]').click());
    await act(async () =>
      button("Save and continue", document.querySelector("dialog[open]")).click(),
    );
    assert.ok(document.querySelector("dialog[open]"), "Conflicts keep the guard open");
    assert.equal(globalThis.redisEditorProps.document.text, "李四");
    conflict = false;
    await act(async () =>
      button("Save and continue", document.querySelector("dialog[open]")).click(),
    );
    assert.equal(document.querySelector(".redis-editor"), null);
    assert.match(document.querySelector(".redis-members").textContent, /李四/);
    assert.equal(document.activeElement.textContent, "name");
    await act(async () => button("profile").click());
    await act(async () => globalThis.redisEditorProps.change("discard me"));
    await act(async () => button("name").click());
    await act(async () =>
      button("Discard changes", document.querySelector("dialog[open]")).click(),
    );
    assert.equal(globalThis.redisEditorProps.document.text, "张三");
    assert.equal(
      calls.filter((call) => call.op === "read" && !call.field).length,
      1,
      "Opening fields never refetches the collection batch",
    );
    await act(async () => document.querySelector('[aria-label="Close field editor"]').click());
    await act(async () => button("Next page").click());
    assert.equal(calls.at(-1).cursor, "37");
  } finally {
    await view.cleanup();
  }
});

test("Hash drafts distinguish field addition and deletion checks the latest saved version", async () => {
  const view = await setup();
  const key = blob("user:1");
  const calls = [];
  let conflict = true;
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan")
        return { cursor: "0", entries: [{ key, kind: "hash", ttl: 65000 }] };
      if (request.op === "read")
        return {
          kind: "hash",
          ttl: 65000,
          db: 0,
          size: 1,
          items: [blob("id"), blob("1")],
          cursor: "0",
        };
      if (request.op === "save" && !conflict) return { version: "v2" };
      throw new Error("REDIS_CONFLICT");
    });
    await act(async () => document.querySelector(".redis-key").click());
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    await act(async () => button("Add field").click());
    await inputValue(view, "Hash field", "new");
    await act(async () => button("Create", document.querySelector("dialog[open]")).click());
    await waitEditor();
    await act(async () => globalThis.redisEditorProps.change("draft"));
    await act(async () => button("Save").click());
    assert.equal(calls.at(-1).add_field, true);
    assert.equal(calls.at(-1).expected, null);
    assert.equal(globalThis.redisEditorProps.document.text, "draft");
    assert.equal(button("Delete field").disabled, true);
    conflict = false;
    await act(async () => button("Save").click());
    await act(async () => button("Delete field").click());
    await act(async () => document.querySelector("dialog[open] footer .redis-danger").click());
    assert.deepEqual(calls.at(-1), {
      op: "delete_field",
      key: key.data,
      db: 0,
      field: blob("new").data,
      expected: "v2",
    });
    assert.ok(document.querySelector("dialog[open] [role=alert]"));
    assert.equal(globalThis.redisEditorProps.document.text, "draft");
  } finally {
    await view.cleanup();
  }
});

test("action dialogs target the current key and DB, confirm once and retain failed writes", async () => {
  const view = await setup();
  const key = blob("user:1");
  const calls = [];
  let collision = true;
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan")
        return { cursor: "0", entries: [{ key, kind: "string", ttl: 3600000 }] };
      if (request.op === "read")
        return { kind: "string", ttl: 3600000, db: 0, size: 2, value: blob("{}"), version: "v1" };
      if (request.op === "mutate" && request.action === "rename" && collision)
        throw new Error("REDIS_NAME_EXISTS");
      if (request.op === "mutate" || request.op === "select") return {};
      throw new Error(`Unexpected ${request.op}`);
    });
    await act(async () => document.querySelector(".redis-key").click());
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    await act(async () => button("Rename").click());
    assert.match(
      document.querySelector("dialog[open]").textContent,
      /Redis QA.*127.0.0.1:6379.*DB.*0.*user:1/s,
    );
    await inputValue(view, "New key name", "user:2");
    await act(async () => button("Confirm", document.querySelector("dialog[open]")).click());
    assert.ok(document.querySelector("dialog[open]"));
    assert.equal(document.querySelector('[aria-label="New key name"]').value, "user:2");
    assert.match(document.querySelector("dialog[open]").textContent, /destination key exists/);
    collision = false;
    await act(async () => button("Confirm", document.querySelector("dialog[open]")).click());
    assert.equal(document.querySelector("dialog[open]"), null);
    assert.deepEqual(calls.filter((call) => call.op === "mutate").at(-1), {
      op: "mutate",
      db: 0,
      key: key.data,
      action: "rename",
      argument: blob("user:2").data,
    });
    const ttlEntry = button("TTL · 1 h");
    await act(async () => ttlEntry.click());
    await act(async () => button("Cancel", document.querySelector("dialog[open]")).click());
    assert.equal(document.activeElement, ttlEntry, "Focus returns after the native modal closes");
    await act(async () => button("TTL · 1 h").click());
    await inputValue(view, "TTL (seconds)", "90");
    await act(async () => button("Confirm", document.querySelector("dialog[open]")).click());
    assert.equal(calls.filter((call) => call.op === "mutate").at(-1).argument, "90");
    await act(async () => button("TTL · 1 h").click());
    await act(async () => button("Clear TTL", document.querySelector("dialog[open]")).click());
    assert.equal(calls.filter((call) => call.op === "mutate").at(-1).action, "persist");
    await act(async () => button("Delete key").click());
    await act(async () => button("Confirm", document.querySelector("dialog[open]")).click());
    assert.equal(document.querySelector(".redis-value-heading"), null);
    assert.equal(
      calls.filter((call) => call.op === "mutate" && call.action === "delete").length,
      1,
    );
    await act(async () => button("Database DB 0 ▾").click());
    await inputValue(view, "Database DB", "3");
    await act(async () => button("Switch", document.querySelector("dialog[open]")).click());
    assert.ok(button("Database DB 3 ▾"));
    assert.ok(calls.some((call) => call.op === "select" && call.db === 3));
  } finally {
    await view.cleanup();
  }
});

test("narrow key drawer traps focus and restores it on Escape; resizer supports keyboard input", async () => {
  const view = await setup();
  let observe;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      observe = callback;
    }
    observe() {
      observe([{ contentRect: { width: 600 } }]);
    }
    disconnect() {}
  };
  try {
    await mountConnected(view, (request) => {
      if (request.op === "scan") return { cursor: "0", entries: [] };
    });
    const toggle = document.querySelector('[aria-label="Browse keys"][aria-expanded]');
    await act(async () => toggle.click());
    assert.equal(document.activeElement, document.querySelector(".redis-search input"));
    const first = document.activeElement;
    await act(async () =>
      first.dispatchEvent(
        new view.dom.window.KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }),
      ),
    );
    assert.equal(document.activeElement.getAttribute("aria-label"), "Close key browser");
    await act(async () =>
      document.activeElement.dispatchEvent(
        new view.dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
      ),
    );
    assert.equal(document.activeElement, first);
    await act(async () =>
      first.dispatchEvent(
        new view.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, toggle);
    await act(async () => observe([{ contentRect: { width: 1000 } }]));
    const separator = document.querySelector('[role="separator"]');
    await act(async () =>
      separator.dispatchEvent(
        new view.dom.window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      ),
    );
    assert.equal(separator.getAttribute("aria-valuenow"), "290");
    await act(async () =>
      separator.dispatchEvent(
        new view.dom.window.KeyboardEvent("keydown", { key: "Home", bubbles: true }),
      ),
    );
    assert.equal(separator.getAttribute("aria-valuenow"), "180");
  } finally {
    await view.cleanup();
    delete globalThis.ResizeObserver;
  }
});

test("collection tables use type-specific columns and large and binary values stay bounded previews", async () => {
  const view = await setup();
  const kinds = ["list", "set", "zset", "hash", "string"];
  const calls = [];
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan")
        return { cursor: "0", entries: kinds.map((kind) => ({ key: blob(kind), kind, ttl: -1 })) };
      if (request.op === "read") {
        const kind = Buffer.from(request.key, "base64").toString();
        if (kind === "string")
          return {
            kind,
            ttl: -1,
            db: 0,
            size: 1048580,
            value: { ...blob("preview"), truncated: true },
            version: null,
          };
        if (kind === "hash" && request.field)
          return {
            kind,
            ttl: -1,
            db: 0,
            value: { data: "AP8=", text: null, size: 2, truncated: false },
            version: "v1",
          };
        return {
          kind,
          ttl: -1,
          db: 0,
          size: kind === "list" ? 201 : 1,
          items:
            kind === "zset"
              ? [blob("alice"), blob("90")]
              : kind === "hash"
                ? [blob("binary"), blob("preview")]
                : [blob("成员")],
          cursor: "0",
        };
      }
    });
    for (const kind of kinds) {
      await act(async () => document.querySelector(`.redis-key[title="${kind}"]`).click());
      if (kind === "list") {
        assert.match(document.querySelector("thead").textContent, /Index.*Value preview/);
        await act(async () => button("Next page").click());
        assert.equal(calls.at(-1).offset, 200);
        assert.match(document.querySelector(".redis-pagination").textContent, /201–201 \/ 201/);
        await act(async () => button("Previous page").click());
        assert.equal(calls.at(-1).offset, 0);
      } else if (kind === "set") {
        assert.equal(document.querySelectorAll("thead th").length, 2);
        assert.match(document.querySelector("thead").textContent, /Member/);
      } else if (kind === "zset") {
        assert.match(document.querySelector("thead").textContent, /Member.*Score/);
        assert.match(document.querySelector("tbody").textContent, /alice90/);
      } else if (kind === "hash") {
        await act(async () => button("binary").click());
        assert.equal(document.querySelectorAll("tbody tr").length, 1);
        assert.match(document.querySelector(".redis-binary-preview pre").textContent, /^00 ff/);
        assert.match(document.querySelector(".redis-editor-actions").textContent, /2 bytes/);
        assert.equal(document.querySelector(".redis-editor"), null);
        await act(async () => document.querySelector('[aria-label="Close field editor"]').click());
      } else {
        assert.equal(document.querySelector(".redis-editor"), null);
        assert.match(document.querySelector(".redis-value-preview").textContent, /exceeds 1 MB/);
        await act(async () => button("Next page").click());
        assert.equal(calls.at(-1).offset, 1048576);
        assert.match(document.querySelector(".redis-pagination").textContent, /1048577–1048580/);
      }
    }
    assert.ok(calls.every((call) => call.op !== "save"));
  } finally {
    await view.cleanup();
  }
});

test("new List, Set and ZSet keys keep initial members in guarded drafts until Save", async () => {
  const view = await setup();
  const calls = [];
  const documents = new Map();
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan")
        return {
          cursor: "0",
          entries: [...documents].map(([key, value]) => ({
            key: blob(key),
            kind: value.kind,
            ttl: -1,
          })),
        };
      if (request.op === "collection") {
        const change = request.change;
        documents.set(Buffer.from(request.key, "base64").toString(), {
          kind: change.kind,
          ttl: -1,
          db: 0,
          size: 1,
          version: "list-v1",
          items: [
            blob(Buffer.from(change.value, "base64").toString()),
            ...(change.kind === "zset" ? [blob(change.score)] : []),
          ],
          cursor: "0",
        });
        return { ok: true };
      }
      if (request.op === "read")
        return documents.get(Buffer.from(request.key, "base64").toString());
      throw Error(`Unexpected ${request.op}`);
    });
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    for (const kind of ["list", "set", "zset"]) {
      await act(async () => document.querySelector('[aria-label="New key"]').click());
      assert.deepEqual(
        [...document.querySelector('[aria-label="Value type"]').options].map(
          (option) => option.value,
        ),
        ["string", "hash", "list", "set", "zset"],
      );
      await inputValue(view, "New key", `new:${kind}`);
      await act(async () => {
        const select = document.querySelector('[aria-label="Value type"]');
        select.value = kind;
        select.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
      });
      const before = calls.filter((call) => call.op === "collection").length;
      await act(async () => button("Create", document.querySelector("dialog[open]")).click());
      await waitEditor();
      assert.equal(calls.filter((call) => call.op === "collection").length, before);
      await act(async () => globalThis.redisEditorProps.change("中文\nvalue"));
      if (kind === "zset") {
        for (const score of ["NaN", "1e-999"]) {
          await inputValue(view, "Score", score);
          await act(async () => button("Save").click());
          assert.match(document.querySelector('[role="alert"]').textContent, /finite/);
          assert.equal(calls.filter((call) => call.op === "collection").length, before);
        }
        await inputValue(view, "Score", "-1.25e2");
      }
      await act(async () => button("Save").click());
      const saved = calls.filter((call) => call.op === "collection").at(-1);
      assert.equal(saved.change.kind, kind);
      assert.equal(saved.change.action, "create");
      assert.equal(saved.change.value, blob("中文\nvalue").data);
      assert.equal(saved.db, 0);
      if (kind === "zset") assert.equal(saved.change.score, "-1.25e2");
      assert.equal(document.querySelector(".redis-editor"), null);
      assert.match(document.querySelector("tbody").textContent, /中文/);
    }
    assert.equal(localStorage.length, 0);
  } finally {
    await view.cleanup();
  }
});

test("collection edits retain failed drafts, guard score changes, reject lost targets and confirm member deletion once", async () => {
  const view = await setup();
  const calls = [];
  const kinds = ["list", "set", "zset"];
  let conflict = true,
    removed = false;
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan")
        return {
          cursor: "0",
          entries: kinds
            .filter((kind) => !removed || kind !== "zset")
            .map((kind) => ({ key: blob(kind), kind, ttl: 60000 })),
        };
      if (request.op === "read") {
        const kind = Buffer.from(request.key, "base64").toString();
        if (kind === "zset" && removed) throw Error("REDIS_KEY_MISSING");
        return {
          kind,
          ttl: 60000,
          db: 0,
          size: 1,
          pageVersion: "page-digest",
          items: [blob("old"), ...(kind === "zset" ? [blob("1.25")] : [])],
          cursor: "0",
        };
      }
      if (request.op === "prepare_list") {
        assert.equal(request.expected, "page-digest");
        assert.equal(request.offset, 0);
        assert.equal(request.size, 1);
        return { version: "list-snapshot" };
      }
      if (request.op === "collection") {
        if (conflict) throw Error("REDIS_CONFLICT");
        if (request.change.action === "delete") removed = true;
        return { ok: true };
      }
      throw Error(`Unexpected ${request.op}`);
    });
    await act(async () => document.querySelector('.redis-key[title="list"]').click());
    assert.equal(button("Edit member").disabled, true);
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    for (const kind of kinds) {
      await act(async () => document.querySelector(`.redis-key[title="${kind}"]`).click());
      await act(async () => button("Edit member").click());
      await waitEditor();
      if (kind === "zset") await inputValue(view, "Score", "2.5");
      else await act(async () => globalThis.redisEditorProps.change("修改"));
      assert.equal(button("Save").disabled, false);
      await act(async () => document.querySelector('[aria-label="Close member editor"]').click());
      assert.ok(document.querySelector("dialog[open]"));
      await act(async () => button("Cancel", document.querySelector("dialog[open]")).click());
      conflict = true;
      await act(async () => button("Save").click());
      assert.match(document.querySelector('[role="alert"]').textContent, /changed/);
      assert.equal(button("Save").disabled, false);
      if (kind === "zset")
        assert.equal(document.querySelector('[aria-label="Score"]').value, "2.5");
      else assert.equal(globalThis.redisEditorProps.document.text, "修改");
      const change = calls.filter((call) => call.op === "collection").at(-1).change;
      assert.equal(change.action, "update");
      assert.equal(
        change.expected,
        kind === "list" ? "list-snapshot" : kind === "set" ? "present" : "1.25",
      );
      if (kind === "list") assert.equal(change.index, 0);
      conflict = false;
      await act(async () => button("Save").click());
      assert.equal(document.querySelector(".redis-editor"), null);
    }
    await act(async () => button("Delete member").click());
    let dialog = document.querySelector("dialog[open]");
    assert.match(dialog.textContent, /Redis QA.*127\.0\.0\.1:6379.*Database DB 0.*zset.*old/s);
    const before = calls.filter((call) => call.op === "collection").length;
    await act(async () => button("Cancel", dialog).click());
    assert.equal(calls.filter((call) => call.op === "collection").length, before);
    await act(async () => button("Delete member").click());
    dialog = document.querySelector("dialog[open]");
    await act(async () => button("Confirm", dialog).click());
    assert.equal(document.querySelector("dialog[open]"), null);
    assert.equal(document.querySelector('.redis-key[title="zset"]'), null);
    assert.equal(document.activeElement, document.getElementById(`redis-pattern-${config.id}`));
    assert.equal(calls.filter((call) => call.op === "collection").length, before + 1);
  } finally {
    await view.cleanup();
  }
});

test("member additions select list position, page transitions guard drafts and binary or truncated previews cannot be edited", async () => {
  const view = await setup();
  const calls = [];
  let listSize = 401;
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan")
        return {
          cursor: "0",
          entries: ["list", "large", "set"].map((kind) => ({
            key: blob(kind),
            kind: kind === "large" ? "list" : kind,
            ttl: -1,
          })),
        };
      if (request.op === "prepare_list") {
        assert.equal(request.expected, "page");
        return { version: "snapshot" };
      }
      if (request.op === "collection") {
        if (request.change.action === "delete") listSize = 200;
        return { ok: true };
      }
      if (request.op === "read") {
        const key = Buffer.from(request.key, "base64").toString();
        return key === "set"
          ? {
              kind: "set",
              ttl: -1,
              db: 0,
              size: 2,
              cursor: "0",
              items: [
                { data: "AP8=", text: null, size: 2, truncated: false },
                { ...blob("prefix"), truncated: true },
              ],
            }
          : {
              kind: "list",
              ttl: -1,
              db: 0,
              size: listSize,
              pageVersion: key === "large" ? undefined : "page",
              items: [blob("row")],
            };
      }
    });
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    await act(async () => document.querySelector('.redis-key[title="list"]').click());
    await act(async () => button("Next page").click());
    await act(async () => button("Edit member").click());
    await waitEditor();
    await act(async () => globalThis.redisEditorProps.change("draft"));
    await act(async () => button("Previous page").click());
    assert.ok(document.querySelector("dialog[open]"));
    await act(async () =>
      button("Save and continue", document.querySelector("dialog[open]")).click(),
    );
    const update = calls.find((call) => call.op === "collection");
    assert.equal(update.change.index, 200);
    assert.equal(update.change.expected, "snapshot");
    assert.equal(calls.filter((call) => call.op === "read").at(-1).offset, 0);
    await act(async () => button("Add member").click());
    await act(async () => {
      const select = document.querySelector('[aria-label="Insert at"]');
      select.value = "head";
      select.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
    });
    await act(async () => button("Save").click());
    assert.equal(calls.filter((call) => call.op === "collection").at(-1).change.position, "head");
    assert.equal(calls.filter((call) => call.op === "collection").at(-1).change.value, "");
    await act(async () => button("Next page").click());
    await act(async () => button("Delete member").click());
    await act(async () => button("Confirm", document.querySelector("dialog[open]")).click());
    assert.equal(calls.filter((call) => call.op === "read").at(-1).offset, 0);
    await act(async () => document.querySelector('.redis-key[title="large"]').click());
    assert.equal(button("Edit member").disabled, true);
    assert.equal(button("Delete member").disabled, true);
    assert.equal(button("Add member").disabled, false);
    await act(async () => document.querySelector('.redis-key[title="set"]').click());
    const rows = document.querySelectorAll("tbody tr");
    assert.equal(button("Edit member", rows[0]).disabled, true);
    assert.equal(button("Delete member", rows[0]).disabled, false);
    assert.equal(button("Edit member", rows[1]).disabled, true);
    assert.equal(button("Delete member", rows[1]).disabled, true);
  } finally {
    await view.cleanup();
  }
});

test("creating Hash data reads authoritative size and TTL without dropping the saved field", async () => {
  const view = await setup();
  const calls = [];
  try {
    await mountConnected(view, (request) => {
      calls.push(request);
      if (request.op === "scan") return { cursor: "0", entries: [] };
      if (request.op === "save") return { version: "created" };
      if (request.op === "read")
        return {
          kind: "hash",
          db: 0,
          ttl: 120000,
          size: 5,
          items: [blob("new"), blob("")],
          cursor: "0",
        };
    });
    await act(async () => document.querySelector('[aria-label="Allow editing"]').click());
    await act(async () => document.querySelector('[aria-label="New key"]').click());
    await inputValue(view, "New key", "user:existing");
    const type = document.querySelector('[aria-label="Value type"]');
    await act(async () => {
      type.value = "hash";
      type.dispatchEvent(new view.dom.window.Event("change", { bubbles: true }));
    });
    await inputValue(view, "Hash field", "new");
    await act(async () => button("Create", document.querySelector("dialog[open]")).click());
    await waitEditor();
    assert.match(document.querySelector(".redis-value-meta").textContent, /—/);
    await act(async () => button("Save").click());
    assert.equal(calls.find((call) => call.op === "save").field, blob("new").data);
    assert.equal(calls.find((call) => call.op === "save").add_field, false);
    assert.match(document.querySelector(".redis-value-meta").textContent, /5 members.*2 min/);
    assert.equal(globalThis.redisEditorProps.document.text, "");
    assert.equal(button("Save").disabled, true);
    assert.match(document.querySelector(".redis-key").textContent, /2 min/);
    assert.equal(localStorage.length, 0);
  } finally {
    await view.cleanup();
  }
});

test("Redis credential selection stays consistent across testing, saving and failed replacement", async () => {
  const view = await setup();
  const original = "11111111-1111-4111-8111-111111111112";
  const replacement = "11111111-1111-4111-8111-111111111113";
  const connected = [],
    saved = [],
    removed = [];
  let storageOK = false;
  try {
    const { RedisConnectionDialog } = await view.server.ssrLoadModule(
      "/src/components/RedisConnectionDialog.tsx",
    );
    mockIPC((cmd, args) => {
      if (cmd === "redis_connect") {
        connected.push(args);
        return { handle: "test" };
      }
      if (cmd === "redis_request") return { elapsed: 1 };
      if (cmd === "redis_credential") {
        if (args.remove) removed.push(args.config.credential_id);
        else if (args.password) return replacement;
        else if (args.config.host !== config.host)
          throw new Error("REDIS_CREDENTIAL_TARGET_CHANGED");
        else return original;
      }
      return null;
    });
    await act(async () =>
      view.root.render(
        React.createElement(RedisConnectionDialog, {
          connection: { ...config, credential_id: original },
          ssh: [],
          workspaceId: "test",
          save: (config, password) => {
            saved.push({ config, password });
            return storageOK;
          },
          close() {},
        }),
      ),
    );
    const remember = document.querySelector("input[type=checkbox]");
    const password = document.querySelector("input[type=password]");
    password.id = "password";
    document.querySelector('input[maxlength="255"]').id = "host";
    const check = () => act(async () => button("Test connection").click());
    const save = () => act(async () => button("Save connection").click());
    await check();
    assert.equal(connected.at(-1).config.credential_id, original);
    await inputValue(view, "host", "new.example.org");
    await save();
    assert.equal(saved.length, 0);
    assert.ok(document.querySelector("[role=alert]"));
    await act(async () => remember.click());
    assert.equal(password.placeholder, "");
    await check();
    await save();
    assert.equal(connected.at(-1).password, null);
    assert.equal(connected.at(-1).config.credential_id, null);
    assert.deepEqual(saved.at(-1).config, connected.at(-1).config);
    assert.deepEqual(removed, []);
    await inputValue(view, "password", "temporary");
    await check();
    await save();
    assert.deepEqual(saved.at(-1), connected.at(-1));
    await act(async () => remember.click());
    await save();
    assert.equal(saved.at(-1).config.credential_id, replacement);
    assert.equal(saved.at(-1).password, "");
    assert.deepEqual(removed, [replacement]);
    storageOK = true;
    await act(async () => remember.click());
    await inputValue(view, "password", "");
    await save();
    assert.equal(saved.at(-1).config.credential_id, null);
    assert.deepEqual(removed, [replacement, original]);
  } finally {
    await view.cleanup();
  }
});
