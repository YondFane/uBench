import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("project search streams results, discards superseded queries and opens the selected line", async () => {
  const dom = new JSDOM('<button id="launcher">Search</button><div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"]) {
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const launcher = document.getElementById("launcher");
  const started = [];
  const cancelled = [];
  const opened = [];
  let previewChanged = false;
  let light = false;
  const first = { path: "src/中文 文件.txt", line: 4, text: "needle", range: [0, 6] };
  const java = 'public static final String EXAMPLE = "中文😀needle";';
  const start = java.indexOf("needle");
  const second = {
    path: "src/Example.java",
    line: 12,
    text: java,
    range: [start, start + "needle".length],
  };
  mockIPC((command, args) => {
    if (command === "window_appearance") return;
    if (command === "project_search_start") {
      started.push(args);
      return;
    }
    if (command === "project_search_cancel") {
      cancelled.push(args.id);
      return;
    }
    if (command === "project_search_preview") {
      return {
        lines: [
          {
            line: args.line || 1,
            text: args.expected,
            range: args.path === second.path ? second.range : null,
          },
        ],
        changed: previewChanged,
      };
    }
    throw Error(command);
  });
  try {
    const { ProjectSearchDialog } = await server.ssrLoadModule(
      "/src/components/ProjectSearchDialog.tsx",
    );
    const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
    const { SettingsProvider } = await server.ssrLoadModule("/src/lib/SettingsContext.tsx");
    const { settingsKey } = await server.ssrLoadModule("/src/lib/settings.ts");
    const fallbackFocus = () => launcher;
    const close = () => root.render(null);
    const mount = () =>
      root.render(
        React.createElement(
          SettingsProvider,
          null,
          React.createElement(ProjectSearchDialog, {
            directory: "/repo/worktree",
            label: "Project / Worktree",
            light,
            mac: false,
            close,
            open: (...args) => opened.push(args),
            fallbackFocus,
          }),
        ),
      );
    const input = () => document.querySelector('[role="combobox"]');
    const scope = () => document.querySelector(".project-search-header select");
    const fill = (value) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
          input(),
          value,
        );
        input().dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
    const key = (key) =>
      act(async () =>
        input().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, bubbles: true })),
      );
    const queryDelay = () => act(async () => new Promise((resolve) => setTimeout(resolve, 280)));
    const emit = (request, message) => act(async () => request.events.onmessage(message));
    const resultRows = () => [...document.querySelectorAll('[role="option"]')];

    setUiLanguage("en");
    launcher.focus();
    await act(async () => mount());
    assert.equal(document.activeElement, input());
    assert.equal(scope().value, "standard");
    assert.equal(started.length, 0);
    await fill("old");
    await queryDelay();
    assert.equal(started[0].directory, "/repo/worktree");
    await fill("needle");
    assert.deepEqual(cancelled, [started[0].id]);
    await emit(started[0], { kind: "results", matches: [first] });
    assert.equal(resultRows().length, 0);
    await queryDelay();

    const request = started[1];
    assert.equal(request.options.query, "needle");
    assert.equal(request.options.scope, "standard");
    assert.equal(request.options.content, true);
    assert.equal(request.options.hidden, false);
    await emit(request, { kind: "results", matches: [first] });
    assert.equal(resultRows().length, 1);
    assert.equal(resultRows()[0].querySelector("mark").textContent, "needle");
    assert.equal(resultRows()[0].querySelector("code span"), null);
    await emit(request, { kind: "results", matches: [second] });
    await emit(request, { kind: "finished", summary: { partial: true, skipped: 0 } });
    assert.match(document.querySelector('[role="status"]').textContent, /Partial results/);
    assert.equal(resultRows().length, 2);
    const javaCode = resultRows()[1].querySelector("code");
    for (let attempt = 0; attempt < 50 && !javaCode.querySelector("span"); attempt++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    const keyword = () =>
      [...javaCode.querySelectorAll("span")].find((el) => el.textContent === "public");
    assert.ok(keyword()?.className);
    const darkClass = keyword().className;
    assert.equal(javaCode.textContent, java);
    assert.equal(javaCode.querySelector("mark").textContent, "needle");
    light = true;
    await act(async () => mount());
    assert.ok(keyword()?.className);
    assert.notEqual(keyword().className, darkClass);
    assert.equal(javaCode.querySelector("mark").textContent, "needle");
    assert.equal(started.at(-1), request);
    const dialog = document.querySelector(".project-search-dialog");
    const header = dialog.querySelector("header");
    const resize = dialog.querySelector(".project-search-resize");
    const divider = dialog.querySelector(".project-search-divider");
    const panes = dialog.querySelector(".project-search-panes");
    dialog.getBoundingClientRect = () => {
      const { left, top, width, height } = dialog.style;
      return new window.DOMRect(
        parseFloat(left) || 100,
        parseFloat(top) || 70,
        parseFloat(width) || 700,
        parseFloat(height) || 540,
      );
    };
    panes.firstElementChild.getBoundingClientRect = () => new window.DOMRect(0, 0, 700, 100);
    Object.defineProperty(panes, "clientHeight", { value: 408 });
    Object.defineProperty(divider, "offsetHeight", { value: 8 });
    function drag(handle, x, y) {
      handle.setPointerCapture = () => {};
      return act(async () => {
        for (const type of ["pointerdown", "pointermove", "pointerup"]) {
          const point = type === "pointerdown" ? [0, 0] : [x, y];
          handle.dispatchEvent(
            new window.PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              button: 0,
              pointerId: 1,
              clientX: point[0],
              clientY: point[1],
            }),
          );
        }
      });
    }
    await drag(header, 64, 38);
    assert.equal(document.activeElement, input());
    assert.equal(dialog.style.left, "164px");
    assert.equal(dialog.style.top, "108px");
    await drag(resize, 80, 44);
    assert.equal(dialog.style.width, "780px");
    assert.equal(dialog.style.height, "584px");
    await drag(resize, 1000, 1000);
    assert.equal(parseFloat(dialog.style.width) + 164, window.innerWidth - 12);
    assert.equal(parseFloat(dialog.style.height) + 108, window.innerHeight - 12);
    await drag(divider, 0, 88);
    assert.equal(divider.getAttribute("aria-valuenow"), "47");
    assert.match(panes.style.gridTemplateRows, /0\.47fr/);
    assert.equal(started.at(-1), request);
    assert.equal(resultRows().length, 2);
    input().focus();
    await key("ArrowDown");
    assert.equal(resultRows()[1].getAttribute("aria-selected"), "true");
    previewChanged = true;
    await key("Enter");
    assert.deepEqual(opened, []);
    assert.match(
      document.querySelector(".project-search-preview [role=status]").textContent,
      /file has changed/,
    );
    previewChanged = false;
    await act(async () => document.querySelector(".project-search-preview button").click());
    await queryDelay();
    const refreshed = started.at(-1);
    await emit(refreshed, { kind: "results", matches: [second] });
    await emit(refreshed, { kind: "finished", summary: { partial: false, skipped: 0 } });
    await key("Enter");
    assert.deepEqual(opened, [[second.path, second.line]]);
    assert.equal(document.querySelector("dialog"), null);
    assert.deepEqual(cancelled, [started[0].id]);

    launcher.focus();
    await act(async () => mount());
    const nameMode = [...document.querySelectorAll(".project-search-modes button")].find(
      (button) => button.textContent === "File name",
    );
    await act(async () => nameMode.click());
    await fill("document.txt");
    await queryDelay();
    const names = started.at(-1);
    assert.equal(names.options.content, false);
    await emit(names, {
      kind: "results",
      matches: [
        { path: "my-document.txt", line: 0, text: "", range: null },
        { path: "docs/document.txt", line: 0, text: "", range: null },
      ],
    });
    assert.equal(resultRows()[0].title, "docs/document.txt");
    assert.equal(resultRows()[0].querySelector("mark").textContent, "document.txt");
    await act(async () => {
      scope().value = "deep";
      scope().dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).projectSearchScope, "deep");
    assert.equal(resultRows().length, 0);
    assert.deepEqual(cancelled, [started[0].id, names.id]);
    await queryDelay();
    const deep = started.at(-1);
    assert.notEqual(deep.id, names.id);
    assert.equal(deep.options.scope, "deep");
    assert.equal(deep.options.query, names.options.query);
    await emit(names, { kind: "results", matches: [first] });
    assert.equal(resultRows().length, 0);
    await act(async () =>
      document
        .querySelector("dialog")
        .dispatchEvent(new dom.window.Event("cancel", { cancelable: true })),
    );
    assert.equal(document.activeElement, launcher);
    assert.deepEqual(cancelled, [started[0].id, names.id, deep.id]);
    await act(async () => mount());
    assert.equal(scope().value, "deep");
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
