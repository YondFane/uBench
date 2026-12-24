import test from "node:test";
import assert from "node:assert/strict";
import {
  redact,
  safeAttachment,
  sensitivePath,
  attachmentText,
  extractTrace,
  sourceLink,
  incident,
  incidentSummary,
  relatedLogs,
  extractCode,
} from "../src/lib/workbench/context.ts";
import { devPages } from "../src/lib/workbench/types.ts";
import { terminalAddress, terminalLinks } from "../src/lib/workbench/terminal-links.ts";
import { validRepository, validIssueUrl, jobTime } from "../src/lib/hosting.ts";

test("developer shortcuts have distinct destinations and exclude retired AI pages", () => {
  assert.equal(new Set(devPages).size, 20);
  for (const id of [
    "tasks",
    "parallel",
    "checks",
    "diagnosis",
    "tools",
    "memory",
    "review",
    "delivery",
  ])
    assert.ok(!devPages.includes(id));
});

test("mask secrets in structured, mixed and partial logs without rounding IDs", () => {
  const json = redact(
    '{"id":9007199254740993,"password":"forget me","list":[{"name":"X-API-Key","value":"abc-123"}],"header":"Bearer test-secret","nested":{"x_access_token":"xyz"}}',
  );
  assert.doesNotMatch(json, /forget me|abc-123|test-secret|xyz/);
  assert.match(json, /9007199254740993/);
  assert.equal(JSON.parse(json).password, "[…]");
  const lines = [
    "https://name:credential@host/path?q=apple&%74oken=raw-credential",
    "Set-Cookie: session=private-value; Path=/",
    "x-api-key: private-value",
    "password='private-value'",
    'password="sentinel private-value',
    "private-value\n-----END PRIVATE KEY-----",
    "log --client-secret private-value",
    "authorization: Basic private-value",
    "\u001b[30mAuthorization: Bearer private-value\u001b[0m",
    "-----BEGIN OPENSSH PRIVATE KEY-----\nprivate-value\n-----END OPENSSH PRIVATE KEY-----",
    "-----BEGIN PRIVATE KEY-----\nprivate-value",
    "MASK ghp_AAAAAAAAAAAAAAAAAAAAAA",
  ];
  for (const line of lines) {
    const text = redact(line);
    assert.doesNotMatch(text, /credential|private-value|AAAA/);
    assert.equal(redact(text), text);
  }
  assert.match(redact(lines[0]), /q=apple/);
});
test("attachments exclude sensitive files on Unix and Windows and bound the context", () => {
  for (const path of [
    ".env",
    ".env.local",
    "src/.kube/config",
    "C:\\work\\.ssh\\id_ed25519",
    "src/.git/config",
    "cert.pfx",
    "secrets.json",
    "a/.npmrc",
  ]) {
    assert.ok(sensitivePath(path), path);
    const a = { page: "files", path, title: "file", text: "do not share" };
    assert.doesNotMatch(attachmentText(a), /do not share/);
  }
  assert.equal(sensitivePath("src/environment.ts"), false);
  assert.equal(
    safeAttachment({ title: "example", page: "logs", text: "x".repeat(30) }, 10).text,
    "xxxxxxxxxx\n…",
  );
});
test("log correlation is exact, sorted, deduplicated and redacted before display", () => {
  const trace = "1234567890abcdef1234567890abcdef";
  assert.equal(extractTrace("traceparent: 00-" + trace + "-0123456789abcdef-01"), trace);
  assert.equal(extractTrace('{"requestId":"order-17"}'), "order-17");
  const row = (at, message) => ({ at, message, source: "api", level: "INFO" });
  const item = incident({
    page: "api",
    title: "GET /test",
    body: "traceId=order-17 at src/test.ts:56",
    logs: [row(2, "traceId=order-17")],
  });
  assert.equal(item.path, "src/test.ts");
  assert.equal(item.line, 56);
  const found = relatedLogs(item, [
    row(2, "traceId=order-17"),
    row(4, "traceId=order-170"),
    row(1, "[order-17] token=private-value"),
    row(3, "not-order-17"),
  ]);
  assert.deepEqual(
    found.map((r) => r.at),
    [1, 2],
  );
  assert.doesNotMatch(incidentSummary(item, found), /private-value/);
  assert.equal(sourceLink("at ../../other.ts:18"), undefined);
  assert.equal(sourceLink("at /other/abs.rs:19"), undefined);
  assert.deepEqual(sourceLink("at ./rust/main.rs:3:9"), { path: "rust/main.rs", line: 3 });
  assert.deepEqual(relatedLogs(incident({ page: "logs", title: "trace", body: "" }), found), []);
});
test("extract code from a suggestion", () => {
  assert.equal(extractCode("Check\n```sql\nSELECT 1\n```\n"), "SELECT 1");
});
test("project links only accept supported issue and merge request URLs", () => {
  assert.ok(validRepository("gitlab", "team/a/repo"));
  assert.ok(!validRepository("github", "team/a/repo"));
  for (const s of ["/a", "x/.", "a/..", "a/b/", "a/-z", "x/b?", "-token/a", null])
    assert.ok(!validRepository("gitlab", s));
  for (const link of [
    "https://gitlab.com/a/b/-/issues/1",
    "https://gitlab.com/a/b/c/-/merge_requests/1",
    "https://github.com/a/b/pull/1",
  ])
    assert.ok(validIssueUrl(link));
  for (const link of [
    "https://gitlab.com/a/b/pull/1",
    "https://github.com/a/b/-/issues/1",
    "https://gitlab.com/a/b/-/issues/1?x=1",
    "https://github.com.invalid/a/b/issues/1",
    "https://gitlab.com/../b/-/issues/1",
  ])
    assert.ok(!validIssueUrl(link));
  assert.equal(jobTime("2026-01-01T10:00:00Z", "2026-01-01T10:01:04Z"), "1m 04s");
  assert.equal(jobTime("2026-01-01T10:00:00Z", "bad"), "");
});

test("terminal links use recent output and do not send URL secrets to the API client", () => {
  const body =
    "INFO traceId=initial https://first.test/probe\nWARN traceId=newest HTTP://localhost:1234/v1/order/3?token=secret#data";
  assert.deepEqual(terminalLinks(body), {
    trace: "newest",
    url: "http://localhost:1234/v1/order/3",
  });
  assert.deepEqual(terminalLinks("7efa-b6"), { trace: "7efa-b6", url: "" });
  assert.equal(terminalAddress("ftp://localhost/data"), "");
  assert.equal(terminalAddress("https://{{domain}}/orders"), "");
  assert.equal(terminalAddress("https://user:pwd@localhost/auth"), "");
  assert.equal(terminalAddress("https://example.test/#secret"), "https://example.test/");
  assert.equal(terminalAddress("https://example.test/\norders"), "");
});

test("final prompt budget is measured in bytes across languages", async () => {
  const { checkedPrompt } = await import("../src/lib/workbench/context.ts");
  for (const unit of ["A", "汉", "📁"]) {
    const bytes = 128 * 1024;
    const cost = Buffer.byteLength(unit);
    const exact = unit.repeat(Math.floor(bytes / cost)) + "a".repeat(bytes % cost);
    assert.equal(checkedPrompt(exact), exact);
    assert.throws(() => checkedPrompt(exact + "b"), /128 KiB/);
  }
});
