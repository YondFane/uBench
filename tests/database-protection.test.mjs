import test from "node:test";
import assert from "node:assert/strict";
import {
  sensitiveField,
  maskDatabaseResult,
  maskDatabaseJson,
} from "../src/lib/database-protection.ts";
import { databaseClipboard } from "../src/lib/database.ts";
import { databaseExport } from "../src/lib/database-data.ts";

test("production column masking applies before filtering, clipboard and both export paths", () => {
  for (const name of [
    "access_token",
    "ACCESS-KEY",
    "api.key",
    "email_address",
    "mobileNumber",
    "密码",
    "用户手机号",
    "password_hash",
  ])
    assert.ok(sensitiveField(name), name);
  assert.equal(sensitiveField("customer_id"), false);
  const row = [
    "123",
    "raw-pwd",
    null,
    { binary: "raw-token", truncated: true },
    '{"user":{"email":"raw-email","order":9007199254740993}}',
  ];
  const result = {
    columns: ["id", "password", "phone", "token", "payload"].map((name) => ({
      name,
      type: "string",
    })),
    rows: [row],
  };
  const masked = maskDatabaseResult(result);
  const expected = [
    "123",
    "••••••",
    null,
    "••••••",
    '{"user":{"email":"••••••","order":9007199254740993}}',
  ];
  assert.deepEqual(masked.rows[0], expected);
  assert.equal(result.rows[0][1], "raw-pwd");
  for (const text of [
    databaseClipboard(masked, [0, 0, 0, 4]),
    databaseExport(masked, "json"),
    databaseExport(masked, "csv"),
  ]) {
    assert.doesNotMatch(text, /raw-/);
    assert.match(text, /9007199254740993/);
  }
});

test("JSON masking skips complete sensitive subtrees and preserves duplicate keys and numeric text", () => {
  const input = String.raw`{"n":9007199254740993, "nested":[{"p\u0061ssword":{"x":[3,"hidden"]},"可见":"text"}], "token":"first","token":"second","value":12.340e+10}`;
  assert.equal(
    maskDatabaseJson(input),
    `{"n":9007199254740993, "nested":[{"p\\u0061ssword":"••••••","可见":"text"}], "token":"••••••","token":"••••••","value":12.340e+10}`,
  );
  assert.equal(maskDatabaseJson('{"password":"partial"'), '"••••••"');
  assert.equal(
    maskDatabaseJson('{"a":"pass: token", "plain":true}'),
    '{"a":"pass: token", "plain":true}',
  );
  assert.equal(maskDatabaseJson(""), "");
});

test("ordinary PostgreSQL arrays and log prefixes survive masking, clipboard and exports", () => {
  const sample = {
    columns: [
      { name: "labels", type: "_text" },
      { name: "message", type: "text" },
      { name: "email", type: "text" },
      { name: "profile", type: "jsonb" },
      { name: "api_token", type: "_text" },
      { name: "flags", type: "_bool" },
    ],
    rows: [
      [
        "{orange,blue}",
        "[INFO] shipped",
        "demo@example.invalid",
        '{"name":"Alex","phone":"raw-1","phone":"raw-2"}',
        "{raw-3,raw-4}",
        "{t,f}",
      ],
    ],
  };
  const masked = maskDatabaseResult(sample, () => assert.fail("Unexpected fallback"));
  assert.deepEqual(masked.rows[0], [
    "{orange,blue}",
    "[INFO] shipped",
    "••••••",
    '{"name":"Alex","phone":"••••••","phone":"••••••"}',
    "••••••",
    "{t,f}",
  ]);
  assert.ok(sample.rows[0][3].includes("raw-1"));
  for (const text of [
    databaseClipboard(masked, [0, 0, 0, 5]),
    databaseExport(masked, "json"),
    databaseExport(masked, "csv"),
  ]) {
    for (const expected of ["{orange,blue}", "[INFO] shipped", "{t,f}", "Alex", "••••••"])
      assert.ok(text.includes(expected), expected);
    assert.doesNotMatch(text, /raw-|demo@example/);
  }
});

test("malformed or ambiguous JSON stays fully masked and reports the number of fallbacks", () => {
  const cases = [
    ["_text", '{"secret":"raw-1"}'],
    ["_jsonb", String.raw`{"{\"phone\":\"raw-2\"}"}`],
    ["text", '[INFO] {"token":"raw-3"}'],
    ["jsonb", "[INFO] raw-4"],
    ["text", '{"password":"raw-5"'],
    ["text", '[{"apiKey":"raw-6"}'],
    ["_text", '{"phone":"raw-7"'],
    ["_text", "{raw-8,"],
  ];
  let invalid = 0;
  const result = maskDatabaseResult(
    {
      columns: cases.map(([type], i) => ({ type, name: "field" + i })),
      rows: [cases.map(([, value]) => value)],
    },
    () => invalid++,
  );
  assert.equal(invalid, cases.length - 1);
  assert.deepEqual(
    result.rows[0].map((v) => JSON.parse(v)),
    [{ secret: "••••••" }, ...Array(cases.length - 1).fill("••••••")],
  );
  assert.doesNotMatch(JSON.stringify(result.rows), /raw-/);
});
