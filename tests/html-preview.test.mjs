import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("HTML preview preserves document styles and isolates active content", async () => {
  const dom = new JSDOM("");
  globalThis.window = dom.window;
  globalThis.DOMParser = dom.window.DOMParser;
  const { htmlPreview } = await import("../src/lib/html-preview.ts");
  const result = await htmlPreview(
    '<html lang="en"><head><style>body{color:red}</style></head><body><h1>Hello</h1><script>alert(1)</script><iframe srcdoc="unsafe"></iframe><a href="https://example.com">Link</a><img src="data:image/png;base64,AA==" onerror="alert(1)"></body></html>',
  );
  const parsed = new dom.window.DOMParser().parseFromString(result.html, "text/html");
  assert.equal(parsed.documentElement.lang, "en");
  assert.equal(parsed.head.querySelector("style").textContent, "body{color:red}");
  assert.equal(parsed.head.firstElementChild.httpEquiv, "Content-Security-Policy");
  assert.equal(parsed.querySelector("h1").textContent, "Hello");
  assert.equal(parsed.querySelector("script,iframe,[onerror],[href]"), null);
  assert.equal(result.scripts, true);
  assert.equal((await htmlPreview("<h1>Static page</h1>")).limited, false);
  assert.equal(
    (await htmlPreview('<script type="module" src="/src/main.tsx"></script>')).scripts,
    true,
  );
  const svgLink = await htmlPreview(
    '<svg><a xlink:href="https://example.com"><text>Link</text></a></svg>',
  );
  assert.doesNotMatch(svgLink.html, /xlink:href/i);

  const calls = [];
  const png = "data:image/png;base64,AA==";
  mockIPC((command, args) => {
    calls.push({ command, ...args });
    if (args.path === "assets/theme.css")
      return {
        kind: "text",
        text: 'body{background:url("report%20card.png")} p::after{content:"</style><img id=escaped>"}',
      };
    if (args.path === "assets/report card.png") return { kind: "image", text: png };
    if (args.path === "assets/icon.svg")
      return {
        kind: "text",
        text: '<svg xmlns="http://www.w3.org/2000/svg"><circle r="8"/></svg>',
      };
    throw new Error("File missing");
  });
  try {
    const preview = await htmlPreview(
      `<head><link rel="stylesheet" href="../assets/theme.css?cache=1" media="screen"></head>
       <body><img src="../assets/report%20card.png" alt="Report">
         <div style="background:url('../assets/icon.svg')"></div>
       </body>`,
      { directory: "/project", path: "pages/report.html" },
    );
    const output = new dom.window.DOMParser().parseFromString(preview.html, "text/html");
    assert.equal(output.querySelector('img[alt="Report"]').getAttribute("src"), png);
    assert.equal(output.querySelector("style").media, "screen");
    assert.ok(output.querySelector("style").textContent.includes(`url("${png}")`));
    assert.match(output.querySelector("div").getAttribute("style"), /data:image\/svg\+xml,/i);
    assert.equal(output.querySelector("#escaped, link"), null);
    assert.equal(preview.limited, false);
    assert.deepEqual(
      calls,
      ["assets/report card.png", "assets/icon.svg", "assets/theme.css"].map((path) => ({
        command: "file_read",
        directory: "/project",
        path,
      })),
    );

    calls.length = 0;
    const blocked = await htmlPreview(
      `<link rel="stylesheet" href="https://example.com/style.css">
       <img src="../../outside.png"><img src="file:///etc/secret.png">
       <img src="%2e%2e/%2e%2e/escape.svg"><img src="missing.png">
       <style>body { background: url('https://example.com/img.png') }</style>`,
      { directory: "/project", path: "pages/report.html" },
    );
    assert.equal(blocked.limited, true);
    assert.doesNotMatch(
      blocked.html,
      /example\.com|outside\.png|file:\/\/|escape\.svg|missing\.png/,
    );
    assert.deepEqual(
      calls.map(({ path }) => path),
      ["pages/missing.png"],
    );
    calls.length = 0;
    await htmlPreview('<img src="report.png">');
    assert.equal(calls.length, 0);
  } finally {
    clearMocks();
  }
  dom.window.close();
});
