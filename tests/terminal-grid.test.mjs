import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import xterm from "@xterm/xterm";
import { createTerminalFrameWriter, taskLogText } from "../src/lib/terminal-replay.ts";

const fixture = JSON.parse(
  readFileSync(new URL("../shared/fixtures/terminal-macos-resize.json", import.meta.url), "utf8"),
);
const marker = "PERSONAL_READY 中文";
const text = (term) =>
  Array.from(
    { length: term.buffer.active.length },
    (_, row) => term.buffer.active.getLine(row)?.translateToString(true) ?? "",
  ).join("");
const frame = (event) => ({
  cols: event.packetColumns,
  rows: event.packetRows,
  reset: event.reset,
  data: Buffer.from(event.bytesBase64, "base64"),
});

test("canonical host resize frames retain the complete Windows prefix through reopening", async () => {
  const captured = JSON.parse(
    readFileSync(
      new URL("../shared/fixtures/terminal-windows-ssh-tail-replay.json", import.meta.url),
      "utf8",
    ),
  );
  const canonical = JSON.parse(
    readFileSync(
      new URL("../shared/fixtures/terminal-windows-ssh-canonical-resize.json", import.meta.url),
      "utf8",
    ),
  );
  const normalize = (value) => value.replace(/\s/gu, "");
  const expected = normalize(captured.expectedPrefixText);
  assert.equal(expected.length, 541);
  for (const phase of ["frames", "reopenFrames"]) {
    const term = new xterm.Terminal({
      cols: 80,
      rows: 24,
      scrollback: 3000,
      allowProposedApi: true,
    });
    const writer = createTerminalFrameWriter(term);
    let seen = false;
    let previous;
    let rawCount = 0;
    try {
      for (const event of canonical.frames.filter((event) => event.phase === phase)) {
        const sequence = BigInt(event.sequence);
        if (previous !== undefined) assert(sequence > previous);
        previous = sequence;
        const data = event.reset
          ? Buffer.from(event.snapshotText)
          : Buffer.from(captured[phase][event.inputIndex].data);
        if (!event.reset) rawCount++;
        await writer.write(
          { cols: event.columns, rows: event.rows, reset: event.reset, data },
          () => true,
          () => false,
          () => {},
          () => {},
        );
        const retained = normalize(text(term)).includes(expected);
        if (seen) assert(retained, `${phase} loses the complete prefix at ${event.sequence}`);
        seen ||= retained;
        assert.equal(term.cols, event.columns);
        assert.equal(term.rows, event.rows);
      }
      assert(seen, `${phase} never renders the complete prefix`);
      assert.equal(rawCount, phase === "frames" ? 52 : 5);
    } finally {
      writer.dispose();
      term.dispose();
    }
  }
});

test("SSH replay validation detects a missing column even when the short marker survives", async () => {
  const fixture = JSON.parse(
    readFileSync(new URL("../shared/fixtures/ssh-qa.json", import.meta.url), "utf8"),
  );
  const complete = `UTERM_SSH_REPLAY_${fixture.replayToken}_END`;
  for (const cropped of [false, true]) {
    const term = new xterm.Terminal({
      cols: 35,
      rows: 14,
      scrollback: 3000,
      allowProposedApi: true,
    });
    try {
      const line = cropped ? complete.slice(0, 34) + complete.slice(35) : complete;
      await new Promise((done) => term.write(`UTERM_SSH_TAURI_QA\r\n${line}\r\nprompt> `, done));
      term.resize(34, 13);
      term.resize(80, 24);
      const replayed = taskLogText(term.buffer.active);
      assert.equal(replayed.includes("UTERM_SSH_TAURI_QA"), true);
      assert.equal(replayed.includes(complete), !cropped);
    } finally {
      term.dispose();
    }
  }
});

for (const corrected of [false, true]) {
  test(
    corrected
      ? "actual Mac byte trace retains output through the production xterm frame writer"
      : "actual Mac byte trace reproduces output loss with old client-grid parsing",
    async () => {
      const term = new xterm.Terminal({
        cols: fixture.initialColumns,
        rows: fixture.initialRows,
        allowProposedApi: true,
        scrollback: 3000,
      });
      const writer = createTerminalFrameWriter(term);
      let seen = false,
        firstLoss;
      try {
        assert.equal(fixture.originalEventCount, 121);
        for (const event of fixture.events) {
          if (event.event === "view-resize")
            await writer.run(() => term.resize(event.columns, event.rows));
          else if (corrected)
            await writer.write(
              frame(event),
              () => true,
              () => true,
              () => {},
              () => {},
            );
          else {
            const viewport = [term.cols, term.rows];
            if (event.reset) {
              term.reset();
              term.resize(event.packetColumns, event.packetRows);
            }
            await new Promise((resolve) => term.write(frame(event).data, resolve));
            if (event.reset) term.resize(...viewport);
          }
          const retained = text(term).includes(marker);
          if (seen && !retained) firstLoss ??= event.sourceEventIndex;
          seen ||= retained;
        }
        assert.equal(seen, true);
        assert.equal(text(term).includes(marker), corrected);
        assert.equal(firstLoss, corrected ? undefined : 112);
      } finally {
        writer.dispose();
        term.dispose();
      }
    },
  );
}

