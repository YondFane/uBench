import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { createTestServer } from "./vite-server.mjs";

test("worktree discovery bounds concurrency, ignores superseded results and targets the owning project", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { useWorktreeDiscovery } = await server.ssrLoadModule("/src/lib/useWorktreeDiscovery.ts");
  const { emptyWorkspace, reconcileWorktrees } =
    await server.ssrLoadModule("/src/lib/workspace.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  let workspace = emptyWorkspace();
  workspace.projects = Array.from({ length: 6 }, (_, i) => ({
    id: String(i),
    directory: "/repo" + i,
    name: "Repo " + i,
    sessions: [],
    worktrees: i === 0 ? [{ path: "/tree", name: "Custom", branch: "main", id: "tree" }] : [],
  }));
  workspace.selectedProject = "0";
  const requests = [];
  let writes = 0;
  mockIPC((cmd, { directory }) => {
    assert.equal(cmd, "project_worktrees");
    const request = Promise.withResolvers();
    requests.push({ ...request, directory });
    return request.promise;
  });
  function Probe({ revisions }) {
    useWorktreeDiscovery(workspace, revisions, (change) => {
      const next = change(workspace);
      if (next !== workspace) writes++;
      workspace = next;
      return true;
    });
    return null;
  }
  const draw = (revision) =>
    act(async () =>
      root.render(React.createElement(Probe, { revisions: new Map([["/tree", revision]]) })),
    );
  const tree = (branch) => [{ path: "/tree", branch, missing: false }];
  try {
    await draw(0);
    assert.equal(requests.length, 4);
    await draw(1);
    await act(async () =>
      requests.slice(0, 4).forEach((r, i) => r.resolve(i === 0 ? tree("stale") : [])),
    );
    assert.equal(writes, 0);
    assert.deepEqual(
      requests.slice(4).map((x) => x.directory),
      ["/repo4", "/repo5", "/repo0"],
    );
    await act(async () =>
      requests.slice(4).forEach((r, i) => r.resolve(i === 2 ? tree("dev") : [])),
    );
    assert.equal(writes, 1);
    assert.equal(workspace.projects[0].worktrees[0].name, "Custom");
    assert.equal(workspace.projects[0].worktrees[0].branch, "dev");
    await draw(2);
    assert.deepEqual(
      requests.slice(7).map((x) => x.directory),
      ["/repo0"],
    );
    await act(async () => requests[7].resolve(tree("dev")));
    assert.equal(writes, 1);

    const created = [...tree("dev"), { path: "/new", branch: "new", missing: false }];
    await draw(3);
    workspace = reconcileWorktrees(workspace, "0", created);
    await draw(3);
    await act(async () => requests[8].resolve(tree("dev")));
    assert.equal(workspace.projects[0].worktrees.length, 2);
    await draw(4);
    workspace = reconcileWorktrees(workspace, "0", tree("dev"));
    await act(async () => requests[9].resolve(created));
    assert.equal(workspace.projects[0].worktrees.length, 1);
    assert.equal(writes, 1);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
