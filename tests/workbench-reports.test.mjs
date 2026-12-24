import assert from "node:assert/strict";
import test from "node:test";
import { compactFrames } from "../src/lib/workbench/reports.ts";
test("run playback masks credentials spanning interleaved streams before tail truncation", () => {
  const frames = [
    { stream: "stdout", text: "start\npass", elapsedMs: 1 },
    { stream: "stderr", text: "logged token=stderrSecret", elapsedMs: 2 },
    { stream: "stdout", text: "word=donot", elapsedMs: 3 },
    { stream: "stdout", text: "storethis\nend", elapsedMs: 4 },
  ];
  const result = compactFrames(frames);
  assert.equal(result.at(-1).elapsedMs, 4);
  assert.match(result.at(-1).text, /end/);
  for (const input of [result, compactFrames(frames, 12)])
    assert.doesNotMatch(JSON.stringify(input), /donot|storethis|stderrSecret/);
  assert.deepEqual(
    compactFrames(frames, 3).map((f) => f.text),
    ["end"],
  );
  assert.deepEqual(compactFrames(frames, 0), []);
  assert.equal(
    compactFrames(
      Array.from({ length: 300 }, (_, i) => ({ stream: "stdout", text: "line", elapsedMs: i })),
    ).length,
    160,
  );
});
