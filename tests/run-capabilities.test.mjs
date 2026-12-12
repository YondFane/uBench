import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createTestServer } from "./vite-server.mjs";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("run buttons follow project capabilities, reject stale responses and disable unsupported actions", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { useRunCapabilities } = await server.ssrLoadModule("/src/lib/useRunCapabilities.ts");
  const { ProjectRunButton } = await server.ssrLoadModule("/src/components/ProjectRunButton.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  setUiLanguage("en");
  const requests = [];
  let clicks = 0;
  mockIPC((cmd, args) => {
    assert.equal(cmd, "project_run_capabilities");
    return new Promise((resolve, reject) => requests.push({ args, resolve, reject }));
  });
  function Probe({ directory }) {
    const state = useRunCapabilities(directory, true);
    return React.createElement(
      "div",
      null,
      ...["java", "python", "frontend"].map((language) =>
        React.createElement(ProjectRunButton, {
          key: language,
          title: language,
          running: false,
          runTasks: { tasks: [], ready: true, error: "", refresh() {} },
          pressed: false,
          disabled: !state.available(language),
          disabledReason: state.reason(language),
          onClick: () => clicks++,
          onSelect: () => {},
        }),
      ),
    );
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const button = (language) => document.querySelector(`button[title^="${language}"]`);
  const render = (directory) =>
    act(async () => root.render(React.createElement(Probe, { directory })));
  try {
    await render("/java");
    assert.equal(button("java").disabled, true);
    assert.match(button("java").title, /Identifying/);
    await render("/frontend");
    assert.equal(requests[1].args.directory, "/frontend");
    await act(async () =>
      requests[1].resolve({ java: false, python: false, frontend: true, truncated: false }),
    );
    await act(async () =>
      requests[0].resolve({ java: true, python: false, frontend: false, truncated: false }),
    );
    assert.equal(button("java").disabled, true);
    assert.equal(button("frontend").disabled, false);
    assert.match(button("java").title, /pom.xml/);
    await act(async () => {
      button("java").click();
      button("frontend").click();
    });
    assert.equal(clicks, 1);
    await act(async () => window.dispatchEvent(new dom.window.Event("focus")));
    await act(async () => requests[2].reject(new Error("missing folder")));
    assert.equal(button("frontend").disabled, true);
    assert.match(button("frontend").title, /Could not identify/);
    await act(async () => window.dispatchEvent(new dom.window.Event("focus")));
    await act(async () =>
      requests[3].resolve({ java: true, python: true, frontend: true, truncated: false }),
    );
    for (const language of ["java", "python", "frontend"])
      assert.equal(button(language).disabled, false);
    await render("/python-tree");
    assert.equal(
      button("frontend").disabled,
      true,
      "do not use the previous root while reading a Worktree",
    );
    await act(async () =>
      requests[4].resolve({ java: false, python: false, frontend: false, truncated: true }),
    );
    assert.match(button("python").title, /scan limit/);
    await render("/frontend");
    assert.equal(
      button("frontend").disabled,
      false,
      "reuse only this directory's detected state while rechecking",
    );
    assert.equal(requests[5].args.directory, "/frontend");
    await act(async () =>
      requests[5].resolve({ java: true, python: false, frontend: false, truncated: false }),
    );
    assert.equal(button("frontend").disabled, true);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
