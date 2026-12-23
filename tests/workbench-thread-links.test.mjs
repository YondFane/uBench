import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  threadLink,
  fileTarget,
  looksLikeFile,
  systemDocument,
} from "../src/lib/workbench/thread-links.ts";

test("a conversation follows Markdown paths within its own worktree on both path styles", () => {
  const root = "/Users/me/ai work";
  for (const href of [
    "./docs/项目%20分析.md",
    "/Users/me/ai%20work/docs/项目%20分析.md",
    "file:///Users/me/ai%20work/docs/项目%20分析.md",
    "file://localhost/Users/me/ai%20work/docs/项目 分析.md",
    "sandbox:/Users/me/ai%20work/docs/项目 分析.md",
  ])
    assert.deepEqual(threadLink(root, href), { path: "docs/项目 分析.md" });
  for (const href of [
    "C:\\Work\\Repo\\src\\index.ts:27:9",
    "file:///c:/work/Repo/src/index.ts#L27C9",
    "C:/Work/Repo/src/index.ts#L27-L32",
    "src/index.ts?raw=1#L27",
  ])
    assert.deepEqual(threadLink("C:\\Work\\Repo", href), { path: "src/index.ts", line: 27 });
  assert.deepEqual(threadLink(root, "../notes.md#安装", "docs/README.md"), {
    path: "notes.md",
    anchor: "安装",
  });
  assert.deepEqual(threadLink(root, "#L4", "docs/README.md"), { path: "docs/README.md", line: 4 });
  assert.deepEqual(fileTarget(root, "docs/100%#1.md", "", 2), { path: "docs/100%#1.md", line: 2 });
  assert.ok(looksLikeFile("docs/项目 分析.md"));
  assert.ok(looksLikeFile("src/a.ts:35:1"));
  assert.ok(looksLikeFile("file:///C:/work/docs/%20Readme.md"));
  assert.ok(looksLikeFile("sandbox:/work/src/a.ts#L31-L36"));
  assert.ok(!looksLikeFile("cat README.md"));
  assert.ok(!looksLikeFile("https://example.com/a.md"));
  assert.ok(systemDocument.test("report.MD"));
  assert.ok(!systemDocument.test("report.md.exe"));
});

test("reject traversal, network shares, foreign roots, invalid escapes and unsafe protocols", () => {
  for (const href of [
    "/worktree-other/a.md",
    "/elsewhere/a.md",
    "../a",
    "./%2e%2e/secret",
    "..%5cfoo",
    "//server/share",
    "file://host/a.md",
    "file:////server/share",
    "file:relative.md",
    "D:/a.md",
    "sandbox:/other/a.md",
    "~/a.md",
    "%00.txt",
    "%",
    "command:open",
    "javascript:alert(1)",
    "data:text/html,hello",
    "https://user:pwd@example.com/a",
    "vscode://file/worktree/a",
  ])
    assert.throws(() => threadLink("/worktree", href), undefined, href);
  assert.deepEqual(threadLink("/worktree", "https://example.com/test?q=1#x"), {
    url: "https://example.com/test?q=1#x",
  });
});

test("chat binds inert, keyboard accessible targets to links, inline paths and bare filenames only", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  globalThis.window = dom.window;
  try {
    const { renderMarkdownPreview } = await import("../src/lib/markdown-preview.ts");
    const source = [
      "**[点击查看《项目分析.md》](</work/项目 分析.md>)**",
      "[本地文档](file:///work/docs/说明.md)",
      "[代码](sandbox:/work/lib/a.ts#L8)",
      "[Windows](C:\\work\\docs\\README.md)",
      "[外部](https://example.org)",
      "参考：§docs/说明.md§、README.md。",
      "§§§txt\ninside-code.md\n§§§",
      "[bad](javascript:alert(1)) <a data-thread-link='script'>test</a>",
    ]
      .join("\n\n")
      .replaceAll("§", String.fromCharCode(96));
    const { body } = dom.window.document;
    body.innerHTML = renderMarkdownPreview(source, { threadLinks: true }).markup.__html;
    assert.equal(body.querySelector("[href], [onclick], pre [data-thread-link]"), null);
    const links = Array.from(body.querySelectorAll('[role=link][tabindex="0"]'));
    assert.deepEqual(
      links.map((el) => el.textContent),
      [
        "点击查看《项目分析.md》",
        "本地文档",
        "代码",
        "Windows",
        "外部",
        "docs/说明.md",
        "README.md",
      ],
    );
    assert.deepEqual(
      links.map((el, i) => threadLink(i === 3 ? "C:/work" : "/work", el.dataset.threadLink)),
      [
        { path: "项目 分析.md" },
        { path: "docs/说明.md" },
        { path: "lib/a.ts", line: 8 },
        { path: "docs/README.md" },
        { url: "https://example.org/" },
        { path: "docs/说明.md" },
        { path: "README.md" },
      ],
    );
    assert.doesNotMatch(
      renderMarkdownPreview(source, { links: false }).markup.__html,
      /data-thread-link="| href="/,
    );
  } finally {
    dom.window.close();
    delete globalThis.window;
  }
});
