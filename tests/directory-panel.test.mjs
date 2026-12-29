import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("directory actions include detected IDEs and handle pending requests and localized errors", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const calls = [];
  const copied = [];
  const directory = String.raw`\\?\D:\项目\a b`;
  const url = "git@code.example:team/project.git";
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text) => copied.push(text) },
  });
  let resolveOpen;
  let resolveUrl;
  let fail = false;
  mockIPC((command, args) => {
    if (command === "git_remote_url") {
      assert.deepEqual(args, { directory });
      if (fail) throw "此工作目录没有配置 Git 远程仓库。";
      return new Promise((resolve) => (resolveUrl = resolve));
    }
    if (command === "directory_tools")
      return [
        { id: "idea", name: "IntelliJ IDEA" },
        { id: "pycharm", name: "PyCharm" },
      ];
    assert.equal(command, "directory_open");
    calls.push(args);
    if (fail) throw "此工作目录没有 GitLab 远程仓库。";
    return new Promise((resolve) => (resolveOpen = resolve));
  });
  try {
    const { DirectoryPanel } = await server.ssrLoadModule("/src/components/DirectoryPanel.tsx");
    const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
    await act(async () => {
      setUiLanguage("zh-Hans");
      root.render(
        React.createElement(DirectoryPanel, {
          directory,
          platform: "macos",
          resizeHandle: null,
          headerActions: null,
        }),
      );
    });
    const buttons = () => [...document.querySelectorAll(".directory-actions button")];
    const gitlab = () => buttons().find((button) => button.textContent.includes("GitLab"));
    const pycharm = () => buttons().find((button) => button.textContent.includes("PyCharm"));
    const labels = buttons().map((button) => button.textContent);
    assert.deepEqual(labels.slice(0, 2), ["拷贝路径", "拷贝 Git 地址"]);
    const [copyPath, copyUrl] = buttons();
    assert.ok(copyUrl.disabled);
    await act(async () => copyPath.click());
    assert.equal(copyPath.textContent, "已拷贝路径");
    await act(async () => resolveUrl(url));
    await act(async () => copyUrl.click());
    assert.equal(copyPath.textContent, "拷贝路径");
    assert.deepEqual(copied, [String.raw`D:\项目\a b`, url]);
    assert.equal(copyUrl.textContent, "已拷贝 Git 地址");
    assert.equal(labels[labels.indexOf("在 GitHub 上查看") + 1], "在 GitLab 上查看");
    assert.ok(labels.indexOf("在 GitLab 上查看") < labels.indexOf("在 IntelliJ IDEA 中打开"));
    assert.equal(labels[labels.indexOf("在 IntelliJ IDEA 中打开") + 1], "在 PyCharm 中打开");
    await act(async () => gitlab().click());
    assert.deepEqual(calls, [{ directory: String.raw`\\?\D:\项目\a b`, target: "gitlab" }]);
    assert.equal(document.querySelector("footer").textContent, String.raw`D:\项目\a b`);
    assert.equal(document.querySelector("footer").title, String.raw`D:\项目\a b`);
    assert.ok(gitlab().disabled);
    assert.ok(buttons().find((button) => button.textContent.includes("GitHub")).disabled);
    await act(async () => resolveOpen());
    assert.equal(gitlab().disabled, false);

    fail = true;
    await act(async () => gitlab().click());
    assert.equal(
      document.querySelector('[role="alert"]').textContent,
      "此工作目录没有 GitLab 远程仓库。",
    );
    await act(async () => setUiLanguage("en"));
    assert.equal(gitlab().textContent, "View on GitLab");
    assert.equal(pycharm().textContent, "Open in PyCharm");
    assert.equal(
      document.querySelector('[role="alert"]').textContent,
      "This working directory has no GitLab remote.",
    );
    fail = false;
    await act(async () => pycharm().click());
    assert.deepEqual(calls.at(-1), { directory: String.raw`\\?\D:\项目\a b`, target: "pycharm" });
    assert.equal(document.querySelector('[role="alert"]'), null);
    await act(async () => resolveOpen());
    fail = true;
    const refocus = () => window.dispatchEvent(new dom.window.Event("focus"));
    await act(async () => {
      refocus();
    });
    await act(async () => copyUrl.click());
    assert.equal(copyUrl.textContent, "Copy Git URL");
    assert.equal(
      document.querySelector('[role="alert"]').textContent,
      "This working directory has no Git remote configured.",
    );
    assert.equal(copied.length, 2);
    fail = false;
    await act(async () => {
      refocus();
      const stale = resolveUrl;
      refocus();
      resolveUrl("https://code.example/updated.git");
      stale(url);
    });
    await act(async () => copyUrl.click());
    assert.equal(copyUrl.textContent, "Git URL copied");
    assert.equal(copied.at(-1), "https://code.example/updated.git");
    assert.equal(document.querySelector('[role="alert"]'), null);
    navigator.clipboard.writeText = async () => {
      throw new Error("permission denied");
    };
    await act(async () => copyUrl.click());
    assert.equal(
      document.querySelector('[role="alert"]').textContent,
      "Could not copy. Check clipboard permissions.",
    );
    assert.equal(copyUrl.disabled, false);
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
