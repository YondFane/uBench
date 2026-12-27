import test from "node:test";
import assert from "node:assert/strict";
import {
  apiError,
  blankRequest,
  favoritePreview,
  field,
  formatResponse,
  missingVariables,
  prepareRequest,
  readRequests,
  savedDraft,
} from "../src/lib/api-request.ts";
import { importCurl, importHttp, importOpenApi, importSpring } from "../src/lib/api-import.ts";

const env = {
  name: "test",
  variables: [field("baseUrl", "http://localhost:8123"), field("id", "7719")],
  token: "from-memory",
};

test("API request keeps duplicate query keys, resolves placeholders and sends the selected body only", () => {
  const draft = {
    ...blankRequest("{{baseUrl}}/v/{{ id }}?r=1#not-sent"),
    method: "POST",
    params: [field("r", "a b&c"), field("off", "{{absent}}", false)],
    headers: [field("x-req-id", "{{id}}")],
    bearer: true,
    kind: "json",
    text: '{"id":{{id}},"n":9007199254740993}',
  };
  const request = prepareRequest(draft, env);
  assert.equal(request.url, "http://localhost:8123/v/7719?r=1&r=a+b%26c");
  assert.deepEqual(request.headers, [
    ["x-req-id", "7719"],
    ["Authorization", "Bearer from-memory"],
  ]);
  assert.equal(request.body.text, '{"id":7719,"n":9007199254740993}');
  assert.deepEqual(prepareRequest({ ...draft, method: "GET", text: "invalid" }, env).body, {
    kind: "empty",
  });
  assert.throws(() => prepareRequest({ ...draft, text: "invalid" }, env), /API_JSON/);
  assert.throws(() =>
    prepareRequest({ ...draft, headers: [field("authorization", "duplicate")] }, env),
  );
  assert.throws(
    () => prepareRequest({ ...draft, headers: [field("a", "hi\r\nx: y")] }, env),
    /API_HEADERS/,
  );
  assert.throws(() => prepareRequest({ ...draft, url: "https://me@localhost" }, env), /API_URL/);
  assert.throws(() => prepareRequest({ ...draft, url: "file:///tmp/test" }, env), /API_URL/);
  assert.throws(() => prepareRequest({ ...draft, url: "{{missing}}/" }, env));
  assert.throws(() => prepareRequest({ ...draft, timeout: 0 }, env));
});

test("API variables and project files cannot expand without limits or run in another project", () => {
  const draft = {
    ...blankRequest("{{baseUrl}}"),
    method: "POST",
    kind: "multipart",
    fields: [
      field("title", "{{name}}"),
      { ...field("doc", "one.txt"), directory: "/a", file: true },
    ],
  };
  assert.deepEqual(missingVariables(draft, env.variables), ["name"]);
  const vars = { ...env, variables: env.variables.concat(field("name", "value")) };
  assert.throws(() => prepareRequest(draft, vars, "/b"), /API_FILE/);
  assert.deepEqual(prepareRequest(draft, vars, "/a").body.fields, [
    { key: "title", value: "value", file: false },
    { key: "doc", value: "one.txt", file: true },
  ]);
  assert.deepEqual(prepareRequest({ ...draft, kind: "form" }, vars).body.fields, [
    ["title", "value"],
  ]);
  const huge = { ...env, variables: [field("data", "a".repeat(100000))] };
  assert.throws(
    () =>
      prepareRequest(
        {
          ...blankRequest("http://localhost"),
          kind: "text",
          method: "POST",
          text: "{{data}}".repeat(11),
        },
        huge,
      ),
    /API_SIZE/,
  );
  assert.throws(() =>
    prepareRequest(draft, { ...vars, variables: [...vars.variables, field("id", "shadow")] }),
  );
});

