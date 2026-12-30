import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";

test("Git line history rejects stale tab responses and refreshes a saved file", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const descriptors = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const requests = [];
  dom.window.__TAURI_INTERNALS__ = {
    invoke(command, args) {
      assert.equal(command, "git_line_blame");
      return new Promise((resolve) => requests.push({ args, resolve }));
    },
  };
  const server = await createTestServer();
  const { useGitLineBlame, lineLabel } = await server.ssrLoadModule("/src/lib/git-line-blame.ts");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const host = dom.window.document.getElementById("root");
  const root = createRoot(host);
  const first = {
    id: 1,
    directory: "/project",
    path: "first.txt",
    kind: "text",
    text: "a",
    saved: "a",
    version: "first",
  };
  const second = { ...first, id: 2, path: "second.txt", version: "second" };
  const sha = "a".repeat(40);
  const history = (subject) => ({
    ranges: [
      { start: 1, count: 2, commit: sha },
      { start: 3, count: 1, commit: null },
    ],
    commits: { [sha]: { author: "Fixture", timestamp: "2026-11-20T00:00:00Z", subject } },
  });
  function Harness({ file }) {
    const { blame } = useGitLineBlame(file, true, 0);
    return React.createElement("span", null, lineLabel(blame, 1, "en")?.title);
  }
  const render = (file) => act(async () => root.render(React.createElement(Harness, { file })));
  async function waitFor(check) {
    for (let attempt = 0; attempt < 80 && !check(); attempt++) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    }
    assert.ok(check());
  }

  try {
    setUiLanguage("en");
    assert.equal(lineLabel(history("Fixture"), 3, "en").text, "Uncommitted");
    assert.equal(lineLabel(history("Fixture"), 3, "en").inline, "Uncommitted");
    assert.equal(lineLabel(history("Fixture"), 4, "en"), null);
    const label = lineLabel(history("Fixture"), 1, "en");
    assert.match(label.text, /Fixture · /);
    assert.equal(label.text.includes(sha), false);
    assert.ok(label.title.includes(sha) && label.title.includes("\nFixture\n"));
    const fixture = history("修复登录");
    fixture.commits[sha].timestamp = "2026-09-11T14:33:42";
    const zh = lineLabel(fixture, 2, "zh-Hans");
    assert.equal(zh.inline, "Fixture, 2026/9/11 14:33 • 修复登录");
    assert.equal(zh.text.includes("修复登录"), false);
    assert.ok(zh.title.includes("14:33:42") && zh.title.endsWith(sha));
    assert.match(lineLabel(fixture, 1, "en").inline, /^Fixture, .*2026.*14:33 • 修复登录$/);
    fixture.commits[sha].timestamp = "unknown";
    fixture.commits[sha].subject = "";
    assert.equal(lineLabel(fixture, 1, "en").inline, "Fixture, unknown");
    await render(first);
    await waitFor(() => requests.length === 1);
    await render(second);
    await act(async () => requests[0].resolve(history("Stale first result")));
    assert.equal(host.textContent, "");
    await waitFor(() => requests.length === 2);
    assert.deepEqual(requests[1].args, {
      directory: "/project",
      path: "second.txt",
      version: "second",
    });
    await act(async () => requests[1].resolve(history("Second result")));
    assert.match(host.textContent, new RegExp(`Second result\\n${sha}$`));

    await render({ ...second, text: "draft" });
    assert.equal(host.textContent, "");
    await render({ ...second, text: "draft", saved: "draft", version: "saved" });
    await waitFor(() => requests.length === 3);
    assert.equal(requests[2].args.version, "saved");
    await act(async () => requests[2].resolve(history("Saved result")));
    assert.match(host.textContent, /Saved result/);
    await act(async () => dom.window.dispatchEvent(new dom.window.Event("focus")));
    assert.equal(host.textContent, "");
    await waitFor(() => requests.length === 4);
    await act(async () => requests[3].resolve(history("Refreshed result")));
    assert.match(host.textContent, /Refreshed result/);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    dom.window.close();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
