import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { retainTerminalTraceEvidence } from "../scripts/qa-trace-evidence.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "uterm-trace-export-"));
  const source = join(root, "source"),
    output = join(root, "artifact");
  const file = "terminal-traces/ssh-failure-0.json";
  const context = { head: "source", tested: "merge" };
  const event = { text: "中文\u0000é".repeat(1024), sequence: "18446744073709551615" };
  const attachment = {
    context,
    trace: {
      events: Array(12).fill(event),
      encodedBytes: Buffer.byteLength(JSON.stringify(event)) * 12,
      truncated: false,
      hostCacheSnapshot: {
        sequence: "18446744073709551615",
        rows: 24,
        columns: 80,
        bytesBase64: Buffer.from("\u0000中文 é").toString("base64"),
      },
      hostCacheReads: {
        after: "18446744073709551614",
        target: "18446744073709551615",
        through: "18446744073709551615",
        completeThroughSnapshot: true,
        failure: null,
        frames: [{ sequence: "18446744073709551615", bytesBase64: "ACs=" }],
      },
    },
  };
  mkdirSync(dirname(join(source, file)), { recursive: true });
  const save = (value = attachment) => {
    const bytes = Buffer.from(JSON.stringify(value));
    writeFileSync(join(source, file), bytes);
    return { file, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  };
  const reference = save();
  return { root, source, output, file, context, attachment, reference, save };
}

test("a large trace referenced by a failure scene reaches the artifact byte for byte", () => {
  const f = fixture();
  try {
    assert(f.reference.bytes > 32768);
    assert.equal(retainTerminalTraceEvidence(f.source, f.output, f.reference, f.context), f.file);
    const bytes = readFileSync(join(f.output, f.file));
    assert.deepEqual(bytes, readFileSync(join(f.source, f.file)));
    assert.equal(JSON.parse(bytes).trace.events[0].sequence, "18446744073709551615");
    assert.equal(retainTerminalTraceEvidence(f.source, f.output, f.reference, f.context), f.file);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("stale, tampered, oversized and escaping attachments never become artifact evidence", () => {
  const f = fixture();
  try {
    for (const context of [
      { head: "other", tested: "merge" },
      { head: "source", tested: "other" },
    ]) {
      const reference = f.save({ ...f.attachment, context });
      assert.throws(() => retainTerminalTraceEvidence(f.source, f.output, reference, f.context));
    }
    f.save();
    assert.throws(() =>
      retainTerminalTraceEvidence(
        f.source,
        f.output,
        { ...f.reference, sha256: "0".repeat(64) },
        f.context,
      ),
    );
    writeFileSync(join(f.source, f.file), "tampered");
    assert.throws(() => retainTerminalTraceEvidence(f.source, f.output, f.reference, f.context));
    for (const trace of [
      { events: Array(513).fill({}), encodedBytes: 0 },
      { events: [], encodedBytes: 524289 },
      { events: [{ text: "x".repeat(524289) }], encodedBytes: 0 },
    ]) {
      const reference = f.save({ ...f.attachment, trace });
      assert.throws(() => retainTerminalTraceEvidence(f.source, f.output, reference, f.context));
    }
    f.save();
    truncateSync(join(f.source, f.file), 1024 * 1024 + 1);
    assert.throws(() => retainTerminalTraceEvidence(f.source, f.output, f.reference, f.context));
    for (const file of [
      "../outside.json",
      "terminal-traces/../outside.json",
      "terminal-traces/file:stream.json",
    ])
      assert.throws(() =>
        retainTerminalTraceEvidence(f.source, f.output, { ...f.reference, file }, f.context),
      );
    assert.equal(existsSync(join(f.output, f.file)), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("redirected directories and conflicting retained bytes cannot replace evidence", () => {
  const f = fixture();
  try {
    retainTerminalTraceEvidence(f.source, f.output, f.reference, f.context);
    const original = readFileSync(join(f.output, f.file));
    const competing = structuredClone(f.attachment);
    competing.trace.events[0].sequence = "18446744073709551614";
    const changed = f.save(competing);
    assert.equal(changed.bytes, f.reference.bytes);
    assert.throws(() => retainTerminalTraceEvidence(f.source, f.output, changed, f.context));
    assert.deepEqual(readFileSync(join(f.output, f.file)), original);
    f.save();
    const real = join(f.root, "original-traces");
    renameSync(join(f.source, "terminal-traces"), real);
    const type = process.platform === "win32" ? "junction" : "dir";
    symlinkSync(real, join(f.source, "terminal-traces"), type);
    assert.throws(() => retainTerminalTraceEvidence(f.source, f.output, f.reference, f.context));
    rmSync(join(f.source, "terminal-traces"));
    renameSync(real, join(f.source, "terminal-traces"));
    const outside = join(f.root, "redirected-artifact");
    mkdirSync(outside);
    rmSync(join(f.output, "terminal-traces"), { recursive: true });
    symlinkSync(outside, join(f.output, "terminal-traces"), type);
    assert.throws(() => retainTerminalTraceEvidence(f.source, f.output, f.reference, f.context));
    assert.equal(existsSync(join(outside, "ssh-failure-0.json")), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