test("API favorite previews omit authentication, paths and unused body content, preserve variable expressions", () => {
  const secret = "do-not-save";
  const draft = {
    ...blankRequest(
      " https://" + secret + "@host/?token=" + secret + "&key=" + secret + "&id={{id}}#" + secret,
    ),
    method: "POST",
    headers: [
      field("Authorization", secret),
      field("X-API-Key", "{{token}}"),
      field("Cookie", secret),
    ],
    params: [field("password", secret)],
    kind: "multipart",
    text: secret,
    fields: [
      { ...field("upload", secret), file: true, directory: secret },
      field("filed", "{{id}}"),
    ],
  };
  const copy = savedDraft(draft);
  assert.equal(copy.url, "https://host/?token=&key=&id={{id}}");
  assert.equal(copy.headers[1].value, "{{token}}");
  assert.ok(!JSON.stringify(copy).includes(secret));
  assert.equal(copy.fields[0].enabled, false);
  const saved = [{ name: "entry", draft: copy }];
  assert.deepEqual(readRequests(JSON.stringify(saved)), saved);
  assert.deepEqual(
    readRequests(JSON.stringify([{ name: "entry", draft: { ...copy, token: secret } }])),
    saved,
  );
  assert.throws(() =>
    readRequests(JSON.stringify([{ name: "entry", draft: { ...copy, timeout: 0 } }])),
  );
  assert.throws(() =>
    readRequests(
      JSON.stringify([{ name: "entry", draft: { ...copy, text: "值".repeat(360000) } }]),
    ),
  );
  assert.throws(() => readRequests("invalid"));
  assert.throws(() => readRequests('[{"name":"a","draft":{}}]'));
  assert.equal(draft.headers[0].value, secret);
});

test("API response formatting retains big numbers, escaped strings and duplicate keys", () => {
  const text = String.raw`{"id":9007199254740993,"id":1.50e+25,"value":["hello, \"a\"","[{}]",null,{},[]]}`;
  assert.equal(
    formatResponse(text),
    String.raw`{
  "id": 9007199254740993,
  "id": 1.50e+25,
  "value": [
    "hello, \"a\"",
    "[{}]",
    null,
    {},
    []
  ]
}`,
  );
  for (const raw of ["", "1.23", "{invalid", "[".repeat(66) + "]".repeat(66)])
    assert.equal(formatResponse(raw), raw);
});

test("favorite previews and persistence scrub known body fields across import formats", () => {
  const secret = "sample-secret-value";
  const encoded = "id=100%2B1&%70assword=" + secret + "&scope=one&scope=two&token={{token}}";
  const json =
    '{"id":9007199254740993,"id":2,"passenger":"Ada","items":[{"p\\u0061ssword":"' +
    secret +
    '","token":"{{token}}","n":{{n}},"api_key":[1,{"id":2}],"pwd":false,"message":"x: \\"token\\""}]}';
  const base = { ...blankRequest("https://example.org/orders"), method: "POST" };
  const samples = [
    [
      importCurl("curl -d '" + encoded + "' https://example.org/orders").draft,
      encoded.replace(secret, ""),
    ],
    [
      importHttp(
        "POST https://example.org/orders\nContent-Type: application/x-www-form-urlencoded\n\n" +
          encoded,
      )[0].draft,
      encoded.replace(secret, ""),
    ],
    [
      importCurl("curl -d '" + json + "' https://example.org/orders").draft,
      json.replace(secret, "").replace('[1,{"id":2}]', '""').replace("false", '""'),
    ],
    [
      { ...base, kind: "json", text: json },
      json.replace(secret, "").replace('[1,{"id":2}]', '""').replace("false", '""'),
    ],
    [
      {
        ...base,
        kind: "form",
        fields: [field("password", secret), field("id", "1"), field("token", "{{token}}")],
      },
      "",
    ],
  ];
  for (const [draft, expected] of samples) {
    const preview = favoritePreview(draft);
    assert.equal(preview.needsReview, false);
    assert.equal(preview.draft.text, expected);
    const raw = JSON.stringify([{ name: "test", draft: preview.draft }]);
    assert.doesNotMatch(raw, /sample-secret-value/);
    assert.deepEqual(readRequests(raw)[0].draft, preview.draft);
    assert.deepEqual(savedDraft(draft), preview.draft);
    assert.ok(JSON.stringify(draft).includes(secret));
  }
  for (const text of ["raw message", '{"password":', "a=1&%zz=2"]) {
    const preview = favoritePreview({ ...base, kind: "text", text });
    assert.equal(preview.needsReview, true);
    assert.equal(preview.draft.text, text);
  }
});

