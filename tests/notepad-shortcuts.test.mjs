import assert from "node:assert/strict";
import test from "node:test";
import { markdownCommands } from "../src/lib/markdown-commands.ts";
import {
  defaults,
  markdownBinding,
  markdownShortcutCommand,
  readSettings,
  shortcutCommand,
  validateShortcuts,
} from "../src/lib/settings.ts";

function keyEvent(key, mac) {
  const keys = key.split("+");
  return {
    code: keys.at(-1),
    metaKey: mac,
    ctrlKey: !mac,
    shiftKey: keys.includes("Shift"),
    altKey: keys.includes("Alt"),
    repeat: false,
    isComposing: false,
    getModifierState: () => false,
  };
}

test("Markdown defaults are distinct and leave previously assigned general shortcuts in place", () => {
  assert.equal(markdownCommands.length, 14);
  for (const mac of [true, false]) {
    const keys = new Set();
    validateShortcuts(defaults, mac);
    for (const [id] of markdownCommands) {
      const key = markdownBinding(defaults, id, mac);
      assert.ok(key);
      assert.ok(!keys.has(key));
      keys.add(key);
      assert.equal(shortcutCommand(defaults, keyEvent(key, mac), mac), undefined);
      assert.equal(markdownShortcutCommand(defaults, keyEvent(key, mac), mac), id);
    }
    const legacy = { ...defaults, shortcuts: { quick: "Mod+Alt+Digit1" } };
    delete legacy.markdownShortcuts;
    const saved = readSettings(JSON.stringify(legacy));
    validateShortcuts(saved, mac);
    const collision = keyEvent("Mod+Alt+Digit1", mac);
    assert.equal(shortcutCommand(saved, collision, mac), "quick");
    assert.equal(markdownBinding(saved, "h1", mac), "");
    assert.equal(markdownShortcutCommand(saved, collision, mac), undefined);
  }
});

test("custom and disabled Markdown bindings persist and ignore IME, AltGr and repeat events", () => {
  const settings = readSettings(
    JSON.stringify({
      ...defaults,
      markdownShortcuts: { h1: "", h2: "Mod+Shift+KeyJ" },
      shortcuts: { settings: "Mod+Shift+KeyU" },
    }),
  );
  validateShortcuts(settings, false);
  assert.equal(markdownBinding(settings, "h1", false), "");
  assert.equal(
    markdownShortcutCommand(settings, keyEvent("Mod+Alt+Digit1", false), false),
    undefined,
  );
  const event = keyEvent("Mod+Shift+KeyJ", false);
  assert.equal(markdownShortcutCommand(settings, event, false), "h2");
  for (const flags of [
    { isComposing: true },
    { repeat: true },
    { getModifierState: (name) => name === "AltGraph" },
  ]) {
    assert.equal(markdownShortcutCommand(settings, { ...event, ...flags }, false), undefined);
  }
  assert.deepEqual(
    readSettings(JSON.stringify(settings)).markdownShortcuts,
    settings.markdownShortcuts,
  );
  assert.equal(
    markdownBinding({ ...settings, markdownShortcuts: {} }, "h1", false),
    "Mod+Alt+Digit1",
  );
  assert.equal(markdownBinding({ ...settings, shortcuts: {} }, "h2", false), "Mod+Shift+KeyJ");
});

test("invalid, duplicate and reserved Markdown assignments are rejected", () => {
  for (const markdownShortcuts of [
    { h1: "Mod+KeyB" },
    { h1: "Mod+Alt+Digit2" },
    { h1: "Mod+Digit1" },
    { h1: "Mod+Shift+Equal" },
    { h1: "Mod+KeyZ" },
    { h1: "Mod+KeyY" },
  ]) {
    assert.throws(() => validateShortcuts({ ...defaults, markdownShortcuts }, false));
  }
  for (const markdownShortcuts of [null, [], { unknown: "Mod+KeyU" }, { h1: "Shift+KeyU" }]) {
    assert.throws(() => readSettings(JSON.stringify({ ...defaults, markdownShortcuts })));
  }
});
