import assert from "node:assert/strict";
import test from "node:test";
import { history, undo } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { JSDOM } from "jsdom";
import { editorPhrases } from "../src/lib/editor-i18n.ts";
import { fileHighlightLimit } from "../src/lib/file-code.ts";
import { fileSearch } from "../src/lib/file-search.ts";
import { setUiLanguage } from "../src/lib/i18n.ts";

// CodeMirror chooses its keymap from the host navigator when the module loads.
// CodeMirror 在模块加载时根据宿主的 navigator 选择快捷键。
const mac = globalThis.navigator?.platform.startsWith("Mac");
const findShortcut = ["f", mac ? { metaKey: true } : { ctrlKey: true }];
const replaceShortcut = mac ? ["f", { metaKey: true, altKey: true }] : ["h", { ctrlKey: true }];

function editor(t, doc) {
  const dom = new JSDOM("<main></main>", { pretendToBeVisual: true });
  for (const key of ["window", "document", "MutationObserver", "Window"]) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  }
  setUiLanguage("en");
  const access = new Compartment();
  const view = new EditorView({
    doc,
    extensions: [
      history(),
      fileSearch,
      keymap.of(searchKeymap),
      EditorState.phrases.of(editorPhrases()),
      access.of(EditorState.readOnly.of(false)),
    ],
    parent: document.querySelector("main"),
  });
  t.after(() => {
    view.destroy();
    dom.window.close();
  });
  const press = (target, key, options = {}) => {
    const event = new dom.window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    });
    target.dispatchEvent(event);
    assert.ok(event.defaultPrevented, `Unhandled key: ${key} ${JSON.stringify(options)}`);
  };
  const input = (target, text) => {
    target.value = text;
    target.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  };
  press(view.contentDOM, ...findShortcut);
  const panel = view.dom.querySelector(".cm-panels-top .file-search");
  assert.ok(panel);
  const find = panel.querySelector("input[name=search]");
  const replace = panel.querySelector("input[name=replace]");
  const count = panel.querySelector('[role="status"]');
  const button = (name) => panel.querySelector("button[name=" + name + "]");
  return { view, access, panel, find, replace, count, button, press, input };
}

test("file find keeps the selected result in sync with search options, navigation and edits", (t) => {
  const { view, panel, find, replace, count, button, press, input } = editor(
    t,
    "cat CAT scatter cat",
  );
  assert.equal(document.activeElement, find);
  assert.ok(replace.parentElement.hidden);
  input(find, "cat");
  assert.equal(count.textContent, "4");
  button("case").click();
  assert.equal(count.textContent, "3");
  button("word").click();
  assert.equal(count.textContent, "2");
  press(find, "Enter");
  assert.equal(count.textContent, "1 / 2");
  press(find, "Enter", { shiftKey: true });
  assert.equal(count.textContent, "2 / 2");
  press(find, ...replaceShortcut);
  assert.equal(document.activeElement, replace);
  assert.ok(!replace.parentElement.hidden);
  input(replace, "dog");
  press(replace, "Enter");
  assert.equal(view.state.doc.toString(), "cat CAT scatter dog");
  button("replaceAll").click();
  assert.equal(view.state.doc.toString(), "dog CAT scatter dog");
  assert.equal(count.textContent, "No results");
  assert.ok(undo(view));
  assert.equal(view.state.doc.toString(), "cat CAT scatter dog");
  assert.ok(!button("next").disabled);
  press(replace, "Escape");
  assert.ok(!panel.isConnected);
  assert.equal(document.activeElement, view.contentDOM);
});

test("invalid patterns and read-only files prevent replacement without blocking find", (t) => {
  const { view, access, find, replace, count, button, press, input } = editor(t, "foo2 foo3");
  button("re").click();
  input(find, "[");
  assert.equal(count.textContent, "Invalid regex");
  assert.ok(button("next").disabled && button("replaceAll").disabled);
  input(find, "foo([0-9])");
  button("toggle").click();
  input(replace, "bar$1");
  button("replace").click();
  assert.equal(view.state.doc.toString(), "bar2 foo3");
  view.dispatch({ effects: access.reconfigure(EditorState.readOnly.of(true)) });
  press(find, ...replaceShortcut);
  assert.ok(button("toggle").hidden && replace.parentElement.hidden);
  assert.ok(button("replace").disabled && button("replaceAll").disabled);
  button("next").click();
  assert.equal(
    view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
    "foo3",
  );
  assert.equal(view.state.doc.toString(), "bar2 foo3");
});

test("a large number of matches limits Select all without disabling navigation", (t) => {
  const { find, count, button, input } = editor(t, "x ".repeat(1001));
  input(find, "x");
  assert.equal(count.textContent, "1000+");
  assert.ok(button("select").disabled);
  button("next").click();
  assert.equal(count.textContent, "1 / 1000+");
});

test("large files count only the current query and cancel pending work on close", (t) => {
  const { find, count, button, input } = editor(t, "x ".repeat(fileHighlightLimit / 2) + "here");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  input(find, "x");
  input(find, "here");
  assert.equal(count.textContent, "…");
  t.mock.timers.tick(200);
  assert.equal(count.textContent, "1");
  input(find, "x");
  button("close").click();
  t.mock.timers.tick(200);
  assert.equal(count.textContent, "…");
});