test("cURL import treats arguments literally and never resolves local file references", () => {
  const { draft } = importCurl(
    "curl 'http://localhost:8123/users' \\\n-H 'x-demo: $DEMO' --json '{\"id\":2}'",
  );
  assert.equal(draft.method, "POST");
  assert.equal(draft.headers[0].value, "$DEMO");
  assert.equal(draft.text, '{"id":2}');
  assert.equal(draft.kind, "json");
  assert.equal(importCurl("curl http://site -XPUT -F doc=@secret.txt").draft.fields[0].value, "");
  assert.throws(() => importCurl("curl -d @file http://site"));
  assert.throws(() => importCurl("curl -K opt http://site"));
  assert.throws(() => importCurl("curl http://site && echo test"));
});

test("a multiline browser cURL imports headers, cookies and JSON into a single draft", () => {
  const lines = [
    "curl --url 'https://example.invalid/api/detail'",
    "  -H 'Accept: application/json, text/plain, */*'",
    "  -H 'Authorization: Bearer demo-only'",
    "  -H 'Connection: keep-alive'",
    "  -H 'Content-Type: application/json'",
    "  -b 'id=example%20value; route=a=b=='",
    "  -H 'Origin: https://example.invalid'",
    "  --data-raw '{\n  \"id\": 7\n}' --compressed",
  ];
  for (const join of [" \\\n", " \\\r\n", " \\  \t\r\n", "\n", " ^\r\n", " `\r\n"]) {
    const { draft } = importCurl(lines.join(join));
    assert.equal(draft.url, "https://example.invalid/api/detail");
    assert.equal(draft.method, "POST");
    assert.equal(draft.kind, "json");
    assert.equal(draft.text, '{\n  "id": 7\n}');
    assert.deepEqual(draft.headers[2], field("Connection", "keep-alive", false));
    assert.deepEqual(draft.headers[4], field("Cookie", "id=example%20value; route=a=b=="));
    const request = prepareRequest(draft, env);
    assert.deepEqual(request.headers.at(-1), ["Origin", "https://example.invalid"]);
    assert.equal(request.headers.find(([key]) => key === "Authorization")[1], "Bearer demo-only");
    assert.doesNotMatch(JSON.stringify(savedDraft(draft)), /example%20value|demo-only/);
  }
});

test("cURL continuations preserve literal bodies and reject cookie files and extra commands", () => {
  const text = "first\\\r\nsecond\nthird";
  const { draft } = importCurl(
    "curl.exe https://example.invalid -ba=1 --cookie 'b=2' --cookie=c=3 `\r\n" +
      "  --data-raw '" +
      text +
      "'",
  );
  assert.equal(draft.text, text);
  assert.deepEqual(draft.headers[0], field("Cookie", "a=1; b=2; c=3"));
  assert.equal(
    importCurl('curl --url "https://exam\\\nple.invalid"').draft.url,
    "https://example.invalid",
  );
  assert.throws(() => importCurl("curl https://example.invalid -b cookies.txt"), /Cookie/);
  assert.throws(
    () => importCurl("curl https://example.invalid --cookie 'a=1\r\nX-Test: 1'"),
    /API_HEADERS/,
  );
  assert.throws(() => importCurl("curl https://example.invalid\ncurl https://example.invalid/2"));
});

