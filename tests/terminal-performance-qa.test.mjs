import test from "node:test";
import assert from "node:assert/strict";
import {
  createTerminalLayoutTrace,
  registerTerminalPerformanceProbe,
  terminalPerformanceSnapshot,
  windowsPerformancePromptReady,
  terminalPerformanceGridAdjustment,
  terminalPerformanceGridReady,
} from "../src/lib/terminal-performance-qa.ts";

test("common-grid fitting uses the viewport proposal while the host confirms an older grid", () => {
  const viewport = {
    proposedColumns: 124,
    proposedRows: 26,
    viewportWidth: 1064.53125,
    viewportHeight: 423,
    screenWidth: 995,
    screenHeight: 528,
    cellWidth: 995 / 118,
    cellHeight: 16,
    backingScale: 1,
  };
  const target = { columns: 120, rows: 30 };
  const adjustment = terminalPerformanceGridAdjustment(
    viewport,
    { width: viewport.viewportWidth, height: viewport.viewportHeight },
    target,
  );
  assert.ok(adjustment.width < viewport.viewportWidth);
  assert.ok(adjustment.height > viewport.viewportHeight);
  const fitted = { ...viewport, proposedColumns: 120, proposedRows: 30 };
  assert.deepEqual(terminalPerformanceGridAdjustment(fitted, adjustment, target), {
    width: undefined,
    height: undefined,
  });
  const ready = {
    ...target,
    viewport: fitted,
    parserState: {
      hostColumns: 120,
      hostRows: 30,
      replaying: false,
      renderingFrame: false,
      closed: false,
    },
    writable: true,
    receivedFrames: 14,
    frames: 14,
    acknowledgedFrames: 14,
  };
  assert.equal(terminalPerformanceGridReady(ready, target), true);
  for (const change of [
    { columns: 118, rows: 33 },
    { viewport },
    { parserState: { ...ready.parserState, hostColumns: 118, hostRows: 33 } },
    { parserState: { ...ready.parserState, replaying: true } },
    { parserState: { ...ready.parserState, renderingFrame: true } },
    { parserState: { ...ready.parserState, closed: true } },
    { receivedFrames: 15 },
    { acknowledgedFrames: 13 },
    { writable: false },
  ])
    assert.equal(terminalPerformanceGridReady({ ...ready, ...change }, target), false);
});

test("SSH trace preserves raw bytes and full-range sequence without aliasing", () => {
  const trace = createTerminalLayoutTrace();
  const bytes = Buffer.from("\u0000\u001b[2J中文 é\r\n");
  const event = {
    sequence: ((1n << 64n) - 1n).toString(),
    bytesBase64: bytes.toString("base64"),
    grid: { rows: 14, columns: 35 },
  };
  trace.record(() => event);
  event.grid.columns = 80;
  const first = trace.snapshot();
  assert.equal(first.events[0].sequence, "18446744073709551615");
  assert.deepEqual(Buffer.from(first.events[0].bytesBase64, "base64"), bytes);
  assert.equal(first.events[0].grid.columns, 35);
  first.events[0].grid.rows = 24;
  assert.equal(trace.snapshot().events[0].grid.rows, 14);
  assert.equal(first.truncated, false);
});

test("SSH trace stops producing events at its event bound and labels truncation", () => {
  const trace = createTerminalLayoutTrace(2);
  let produced = 0;
  for (let index = 0; index < 100; index++) trace.record(() => ({ index: ++produced }));
  assert.equal(produced, 2);
  assert.equal(trace.snapshot().events.length, 2);
  assert.equal(trace.snapshot().truncated, true);
});

test("SSH trace bounds actual UTF-8 bytes and retains only complete original events", () => {
  const event = { text: "中文" };
  const bytes = Buffer.byteLength(JSON.stringify(event), "utf8");
  const trace = createTerminalLayoutTrace(512, bytes);
  trace.record(() => event);
  trace.record(() => event);
  const snapshot = trace.snapshot();
  assert.deepEqual(snapshot.events, [event]);
  assert.equal(snapshot.encodedBytes, bytes);
  assert.equal(snapshot.truncated, true);
});

test("late view cleanup preserves its replacement and full-range sequence", () => {
  const first = registerTerminalPerformanceProbe("same-session", () => ({ sequence: "1" }));
  const sequence = ((1n << 64n) - 1n).toString();
  const second = registerTerminalPerformanceProbe("same-session", () => ({ sequence }));
  first();
  assert.equal(terminalPerformanceSnapshot("same-session").sequence, sequence);
  second();
  assert.equal(terminalPerformanceSnapshot("same-session"), undefined);
});

test("Windows performance waits for the acknowledged parent prompt rather than an earlier child marker", () => {
  const ready = {
    cursorLine: "C:\\QA\\project>",
    writable: true,
    frames: 12,
    acknowledgedFrames: 12,
  };
  assert.equal(windowsPerformancePromptReady(ready, "c:/qa/project"), true);
  assert.equal(windowsPerformancePromptReady(ready, String.raw`\\?\C:\QA\project`), true);
  assert.equal(windowsPerformancePromptReady(ready, "//?/C:/QA/project"), true);
  assert.equal(windowsPerformancePromptReady(undefined, "C:\\QA\\project"), false);
  for (const change of [
    { cursorLine: "TUI_02" },
    { cursorLine: "C:\\QA\\project>powershell.exe -Command child" },
    { cursorLine: "C:\\QA\\other>" },
    { writable: false },
    { acknowledgedFrames: 11 },
  ])
    assert.equal(windowsPerformancePromptReady({ ...ready, ...change }, "C:\\QA\\project"), false);
  const unicode = "C:\\QA\\项目 with spaces";
  assert.equal(
    windowsPerformancePromptReady({ ...ready, cursorLine: unicode + ">" }, unicode),
    true,
  );
});
