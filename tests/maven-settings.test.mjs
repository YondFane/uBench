import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createTestServer } from "./vite-server.mjs";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

test("Maven settings isolate project writes and automatically save the settings-page draft", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { MavenSettings } = await server.ssrLoadModule("/src/components/MavenSettings.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  setUiLanguage("en");
  const globalConfig = {
    distribution: "local",
    home: "/maven",
    settings: "/global.xml",
    repository: "/global-repository",
    wrapper: true,
  };
  let state = {
    revision: "r1",
    global: globalConfig,
    configured: true,
    jdks: [],
    maven_home: "/maven",
    project: {
      maven_scope: "global",
      maven_configured: true,
      maven: { ...globalConfig, repository: "/project-repository" },
      module: ".",
      java_version: 21,
      java_home: "",
      mode: "development",
      maven_profiles: "draft-profile",
      spring_profiles: "dev",
      vm_arguments: [],
      arguments: [],
      jar: "",
      skip_tests: false,
      offline: false,
    },
  };
  const writes = [];
  let failure = "";
  let holdSave = false;
  let releaseSave;
  const busyStates = [];
  let returned;
  let selectedPath = null,
    failPicker = false,
    releasePicker;
  const picks = [];
  mockIPC((command, args) => {
    if (command.startsWith("plugin:event|")) return 1;
    if (command === "java_components") return { items: [], busy: false };
    if (command === "java_configuration") return structuredClone(state);
    if (command === "java_select_path") {
      picks.push(structuredClone(args));
      if (failPicker) throw new Error("JAVA_OPERATION_FAILED");
      return new Promise((resolve) => {
        releasePicker = () => resolve(selectedPath);
      });
    }
    if (command !== "java_save_configuration") throw new Error(command);
    writes.push(structuredClone(args));
    if (failure) throw new Error(failure);
    if (args.global) state.global = structuredClone(args.global);
    if (args.project) state.project = structuredClone(args.project);
    state.revision = "r" + (writes.length + 1);
    if (holdSave)
      return new Promise((resolve) => {
        releaseSave = () => resolve(structuredClone(state));
      });
    return structuredClone(state);
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const button = (text) =>
    [...document.querySelectorAll("button")].find((node) => node.textContent === text);
  const click = async (text) => {
    assert.ok(button(text), text);
    await act(async () => button(text).click());
  };
  const repository = () =>
    [...document.querySelectorAll("label")]
      .find((label) => label.textContent.startsWith("Maven local repository"))
      .querySelector("input");
  const editRepository = (value) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        repository(),
        value,
      );
      repository().dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  try {
    await act(async () =>
      root.render(
        React.createElement(MavenSettings, {
          directory: "/project",
          initial: structuredClone(state),
          initialScope: "project",
          saved: (value) => {
            returned = value;
          },
          busyChanged: (value) => {
            busyStates.push(value);
          },
        }),
      ),
    );
    await click("Save project configuration");
    assert.equal(writes.at(-1).global, null);
    assert.equal(writes.at(-1).project.maven.repository, "/project-repository");
    assert.equal(returned.project.maven_scope, "project");
    await click("Inherit system-wide configuration");
    assert.equal(writes.at(-1).project.maven_scope, "global");
    assert.equal(writes.at(-1).project.maven.repository, "/project-repository");
    await click("System-wide configuration");
    await click("Save system-wide configuration");
    assert.equal(writes.at(-1).project, null);
    assert.equal(writes.at(-1).global.settings, "/global.xml");
    assert.equal(returned.project.maven_profiles, "draft-profile");
    await click("Project configuration");
    await editRepository("/project-unsaved");
    await click("System-wide configuration");
    await editRepository("/global-updated");
    await click("Save system-wide configuration");
    await click("Project configuration");
    assert.equal(repository().value, "/project-unsaved");
    await click("Save project configuration");
    assert.equal(writes.at(-1).project.maven.repository, "/project-unsaved");
    await click("System-wide configuration");
    await editRepository("/global-unsaved");
    await click("Project configuration");
    await editRepository("/project-next");
    await click("Save project configuration");
    await click("System-wide configuration");
    assert.equal(repository().value, "/global-unsaved");
    await click("Project configuration");
    failure = "JAVA_CONFIG_CONFLICT";
    await click("Save project configuration");
    assert.match(document.querySelector('[role="alert"]').textContent, /Another window changed/);
    assert.ok(
      [...document.querySelectorAll("input")].some((node) => node.value === "/project-next"),
    );
    failure = "";
    holdSave = true;
    await click("Save project configuration");
    assert.equal(busyStates.at(-1), true);
    assert.ok(
      [...document.querySelectorAll(".java-scope-tabs button")].every((button) => button.disabled),
    );
    await act(async () => releaseSave());
    assert.equal(busyStates.at(-1), false);
    holdSave = false;
    const pick = (kind, path) =>
      act(async () => {
        selectedPath = path;
        document.querySelector(`button[aria-label="${kind}"]`).click();
      });
    await pick("Choose Maven home", String.raw`\\?\C:\Maven 中文`);
    assert.ok(
      [...document.querySelectorAll(".java-scope-tabs button")].every((button) => button.disabled),
    );
    assert.equal(busyStates.at(-1), true);
    await act(async () => releasePicker());
    assert.equal(busyStates.at(-1), false);
    await pick("Choose Maven settings file", String.raw`\\?\C:\配置\settings.xml`);
    await act(async () => releasePicker());
    await pick("Choose Maven local repository", String.raw`\\?\UNC\server\repo`);
    await act(async () => releasePicker());
    assert.deepEqual(
      picks.map((pick) => pick.kind),
      ["home", "settings", "repository"],
    );
    assert.equal(repository().value, String.raw`\\server\repo`);
    await click("Save project configuration");
    assert.equal(writes.at(-1).project.maven.home, String.raw`C:\Maven 中文`);
    assert.equal(writes.at(-1).project.maven.settings, String.raw`C:\配置\settings.xml`);
    await pick("Choose Maven local repository", null);
    await act(async () => releasePicker());
    assert.equal(repository().value, String.raw`\\server\repo`);
    failPicker = true;
    await pick("Choose Maven settings file", null);
    assert.match(document.querySelector('[role="alert"]').textContent, /failed/i);
    assert.equal(busyStates.at(-1), false);

    await act(async () =>
      root.render(
        React.createElement(MavenSettings, {
          key: "automatic",
          initial: structuredClone(state),
          busyChanged: (value) => busyStates.push(value),
        }),
      ),
    );
    assert.equal(button("Save system-wide configuration"), undefined);
    assert.equal(button("Reload"), undefined);
    const afterDebounce = () => act(async () => new Promise((resolve) => setTimeout(resolve, 425)));
    const beforeAutosave = writes.length;
    const revision = state.revision;
    holdSave = true;
    await editRepository("/part");
    await editRepository("/new-global");
    assert.equal(writes.length, beforeAutosave);
    assert.equal(busyStates.at(-1), true);
    assert.match(document.querySelector('[role="status"]').textContent, /Saving/);
    await afterDebounce();
    assert.equal(writes.length, beforeAutosave + 1);
    assert.equal(writes.at(-1).global.repository, "/new-global");
    assert.equal(writes.at(-1).project, null);
    assert.equal(writes.at(-1).directory, null);
    assert.equal(writes.at(-1).revision, revision);
    assert.equal(busyStates.at(-1), true);
    assert.equal(repository().disabled, false);
    await editRepository("/edited-during-save");
    await afterDebounce();
    assert.equal(writes.length, beforeAutosave + 1);
    const firstSaveRevision = state.revision;
    await act(async () => releaseSave());
    assert.equal(repository().value, "/edited-during-save");
    assert.equal(busyStates.at(-1), true);
    await afterDebounce();
    assert.equal(writes.length, beforeAutosave + 2);
    assert.equal(writes.at(-1).global.repository, "/edited-during-save");
    assert.equal(writes.at(-1).revision, firstSaveRevision);
    await act(async () => releaseSave());
    assert.equal(busyStates.at(-1), false);
    assert.equal(document.querySelector('[role="status"]').textContent, "Saved");
    holdSave = false;
    failure = "JAVA_CONFIG_CONFLICT";
    const latestRevision = state.revision;
    await editRepository("/conflicting-draft");
    await afterDebounce();
    assert.equal(writes.at(-1).revision, latestRevision);
    assert.match(document.querySelector('[role="alert"]').textContent, /Another window changed/);
    assert.equal(repository().value, "/conflicting-draft");
    assert.equal(button("Retry save"), undefined);
    assert.equal(busyStates.at(-1), false);
    const afterConflict = writes.length;
    await editRepository("/keep-editing");
    await afterDebounce();
    assert.equal(writes.length, afterConflict);
    assert.equal(repository().value, "/keep-editing");
    failure = "";
    state.global = { ...state.global, repository: "/external-update" };
    await click("Reload");
    assert.equal(repository().value, "/external-update");
    assert.equal(document.querySelector('[role="alert"]'), null);
    await afterDebounce();
    assert.equal(writes.length, afterConflict);
    failure = "JAVA_CONFIG_SAVE";
    await editRepository("/retry-draft");
    await afterDebounce();
    assert.match(document.querySelector('[role="alert"]').textContent, /Could not save/);
    assert.equal(repository().value, "/retry-draft");
    failure = "";
    await click("Retry save");
    assert.equal(state.global.repository, "/retry-draft");
    assert.equal(document.querySelector('[role="status"]').textContent, "Saved");
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});

test("Maven settings apply only this form's successful package installation", async (context) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  for (const key of ["window", "document", "navigator", "HTMLElement"])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createTestServer();
  const { MavenSettings } = await server.ssrLoadModule("/src/components/MavenSettings.tsx");
  const { setUiLanguage } = await server.ssrLoadModule("/src/lib/i18n.ts");
  const { emit } = await import("@tauri-apps/api/event");
  setUiLanguage("en");
  const local = {
    distribution: "local",
    home: "/tools/local",
    settings: "/custom/settings.xml",
    repository: "/repo",
    wrapper: true,
  };
  const state = {
    revision: "initial",
    global: local,
    project: { maven: { ...local, repository: "/project-repo" }, maven_scope: "project" },
    jdks: [],
  };
  const maven = {
    id: "maven",
    version: "3.10.0",
    source: "https://example.org/maven.zip",
    size: 10000000,
    installed: false,
    downloaded: 0,
  };
  const status = () => ({ items: [{ id: "jdk-21", installed: true }, { ...maven }], busy: false });
  const writes = [],
    operations = [],
    locks = [];
  let opened, finish, fail, finishCancel;
  mockIPC(
    (command, args) => {
      if (command === "java_configuration") return structuredClone(state);
      if (command === "java_save_configuration") {
        writes.push(structuredClone(args));
        return {
          ...state,
          global: args.global ?? state.global,
          project: args.project ?? state.project,
        };
      }
      if (command === "open_external") {
        opened = args.url;
        return;
      }
      assert.equal(command, "java_components");
      if (args.action === "status") return status();
      assert.equal(args.id, "maven");
      operations.push(args.action);
      if (args.action === "cancel")
        return new Promise((resolve) => {
          finishCancel = () => resolve(status());
        });
      return new Promise((resolve, reject) => {
        finish = (options = {}) => resolve({ ...status(), ...options });
        fail = reject;
      });
    },
    { shouldMockEvents: true },
  );
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  const render = (props) =>
    act(async () =>
      root.render(
        React.createElement(MavenSettings, {
          busyChanged: (value) => locks.push(value),
          ...props,
        }),
      ),
    );
  const button = (text) =>
    [...document.querySelectorAll("button")].find((node) => node.textContent === text);
  const click = (text) =>
    act(async () => {
      assert.equal(button(text)?.disabled, false, text);
      button(text).click();
    });
  const home = () => document.querySelector('[aria-label="Maven home"]');
  const source = () => document.querySelector("select");
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 425)));
  try {
    await render({});
    await context.test(
      "manual download, invalid archive and dismissed picker leave the source alone",
      async () => {
        assert.equal(source().options[1].disabled, true);
        assert.match(document.querySelector(".maven-package").textContent, /3\.10\.0.*10\.0 MB/);
        await click("Download manually");
        assert.equal(opened, maven.source);
        await click("Offline install");
        await act(async () => fail("DB_COMPONENT_HASH"));
        assert.match(
          document.querySelector('[role="alert"]').textContent,
          /verification|checksum/i,
        );
        await click("Offline install");
        maven.installed = true;
        await act(async () => finish({ picker_cancelled: true }));
        assert.equal(source().value, "local");
        assert.equal(home().value, local.home);
        assert.equal(locks.at(-1), false);
        maven.installed = false;
        await act(async () => emit("java-components-changed"));
        assert.equal(writes.length, 0);
      },
    );
    await context.test(
      "cancellation waits for both replies and ignores a late success",
      async () => {
        await click("Download and use");
        assert.equal(locks.at(-1), true);
        assert.equal(source().disabled, true);
        await act(async () =>
          emit("java-component-progress", { id: "maven", received: 4000000, total: maven.size }),
        );
        assert.equal(document.querySelector("progress").value, 4000000);
        await click("Cancel installation");
        maven.downloaded = 4000000;
        await act(async () => finish({ items: [{ ...maven, installed: true }] }));
        assert.equal(locks.at(-1), true);
        await act(async () => finishCancel());
        assert.equal(locks.at(-1), false);
        assert.equal(source().value, "local");
        assert.equal(writes.length, 0);
      },
    );
    await context.test(
      "resume uses managed home, autosaves only the source and restores the local path",
      async () => {
        await click("Resume download and use");
        maven.installed = true;
        maven.home = String.raw`\\?\C:\Managed Maven\apache-maven`;
        await act(async () => finish());
        assert.equal(source().value, "managed");
        assert.equal(home().readOnly, true);
        assert.equal(home().value, String.raw`C:\Managed Maven\apache-maven`);
        assert.equal(locks.at(-1), true);
        await settle();
        assert.equal(locks.at(-1), false);
        assert.equal(writes.length, 1);
        assert.deepEqual(writes[0].global, { ...local, distribution: "managed" });
        assert.equal(writes[0].project, null);
        await act(async () => {
          source().value = "local";
          source().dispatchEvent(new dom.window.Event("change", { bubbles: true }));
        });
        assert.equal(home().value, local.home);
        assert.equal(home().readOnly, false);
        await settle();
        assert.deepEqual(writes.at(-1).global, local);
      },
    );
    await context.test("offline import updates only the project draft until Save", async () => {
      maven.installed = false;
      const before = writes.length;
      await render({
        key: "project",
        directory: "/project",
        initial: state,
        initialScope: "project",
      });
      await click("Offline install");
      assert.ok(
        [...document.querySelectorAll(".java-scope-tabs button")].every((node) => node.disabled),
      );
      assert.equal(button("Save project configuration").disabled, true);
      maven.installed = true;
      await act(async () => finish());
      assert.equal(source().value, "managed");
      assert.equal(locks.at(-1), false);
      assert.equal(writes.length, before);
      await click("Save project configuration");
      assert.equal(writes.at(-1).global, null);
      assert.deepEqual(writes.at(-1).project.maven, {
        ...state.project.maven,
        distribution: "managed",
      });
      assert.deepEqual(operations, ["import", "import", "install", "cancel", "install", "import"]);
    });
  } finally {
    await act(async () => root.unmount());
    clearMocks();
    await server.close();
    dom.window.close();
  }
});