function controlled() {
  const calls = [],
    completions = [];
  const term = {
    cols: 80,
    rows: 24,
    reset() {
      calls.push("reset");
    },
    resize(cols, rows) {
      term.cols = cols;
      term.rows = rows;
      calls.push(["resize", cols, rows]);
    },
    write(data, callback) {
      calls.push(["write", Array.from(data), term.cols, term.rows]);
      completions.push(callback);
    },
  };
  return { term, calls, completions, writer: createTerminalFrameWriter(term) };
}
const packet = (cols, value) => ({ cols, rows: 24, reset: false, data: Uint8Array.of(value) });

test("paused frames, queued fitting and later bytes cannot resize an unfinished write", async () => {
  const value = controlled();
  let resume;
  const gate = new Promise((resolve) => {
    resume = resolve;
  });
  const first = value.writer.write(
    packet(28, 1),
    () => true,
    () => true,
    () => gate,
    () => value.calls.push("ack-1"),
  );
  const fit = value.writer.run(() => value.term.resize(70, 24));
  const second = value.writer.write(
    packet(51, 2),
    () => true,
    () => true,
    () => {},
    () => value.calls.push("ack-2"),
  );
  await setImmediate();
  assert.deepEqual(value.calls, []);
  resume();
  await setImmediate();
  assert.deepEqual(value.calls, [
    ["resize", 28, 24],
    ["write", [1], 28, 24],
  ]);
  value.completions.shift()();
  await setImmediate();
  assert.deepEqual(value.calls, [
    ["resize", 28, 24],
    ["write", [1], 28, 24],
    ["resize", 80, 24],
    "ack-1",
    ["resize", 70, 24],
    ["resize", 51, 24],
    ["write", [2], 51, 24],
  ]);
  value.completions.shift()();
  await Promise.all([first, fit, second]);
  assert.deepEqual(value.calls.slice(-2), [["resize", 70, 24], "ack-2"]);
  value.writer.dispose();
});

test("closing a writer drops pending frames and acknowledgements after the active parser finishes", async () => {
  const value = controlled();
  const first = value.writer.write(
    packet(28, 1),
    () => true,
    () => true,
    () => {},
    () => value.calls.push("ack"),
  );
  const second = value.writer.write(
    packet(51, 2),
    () => true,
    () => true,
    () => {},
    () => value.calls.push("ack"),
  );
  await setImmediate();
  value.writer.dispose();
  value.completions.shift()();
  await Promise.all([first, second]);
  assert.deepEqual(value.calls, [
    ["resize", 28, 24],
    ["write", [1], 28, 24],
  ]);
});

test("read-only viewers retain the host grid and stale attachments cannot write", async () => {
  const value = controlled();
  const written = value.writer.write(
    packet(28, 1),
    () => true,
    () => false,
    () => {},
    () => value.calls.push("ack"),
  );
  await setImmediate();
  value.completions.shift()();
  await written;
  await value.writer.write(
    packet(51, 2),
    () => false,
    () => true,
    () => {},
    () => value.calls.push("stale-ack"),
  );
  assert.equal(value.term.cols, 28);
  assert.deepEqual(value.calls, [["resize", 28, 24], ["write", [1], 28, 24], "ack"]);
  value.writer.dispose();
});

test("render errors reject visibly and do not permit later stale frames to acknowledge", async () => {
  const value = controlled();
  let active = true;
  value.term.write = () => {
    throw Error("parser unavailable");
  };
  const first = value.writer.write(
    packet(28, 1),
    () => active,
    () => true,
    () => {},
    () => value.calls.push("ack"),
  );
  const rejected = first.catch((reason) => {
    active = false;
    throw reason;
  });
  const second = value.writer.write(
    packet(51, 2),
    () => active,
    () => true,
    () => {},
    () => value.calls.push("ack"),
  );
  await assert.rejects(rejected, /parser unavailable/);
  await second;
  assert.deepEqual(value.calls, [["resize", 28, 24]]);
  value.writer.dispose();
});

test("closing while an output frame is paused cancels both its bytes and later fits", async () => {
  const value = controlled();
  let resume;
  const gate = new Promise((resolve) => {
    resume = resolve;
  });
  const first = value.writer.write(
    packet(28, 1),
    () => true,
    () => true,
    () => gate,
    () => value.calls.push("ack"),
  );
  const fit = value.writer.run(() => value.term.resize(70, 24));
  await setImmediate();
  value.writer.dispose();
  resume();
  await Promise.all([first, fit]);
  assert.deepEqual(value.calls, []);
});
