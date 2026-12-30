import test from "node:test";
import assert from "node:assert/strict";
import {
  availableAgents,
  defaults,
  readSettings,
  binding,
  chord,
  shortcutCommand,
  shortcutLabel,
  validateShortcuts,
  sessionFromLink,
  sessionLink,
} from "../src/lib/settings.ts";
test("font shortcuts accept plus and equals, respect platform modifiers and custom bindings", () => {
  const key = (code, patch = {}) => ({
    code,
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...patch,
  });
  assert.equal(shortcutCommand(defaults, key("Minus"), false), "fontDecrease");
  assert.equal(shortcutCommand(defaults, key("Equal"), false), "fontIncrease");
  assert.equal(shortcutCommand(defaults, key("Equal", { shiftKey: true }), false), "fontIncrease");
  assert.equal(shortcutCommand(defaults, key("Equal", { altKey: true }), false), undefined);
  assert.equal(shortcutCommand(defaults, key("Equal"), true), undefined);
  assert.equal(
    shortcutCommand(defaults, key("Equal", { ctrlKey: false, metaKey: true }), true),
    "fontIncrease",
  );
  const custom = {
    ...defaults,
    shortcuts: { fontIncrease: "Mod+Alt+KeyI", palette: "Mod+Shift+Equal" },
  };
  assert.equal(shortcutCommand(custom, key("Equal", { shiftKey: true }), false), "palette");
  assert.equal(shortcutCommand(custom, key("Equal"), false), undefined);
  assert.equal(shortcutCommand(custom, key("KeyI", { altKey: true }), false), "fontIncrease");
  const older = { ...defaults, shortcuts: { palette: "Mod+Minus" } };
  assert.equal(binding(older, "fontDecrease", false), "");
  assert.doesNotThrow(() => validateShortcuts(older, false));
  assert.equal(shortcutCommand(older, key("Minus"), false), "palette");
  assert.equal(shortcutLabel("Mod+Minus", false), "Ctrl+-");
  assert.equal(shortcutLabel("Mod+Equal", true), "⌘++");
});
test("navigation starts automatically only with project trust by default", () => {
  const { navigationAutoStart, navigationTrustedOnly, ...old } = defaults;
  const migrated = readSettings(JSON.stringify(old));
  assert.equal(migrated.navigationAutoStart, true);
  assert.equal(migrated.navigationTrustedOnly, true);
  const manual = { ...defaults, navigationAutoStart: false, navigationTrustedOnly: false };
  assert.deepEqual(readSettings(JSON.stringify(manual)), manual);
});
test("settings round trip and invalid data is rejected without normalizing it away", () => {
  assert.deepEqual(readSettings(JSON.stringify(defaults)), defaults);
  for (const patch of [
    { version: 2 },
    { automaticUpdates: "yes" },
    { navigationAutoStart: 1 },
    { navigationTrustedOnly: "false" },
    { fileTabLimit: 0 },
    { fileTabLimit: 1.5 },
    { fileTabLimit: "10" },
    { fontSize: 999 },
    { scrollback: -1 },
    { cursorStyle: "triangle" },
    { fontThicken: "yes" },
    { usageRemote: "yes" },
    { usageRefreshInterval: 9 },
    { usageRefreshInterval: 3601 },
    { usageRefreshInterval: 10.5 },
    { language: "de" },
    { shortcuts: { unknown: "" } },
  ])
    assert.throws(() => readSettings(JSON.stringify({ ...defaults, ...patch })));
});
test("code wrapping defaults migrate, persist and reject non-boolean preferences", () => {
  const { codeLineWrapping, ...old } = defaults;
  assert.equal(codeLineWrapping, false);
  assert.equal(readSettings(JSON.stringify(old)).codeLineWrapping, false);
  const saved = readSettings(JSON.stringify({ ...defaults, codeLineWrapping: true }));
  assert.equal(saved.codeLineWrapping, true);
  assert.equal(saved.noteLineWrapping, defaults.noteLineWrapping);
  for (const value of ["false", 0, null])
    assert.throws(() => readSettings(JSON.stringify({ ...defaults, codeLineWrapping: value })));
});
test("Git line history defaults to inline and migrates old saves without re-enabling disabled history", () => {
  const { gitLineBlameMode, ...old } = defaults;
  const read = (options) => readSettings(JSON.stringify({ ...old, ...options }));
  assert.equal(gitLineBlameMode, "inline");
  assert.equal(readSettings(null).gitLineBlameMode, "inline");
  assert.equal(read({}).gitLineBlameMode, "inline");
  for (const gitLineBlameInline of [undefined, false, true]) {
    assert.deepEqual(read({ gitLineBlame: true, gitLineBlameInline }), defaults);
    assert.equal(read({ gitLineBlame: false, gitLineBlameInline }).gitLineBlameMode, "off");
  }
  for (const mode of ["inline", "status", "off"]) {
    const saved = read({ gitLineBlameMode: mode });
    assert.equal(readSettings(JSON.stringify(saved)).gitLineBlameMode, mode);
  }
  for (const mode of [null, true, "false", "hidden"])
    assert.throws(() => read({ gitLineBlameMode: mode }));
  assert.throws(() => read({ gitLineBlameInline: "true" }));
  assert.throws(() => read({ gitLineBlame: "true" }));
});
test("note editor preferences migrate and persist independently of file and terminal fonts", () => {
  const { noteFontSize, noteFontFamily, noteLineWrapping, ...old } = defaults;
  const migrated = readSettings(JSON.stringify({ ...old, fileFontSize: 19 }));
  assert.equal(migrated.noteFontSize, 19);
  assert.equal(migrated.noteFontFamily, noteFontFamily);
  assert.equal(migrated.noteLineWrapping, noteLineWrapping);
  const edited = readSettings(
    JSON.stringify({
      ...migrated,
      noteFontSize: 22,
      noteFontFamily: "Arial, sans-serif",
      noteLineWrapping: false,
    }),
  );
  assert.equal(edited.noteFontSize, 22);
  assert.equal(edited.noteFontFamily, "Arial, sans-serif");
  assert.equal(edited.noteLineWrapping, false);
  assert.equal(edited.fileFontSize, 19);
  assert.equal(edited.fontFamily, defaults.fontFamily);
  assert.equal(edited.fontSize, defaults.fontSize);
  for (const patch of [
    { noteFontSize: 33 },
    { noteFontSize: 14.5 },
    { noteFontFamily: "" },
    { noteLineWrapping: "false" },
  ])
    assert.throws(() => readSettings(JSON.stringify({ ...edited, ...patch })));
});

