import assert from "node:assert/strict";
import test from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";

test("code navigation confirms first start, syncs drafts and reuses read-only dependency tabs", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const name of ["window", "document", "navigator", "localStorage", "HTMLElement"])
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.isTauri = true;
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const { useCodeNavigation } = await server.ssrLoadModule("/src/lib/code-navigation.ts");
  const { useFileDocument } = await server.ssrLoadModule("/src/lib/useFileDocument.ts");
  const root = createRoot(document.getElementById("root"));
  const destination = {
    path: "/approved/site-packages/library.py",
    range: { start: { line: 0, character: 4 }, end: { line: 0, character: 11 } },
    source: "approved-token",
    preview: "def feature():",
  };
  const disk = {
    kind: "text",
    line_ending: "\r\n",
    version: "a".repeat(64),
    readonly: false,
    text: "from library import feature\r\nfeature()\r\n",
    bom: false,
    notice: null,
  };
  const calls = [];
  let delayed;
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (command === "file_read") return disk;
    if (command === "navigation_components") return { items: [{ id: "pyright", installed: true }] };
    if (command === "file_save") return "b".repeat(64);
    if (command === "navigation_start") return "engine";
    if (command === "navigation_query") {
      if (delayed) return delayed.promise;
      const locations = [destination];
      if (args.query === "references")
        locations.unshift({
          path: "main.py",
          range: { start: { line: 1, character: 0 }, end: { line: 1, character: 7 } },
          source: null,
          preview: "feature(value)",
          preview_offset: 0,
        });
      return { locations, truncated: false };
    }
    if (command === "navigation_source") {
      assert.equal(args.source, destination.source);
      return { ...disk, readonly: true, text: destination.preview };
    }
    if (
      [
        "editor_guard",
        "navigation_sync",
        "navigation_stop",
        "plugin:event|listen",
        "plugin:event|unlisten",
      ].includes(command)
    )
      return null;
    throw Error(command);
  });
  let editor;
  let navigation;
  function Harness() {
    editor = useFileDocument();
    navigation = useCodeNavigation(editor, "/repo", 0);
    return null;
  }
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => editor.open("/repo", "main.py"));
    assert.equal(navigation.confirmation.root, "/repo");
    await act(async () => navigation.cancel());
    assert.equal(navigation.confirmation, undefined);
    const origin = { line: 1, character: 2 };
    const draft = "from library import feature\r\nfeature(value)\r\n";
    await act(async () => editor.change(draft));
    await act(async () => navigation.runQuery("definition", origin));
    assert.equal(navigation.confirmation.language, "python");
    assert.ok(!calls.some(({ command }) => command === "navigation_start"));
    await act(async () => navigation.confirm());
    const queryIndex = calls.findIndex(({ command }) => command === "navigation_query");
    assert.deepEqual(calls[queryIndex].args.position, origin);
    assert.deepEqual(calls[queryIndex].args.buffers, [
      { path: "main.py", text: draft.replaceAll("\r\n", "\n"), saved: false },
    ]);
    assert.ok(calls.findIndex(({ command }) => command === "file_save") > queryIndex);
    assert.equal(editor.document.dependency, true);
    assert.equal(editor.document.readonly, true);
    assert.deepEqual(editor.document.range, destination.range);

    await act(async () => navigation.travel(-1));
    assert.equal(editor.document.path, "main.py");
    assert.deepEqual(editor.document.range, { start: origin, end: origin });
    await act(async () => navigation.travel(1));
    assert.equal(editor.document.path, destination.path);
    await act(async () => editor.open("/repo", "main.py"));
    await act(async () => editor.open("/repo", destination.path, undefined, true));
    assert.equal(editor.document.readonly, true);
    assert.equal(calls.filter(({ command }) => command === "navigation_source").length, 1);
    assert.ok(!calls.some(({ command }) => command === "file_open_dropped"));

    await act(async () => editor.open("/repo", "main.py"));
    await act(async () => navigation.runQuery("references", origin));
    const usages = navigation.usages;
    assert.equal(usages.symbol, "feature");
    assert.equal(usages.locations.length, 2);
    assert.equal(navigation.results, undefined);
    await act(async () => navigation.chooseUsage(usages.locations[1]));
    assert.equal(editor.document.path, destination.path);
    assert.equal(navigation.usages, usages);
    await act(async () => navigation.chooseUsage(usages.locations[0]));
    assert.equal(editor.document.path, "main.py");
    assert.equal(navigation.usages, usages);
    await act(async () => navigation.travel(-1));
    assert.equal(editor.document.path, destination.path);
    await act(async () => navigation.closeUsages());
    assert.equal(navigation.usages, undefined);

    await act(async () => editor.open("/repo", "main.py"));
    let doc = Text.of(editor.document.text.split("\r\n"));
    function append(insert) {
      const changes = ChangeSet.of({ from: doc.length, insert }, doc.length);
      const before = doc;
      doc = changes.apply(doc);
      editor.editLarge({ before, doc, changes, separator: "\r\n" });
    }
    await act(async () => append("a".repeat(300000) + "\nfoo"));
    const cursor = { line: doc.lines - 1, character: 5 };
    await act(async () => {
      append("Bar");
      navigation.runQuery("references", cursor);
    });
    const latestQuery = () => calls.findLast((c) => c.command === "navigation_query").args;
    assert.equal(latestQuery().buffers[0].text, doc.toString());
    assert.equal(navigation.usages.symbol, "fooBar");

    delayed = Promise.withResolvers();
    await act(async () => {
      append("X");
      navigation.runQuery("definition", cursor);
    });
    assert.equal(latestQuery().buffers[0].text, doc.toString());
    await act(async () => {
      append("Y");
      delayed.resolve({ locations: [destination], truncated: false });
    });
    assert.equal(navigation.status, "ready");
    assert.equal(editor.document.path, "main.py");
    assert.equal(editor.document.text.endsWith("fooBarXY"), true);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    delete globalThis.isTauri;
  }
});

