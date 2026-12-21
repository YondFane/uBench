import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  blankTools,
  toolRecord,
  parseTools,
  saveTools,
  toolsChanged,
  runDefaults,
  applyPythonTools,
} from "../src/lib/runtime-defaults.ts";

function store(t) {
  const dom = new JSDOM("", { url: "http://localhost/" });
  globalThis.window = dom.window;
  t.after(() => {
    delete globalThis.window;
    dom.window.close();
  });
  return dom.window.localStorage;
}

test("runtime defaults are scoped, preserve literal paths and inherit blank fields", (t) => {
  store(t);
  const changes = [];
  window.addEventListener(toolsChanged, (event) => changes.push(event.detail));
  const global = saveTools("", null, {
    ...blankTools,
    manager: "pnpm",
    node: "/a & b/bin/node",
    folder: "ui",
    python: "/path/python3",
  });
  const path = String.raw`\\?\C:\work\A`;
  const local = saveTools(path, null, { ...blankTools, manager: "yarn", pythonFolder: "server" });
  assert.deepEqual(changes, ["", path]);
  assert.equal(toolRecord("c:/work/a/").raw, local.raw);
  assert.deepEqual(runDefaults("C:/work/A"), {
    ...global.value,
    manager: "yarn",
    pythonFolder: "server",
  });
  assert.deepEqual(runDefaults("C:/work/B"), global.value);
  saveTools(path, local.raw, blankTools);
  assert.deepEqual(runDefaults(path), global.value);
});

test("stale writes and corrupt data cannot be mistaken for empty preferences", (t) => {
  const storage = store(t);
  const saved = saveTools("/demo", null, { ...blankTools, node: "/bin/node" });
  assert.throws(() => saveTools("/demo", null, blankTools));
  assert.deepEqual(toolRecord("/demo"), saved);
  storage.setItem(storage.key(0), "broken");
  assert.throws(() => runDefaults("/demo"));
  assert.equal(storage.getItem(storage.key(0)), "broken");
});

test("defaults reject shell fragments, escaping paths, control characters and invalid managers", () => {
  for (const entry of [
    { node: "node -e test" },
    { python: "python3" },
    { pythonFolder: "/usr/bin" },
    { folder: "a/../b" },
    { folder: "..\\server" },
    { folder: "~\\site" },
    { folder: "C:temp" },
    { node: "/bin/node\n" },
    { manager: "npm run" },
    { manager: 2 },
    { unknown: true },
    null,
    [],
  ])
    assert.throws(() => parseTools(entry));
  assert.equal(parseTools({ folder: "web/frontend" }).folder, "web/frontend");
});

test("saved Python launches are never overwritten by global defaults", () => {
  const draft = {
    mode: "module",
    target: "myapp",
    interpreter: "/venv/bin/python",
    working_directory: "app",
  };
  const options = { ...blankTools, python: "/usr/bin/python", pythonFolder: "src" };
  assert.equal(applyPythonTools(draft, options, true), draft);
  assert.deepEqual(applyPythonTools(draft, options, false), {
    ...draft,
    interpreter: options.python,
    working_directory: "src",
  });
  assert.deepEqual(applyPythonTools(draft, blankTools, false), draft);
});