test("connection sections default visible for old settings and preserve independent choices", () => {
  const { showSshConnections, showRedisConnections, ...old } = defaults;
  const migrated = readSettings(JSON.stringify(old));
  assert.equal(migrated.showSshConnections, true);
  assert.equal(migrated.showRedisConnections, true);
  for (const ssh of [false, true]) {
    for (const redis of [false, true]) {
      const settings = readSettings(
        JSON.stringify({ ...defaults, showSshConnections: ssh, showRedisConnections: redis }),
      );
      assert.equal(settings.showSshConnections, ssh);
      assert.equal(settings.showRedisConnections, redis);
    }
  }
  for (const key of ["showSshConnections", "showRedisConnections"])
    for (const value of [null, 0, 1, "false", []])
      assert.throws(() => readSettings(JSON.stringify({ ...defaults, [key]: value })));
});
test("active icon colors default to the theme and reject invalid saved colors", () => {
  const { activeIconColor, ...old } = defaults;
  assert.equal(readSettings(null).activeIconColor, "");
  assert.equal(readSettings(JSON.stringify(old)).activeIconColor, "");
  for (const color of ["", "#62d98a", "#AABBCC", "#000000", "#ffffff"]) {
    const saved = readSettings(JSON.stringify({ ...defaults, activeIconColor: color }));
    assert.equal(readSettings(JSON.stringify(saved)).activeIconColor, color);
  }
  for (const color of [
    null,
    false,
    123,
    [],
    "red",
    "#abc",
    "#gg1234",
    "#12345678",
    "var(--ui-text)",
  ])
    assert.throws(() => readSettings(JSON.stringify({ ...defaults, activeIconColor: color })));
});
test("sidebar settings normalize legacy layouts without losing other preferences", () => {
  const { sidebarStyle, ...old } = defaults;
  assert.equal(readSettings(null).sidebarStyle, "navigation");
  assert.equal(readSettings(JSON.stringify(old)).sidebarStyle, "navigation");
  for (const style of ["classic", "navigation"]) {
    const saved = readSettings(JSON.stringify({ ...defaults, sidebarStyle: style }));
    assert.equal(readSettings(JSON.stringify(saved)).sidebarStyle, "navigation");
    assert.deepEqual(saved, { ...defaults, sidebarStyle: "navigation" });
  }
  for (const style of [null, false, 0, "", "compact", [], {}])
    assert.throws(() => readSettings(JSON.stringify({ ...defaults, sidebarStyle: style })));
});

