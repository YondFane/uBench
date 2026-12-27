import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestServer } from "./vite-server.mjs";

test("workspace removal rechecks the source, destination and busy state and retains failed saves", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    const { WorkspaceRemovalDialog } = await server.ssrLoadModule(
      "/src/components/WorkspaceRemovalDialog.tsx",
    );
    const { emptyWorkspace, createWorkspaceGroup, workspaceRemovalBlock } =
      await server.ssrLoadModule("/src/lib/workspace.ts");
    const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
    setUiLanguage("en");
    const initial = emptyWorkspace();
    initial.groups.push(createWorkspaceGroup("other", "Other"), {
      ...createWorkspaceGroup("disk", "Disk"),
      directoryRoot: "/disk",
    });
    initial.projects.push({
      id: "a",
      workspaceId: "local",
      name: "A",
      directory: "/a",
      sessions: [],
    });
    let current = initial;
    let fail = false;
    let busy = false;
    const mount = () =>
      act(async () =>
        root.render(
          createElement(WorkspaceRemovalDialog, {
            id: "local",
            workspace: current,
            block: (state, id) => (busy ? "Task is running" : workspaceRemovalBlock(state, id)),
            update: (change) => {
              const next = change(current);
              if (fail) return false;
              current = next;
              return true;
            },
            close: () => root.render(null),
          }),
        ),
      );
    const q = (selector) => document.querySelector(selector);
    const confirm = () => act(async () => q(".danger").click());
    await mount();
    assert.ok(q("button") === document.activeElement);
    assert.equal(q(".danger").textContent, "Delete workspace");
    assert.equal(q("select").options.length, 1);
    assert.equal(q("select").value, "other");
    await act(async () =>
      q("dialog").dispatchEvent(new dom.window.Event("cancel", { cancelable: true })),
    );
    assert.ok(!q("dialog"));
    assert.equal(current, initial);

    await mount();
    busy = true;
    await mount();
    assert.equal(q(".danger").disabled, true);
    assert.equal(q("[role=alert]").textContent, "Task is running");
    busy = false;
    await mount();
    current = { ...initial, projects: [{ ...initial.projects[0], id: "replacement" }] };
    await confirm();
    assert.match(q("[role=alert]").textContent, /workspace has changed/);
    assert.equal(current.groups.length, 3);
    await act(async () => q("button").click());

    current = initial;
    await mount();
    current = { ...initial, groups: initial.groups.filter((g) => g.id !== "other") };
    await mount();
    assert.equal(q(".danger").disabled, true);
    assert.equal(q("input[value=move]").disabled, true);
    await act(async () => q("button").click());

    setUiLanguage("zh-Hans");
    await mount();
    assert.equal(q("input[value=unlink]").checked, true);
    assert.match(q("legend").textContent, /关联项目 · 1/);
    fail = true;
    await confirm();
    assert.match(q("[role=alert]").textContent, /无法保存/);
    assert.equal(current.projects.length, 1);
    fail = false;
    await confirm();
    assert.ok(!q("dialog"));
    assert.equal(current.projects.length, 0);
    assert.equal(current.selectedWorkspace, "disk");
  } finally {
    await act(async () => root.unmount());
    await server.close();
    dom.window.close();
  }
});
