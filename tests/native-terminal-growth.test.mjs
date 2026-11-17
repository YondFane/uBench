import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createTerminalFrameWriter } from "../src/lib/terminal-replay.ts";

const require = createRequire(import.meta.url);
const { Terminal } = require("@xterm/xterm");
const fixture = JSON.parse(
  readFileSync(new URL("../shared/fixtures/terminal-macos-growth-cursor.json", import.meta.url)),
);

test("captured Intel growth and in-flight old-grid bytes retain exact xterm state", async () => {
  const terminal = new Terminal({
    cols: fixture.initialColumns,
    rows: fixture.initialRows,
    scrollback: 3000,
    allowProposedApi: true,
  });
  const writer = createTerminalFrameWriter(terminal);
  try {
    for (const event of fixture.events) {
      if (event.event === "view-resize") {
        await writer.run(() => terminal.resize(event.columns, event.rows));
      } else {
        await writer.write(
          {
            cols: event.columns,
            rows: event.rows,
            reset: event.reset,
            data: Buffer.from(event.bytesBase64, "base64"),
          },
          () => true,
          () => false,
          () => {},
          () => {},
        );
      }
      const buffer = terminal.buffer.active;
      assert.deepEqual(
        {
          cursorX: buffer.cursorX,
          cursorY: buffer.cursorY,
          displayRow: buffer.viewportY,
          text: Array.from({ length: buffer.length }, (_, row) =>
            buffer.getLine(row)?.translateToString(true),
          )
            .join("\n")
            .replace(/\n+$/u, ""),
        },
        event.expected,
        `Actual source event ${event.sourceEventIndex}`,
      );
    }
  } finally {
    writer.dispose();
    terminal.dispose();
  }
});
