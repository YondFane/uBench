import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { classHighlighter, highlightTree } from "@lezer/highlight";

test("note outlines share the preview's heading positions and exclude non-headings", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  globalThis.window = dom.window;
  try {
    const { readMarkdownOutline, renderMarkdownPreview } =
      await import("../src/lib/markdown-preview.ts");
    const source = [
      "# 测试 **bold** and `code`",
      "",
      "Repeated [link](https://example.test)",
      "-----",
      "",
      "```markdown",
      "# Fence",
      "```",
      "",
      "    # Indented code",
      "",
      "## Repeated [link](https://example.test)",
      "> [!DETAILS] Collapsed",
      ">",
      "> ###### ![Alt text](picture.png)",
      "",
      "#",
    ].join("\r\n");
    const expected = [
      { line: 1, level: 1, title: "测试 bold and code" },
      { line: 3, level: 2, title: "Repeated link" },
      { line: 12, level: 2, title: "Repeated link" },
      { line: 15, level: 6, title: "Alt text" },
    ];
    assert.deepEqual(readMarkdownOutline(source), expected);
    assert.deepEqual(readMarkdownOutline("```\n# Fence\n```"), []);
    const rendered = renderMarkdownPreview(source, { noteBlocks: true, outline: true });
    assert.deepEqual(rendered.outline, expected);
    const preview = dom.window.document.createElement("article");
    preview.innerHTML = rendered.markup.__html;
    assert.deepEqual(
      [...preview.querySelectorAll("[data-note-heading-line]")].map((heading) => [
        Number(heading.dataset.noteHeadingLine),
        heading.localName,
      ]),
      expected.map(({ line, level }) => [line, `h${level}`]),
    );
    assert.ok(preview.querySelector("details h6[data-note-heading-line='15']"));
    assert.doesNotMatch(renderMarkdownPreview(source).markup.__html, /data-note-heading-line/);
  } finally {
    dom.window.close();
    delete globalThis.window;
  }
});

test("notepad previews controlled callouts, collapsible lists and local page links", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  globalThis.window = dom.window;
  try {
    const { renderMarkdownPreview } = await import("../src/lib/markdown-preview.ts");
    const id = "00000000-0000-4000-8000-000000000001";
    const source = [
      "> [!DETAILS] More <img src=x onerror=alert(1)>",
      ">",
      "> - A collapsible item",
      "> - [x] Done",
      "",
      "> [!NOTE]",
      ">",
      "> See [the page](uterm-note:" + id + ") and [a video](https://example.test/video).",
      "",
      "[Invalid](uterm-note:" + id + "/extra)",
      "",
      "~~~text",
      "> [!NOTE]",
      "~~~",
    ].join("\n");
    const parse = (options) =>
      new dom.window.DOMParser().parseFromString(
        renderMarkdownPreview(source, options).markup.__html,
        "text/html",
      );
    const plain = parse();
    assert.equal(plain.querySelector("details,aside,[data-note-id]"), null);
    const rendered = parse({ tasks: true, noteBlocks: true });
    const details = rendered.querySelector("details");
    assert.equal(details.open, false);
    assert.equal(details.querySelector("summary").textContent, "More <img src=x onerror=alert(1)>");
    assert.equal(details.querySelector("li").textContent.trim(), "A collapsible item");
    assert.equal(details.querySelector("input").checked, true);
    assert.equal(details.querySelector("input").disabled, true);
    assert.equal(rendered.querySelectorAll("aside.note-callout").length, 1);
    const local = rendered.querySelector("aside a[data-note-id]");
    assert.equal(local.dataset.noteId, id);
    assert.equal(local.getAttribute("href"), "#");
    assert.equal(rendered.querySelectorAll("a[data-note-id]").length, 1);
    assert.equal(
      rendered.querySelector("aside a:not([data-note-id])").getAttribute("href"),
      "https://example.test/video",
    );
    assert.equal(rendered.querySelector("img,[onerror]"), null);
    assert.equal(rendered.querySelector("code").textContent.trim(), "> [!NOTE]");
  } finally {
    dom.window.close();
    delete globalThis.window;
  }
});

