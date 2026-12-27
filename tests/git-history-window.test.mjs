import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createTestServer } from "./vite-server.mjs";

test("both history views window rows, navigate grouped links, and cancel a pending jump on reset", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { GitHistoryRows, HistoryDisplayButton } = await server.ssrLoadModule(
    "/src/components/GitHistoryGraph.tsx",
  );
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const list = React.createRef();
  const items = Array.from({ length: 10000 }, (_, i) => ({
    id: String(i),
    parents: i === 0 ? ["1", "50", "700"] : i === 9999 ? [] : [String(i + 1)],
    subject: "row " + i,
    author: "Tester",
  }));
  const requested = [];
  const selected = [];
  function render(height, data, loading = false) {
    const history = { items: data, more: data.length < items.length, loading, error: "" };
    root.render(
      React.createElement(
        "div",
        { ref: list },
        React.createElement(
          GitHistoryRows,
          {
            list,
            directory: "/sample",
            height,
            history,
            show: true,
            select: (i) => selected.push(i),
            loadMore: () => requested.push(true),
          },
          (item, index, svg) =>
            React.createElement("button", { className: "git-commit" }, svg, item.subject),
        ),
      ),
    );
  }
  const click = (selector) => act(async () => document.querySelector(selector).click());
  try {
    await act(async () =>
      root.render(
        React.createElement(
          "div",
          { id: "toolbar" },
          React.createElement(HistoryDisplayButton),
          React.createElement("div", { id: "commit-list" }),
        ),
      ),
    );
    await click(".git-graph-settings");
    await act(async () =>
      document.querySelector("#commit-list").dispatchEvent(new window.Event("scroll")),
    );
    assert.ok(
      document.querySelector(".git-graph-options"),
      "A late list scroll must not dismiss graph settings",
    );
    await act(async () =>
      document.querySelector("#toolbar").dispatchEvent(new window.Event("scroll")),
    );
    assert.equal(document.querySelector(".git-graph-options"), null);

    for (const height of [28, 48]) {
      await act(async () => render(height, items));
      assert.ok(document.querySelectorAll(".git-commit").length < 40);
      await click(".git-graph-arrow");
      assert.equal(document.querySelectorAll(".git-graph-options button").length, 2);
      await click(".git-graph-options button:last-child");
      assert.equal(selected.at(-1), 700);
      assert.equal(document.activeElement.textContent, "row 700");
      assert.ok(list.current.scrollTop >= height * 699);
      await click(".git-graph-arrow[data-up=true]");
      assert.equal(document.activeElement.textContent, "row 0");
      await act(async () => {
        list.current.scrollTop = height * 9900;
        list.current.dispatchEvent(new window.Event("scroll"));
      });
      assert.ok(document.querySelectorAll(".git-commit").length < 40);
      assert.ok(document.body.textContent.includes("row 9900"));
      await act(async () => {
        list.current.scrollTop = 0;
        list.current.dispatchEvent(new window.Event("scroll"));
      });
    }
    assert.equal(requested.length, 0);
    await act(async () => render(48, items.slice(0, 100)));
    await click(".git-graph-arrow");
    await click(".git-graph-options button:last-child");
    assert.equal(requested.length, 1);
    assert.ok(document.querySelector(".git-graph-progress"));
    await act(async () => render(48, [], true));
    await act(async () => render(48, items));
    assert.equal(document.querySelector(".git-graph-progress"), null);
    assert.deepEqual(selected, [700, 0, 700, 0]);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    dom.window.close();
  }
});
