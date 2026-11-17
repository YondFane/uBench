import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createTerminalFrameWriter } from "../src/lib/terminal-replay.ts";

const require = createRequire(import.meta.url);
const { Terminal } = require("@xterm/xterm");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
// Both parsers paint unused NUL cells as blanks; keep every position and written character.
// 两种解析器都把未使用的 NUL 单元格显示为空白，保留全部位置及已写入字符。
const displayText = (text) => text.replace(/\u0000/gu, " ").replace(/\n+$/u, "");

export async function compareNativeTerminalTrace(trace) {
  assert.equal(trace.truncated, false, "Native terminal trace is truncated");
  assert.ok(trace.id && trace.generation, "Missing terminal identity");
  const first = trace.events.find((event) => event.event === "packet-before");
  assert.ok(first?.reset, "Trace must begin with a complete reset frame");
  const terminal = new Terminal({
    cols: first.packetColumns,
    rows: first.packetRows,
    scrollback: 3000,
    allowProposedApi: true,
  });
  const writer = createTerminalFrameWriter(terminal);
  let sequence = -1n;
  let pending = false;
  let comparedStates = 0;
  let nulCells = 0;
  try {
    for (const [index, event] of trace.events.entries()) {
      if (event.event === "packet-before") {
        assert.equal(pending, false, "Missing parsed state before the next frame");
        assert.equal(typeof event.sequence, "string", "Sequence must retain its exact u64 text");
        assert.match(event.sequence, /^(0|[1-9][0-9]{0,19})$/u);
        const next = BigInt(event.sequence);
        assert.ok(next > sequence && next <= (1n << 64n) - 1n, "Invalid frame sequence");
        sequence = next;
        const bytes = Buffer.from(event.bytesBase64, "base64");
        assert.equal(bytes.toString("base64"), event.bytesBase64, "Incomplete frame bytes");
        await writer.write(
          { cols: event.packetColumns, rows: event.packetRows, reset: event.reset, data: bytes },
          () => true,
          () => false,
          () => {},
          () => {},
        );
        pending = true;
      } else if (event.event === "packet-after") {
        assert.equal(pending, true, "Parsed state has no original frame");
        const buffer = terminal.buffer.active;
        const actual = {
          columns: terminal.cols,
          rows: terminal.rows,
          cursorX: buffer.cursorX,
          cursorY: buffer.cursorY,
          displayRow: buffer.viewportY,
        };
        for (const [key, value] of Object.entries(actual))
          assert.equal(value, event[key], `Native/xterm ${key} mismatch at event ${index}`);
        const text = displayText(
          Array.from({ length: buffer.length }, (_, row) =>
            buffer.getLine(row)?.translateToString(true),
          ).join("\n"),
        );
        assert.equal(typeof event.text, "string", "Missing actual native buffer text");
        const captured = displayText(event.text);
        nulCells += event.text.match(/\u0000/gu)?.length ?? 0;
        if (event.textTruncated) {
          assert.equal(event.textSlice, "tail", "Truncated capture must identify its buffer tail");
          assert.ok(captured.length > 0, "Empty captured tail cannot prove text parity");
          assert.ok(
            text.endsWith(captured),
            `Native/xterm captured tail differs at event ${index}`,
          );
        } else assert.equal(text, captured, `Native/xterm text differs at event ${index}`);
        pending = false;
        comparedStates++;
      }
    }
    assert.equal(pending, false, "Last frame has no parsed state");
    assert.ok(comparedStates > 0, "No actual native parsed states were compared");
    return {
      id: trace.id,
      generation: trace.generation,
      comparedStates,
      normalizedBlankNulCells: nulCells,
      lastSequence: sequence.toString(),
      passed: true,
    };
  } finally {
    writer.dispose();
    terminal.dispose();
  }
}

export async function compareNativeTerminalReports(reports, head, tested) {
  assert.match(head, /^[a-f0-9]{40}$/u);
  assert.match(tested, /^[a-f0-9]{40}$/u);
  assert.equal(reports.length, 2, "Require initial and reconnected native reports");
  const phases = [];
  for (const [index, report] of reports.entries()) {
    assert.equal(report.passed, true, "Native window smoke did not pass");
    assert.equal(report.sourceHeadSHA, head, "Stale native source head");
    assert.equal(report.testedMergeSHA, tested, "Stale native tested commit");
    assert.equal(report.terminalLayoutTraces?.length, 2, "Both split terminals are required");
    const sessions = [];
    for (const trace of report.terminalLayoutTraces)
      sessions.push(await compareNativeTerminalTrace(trace));
    assert.equal(new Set(sessions.map((session) => session.id)).size, 2);
    sessions.sort((a, b) => a.id.localeCompare(b.id));
    phases.push({ phase: index ? "reconnected" : "initial", sessions });
  }
  assert.deepEqual(
    phases[0].sessions.map(({ id, generation }) => ({ id, generation })),
    phases[1].sessions.map(({ id, generation }) => ({ id, generation })),
    "Reconnect changed a terminal identity or process generation",
  );
  return {
    passed: true,
    sourceHeadSHA: head,
    testedMergeSHA: tested,
    phases,
    scope:
      "Actual native captured text/grid/cursor versus the production xterm frame writer; not a second real window, cell-attribute or physical input acceptance",
    sharedPromptFragmentsAccepted: false,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, head, tested] = process.argv.slice(2);
  const output = resolve(directory, "terminal-renderer-parity.json");
  let result = { passed: false, sourceHeadSHA: head, testedMergeSHA: tested };
  try {
    const files = ["terminal-live.json", "terminal-reconnect.json"].map((name) =>
      resolve(directory, name),
    );
    const bytes = files.map((file) => readFileSync(file));
    result = await compareNativeTerminalReports(
      bytes.map((value) => JSON.parse(value)),
      head,
      tested,
    );
    result.reports = files.map((file, index) => ({ file, sha256: digest(bytes[index]) }));
    result.productionWriterSHA256 = digest(
      readFileSync(new URL("../src/lib/terminal-replay.ts", import.meta.url)),
    );
  } catch (error) {
    result.error = String(error);
    process.exitCode = 1;
  } finally {
    writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
    console.log(JSON.stringify(result));
  }
}