test("Markdown images use bounded local and SSH reads while retaining sanitized labels", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  globalThis.window = dom.window;
  const { renderMarkdownPreview, readMarkdownImage } =
    await import("../src/lib/markdown-preview.ts");
  const { remoteDirectory } = await import("../src/lib/file-target.ts");
  const raster = "data:image/png;base64,AA==";
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const calls = [];
  mockIPC((command, args) => {
    calls.push({ command, args });
    if (args.path === "assets/课堂 图片.png") return { kind: "image", text: raster };
    if (args.path === "docs/chart.svg") return { kind: "text", text: svg };
    if (args.path === "docs/unsupported.bin") return { kind: "text", text: "not an image" };
    throw new Error("missing");
  });
  try {
    const { markup, images } = renderMarkdownPreview(
      '# Heading\n\n![AI *classroom*][chart]\n\n[chart]: ../assets/课堂%20图片.png "Flow"\n\n<img src="https://example.test/pixel" onerror="alert(1)">',
    );
    assert.deepEqual(images, [
      {
        source: "../assets/%E8%AF%BE%E5%A0%82%20%E5%9B%BE%E7%89%87.png",
        alt: "AI classroom",
        title: "Flow",
      },
    ]);
    const parsed = new dom.window.DOMParser().parseFromString(markup.__html, "text/html");
    assert.equal(parsed.querySelector("h1").textContent, "Heading");
    assert.match(parsed.querySelector('[data-preview-image="0"]').textContent, /AI classroom/);
    assert.equal(parsed.querySelector("img,[onerror]"), null);
    const tasks = "- [x] Completed\n- [ ] Pending\n- Normal";
    const notePreview = renderMarkdownPreview(tasks, { tasks: true });
    const checklist = new dom.window.DOMParser().parseFromString(
      notePreview.markup.__html,
      "text/html",
    );
    assert.deepEqual(
      [...checklist.querySelectorAll("li input")].map((input) => [input.checked, input.disabled]),
      [
        [true, true],
        [false, true],
      ],
    );
    assert.equal(checklist.querySelector("li").textContent.trim(), "Completed");
    assert.doesNotMatch(renderMarkdownPreview(tasks).markup.__html, /checkbox/);
    assert.equal(await readMarkdownImage("/fixture", "docs/page.md", images[0].source), raster);
    assert.deepEqual(calls.pop(), {
      command: "file_read",
      args: { directory: "/fixture", path: "assets/课堂 图片.png" },
    });
    const root = {
      path: "/project",
      identity: "a".repeat(64),
      connection: {
        connection_id: "connection",
        workspace_id: "workspace",
        name: "Fixture",
        host: "fixture.test",
        os: "posix",
        root: "/project",
      },
    };
    assert.equal(
      await readMarkdownImage(remoteDirectory(root), "docs/page.md", "chart.svg"),
      `data:image/svg+xml,${encodeURIComponent(svg)}`,
    );
    assert.deepEqual(calls.pop(), {
      command: "ssh_file_read",
      args: { root, path: "docs/chart.svg" },
    });
    assert.equal(await readMarkdownImage("/fixture", "docs/page.md", raster), raster);
    for (const source of [
      "%2e%2e/%2e%2e/outside.png",
      "file:///outside.png",
      "https://example.test/outside.png",
      "%2f%2fexample.test/pixel.png",
      "C:%5Coutside.png",
      "broken%zz.png",
      "data:image/svg+xml,<svg/>",
    ]) {
      assert.equal(await readMarkdownImage("/fixture", "docs/page.md", source), null, source);
    }
    assert.equal(calls.length, 0);
    assert.equal(await readMarkdownImage("/fixture", "docs/page.md", "missing.png"), null);
    assert.equal(await readMarkdownImage("/fixture", "docs/page.md", "unsupported.bin"), null);
  } finally {
    clearMocks();
    dom.window.close();
    delete globalThis.window;
  }
});