test("project trust survives reopening and limits automatic starts to installed, local languages", async (t) => {
  const dom = new JSDOM('<input id="draft"/><div id="root"></div>', { url: "http://localhost/" });
  for (const name of ["window", "document", "navigator", "localStorage", "HTMLElement"])
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.isTauri = true;
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const { useCodeNavigation } = await server.ssrLoadModule("/src/lib/code-navigation.ts");
  const { setNavigationTrust, navigationTrust, useTrustedProjects } = await server.ssrLoadModule(
    "/src/lib/navigation-trust.ts",
  );
  const { NavigationNotice, NavigationDialogs } = await server.ssrLoadModule(
    "/src/components/CodeNavigation.tsx",
  );
  const root = createRoot(document.getElementById("root"));
  const starts = [],
    stops = [],
    queries = [];
  let installed = true,
    failure = false,
    delayed,
    delayedQuery,
    settingsOpened = false;
  const handlers = new Map();
  mockIPC((command, args) => {
    switch (command) {
      case "plugin:event|listen":
        handlers.set(args.event, args.handler);
        return args.handler;
      case "plugin:event|unlisten":
        if (handlers.get(args.event) === args.eventId) handlers.delete(args.event);
        return;
      case "navigation_components":
        return {
          items: [
            { id: "pyright", installed },
            { id: "jdtls", installed: true },
          ],
        };
      case "navigation_start":
        starts.push(args);
        if (failure) throw "NAVIGATION_PYTHON_REQUIRED";
        return delayed?.promise ?? String(starts.length);
      case "navigation_query":
        queries.push(args);
        return delayedQuery?.promise ?? { locations: [], truncated: false };
      case "navigation_stop":
        stops.push(args.session);
        return;
      case "navigation_sync":
        return;
      default:
        throw Error(command);
    }
  });
  let navigation, projects;
  function Harness({ directory, path, options, extra }) {
    const file = {
      id: 1,
      directory,
      path,
      kind: "text",
      saved: "demo()",
      text: "demo()",
      ...extra,
    };
    const editor = { document: file, documents: [file], flushEdits: () => editor };
    navigation = useCodeNavigation(editor, directory, 0, options, () => {
      settingsOpened = true;
    });
    projects = useTrustedProjects();
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(NavigationNotice, { navigation }),
      React.createElement(NavigationDialogs, { navigation }),
    );
  }
  const open = (directory, path = "demo.py", options = {}, extra = {}) =>
    act(async () => root.render(React.createElement(Harness, { directory, path, options, extra })));
  const query = () => act(async () => navigation.runQuery("references", { line: 0, character: 1 }));
  const changeTools = () =>
    act(async () =>
      window.__TAURI_INTERNALS__.runCallback(handlers.get("java-components-changed"), {}),
    );
  const revoke = (path) => act(async () => setNavigationTrust(path, false));
  try {
    await t.test(
      "the inline notice preserves focus, drops stale queries and grants both languages once",
      async () => {
        const draft = document.getElementById("draft");
        draft.focus();
        await open("/one");
        assert.equal(document.activeElement, draft);
        assert.equal(document.querySelector("dialog"), null);
        assert.match(document.querySelector(".code-navigation-confirm").textContent, /\/one/);
        assert.equal(starts.length, 0);
        await query();
        await open("/one", "demo.py", {}, { text: "demo(1)" });
        await act(async () => navigation.confirm());
        assert.equal(queries.length, 0);
        assert.equal(navigation.status, "ready");
        assert.deepEqual(projects, [["/one", "project"]]);
        await open("/one", "another.py");
        await open("/one", "Foo.java");
        await open("/one", "demo.py");
        assert.deepEqual(
          starts.map((e) => e.language),
          ["python", "java"],
        );
        await act(async () => root.render(null));
        assert.deepEqual(stops, ["1", "2"]);
        await open("/one");
        assert.equal(navigation.confirmation, undefined);
        assert.equal(starts.length, 3);
        await open("/one/worktree");
        assert.ok(navigation.confirmation);
        await act(async () => navigation.cancel());
        await open("/different");
        assert.ok(navigation.confirmation);
        await open("/one/worktree");
        assert.equal(navigation.confirmation, undefined);
        await query();
        assert.equal(navigation.confirmation.root, "/one/worktree");
        assert.equal(starts.length, 3);
      },
    );
    await t.test("legacy grants keep their scope and revocation ignores late startup", async () => {
      localStorage.setItem(
        JSON.stringify(["uterm.desktop.navigation.enabled.v1", "/old", "python"]),
        "true",
      );
      await open("/old", "Main.java");
      assert.equal(navigation.confirmation.language, "java");
      assert.equal(starts.length, 3);
      delayed = Promise.withResolvers();
      await open("/old");
      assert.equal(navigation.status, "indexing");
      assert.deepEqual(projects, [
        ["/old", "python"],
        ["/one", "project"],
      ]);
      await revoke("/old");
      await act(async () => delayed.resolve("late-start"));
      delayed = undefined;
      assert.ok(stops.includes("late-start"));
      assert.equal(navigation.status, "off");
      assert.equal(navigationTrust("/old"), "revoked");
      assert.equal(navigation.confirmation, undefined);
      assert.deepEqual(projects, [["/one", "project"]]);
    });
    await t.test(
      "manual mode waits for F12, installation resumes the query, revocation clears delayed results",
      async () => {
        const manual = { navigationAutoStart: false };
        installed = false;
        await changeTools();
        await open("/one", "demo.py", manual);
        assert.equal(navigation.missing, false);
        assert.equal(starts.length, 4);
        await query();
        assert.equal(navigation.missing, true);
        await act(async () =>
          document.querySelector(".code-navigation-confirm button:last-child").click(),
        );
        assert.equal(settingsOpened, true);
        assert.equal(starts.length, 4);
        installed = true;
        delayedQuery = Promise.withResolvers();
        await changeTools();
        assert.equal(queries.length, 1);
        assert.equal(navigation.status, "querying");
        await revoke("/one");
        await act(async () => delayedQuery.resolve({ locations: [], truncated: false }));
        delayedQuery = undefined;
        assert.equal(navigation.usages, undefined);
        assert.equal(navigation.status, "off");
        assert.ok(stops.includes("5"));
        await query();
        assert.equal(navigation.confirmation.root, "/one");
        await act(async () => navigation.confirm());
        assert.equal(navigation.status, "ready");
        assert.equal(queries.length, 2);
      },
    );
    await t.test(
      "the wider startup option still respects revocation and file boundaries, failures allow retry",
      async () => {
        const all = { navigationTrustedOnly: false };
        const count = starts.length;
        await open("/old", "demo.py", all);
        await open("uterm-ssh:test", "demo.py", all);
        await open("/untrusted", "demo.py", all, { external: true });
        await open("/untrusted", "demo.py", all, { dependency: true });
        await open("/untrusted", ".venv/lib/test.py", all);
        await open("/untrusted", "README.md", all);
        assert.equal(starts.length, count);
        failure = true;
        await open("/untrusted", "demo.py", all);
        assert.equal(navigation.status, "off");
        assert.ok(navigation.error);
        assert.equal(starts.length, count + 1);
        failure = false;
        await act(async () => navigation.start());
        assert.equal(starts.length, count + 2);
        assert.equal(navigation.status, "ready");
        assert.equal(navigationTrust("/untrusted"), "unknown");
        await open("/untrusted");
        assert.equal(navigation.status, "off");
        assert.ok(navigation.confirmation);
      },
    );
    await t.test(
      "switching away and back waits for stale startup, cancellation discards the session",
      async () => {
        const before = starts.length;
        delayed = Promise.withResolvers();
        await open("/one");
        await open("/two");
        await open("/one");
        assert.equal(starts.length, before + 1);
        const first = delayed;
        delayed = Promise.withResolvers();
        await act(async () => first.resolve("old-project-start"));
        assert.ok(stops.includes("old-project-start"));
        assert.equal(starts.length, before + 2);
        await act(async () => navigation.cancel());
        const second = delayed;
        delayed = undefined;
        await act(async () => navigation.start());
        await act(async () => second.resolve("cancelled-start"));
        assert.ok(stops.includes("cancelled-start"));
        assert.equal(starts.length, before + 3);
        assert.equal(navigation.status, "ready");
      },
    );
    await t.test("blocked storage cannot give implicit permission", async () => {
      const before = starts.length;
      const original = globalThis.localStorage;
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get() {
          throw Error("blocked");
        },
      });
      try {
        await open("/blocked", "demo.py", { navigationTrustedOnly: false });
        await query();
        assert.ok(navigation.error);
        assert.equal(starts.length, before);
      } finally {
        Object.defineProperty(globalThis, "localStorage", { configurable: true, value: original });
      }
    });
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    delete globalThis.isTauri;
  }
});