test("platform shortcuts avoid project and terminal search collisions", () => {
  for (const mac of [true, false]) {
    validateShortcuts(defaults, mac);
    assert.notEqual(binding(defaults, "search", mac), binding(defaults, "terminalSearch", mac));
  }
  assert.equal(
    chord({ metaKey: false, ctrlKey: true, shiftKey: true, altKey: false, code: "KeyP" }, false),
    "Mod+Shift+KeyP",
  );
  assert.equal(
    chord({ metaKey: true, ctrlKey: true, shiftKey: true, altKey: false, code: "KeyP" }, true),
    "",
  );
  assert.equal(binding({ ...defaults, shortcuts: { palette: "" } }, "palette", true), "");
});
test("sidebar shortcuts support platform modifiers, customization and disabling", () => {
  for (const mac of [true, false]) {
    assert.equal(binding(defaults, "toggleSidebar", mac), "Mod+KeyB");
    assert.equal(binding(defaults, "toggleInspector", mac), "Mod+Alt+KeyB");
    validateShortcuts(defaults, mac);
    const settings = readSettings(
      JSON.stringify({
        ...defaults,
        shortcuts: { toggleSidebar: "", toggleInspector: "Mod+Shift+KeyB" },
      }),
    );
    assert.equal(binding(settings, "toggleSidebar", mac), "");
    assert.equal(binding(settings, "toggleInspector", mac), "Mod+Shift+KeyB");
    validateShortcuts(settings, mac);
  }
});
test("workspace shortcuts use platform modifiers and preserve existing custom bindings", () => {
  for (const mac of [true, false]) {
    for (const [id, code] of [
      ["nextWorkspace", "BracketRight"],
      ["previousWorkspace", "BracketLeft"],
    ]) {
      const event = { metaKey: mac, ctrlKey: !mac, altKey: true, shiftKey: false, code };
      assert.equal(binding(defaults, id, mac), `Mod+Alt+${code}`);
      assert.equal(shortcutCommand(defaults, event, mac), id);
      const disabled = readSettings(JSON.stringify({ ...defaults, shortcuts: { [id]: "" } }));
      assert.equal(shortcutCommand(disabled, event, mac), undefined);
      const existing = { ...defaults, shortcuts: { agents: `Mod+Alt+${code}` } };
      assert.equal(binding(existing, id, mac), "");
      assert.equal(shortcutCommand(existing, event, mac), "agents");
      validateShortcuts(existing, mac);
      const custom = readSettings(
        JSON.stringify({ ...defaults, shortcuts: { [id]: "Mod+Shift+Digit9" } }),
      );
      assert.equal(binding(custom, id, mac), "Mod+Shift+Digit9");
      validateShortcuts(custom, mac);
    }
  }
});

test("rebindings reject collisions and reserved editing keys", () => {
  assert.throws(() =>
    validateShortcuts({ ...defaults, shortcuts: { settings: "Mod+KeyP" } }, true),
  );
  assert.throws(() =>
    validateShortcuts({ ...defaults, shortcuts: { settings: "Mod+KeyC" } }, true),
  );
  validateShortcuts({ ...defaults, shortcuts: { settings: "Mod+Alt+Comma" } }, false);
});
test("session links cannot carry terminal commands or paths", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  assert.equal(sessionLink(id), "ubench://session/" + id);
  assert.equal(sessionFromLink(sessionLink(id)), id);
  for (const suffix of ["?cmd=whoami", "#test", "/extra"])
    assert.throws(() => sessionFromLink(sessionLink(id) + suffix));
  assert.equal(sessionFromLink(`uterm://session/${id}`), id);
  for (const value of [
    `uterm://session/${id}?cmd=whoami`,
    `uterm://session/${id}#test`,
    "uterm://new/session",
    "https://session/id",
  ])
    assert.throws(() => sessionFromLink(value));
});

