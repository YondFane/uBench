import test from "node:test";
import assert from "node:assert/strict";
import { requestExport } from "../src/lib/api-export.ts";
import { blankRequest, field, prepareRequest, localReplayTarget } from "../src/lib/api-request.ts";
import { importCurl, importHttp } from "../src/lib/api-import.ts";

test("API export preserves literal arguments and never includes known request credentials", () => {
  const draft = {
    ...blankRequest(
      "https://alice:pw@host.invalid/api?token=hide-token&%6bey=private&lang=en#fragment",
    ),
    method: "POST",
    bearer: true,
    kind: "json",
    params: [field("id", "{{order.id}}"), field("query", "A & B"), field("api-key", "secret-key")],
    headers: [
      field("Authorization", "Bearer password"),
      field("Cookie", "private-cookie"),
      field("Accept", "application/json"),
      field("X-Test", "disabled", false),
    ],
    text: '{"id":9007199254740993,"token":"secret-token","title":"O\\u0027Hara"}',
  };
  for (const windows of [false, true]) {
    const curl = requestExport([{ draft }], "curl", windows);
    assert.ok(curl.startsWith(windows ? "curl.exe --globoff" : "curl --globoff"));
    assert.doesNotMatch(
      curl,
      /alice|pw@|hide-token|private|fragment|secret|password|Cookie|disabled/,
    );
    const copy = importCurl(curl).draft;
    assert.match(copy.url, /lang=en&id=\{\{order.id\}\}&query=A%20%26%20B$/);
    assert.equal(copy.method, "POST");
    assert.equal(copy.kind, "json");
    assert.equal(JSON.parse(copy.text).title, "O'Hara");
    assert.match(copy.text, /9007199254740993/);
  }
  assert.ok(draft.url.includes("alice:pw"));
});
test("inline data beginning with @ or < stays literal and upload paths are excluded", () => {
  const draft = {
    ...blankRequest("{{baseUrl}}/post"),
    method: "POST",
    kind: "multipart",
    fields: [
      field("message", "@example"),
      field("plain", "<sample"),
      field("quote", "' && example $()"),
      { ...field("file", "local.pdf"), file: true, directory: "/private" },
    ],
  };
  const template = requestExport([{ draft }], "curl");
  assert.ok(template.includes("--form-string"));
  const loaded = importCurl(template).draft;
  assert.deepEqual(loaded.fields, draft.fields.slice(0, 3));
  assert.doesNotMatch(template, /local\.pdf|\/private/);
  const text = requestExport([{ draft: { ...draft, kind: "text", text: "@sensitive" } }], "curl");
  assert.equal(importCurl(text).draft.text, "@sensitive");
  assert.ok(text.includes("--data-raw"));
  const http = requestExport([{ draft }], "http");
  assert.match(http, /multipart\/form-data; boundary=ubench-/);
  assert.doesNotMatch(http, /local\.pdf|\/private/);
});
test("multi-request .http templates re-import with no environment values or scripts", () => {
  const draft = blankRequest("{{baseUrl}}/search");
  const second = {
    ...draft,
    method: "PATCH",
    kind: "form",
    fields: [field("name", "abc"), field("password", "hidden")],
  };
  const data = requestExport(
    [{ name: "orders\n### no new block", draft }, { draft: second }],
    "http",
  );
  const items = importHttp(data);
  assert.equal(items.length, 2);
  assert.equal(items[0].draft.url, draft.url);
  assert.equal(items[1].draft.method, "PATCH");
  assert.equal(items[1].draft.text, "name=abc");
  assert.doesNotMatch(data, /hidden/);
  for (const text of ["### another", "< /path", "> {% script %}", "  >> /path"]) {
    assert.throws(() => requestExport([{ draft: { ...second, kind: "text", text } }], "http"));
  }
  assert.throws(() =>
    requestExport(
      [{ draft: { ...draft, headers: [field("X-Foo", "a\r\nInjected: true")] } }],
      "curl",
    ),
  );
  assert.throws(() => requestExport([{ draft: { ...draft, method: "GET --version" } }], "curl"));
  assert.throws(() => requestExport([{ draft }, { draft }], "curl"));
  assert.throws(() => requestExport([{ draft: blankRequest("file://bad") }], "http"));
});

test("only an exact local read can be replayed from diagnosis", () => {
  const env = { variables: [field("baseUrl", "http://127.0.0.1:7710")], token: "token" };
  const draft = blankRequest("{{baseUrl}}/orders/10");
  const request = prepareRequest(draft, env);
  assert.equal(localReplayTarget(request), "GET http://127.0.0.1:7710/orders/10");
  assert.equal(
    localReplayTarget({ ...request, method: "HEAD", url: "https://[::1]/orders" }),
    "HEAD https://[::1]/orders",
  );
  assert.equal(
    localReplayTarget({ ...request, url: "http://localhost:80/" }),
    "GET http://localhost/",
  );
  for (const edited of [
    { headers: [field("X-Trace", "trace")] },
    { bearer: true },
    { method: "POST" },
    { method: "DELETE" },
    { params: [field("name", "1")] },
    { url: "http://127.0.0.1/?" },
    { url: "https://localhost.invalid" },
    { url: "https://service.invalid" },
    { url: "http://192.168.1.2" },
  ]) {
    assert.equal(localReplayTarget(prepareRequest({ ...draft, ...edited }, env)), undefined);
  }
  assert.equal(
    localReplayTarget(
      prepareRequest(draft, { ...env, variables: [field("baseUrl", "https://server.invalid")] }),
    ),
    undefined,
  );
});