test("notepad highlights labeled Markdown fences in the editor and the sanitized preview", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  globalThis.window = dom.window;
  try {
    const { renderMarkdownPreview } = await import("../src/lib/markdown-preview.ts");
    const { noteCodeLanguage } = await import("../src/lib/note-code-language.ts");
    const json = '{"name":"<img src=x onerror=alert(1)> & 文本","count":42,"ok":true}';
    const log =
      "2026-11-19T08:25:34.120+08:00 [INFO] Started\n08:25:35 WARN Slow\n08:25:36 ERROR Stopped";
    const source = [
      `\`\`\`JSON example\n${json}\n\`\`\``,
      `\`\`\`logs\n${log}\n\`\`\``,
      "~~~python\nprint(123)\n~~~",
      "\`\`\`unknown\nERROR <b>literal</b>\n\`\`\`",
      "\`\`\`\nWARN\n\`\`\`",
    ].join("\n\n");
    const options = { highlightFences: true };
    const firstRender = renderMarkdownPreview(source, options);
    assert.deepEqual(
      firstRender.pendingLanguages.map(({ name }) => name),
      ["JSON", "Python"],
    );
    await Promise.all(firstRender.pendingLanguages.map((language) => language.load()));
    const rendered = renderMarkdownPreview(source, options);
    assert.equal(rendered.pendingLanguages.length, 0);
    dom.window.document.body.innerHTML = rendered.markup.__html;
    const [jsonBlock, logBlock, pythonBlock, unknownBlock, plainBlock] = [
      ...dom.window.document.querySelectorAll("pre code"),
    ];
    assert.equal(jsonBlock.textContent, `${json}\n`);
    assert.equal(jsonBlock.querySelector(".note-code-name").textContent, '"name"');
    assert.equal(jsonBlock.querySelector(".note-code-literal").textContent, "42");
    assert.equal(jsonBlock.querySelector(".note-code-keyword").textContent, "true");
    assert.equal(logBlock.textContent, `${log}\n`);
    assert.equal(
      logBlock.querySelector(".note-code-comment").textContent,
      "2026-11-19T08:25:34.120+08:00",
    );
    assert.equal(logBlock.querySelector(".note-code-keyword").textContent, "INFO");
    assert.equal(logBlock.querySelector(".note-code-literal").textContent, "WARN");
    assert.equal(logBlock.querySelector(".note-code-error").textContent, "ERROR");
    assert.equal(pythonBlock.querySelector(".note-code-literal").textContent, "123");
    assert.equal(unknownBlock.textContent, "ERROR <b>literal</b>\n");
    assert.equal(unknownBlock.children.length, 0);
    assert.equal(plainBlock.children.length, 0);
    assert.equal(dom.window.document.querySelector("img,[onerror]"), null);
    assert.doesNotMatch(renderMarkdownPreview(source).markup.__html, /class="note-code-/);

    const state = EditorState.create({
      doc: source,
      extensions: [markdown({ codeLanguages: noteCodeLanguage })],
    });
    // Use the same parsing budget as the code editor tests when language packages load under contention.
    // 语言包并发加载时，采用与代码编辑器测试相同的解析时限。
    const tree = ensureSyntaxTree(state, state.doc.length, 1000);
    assert.ok(tree);
    const tokens = [];
    highlightTree(tree, classHighlighter, (from, to, classes) =>
      tokens.push([source.slice(from, to), classes]),
    );
    assert.ok(
      tokens.some(([text, classes]) => text === '"name"' && classes.includes("tok-propertyName")),
    );
    assert.ok(
      tokens.some(([text, classes]) => text === "ERROR" && classes.includes("tok-invalid")),
    );
    assert.ok(tokens.some(([text, classes]) => text === "123" && classes.includes("tok-number")));

    const oversized = "ERROR ".repeat(11_000);
    const large = renderMarkdownPreview(
      `\`\`\`log\n${oversized}\n\`\`\`\n\n\`\`\`log\nWARN\n\`\`\``,
      options,
    );
    dom.window.document.body.innerHTML = large.markup.__html;
    const [largeBlock, followingBlock] = dom.window.document.querySelectorAll("pre code");
    assert.equal(largeBlock.children.length, 0);
    assert.equal(largeBlock.textContent, `${oversized}\n`);
    assert.equal(followingBlock.querySelector(".note-code-literal").textContent, "WARN");
  } finally {
    dom.window.close();
    delete globalThis.window;
  }
});
