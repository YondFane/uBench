import test from "node:test";
import { panelRetryScopes } from "../scripts/panel-retry.ts";
import assert from "node:assert/strict";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";

test("a deferred panel retries a failed import without remounting a sibling or losing the latest props", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { deferPanel } = await server.ssrLoadModule("/src/components/DeferredPanels.tsx");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  let count = 0;
  const first = Promise.withResolvers();
  const Panel = deferPanel(() =>
    ++count === 1
      ? first.promise
      : Promise.resolve(({ label }) => React.createElement("b", null, label)),
  );
  const draw = (label) =>
    act(async () =>
      root.render(
        React.createElement(
          "div",
          null,
          React.createElement("input"),
          React.createElement(Panel, { label }),
        ),
      ),
    );
  try {
    assert.equal(count, 0);
    await draw("old");
    const input = document.querySelector("input");
    input.value = "draft";
    assert.ok(document.querySelector('[role="status"]'));
    await draw("new");
    await act(async () => first.reject(Error("failed")));
    assert.ok(document.querySelector('[role="alert"]'));
    await act(async () => document.querySelector("button").click());
    assert.equal(document.querySelector("b").textContent, "new");
    assert.equal(count, 2);
    assert.equal(document.querySelector("input").value, "draft");
  } finally {
    await act(async () => root.unmount());
    await server.close();
    dom.window.close();
  }
});

test("panel retries remap nested lazy dependencies and preserve the running application", () => {
  const chunks = [
    { fileName: "main.js", isEntry: true, imports: ["react.js"] },
    { fileName: "react.js", isEntry: false, imports: ["core.js"] },
    { fileName: "core.js", isEntry: false, imports: [] },
    { fileName: "panel.js", isEntry: false, imports: ["main.js", "react.js", "shared.js"] },
    { fileName: "shared.js", isEntry: false, imports: ["core.js", "child.js"] },
    { fileName: "child.js", isEntry: false, imports: ["shared.js"] },
  ];
  const scopes = panelRetryScopes(chunks, [chunks[3]]);
  for (const attempt of [1, 2, 3]) {
    const suffix = "?retry=" + attempt;
    assert.deepEqual(scopes["/panel.js" + suffix], { "/shared.js": "/shared.js" + suffix });
    assert.deepEqual(scopes["/shared.js" + suffix], { "/child.js": "/child.js" + suffix });
    assert.deepEqual(scopes["/child.js" + suffix], { "/shared.js": "/shared.js" + suffix });
  }
  assert.equal(Object.keys(scopes).length, 9);
});
