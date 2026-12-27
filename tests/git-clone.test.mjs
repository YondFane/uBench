import assert from "node:assert/strict";
import test from "node:test";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createTestServer } from "./vite-server.mjs";

test("clone retries registration without re-cloning and waits for an up-to-date directory scan", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  try {
    const { GitCloneDialog } = await server.ssrLoadModule("/src/components/GitCloneDialog.tsx");
    const { useDirectoryWorkspaces } = await server.ssrLoadModule(
      "/src/lib/useDirectoryWorkspaces.ts",
    );
    const { createWorkspaceGroup, emptyWorkspace } =
      await server.ssrLoadModule("/src/lib/workspace.ts");
    const current = { current: emptyWorkspace() };
    const logical = current.current.groups[0];
    const group = createWorkspaceGroup("dir", "Projects", "/projects");
    current.current.groups.push(group);
    const project = { name: "sample", directory: "/projects/sample" };
    let allowSave = false;
    let jobs = 0;
    let scans = 0;
    let controls;
    const earlier = Promise.withResolvers();
    mockIPC((command, args) => {
      if (command === "select_project_directory") {
        assert.equal(args.single, true);
        return ["/selected"];
      }
      if (command === "project_directory") {
        assert.equal(args.directory, "/selected");
        return "/projects";
      }
      if (command === "directory_project_clone") {
        jobs++;
        assert.equal(args.targetRoot, "/projects");
        assert.equal(args.source, "https://example.org/team/sample.git");
        assert.equal(args.name, project.name);
        return project;
      }
      if (command === "directory_workspace_scan") {
        if (++scans === 1) return earlier.promise;
        return { root: args.root, projects: [project] };
      }
      throw Error(command);
    });
    function update(change) {
      if (allowSave) current.current = change(current.current);
      return allowSave;
    }
    function Probe() {
      controls = useDirectoryWorkspaces(true, undefined, current, update, new Set(), true);
      return React.createElement(GitCloneDialog, {
        workspace: logical,
        register: (entry) => controls.registerClone(logical, entry),
        close: () => {},
      });
    }
    await act(async () => root.render(React.createElement(Probe)));
    const address = document.querySelector("dialog input");
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        address,
        "git clone https://example.org/team/sample.git",
      );
      address.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    const click = (selector) => act(async () => document.querySelector(selector).click());
    await click(".clone-parent button");
    assert.equal(document.querySelector(".clone-destination").textContent, "/selected/sample");
    await click("button[type=submit]");
    assert.equal(document.querySelector(".clone-destination").textContent, project.directory);
    assert.ok(document.querySelector('[role="alert"]'));
    assert.equal(current.current.projects.length, 0);
    allowSave = true;
    current.current.selectedWorkspace = group.id;
    await click("button[type=submit]");
    assert.equal(jobs, 1);
    const entry = current.current.projects[0];
    assert.equal(entry.workspaceId, logical.id);
    assert.equal(await controls.registerClone(logical, project), entry.id);
    assert.equal(current.current.projects.length, 1);

    await act(async () => {
      void controls.refresh(group.id);
      const added = controls.registerClone(group, project);
      earlier.resolve({ root: group.directoryRoot, projects: [] });
      const id = await added;
      assert.ok(id && id !== entry.id);
      assert.equal(current.current.projects.find((p) => p.id === id).workspaceId, group.id);
    });
    assert.equal(scans, 2);
    current.current.groups = [group];
    assert.equal(await controls.registerClone(logical, project), undefined);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