test("HTTP import keeps per-request variable snapshots, names, headers and JSON", () => {
  const requests = importHttp(
    '@baseUrl = http://localhost:9000\r\n### Read\r\nGET {{baseUrl}}/a HTTP/1.1\r\nX-A: 1\r\n\r\n### Write\r\n@baseUrl = http://localhost:9001\r\nPOST {{baseUrl}}/b\r\nContent-Type: application/json\r\n\r\n{"ok":true}',
  );
  assert.equal(requests.length, 2);
  assert.equal(requests[0].variables[0].value, "http://localhost:9000");
  assert.equal(requests[0].draft.headers[0].key, "X-A");
  assert.equal(requests[1].name, "Write");
  assert.equal(requests[1].variables[0].value, "http://localhost:9001");
  assert.equal(requests[1].draft.kind, "json");
  assert.throws(() => importHttp("POST http://site\n\n< ./file"));
});

test("OpenAPI imports keep 64-bit IDs, signed defaults and numeric-looking strings intact", () => {
  const source = `{"openapi":"3.0.3","paths":{"/orders":{"post":{
    "parameters":[
      {"name":"id","in":"query","required":true,"example":9007199254740993},
      {"name":"neg","in":"header","required":true,"schema":{"default":-9007199254740993}}
    ],
    "requestBody":{"content":{"application/json":{"example":{
      "ids":[9007199254740991,9007199254740993,18446744073709551615,-9007199254740993,"9007199254740993"]
    }}}}
  }}}}`;
  const request = prepareRequest(importOpenApi(source)[0].draft, env);
  assert.equal(request.url, "http://localhost:8123/orders?id=9007199254740993");
  assert.deepEqual(request.headers, [["neg", "-9007199254740993"]]);
  assert.equal(
    request.body.text.replace(/\s/g, ""),
    '{"ids":[9007199254740991,9007199254740993,18446744073709551615,-9007199254740993,"9007199254740993"]}',
  );
  assert.throws(() => importOpenApi("{broken"), /API_SPEC/);
  assert.throws(() => importOpenApi(JSON.parse(source)), /API_SPEC/);
  assert.match(apiError("API_SPEC_PRECISION $.paths./orders.example[0]"), /YAML.*orders.*JSON/);
});

test("OpenAPI and Spring imports create editable drafts with path and query variables", () => {
  const [v3] = importOpenApi(
    JSON.stringify({
      openapi: "3.1.0",
      servers: [{ url: "https://{tenant}.example/api/" }],
      paths: {
        "/users/{id}": {
          parameters: [{ in: "query", name: "size" }],
          post: {
            summary: "Create",
            parameters: [
              { in: "query", name: "size", required: true, schema: { default: 8 } },
              { in: "header", name: "X-mode" },
            ],
            requestBody: { content: { "application/json": { example: { value: "ok" } } } },
          },
        },
      },
    }),
  );
  assert.equal(v3.draft.url, "https://{{tenant}}.example/api/users/{{id}}");
  assert.deepEqual(v3.draft.params, [field("size", "8")]);
  assert.deepEqual(v3.draft.headers, [field("X-mode", "{{X-mode}}", false)]);
  assert.equal(JSON.parse(v3.draft.text).value, "ok");
  assert.equal(
    importOpenApi(
      JSON.stringify({
        swagger: "2.0",
        host: "local",
        basePath: "/api",
        paths: { "/a": { get: {} } },
      }),
    )[0].draft.url,
    "https://local/api/a",
  );
  assert.throws(() => importOpenApi("{}"));
  const spring = importSpring(`@RequestMapping("/people") @RestController
 class Users {
 // @GetMapping("/ignored")
 @GetMapping(path="/{id}") User read(@PathVariable int id, @RequestParam(name="fields",required=false) String view) { }
 @RequestMapping(method=RequestMethod.POST, value = "/new") User add(@RequestBody User body) { }
 }`);
  assert.equal(spring.length, 2);
  assert.equal(spring[0].draft.url, "{{baseUrl}}/people/{{id}}");
  assert.deepEqual(spring[0].draft.params, [field("fields", "{{fields}}", false)]);
  assert.equal(spring[1].draft.kind, "json");
  assert.equal(spring[1].draft.method, "POST");
});
