import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createTestServer } from "./vite-server.mjs";
import React, { act } from "react";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("highlight settings follow palettes, persist custom colors and retain them on save failures", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement", "localStorage"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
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
  const server = await createTestServer();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const setItem = dom.window.Storage.prototype.setItem;
  try {
    const { SettingsProvider, useSettings } = await server.ssrLoadModule(
      "/src/lib/SettingsContext.tsx",
    );
    const { SettingsPanel } = await server.ssrLoadModule("/src/components/SettingsPanel.tsx");
    const { defaults, settingsKey } = await server.ssrLoadModule("/src/lib/settings.ts");
    const { interfacePalette, interfaceThemes } = await server.ssrLoadModule(
      "/src/lib/interface-themes.ts",
    );
    mockIPC((command) => {
      if (command === "autostart_configure") return false;
      if (command === "control_status")
        return { enabled: false, directory: "", endpoint: "", port: 0 };
      return null;
    });
    const { activeIconColor, ...old } = defaults;
    localStorage.setItem(settingsKey, JSON.stringify({ ...old, language: "en" }));
    let context;
    let key = 0;
    function Harness() {
      context = useSettings();
      return React.createElement(SettingsPanel, {
        runtime: { platform: "windows", agents: [], agent_definitions: [] },
        updates: { phase: "idle", progress: { downloaded: 0, total: null } },
        close() {},
        reloadAgents: async () => {},
        workspace: null,
        updateWorkspace() {},
      });
    }
    const render = () =>
      act(async () =>
        root.render(React.createElement(SettingsProvider, { key }, React.createElement(Harness))),
      );
    const color = () => document.documentElement.style.getPropertyValue("--ui-active-icon");
    const mode = () =>
      [...document.querySelectorAll("label")]
        .find((label) => label.firstChild.textContent === "Icon highlight")
        .querySelector("select");
    const click = async (text) => {
      const button = [...document.querySelectorAll("button")].find(
        (button) => button.textContent.trim() === text,
      );
      assert.ok(button, text);
      await act(async () => button.click());
    };
    const select = async (value) =>
      act(async () => {
        mode().value = value;
        mode().dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      });
    await render();
    await click("Appearance");
    assert.equal(document.querySelector(".sidebar-style-picker"), null);
    assert.equal(document.querySelector(".sidebar-style-option"), null);
    assert.equal(context.settings.sidebarStyle, "navigation");
    const toolbar = () => document.querySelector('select[aria-label="Toolbar style"]');
    assert.equal(toolbar().value, "labels");
    await act(async () => {
      toolbar().value = "icons";
      toolbar().dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    assert.equal(context.settings.toolbarStyle, "icons");
    assert.equal(document.documentElement.dataset.toolbarStyle, "icons");
    assert.equal(mode().value, "theme");
    assert.equal(document.querySelector('input[type="color"]'), null);
    const previews = () =>
      [...document.querySelectorAll(".interface-theme-option")].map((card) =>
        card.style.getPropertyValue("--preview-canvas"),
      );
    const previewCanvases = interfaceThemes.map((theme) => theme.dark.canvas);
    for (const theme of interfaceThemes)
      for (const appearance of ["dark", "light"]) {
        await act(async () =>
          context.save({ ...context.settings, interfaceTheme: theme.id, appearance }, false),
        );
        assert.equal(color(), interfacePalette(theme.id, appearance === "light").accent);
        assert.deepEqual(previews(), previewCanvases);
      }
    await select("custom");
    assert.equal(mode().value, "custom");
    const field = () => document.querySelector('[aria-label="Highlight color value"]');
    await act(async () => {
      field().value = "#6633cc";
      field().dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }));
    });
    assert.equal(color(), "#6633cc");
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).activeIconColor, "#6633cc");
    await act(async () =>
      context.save({ ...context.settings, interfaceTheme: "ocean", appearance: "dark" }, false),
    );
    assert.equal(color(), "#6633cc");
    key++;
    await render();
    await click("Appearance");
    assert.equal(toolbar().value, "icons");
    assert.equal(document.documentElement.dataset.toolbarStyle, "icons");
    assert.equal(mode().value, "custom");
    assert.equal(field().value, "#6633cc");
    await act(async () => {
      field().value = "#zzzzzz";
      field().dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }));
    });
    assert.equal(color(), "#6633cc");
    assert.match(
      document.querySelector('[role="alert"]').textContent,
      /Appearance settings are invalid/,
    );
    dom.window.Storage.prototype.setItem = () => {
      throw new Error("Storage denied");
    };
    await select("theme");
    assert.equal(mode().value, "custom");
    assert.equal(color(), "#6633cc");
    assert.match(document.querySelector('[role="alert"]').textContent, /Storage denied/);
    dom.window.Storage.prototype.setItem = setItem;
    await select("theme");
    assert.equal(color(), interfacePalette("ocean", false).accent);
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).activeIconColor, "");
    await act(async () => context.reset());
    assert.equal(document.documentElement.dataset.toolbarStyle, "labels");
    assert.equal(context.settings.sidebarStyle, "navigation");
    assert.equal(color(), interfacePalette(defaults.interfaceTheme, false).accent);
  } finally {
    dom.window.Storage.prototype.setItem = setItem;
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
