import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, highlightingFor, syntaxTree } from "@codemirror/language";
import { highlightTree } from "@lezer/highlight";
import { undo } from "@codemirror/commands";
import { fileCodeAppearance, fileLanguage, isCodeFile } from "../src/lib/file-code.ts";

test("code filenames support Windows paths and uppercase extensions with real language highlighting", async () => {
  for (const [path, name] of [
    ["application.yml", "YAML"],
    ["config/APP.YAML", "YAML"],
    ["application.properties", "Properties files"],
    [String.raw`C:\project\APP.PROPERTIES`, "Properties files"],
    ["src/INDEX.TS", "TypeScript"],
    ["src/view.TSX", "TSX"],
    ["types.d.mts", "TypeScript"],
    ["nested/Dockerfile", "Dockerfile"],
    ["config/settings.toml", "TOML"],
  ]) {
    assert.equal(fileLanguage(path)?.name, name);
    assert.ok(isCodeFile(path));
  }
  assert.equal(fileLanguage("README.MD")?.name, "Markdown");
  assert.equal(isCodeFile("README.MD"), false);
  assert.equal(fileLanguage("unknown.something"), null);
  assert.equal(fileLanguage("folder.ts/plain"), null);
  for (const [path, text, tokens] of [
    [
      "APP.YML",
      '# comment\nserver:\n  port: 8080\n  name: "hello"',
      ["# comment", "server", "8080", '"hello"'],
    ],
    ["APP.PROPERTIES", "# comment\nserver.port=8080", ["# comment", "server.port", "8080"]],
    [
      "INDEX.TS",
      '// comment\nconst name: string = "hello";',
      ["// comment", "const", "string", '"hello"'],
    ],
    [
      "page.HTML",
      '<!-- comment -->\n<div title="hello">text</div>',
      ["<!-- comment -->", "div", '"hello"'],
    ],
  ]) {
    const support = await fileLanguage(path).load();
    for (const light of [false, true]) {
      const state = EditorState.create({
        doc: text,
        extensions: [support, fileCodeAppearance(light)],
      });
      const tree = ensureSyntaxTree(state, state.doc.length, 1000);
      assert.ok(tree, path);
      const spans = [];
      highlightTree(tree, { style: (tags) => highlightingFor(state, tags) }, (from, to, style) =>
        spans.push({ from, to, style }),
      );
      const styles = tokens.map((token) => {
        const start = text.indexOf(token);
        const span = spans.find(({ from, to }) => from <= start && to > start);
        assert.ok(span, `${path}: ${token}`);
        return span.style;
      });
      assert.ok(new Set(styles).size >= 3, `${path} distinguishes comment, key/keyword and value`);
    }
  }
});

