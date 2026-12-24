import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { createTestServer } from "./vite-server.mjs";
import { cleanStep } from "../src/lib/workbench/timeline.ts";
import { redact } from "../src/lib/workbench/context.ts";

test("activity shows the latest count per command, keeps collapse, copies only safe details and collapses retries on recovery", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "Element", "HTMLElement", "Node", "Image"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let copied;
  Object.defineProperty(navigator, "clipboard", {
    value: {
      async writeText(t) {
        copied = t;
      },
    },
  });
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    const { DeskContext } = await server.ssrLoadModule("/src/components/workbench/Bridge.tsx");
    const { TurnActivity } = await server.ssrLoadModule(
      "/src/components/workbench/TurnActivity.tsx",
    );
    const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
    const query = (sel) => document.querySelector(sel);
    const click = (sel) => act(async () => query(sel).click());
    const start = Date.now() - 24 * 60000;
    const render = (steps, reconnecting) =>
      act(async () =>
        root.render(
          h(
            DeskContext.Provider,
            { value: { store: { tell() {} } } },
            h(TurnActivity, {
              steps,
              running: true,
              reconnecting,
              startedAt: start,
              render: (t) => t,
            }),
          ),
        ),
      );
    const rows = [0, null, 0, 0, 1, 0, 0, 1, 1, 0].map((exitCode, i) =>
      cleanStep(
        {
          kind: "command",
          id: i + 1,
          exitCode,
          title: "pwsh.exe -Command 'Get-ChildItem; node --test --token sample-secret'",
          input: "",
          output: exitCode ? "failure TOKEN=sample-secret" : "",
          startedMs: 0,
          durationMs: exitCode === null ? null : 68,
          truncated: !!exitCode,
          state: exitCode === null ? "running" : exitCode ? "failed" : "done",
        },
        redact,
      ),
    );
    await render(rows);
    const counts = () => query(".tw-counts").textContent;
    assert.equal(counts(), "共 10 条1 条运行中6 条成功3 条失败");
    assert.equal(document.querySelectorAll(".tw-step").length, 10);
    assert.match(
      query(".tw-step[data-state=running]").textContent,
      /检查项目并运行 Node 测试.*24 分/,
    );
    await click(".tw-step[data-state=failed] button");
    assert.match(query(".tw-detail").textContent, /failure.*输出已截断/);
    await click(".tw-command button");
    assert.match(copied, /pwsh.exe/);
    assert.doesNotMatch(copied, /sample-secret/);
    assert.doesNotMatch(document.body.innerHTML, /sample-secret/);
    await click(".tw-group-title");
    rows[1] = { ...rows[1], state: "done", exitCode: 0, durationMs: 1440000 };
    await render(rows);
    assert.equal(counts(), "共 10 条7 条成功3 条失败");
    assert.equal(query(".tw-step"), null);
    const notices = [2, 3, 4, 5].map((n) => ({
      ...rows[0],
      id: 10 + n,
      kind: "retry",
      retryGroup: 12,
      output: "Reconnecting... " + n + "/5",
    }));
    await render([...rows, ...notices], 12);
    assert.equal(query(".tw-retry").textContent, "正在重连 5/5");
    await click(".tw-retry button");
    assert.equal(document.querySelectorAll(".tw-retry .tw-branch > div").length, 4);
    await render([...rows, ...notices]);
    assert.equal(query(".tw-retry").textContent, "重连记录 · 4 条");
    setUiLanguage("en");
    await render(rows);
    assert.match(counts(), /Total · 10Succeeded · 7Failed · 3/);
    const denied = {
      ...rows[0],
      id: 51,
      title: "node inspect.mjs",
      state: "failed",
      exitCode: 1,
      output:
        "Error: EPERM: operation not permitted, open 'C:/Temp/test/node_modules/.pnpm/pkg/node_modules/pkg/types.js'\n" +
        "tmp".repeat(999) +
        "\nEnd of trace",
    };
    await render([denied]);
    assert.match(query(".tw-step-title").textContent, /EPERM.*pnpm.*Exit code 1/);
    await click(".tw-step-title");
    assert.match(query(".tw-detail pre").textContent, /EPERM.*\n…\n.*End of trace/s);
    await click(".tw-pnpm-help button");
    assert.equal(
      copied,
      "pnpm install --frozen-lockfile --ignore-scripts --config.package-import-method=copy",
    );
    await click(".tw-command:not(.tw-pnpm-help .tw-command) button");
    assert.equal(copied, denied.title);
    await render([
      denied,
      { ...denied, id: 52, title: "rg missing", output: "" },
      { ...denied, id: 53, title: "git diff --quiet", output: "" },
    ]);
    assert.match(counts(), /No matches · 1Differences · 1Failed · 1/);
    assert.equal(document.querySelectorAll('.tw-step[data-state="failed"]').length, 1);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    dom.window.close();
  }
});
