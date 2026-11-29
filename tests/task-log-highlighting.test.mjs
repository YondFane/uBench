import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { attachTaskLogHighlighting, taskLogSpans } from "../src/lib/task-log-highlighting.ts";
import { taskLogText } from "../src/lib/terminal-replay.ts";

test("managed logs recognize levels, Spring metadata, exceptions and addresses", () => {
  const highlights = (text, language) =>
    taskLogSpans(text, language).map(({ start, end, tone }) => [text.slice(start, end), tone]);
  assert.deepEqual(
    highlights(
      "2026-11-29T14:35:36.676+08:00  INFO 21528 --- [app] [main] com.app.Server : At http://localhost:8080/docs.",
      "java",
    ),
    [
      ["2026-11-29T14:35:36.676+08:00", "muted"],
      ["INFO", "info"],
      [" 21528 --- [app] [main] com.app.Server", "muted"],
      ["http://localhost:8080/docs", "address"],
    ],
  );
  assert.deepEqual(highlights("[WARN] Maven retry", "java"), [["WARN", "warning"]]);
  assert.deepEqual(highlights("ValueError: invalid", "python"), [["ValueError", "error"]]);
  assert.deepEqual(highlights("DEBUG no update", "python"), [["DEBUG", "muted"]]);
  assert.deepEqual(highlights("npm warn deprecated fixture", "frontend"), [
    ["npm", "muted"],
    ["warn", "warning"],
  ]);
  assert.deepEqual(
    highlights("12:30:45 PM [vite] (client) Pre-transform error: invalid", "frontend"),
    [
      ["12:30:45 PM", "muted"],
      [" [vite] (client)", "muted"],
      ["Pre-transform error", "error"],
    ],
  );
  assert.deepEqual(highlights("The ERROR text is part of the message.", "java"), []);
});

test("real xterm decorations preserve replay text, explicit ANSI and wrapped cell alignment", async () => {
  let handle = 0;
  const frames = new Map();
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++handle, callback);
    return handle;
  };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  const flush = () => {
    for (const [id, frame] of frames) {
      frames.delete(id);
      frame();
    }
  };

  const { Terminal } = createRequire(import.meta.url)("@xterm/xterm");
  const term = new Terminal({ allowProposedApi: true, cols: 20, rows: 5 });
  const options = [];
  const register = term.registerDecoration.bind(term);
  term.registerDecoration = (value) => {
    options.push(value);
    return register(value);
  };
  const paint = attachTaskLogHighlighting(term, "python");
  const palette = {
    brightBlack: "#6272a4",
    cyan: "#8be9fd",
    yellow: "#f1fa8c",
    red: "#ff5555",
    green: "#50fa7b",
  };
  paint.setTheme(palette);
  paint.setVisible(true);
  const write = (text) => new Promise((resolve) => term.write(text, resolve));
  const ranges = () =>
    options
      .filter(({ marker }) => !marker.isDisposed)
      .map(({ marker, x, width, foregroundColor }) => [marker.line, x, width, foregroundColor]);
  try {
    await write("IN");
    await write("FO 中文 http://localhost:5173/\r\n\x1b[35mERROR\x1b[0m native");
    flush();
    assert.deepEqual(ranges(), [
      [0, 0, 4, palette.cyan],
      [0, 10, 10, palette.green],
      [1, 0, 12, palette.green],
    ]);
    assert.equal(term.buffer.active.getLine(2).getCell(0).getFgColor(), 5);
    assert.equal(taskLogText(term.buffer.active), "INFO 中文 http://localhost:5173/\nERROR native");

    paint.setTheme({ ...palette, cyan: "#117b88" });
    flush();
    assert.deepEqual(
      ranges().find(([line, x]) => line === 0 && x === 0),
      [0, 0, 4, "#117b88"],
    );
    await write("\r\nWARN pending");
    await new Promise((resolve) => setTimeout(resolve, 20));
    flush();
    assert.ok(ranges().some(([line, , , color]) => line === 3 && color === palette.yellow));
    await write("\r\x1b[2Kdone");
    await new Promise((resolve) => setTimeout(resolve, 20));
    flush();
    assert.ok(ranges().every(([line]) => line !== 3));
    await write("\r\n\r\n\r\n\r\n");
    flush();
    assert.deepEqual(ranges(), []);
    term.scrollToTop();
    flush();
    assert.equal(term.buffer.active.viewportY, 0);
    assert.equal(ranges().length, 3);
    paint.setVisible(false);
    assert.deepEqual(ranges(), []);
  } finally {
    paint.dispose();
    term.dispose();
  }
});