test("file presentation preserves drafts, selection and undo across theme/wrap changes and handles language races", async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Window",
    "Node",
    "MutationObserver",
    "localStorage",
  ])
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.Range.prototype.getClientRects = () => [];
  dom.window.Range.prototype.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
  });
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const load = (path) => server.ssrLoadModule(`/src/${path}`);
  const { SettingsProvider, useSettings } = await load("lib/SettingsContext.tsx");
  const { defaults, settingsKey } = await load("lib/settings.ts");
  const { FileEditor, CodeEditor } = await load("components/FileEditor.tsx");
  const { fileLanguage, fileHighlightLimit } = await load("lib/file-code.ts");
  const { setUiLanguage } = await load("lib/i18n.ts");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.getElementById("root"));
  let context;
  let file = {
    id: 1,
    directory: "/fixture",
    path: "APP.YML",
    kind: "text",
    text: 'server:\r\n  name: "demo"\r\n',
    saved: 'server:\r\n  name: "demo"\r\n',
    version: "1",
    line_ending: "\r\n",
    bom: true,
    readonly: false,
    jump: 0,
  };
  let changes = 0;
  let saves = 0;
  let blocked = false;
  let standalone = false;
  const controls = { current: null };
  function Harness() {
    context = useSettings();
    return standalone
      ? React.createElement(CodeEditor, {
          document: file,
          controls,
          blocked: false,
          change() {},
          save() {},
        })
      : React.createElement(FileEditor, {
          editor: {
            document: file,
            saving: false,
            transitioning: blocked,
            change(text) {
              file = { ...file, text };
              changes++;
            },
            save() {
              saves++;
            },
            close() {},
            reload() {},
            error: "",
          },
        });
  }
  const render = () =>
    root.render(React.createElement(SettingsProvider, null, React.createElement(Harness)));
  const view = () => EditorView.findFromDOM(document.querySelector(".cm-editor"));
  const status = () => document.querySelector('[aria-label="File language"]')?.textContent;
  const wrap = () =>
    [...document.querySelectorAll("button")].find((button) => button.textContent === "Word wrap");
  async function flushUntil(check) {
    for (let i = 0; i < 100 && !check(); i++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    assert.ok(check());
  }
  const yaml = fileLanguage("test.yaml");
  const ts = fileLanguage("test.ts");
  const yamlLoad = yaml.load;
  const tsLoad = ts.load;
  try {
    localStorage.setItem(settingsKey, JSON.stringify({ ...defaults, language: "en" }));
    await act(async () => render());
    await flushUntil(() => status() === "YAML");
    const originalView = view();
    assert.equal(originalView.contentDOM.classList.contains("cm-lineWrapping"), false);
    assert.ok(document.querySelector(".cm-file-indent"));
    assert.equal(
      document.querySelector(".cm-file-indent").style.getPropertyValue("--file-indent-width"),
      "2ch",
    );
    await act(async () =>
      originalView.dispatch({
        changes: { from: 0, insert: "# draft\n" },
        selection: { anchor: 5 },
      }),
    );
    const text = originalView.state.doc.toString();
    assert.ok(file.text.startsWith("# draft\r\n"));
    assert.equal(file.bom, true);
    await act(async () => wrap().click());
    assert.equal(
      originalView.contentDOM.classList.contains("cm-lineWrapping"),
      true,
      document.querySelector('[role="alert"]')?.textContent,
    );
    assert.equal(JSON.parse(localStorage.getItem(settingsKey)).codeLineWrapping, true);
    for (const interfaceTheme of ["paper", "sky", "ocean"]) {
      await act(async () =>
        context.save({ ...context.settings, interfaceTheme, fileFontSize: 18 }, false),
      );
      assert.equal(view(), originalView);
      assert.equal(view().state.doc.toString(), text);
      assert.equal(view().state.selection.main.head, 5);
      assert.equal(view().state.facet(EditorView.darkTheme), interfaceTheme === "ocean");
    }
    await act(async () => assert.ok(undo(originalView)));
    assert.equal(originalView.state.doc.toString(), 'server:\n  name: "demo"\n');
    assert.equal(changes, 2);
    const store = dom.window.Storage.prototype.setItem;
    dom.window.Storage.prototype.setItem = () => {
      throw new Error("storage unavailable");
    };
    await act(async () => wrap().click());
    assert.match(
      document.querySelector('[role="alert"]').textContent,
      /Could not save code wrapping settings/,
    );
    assert.equal(originalView.contentDOM.classList.contains("cm-lineWrapping"), true);
    dom.window.Storage.prototype.setItem = store;
    await act(async () => wrap().click());
    assert.equal(document.querySelector('[role="alert"]'), null);
    assert.equal(originalView.contentDOM.classList.contains("cm-lineWrapping"), false);
    file = { ...file, readonly: true };
    blocked = true;
    await act(async () => render());
    assert.equal(view().state.readOnly, true);
    assert.equal(view().contentDOM.getAttribute("contenteditable"), "false");
    assert.equal(saves, 0);
    file = { ...file, id: 2, path: "README.MD", text: "# Plain source", readonly: false };
    blocked = false;
    await act(async () => render());
    assert.equal(wrap(), undefined);
    assert.equal(view().contentDOM.classList.contains("cm-lineWrapping"), true);
    file = { ...file, id: 3, path: "unknown.ext", text: "plain" };
    await act(async () => render());
    assert.equal(status(), "Plain text");
    assert.equal(document.querySelector('[role="alert"]'), null);
    file = { ...file, id: 4, path: "large.ts", text: "x".repeat(fileHighlightLimit) };
    await act(async () => render());
    assert.match(status(), /large file/);
    assert.equal(syntaxTree(view().state).length, 0);
    let resolveYaml;
    let rejectTs;
    yaml.load = () =>
      new Promise((resolve) => {
        resolveYaml = resolve;
      });
    ts.load = () =>
      new Promise((_, reject) => {
        rejectTs = reject;
      });
    file = { ...file, id: 5, path: "old.yml", text: "name: old" };
    await act(async () => render());
    assert.match(status(), /Loading/);
    file = { ...file, path: "new.ts", text: "name: old" };
    await act(async () => render());
    await act(async () => resolveYaml(await yamlLoad.call(yaml)));
    assert.match(status(), /Loading/);
    assert.equal(syntaxTree(view().state).length, 0);
    await act(async () => rejectTs(new Error("fixture load failure")));
    assert.equal(status(), "Plain text");
    assert.match(document.querySelector('[role="alert"]').textContent, /fixture load failure/);
    ts.load = tsLoad;
    file = { ...file, id: 6, path: "okay.ts", text: "const okay = true;" };
    await act(async () => render());
    await flushUntil(() => status() === "TypeScript");
    assert.equal(document.querySelector('[role="alert"]'), null);
    await act(async () =>
      view().dispatch({
        changes: { from: 0, to: view().state.doc.length, insert: "\tconst nested = 1;" },
      }),
    );
    assert.equal(
      document.querySelector(".cm-file-indent").style.getPropertyValue("--file-indent-width"),
      "4ch",
    );
    await act(async () => setUiLanguage("zh-Hans"));
    assert.ok(
      [...document.querySelectorAll("button")].some((button) => button.textContent === "自动换行"),
    );
    standalone = true;
    await act(async () => render());
    assert.equal(view().contentDOM.classList.contains("cm-lineWrapping"), true);
    assert.equal(document.querySelector(".cm-file-indent"), null);
    assert.equal(view().state.facet(EditorView.darkTheme), true);
  } finally {
    yaml.load = yamlLoad;
    ts.load = tsLoad;
    await act(async () => root.unmount());
    await server.close();
    dom.window.close();
  }
});