test("incomplete settings are rejected and unknown fields are not retained", () => {
  const incomplete = { ...defaults };
  delete incomplete.opacity;
  assert.throws(() => readSettings(JSON.stringify(incomplete)));
  assert.throws(() => readSettings("{}"));
  const settings = readSettings(JSON.stringify({ ...defaults, extra: "unrecognized" }));
  assert.deepEqual(settings, defaults);
});
import { importTheme } from "../src/lib/themes.ts";
test("Ghostty theme import only accepts colors and valid palette indices", () => {
  const theme = importTheme(
    "background = 123456\nforeground = #abcdef\npalette = 3=#876543\ncommand = malicious",
    "Example",
  );
  assert.equal(theme.background, "#123456");
  assert.equal(theme.yellow, "#876543");
  assert.equal(theme.command, undefined);
  assert.equal(
    readSettings(JSON.stringify({ ...defaults, customThemes: [theme], darkTheme: theme.id }))
      .darkTheme,
    theme.id,
  );
  for (const source of [
    "background = url(https://example.com)",
    "palette=16=#123456",
    "command = shell",
  ])
    assert.throws(() => importTheme(source, "Invalid"));
});

test("settings discard the retired pane position and shortcut without invalidating other bindings", () => {
  const shortcuts = { toggleSidebar: "Mod+Alt+KeyS", swapPanes: "Mod+Alt+KeyS" };
  const settings = readSettings(
    JSON.stringify({ ...defaults, inspectorPosition: "left", shortcuts }),
  );
  assert.equal("inspectorPosition" in settings, false);
  assert.deepEqual(settings.shortcuts, { toggleSidebar: "Mod+Alt+KeyS" });
  validateShortcuts(settings, true);
  validateShortcuts(settings, false);
  assert.throws(() =>
    readSettings(JSON.stringify({ ...defaults, shortcuts: { unknown: "Mod+Alt+KeyS" } })),
  );
});

test("agents require explicit enablement and invalid saved selections are rejected", () => {
  const old = { ...defaults };
  delete old.enabledAgents;
  assert.deepEqual(readSettings(JSON.stringify(old)).enabledAgents, []);
  assert.deepEqual(availableAgents(readSettings(null), ["claude", "codex"]), []);
  const settings = readSettings(
    JSON.stringify({ ...defaults, enabledAgents: ["codex", "custom-agent"] }),
  );
  assert.deepEqual(readSettings(JSON.stringify(settings)).enabledAgents, ["codex", "custom-agent"]);
  assert.deepEqual(availableAgents(settings, ["claude", "codex", "custom-agent"]), [
    "codex",
    "custom-agent",
  ]);
  assert.deepEqual(availableAgents(settings, ["claude"]), []);
  for (const enabledAgents of [
    null,
    true,
    "codex",
    ["codex", "codex"],
    [42],
    ["../program"],
    [""],
  ]) {
    assert.throws(() => readSettings(JSON.stringify({ ...defaults, enabledAgents })));
  }
});

test("usage refresh interval defaults for old settings and accepts whole seconds", () => {
  const old = { ...defaults };
  delete old.usageRefreshInterval;
  assert.equal(readSettings(JSON.stringify(old)).usageRefreshInterval, 60);
  for (const usageRefreshInterval of [10, 30, 60, 3600])
    assert.equal(
      readSettings(JSON.stringify({ ...defaults, usageRefreshInterval })).usageRefreshInterval,
      usageRefreshInterval,
    );
});

test("file tab limit defaults for old settings and accepts a minimum of one", () => {
  const { fileTabLimit, ...old } = defaults;
  assert.equal(readSettings(JSON.stringify(old)).fileTabLimit, 10);
  assert.equal(readSettings(JSON.stringify({ ...defaults, fileTabLimit: 1 })).fileTabLimit, 1);
});

test("automatic updates are opt-in and compatible with previous settings", () => {
  const { automaticUpdates, ...old } = defaults;
  assert.equal(readSettings(JSON.stringify(old)).automaticUpdates, false);
  assert.equal(
    readSettings(JSON.stringify({ ...defaults, automaticUpdates: true })).automaticUpdates,
    true,
  );
});

