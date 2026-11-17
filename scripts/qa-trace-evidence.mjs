import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function retainTerminalTraceEvidence(source, output, reference, context) {
  assert.match(reference.file, /^terminal-traces\/[A-Za-z0-9-]+\.json$/);
  assert.match(reference.sha256, /^[a-f0-9]{64}$/);
  const path = join(source, reference.file);
  assert(!lstatSync(dirname(path)).isSymbolicLink());
  const stat = lstatSync(path);
  assert(stat.isFile() && !stat.isSymbolicLink());
  assert(stat.size <= 1024 * 1024);
  const bytes = readFileSync(path);
  assert.equal(bytes.length, reference.bytes);
  assert.equal(digest(bytes), reference.sha256);
  const attachment = JSON.parse(bytes.toString("utf8"));
  assert.equal(attachment.context.head, context.head);
  assert.equal(attachment.context.tested, context.tested);
  assert(Array.isArray(attachment.trace.events) && attachment.trace.events.length <= 512);
  assert(Number.isInteger(attachment.trace.encodedBytes));
  assert(attachment.trace.encodedBytes >= 0 && attachment.trace.encodedBytes <= 512 * 1024);
  assert(
    attachment.trace.events.reduce(
      (total, event) => total + Buffer.byteLength(JSON.stringify(event)),
      0,
    ) <=
      512 * 1024,
  );

  // Keep the exact verified bytes in the uploaded tree, including traces from failed scenes.
  // 将已核对的原始字节保存在上传目录中，包括失败场景的追踪。
  const destination = join(output, reference.file);
  mkdirSync(dirname(destination), { recursive: true });
  assert(!lstatSync(dirname(destination)).isSymbolicLink());
  if (existsSync(destination)) {
    const existing = lstatSync(destination);
    assert(existing.isFile() && !existing.isSymbolicLink());
    assert.equal(existing.size, bytes.length);
    assert.equal(digest(readFileSync(destination)), reference.sha256);
  } else writeFileSync(destination, bytes, { flag: "wx" });
  assert.equal(digest(readFileSync(destination)), reference.sha256);
  return reference.file;
}
