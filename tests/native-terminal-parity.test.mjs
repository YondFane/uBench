import test from "node:test";
import assert from "node:assert/strict";
import {
  compareNativeTerminalReports,
  compareNativeTerminalTrace,
} from "../scripts/native-terminal-parity.mjs";

const head = "a".repeat(40);
const tested = "b".repeat(40);
function trace(id = "primary") {
  return {
    id,
    generation: "retained-" + id,
    truncated: false,
    events: [
      {
        event: "packet-before",
        sequence: "18446744073709551615",
        reset: true,
        packetColumns: 8,
        packetRows: 3,
        bytesBase64: Buffer.from("A\x1b[5GZ\r\n中文").toString("base64"),
      },
      {
        event: "packet-after",
        columns: 8,
        rows: 3,
        cursorX: 4,
        cursorY: 1,
        displayRow: 0,
        text: "A\u0000\u0000\u0000Z\n中文\n",
        textTruncated: false,
        textSlice: "tail",
      },
    ],
  };
}
function report() {
  return {
    passed: true,
    sourceHeadSHA: head,
    testedMergeSHA: tested,
    terminalLayoutTraces: [trace(), trace("peer")],
  };
}

test("native captured text matches real xterm blank cells, wide glyphs and exact u64 sequences", async () => {
  const result = await compareNativeTerminalReports([report(), report()], head, tested);
  assert.equal(result.passed, true);
  assert.equal(result.sharedPromptFragmentsAccepted, false);
  assert.equal(result.phases.length, 2);
  assert.equal(result.phases[0].sessions[0].lastSequence, "18446744073709551615");
  assert.equal(result.phases[0].sessions[0].normalizedBlankNulCells, 3);
  assert.match(result.scope, /not a second real window/u);
});

test("native parity rejects missing frames, text, Unicode cells and cursor or viewport differences", async () => {
  for (const patch of [
    { columns: 7 },
    { rows: 4 },
    { cursorX: 3 },
    { cursorY: 0 },
    { displayRow: 1 },
    { text: "A   Z\n中X\n" },
    { text: "A  Z\n中文\n" },
    { text: "A   Z\n文中\n" },
    { text: undefined },
  ]) {
    const value = trace();
    Object.assign(value.events[1], patch);
    await assert.rejects(compareNativeTerminalTrace(value));
  }
  for (const events of [[], [trace().events[0]], [trace().events[1]]])
    await assert.rejects(compareNativeTerminalTrace({ ...trace(), events }));
});

test("native parity accepts an identified captured tail and rejects truncation or a missing suffix", async () => {
  const value = trace();
  Object.assign(value.events[1], { text: "中文\n", textTruncated: true });
  assert.equal((await compareNativeTerminalTrace(value)).passed, true);
  for (const patch of [{ textSlice: "prefix" }, { text: "" }, { text: "中X" }]) {
    const changed = structuredClone(value);
    Object.assign(changed.events[1], patch);
    await assert.rejects(compareNativeTerminalTrace(changed));
  }
  await assert.rejects(compareNativeTerminalTrace({ ...value, truncated: true }));
});

test("native parity rejects rounded, overflow, reordered or incomplete original packets", async () => {
  for (const sequence of [Number.MAX_VALUE, "18446744073709551616", "-1", "01"]) {
    const value = trace();
    value.events[0].sequence = sequence;
    await assert.rejects(compareNativeTerminalTrace(value));
  }
  const repeated = trace();
  repeated.events.push(...structuredClone(repeated.events));
  await assert.rejects(compareNativeTerminalTrace(repeated));
  const incomplete = trace();
  incomplete.events[0].bytesBase64 = incomplete.events[0].bytesBase64.slice(0, -1);
  await assert.rejects(compareNativeTerminalTrace(incomplete));
});

test("native parity requires both retained processes, both phases and the exact tested source", async () => {
  for (const patch of [
    { passed: false },
    { sourceHeadSHA: "c".repeat(40) },
    { testedMergeSHA: "c".repeat(40) },
    { terminalLayoutTraces: [trace()] },
    { terminalLayoutTraces: [trace(), trace()] },
    { terminalLayoutTraces: [trace(), { ...trace("peer"), generation: "replacement" }] },
  ])
    await assert.rejects(
      compareNativeTerminalReports([report(), { ...report(), ...patch }], head, tested),
    );
  await assert.rejects(compareNativeTerminalReports([report()], head, tested));
});