test("project search scope defaults to standard and only accepts supported presets", () => {
  const old = { ...defaults };
  delete old.projectSearchScope;
  assert.deepEqual(readSettings(JSON.stringify(old)), defaults);
  for (const projectSearchScope of ["quick", "standard", "deep"]) {
    assert.equal(
      readSettings(JSON.stringify({ ...old, projectSearchScope })).projectSearchScope,
      projectSearchScope,
    );
  }
  assert.throws(() => readSettings(JSON.stringify({ ...old, projectSearchScope: "unlimited" })));
});

test("AI chat, file and diff font sizes upgrade old settings and validate independently", () => {
  const keys = ["aiChatFontSize", "fileFontSize", "gitDiffFontSize"];
  const old = { ...defaults };
  for (const key of keys) delete old[key];
  assert.equal(readSettings(null).aiChatFontSize, 14);
  const customized = { ...defaults, fileFontSize: 22, gitDiffFontSize: 10, fontSize: 19 };
  delete customized.aiChatFontSize;
  assert.deepEqual(readSettings(JSON.stringify(customized)), { ...customized, aiChatFontSize: 14 });
  assert.deepEqual(readSettings(JSON.stringify(old)), defaults);
  for (const key of keys) {
    for (const value of [10, 14, 20, 32]) {
      const settings = readSettings(JSON.stringify({ ...defaults, [key]: value }));
      for (const other of keys) assert.equal(settings[other], key === other ? value : 14);
      assert.equal(settings.fontSize, defaults.fontSize);
      assert.equal(settings.interfaceSize, defaults.interfaceSize);
    }
    for (const value of [9, 33, 14.5, "20", null])
      assert.throws(() => readSettings(JSON.stringify({ ...defaults, [key]: value })));
  }
});

test("new workbench defaults leave earlier session navigation and terminal colors intact", () => {
  const first = readSettings(null);
  assert.equal(first.showSessionTabs, true);
  assert.equal(first.darkTheme, "workbench-dark");
  const legacy = { ...defaults, darkTheme: "default-dark", lightTheme: "default-light" };
  delete legacy.showSessionTabs;
  const restored = readSettings(JSON.stringify(legacy));
  assert.equal(restored.showSessionTabs, false);
  assert.equal(restored.darkTheme, "default-dark");
  assert.equal(restored.lightTheme, "default-light");
  assert.throws(() => readSettings(JSON.stringify({ ...legacy, showSessionTabs: "yes" })));
});

test("agent launch and reminder preferences preserve earlier defaults and reject malformed settings", () => {
  const { terminalAgents, agentReminders, ...previous } = defaults;
  const read = (patch) => readSettings(JSON.stringify({ ...previous, ...patch }));
  assert.deepEqual(read({}).agentReminders, agentReminders);
  assert.deepEqual(read({}).terminalAgents, terminalAgents);
  const value = read({
    agentReminders: { ...agentReminders, review: "Ready", done: "Finished" },
    terminalAgents: ["codex"],
  });
  assert.deepEqual(value.agentReminders, { ...agentReminders, done: "Finished" });
  assert.deepEqual(value.terminalAgents, ["codex"]);
  for (const terminalAgents of ["codex", ["codex", "codex"], ["../other"], [1], null])
    assert.throws(() => read({ terminalAgents }));
  for (const waiting of ["x\n", "x".repeat(121), null, 1])
    assert.throws(() => read({ agentReminders: { ...agentReminders, waiting } }));
});

test("toolbar style defaults to labels on upgrade and persists only known styles", () => {
  const { toolbarStyle, ...old } = defaults;
  assert.equal(toolbarStyle, "labels");
  assert.equal(readSettings(JSON.stringify(old)).toolbarStyle, "labels");
  for (const style of ["icons", "labels"]) {
    assert.equal(readSettings(JSON.stringify({ ...old, toolbarStyle: style })).toolbarStyle, style);
  }
  for (const style of ["", false, null, "invalid"]) {
    assert.throws(() => readSettings(JSON.stringify({ ...old, toolbarStyle: style })));
  }
});
