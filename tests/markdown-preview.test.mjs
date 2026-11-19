import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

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
