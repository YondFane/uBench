import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  compactFrames,
  dragPosition,
  dragSummary,
  exportDrag,
  exportRun,
  baseline,
  dragCsv,
  importRun,
  addReport,
  matchesReview,
  importDrag,
  listenDrags,
  percentile,
  recordDrags,
  recording,
  stopRecording,
  validDrag,
} from "../src/lib/workbench/reports.ts";

const drag = () => ({
  title: "Compare",
  platform: "linux",
  id: "old-id",
  at: 3400,
  source: "local",
  duration: 450,
  task: "old-task",
  steps: [
    {
      panel: "left",
      axis: "x",
      start: 25,
      end: 395,
      from: 10,
      to: 38,
      points: [
        [55, 12],
        [105, 6],
        [125, 24],
      ],
      frames: Array(20).fill(16.7),
      settle: 40,
    },
  ],
});

test("drag summary uses all samples, a nearest-rank P95 and an independent settle limit", () => {
  const report = drag();
  assert.equal(percentile([], 0.95), null);
  assert.equal(percentile([1, 2, 3], 2), 3);
  assert.equal(percentile([3, 2, 1], -1), 1);
  assert.deepEqual(dragSummary(report), {
    p95: 16.7,
    stalls: 0,
    samples: 20,
    sampled: 1,
    worst: 40,
    passed: true,
  });
  const partial = drag();
  partial.steps.push({ ...partial.steps[0], start: 400, end: 410, points: [], frames: [] });
  assert.equal(dragSummary(partial).sampled, 1);
  assert.equal(dragSummary(partial).passed, false);
  report.steps[0].frames[19] = 51;
  assert.deepEqual(dragSummary(report), {
    p95: 16.7,
    stalls: 1,
    samples: 20,
    sampled: 1,
    worst: 40,
    passed: false,
  });
  report.steps[0].frames[17] = 29;
  assert.equal(dragSummary(report).p95, 29);
  report.steps[0].frames = Array(9).fill(10);
  assert.equal(dragSummary(report).passed, false);
  report.steps.push({ ...report.steps[0], start: 395, end: 425, points: [], settle: 51 });
  assert.deepEqual(dragSummary(report), {
    p95: 10,
    stalls: 0,
    samples: 18,
    sampled: 2,
    worst: 51,
    passed: false,
  });
});

test("drag import drops producer identity, unknown fields, precomputed results and task links", () => {
  const report = drag();
  report.extra = "noise";
  report.steps[0].extra = "noise";
  const exported = JSON.parse(exportDrag(report));
  assert.equal(exported.format, "ubench-drag-v1");
  exported.summary.p95 = -1;
  const result = importDrag(JSON.stringify(exported));
  assert.equal(result.source, "import");
  assert.notEqual(result.id, report.id);
  assert.equal(result.task, null);
  assert.doesNotMatch(JSON.stringify(result), /noise|old-id/);
  assert.equal(dragSummary(result).p95, 16.7);
  assert.equal(validDrag(result), true);
  assert.equal(JSON.parse(exportRun({ id: "r1" })).format, "ubench-run-v1");
});

test("report import validates every time, coordinate, byte and sample boundary", () => {
  for (const change of [
    (r) => (r.id = null),
    (r) => (r.platform = undefined),
    (r) => (r.at = 8640000000000000),
    (r) => (r.duration = 300),
    (r) => (r.steps = []),
    (r) => (r.steps[0].points = [[22, 10]]),
    (r) =>
      (r.steps[0].points = [
        [32, 20],
        [31, 20],
      ]),
    (r) => (r.steps[0].axis = "z"),
    (r) => (r.steps[0].points = [[25, 0, "hidden"]]),
    (r) => (r.steps[0].from = -1000000),
    (r) => (r.steps[0].frames = [-1]),
    (r) => (r.steps[0].settle = "1.0"),
    (r) => r.steps.push({ ...r.steps[0] }),
    (r) => (r.steps[0].frames = Array(6001).fill(1)),
    (r) => (r.steps[0].points = Array(241).fill([55, 12])),
  ]) {
    const r = drag();
    change(r);
    assert.throws(() => importDrag(JSON.stringify({ format: "ubench-drag-v1", report: r })));
  }
  assert.throws(() => importDrag(exportDrag(drag()).padEnd(512001)));
  assert.throws(() => importDrag(JSON.stringify({ report: drag() })));
});

test("playback follows sampled reversals and interpolates between measured positions", () => {
  const step = drag().steps[0];
  assert.equal(dragPosition(step, 1).value, 10);
  assert.equal(dragPosition(step, 80).value, 9);
  assert.deepEqual(dragPosition(step, 105), { value: 6, fraction: 0 });
  assert.equal(dragPosition(step, 115).value, 15);
  assert.deepEqual(dragPosition(step, 400), { value: 38, fraction: 1 });
  assert.deepEqual(dragPosition({ ...step, points: [], from: 38 }, 100), {
    value: 38,
    fraction: 0.5,
  });
});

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

function clock(t) {
  const dom = new JSDOM(
    '<main class="app-shell"><div role="separator" aria-label="Left"><i></i></div><div role="separator" aria-orientation="horizontal" aria-label="Bottom"></div></main><div id="outside" role="separator"></div>',
  );
  const snapshot = { window: globalThis.window, Element: globalThis.Element };
  globalThis.window = dom.window;
  globalThis.Element = dom.window.Element;
  let now = 0,
    queue = [];
  t.mock.method(performance, "now", () => now);
  dom.window.requestAnimationFrame = (fn) => queue.push(fn);
  const notify = [],
    results = [];
  const remove = listenDrags(() => notify.push(recording()));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => {
    stopRecording();
    t.mock.timers.tick(4000);
    remove();
    dom.window.close();
    Object.assign(globalThis, snapshot);
  });
  return {
    notify,
    results,
    start: () => recordDrags("task", "linux", "Panels", (result) => results.push(result)),
    event(selector, name, x, y, id = 1, button = 0) {
      const e = new dom.window.MouseEvent("pointer" + name, {
        button,
        bubbles: true,
        clientX: x,
        clientY: y,
      });
      Object.defineProperty(e, "pointerId", { value: id });
      dom.window.document.querySelector(selector).dispatchEvent(e);
    },
    tick(ms = 16) {
      now += ms;
      const callbacks = queue;
      queue = [];
      for (const fn of callbacks) fn(now);
      t.mock.timers.tick(ms);
    },
  };
}

test("recording keeps the last step when stopped before the second paint and tracks both axes", (t) => {
  const { start, notify, tick, event, results } = clock(t);
  start();
  assert.throws(start);
  event("#outside", "down", 0, 2);
  event("i", "down", 4, 6, 1, 2);
  assert.equal(recording(), 0);
  event("i", "down", 9, 40);
  tick(0);
  tick();
  event("main", "move", 99, 50, 2);
  event("main", "move", 6, 55);
  tick();
  event("main", "up", 80, 20, 2);
  event("main", "up", 15, 29);
  event('[aria-label="Bottom"]', "down", 45, 70);
  tick();
  event("main", "move", 5, 80);
  tick();
  event("main", "up", 65, 100);
  stopRecording();
  stopRecording();
  assert.equal(results.length, 0);
  tick();
  assert.equal(results.length, 0);
  tick();
  const report = results[0];
  assert.equal(results.length, 1);
  assert.equal(validDrag(report), true);
  assert.deepEqual(report.steps[0], {
    panel: "Left",
    axis: "x",
    start: 0,
    end: 32,
    from: 9,
    to: 15,
    points: [[16, 6]],
    frames: [16, 16],
    settle: 32,
  });
  assert.deepEqual(report.steps[1], {
    panel: "Bottom",
    axis: "y",
    start: 32,
    end: 64,
    from: 70,
    to: 100,
    points: [[48, 80]],
    frames: [16],
    settle: 32,
  });
  assert.equal(report.duration, 64);
  assert.equal(notify.at(-1), -1);
  assert.equal(recording(), -1);
});

test("cancel, click and stop mid-drag leave no fictitious steps", (t) => {
  const { start, tick, event, results } = clock(t);
  start();
  event("i", "down", 9, 40);
  tick();
  event("main", "up", 9, 40);
  event("i", "down", 9, 40);
  event("main", "move", 15, 42);
  event("main", "cancel", 20, 40);
  event("i", "down", 9, 40);
  event("main", "move", 45, 42);
  stopRecording();
  assert.deepEqual(results, [null]);
  tick(100);
  assert.equal(recording(), -1);
});

test("background timer settles pending mouse releases once and bounds paths", (t) => {
  const { start, tick, event, results } = clock(t);
  start();
  event("i", "down", 0, 1);
  for (let i = 1; i <= 400; i++) event("i", "move", i, 1);
  event("main", "up", 400, 1);
  stopRecording();
  tick(3001);
  assert.equal(results.length, 1);
  assert.ok(results[0].steps[0].points.length <= 240);
  assert.equal(results[0].steps[0].settle, 3001);
  assert.equal(validDrag(results[0]), true);
  tick();
  tick();
  assert.equal(results.length, 1);
});

test("CSV uses the closest earlier compatible baseline and escapes imported text", () => {
  const current = { ...drag(), title: '\t  =1+2,"text"\n', platform: "@import" };
  const older = { ...current, id: "base", at: 2000 };
  older.steps = [{ ...older.steps[0], frames: [40, 40] }];
  const reports = [
    current,
    { ...current, at: 1000 },
    { ...current, at: 2600, automatic: true },
    older,
    { ...current, platform: "win", at: 3100 },
  ];
  assert.equal(baseline(reports, current), older);
  assert.equal(baseline(reports, older).at, 1000);
  const csv = dragCsv(reports);
  assert.ok(csv.startsWith("\ufeff"));
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 6);
  assert.match(lines[1], /^"'@import","'   =1\+2,""text"" "/);
  assert.match(lines[1], /,40,16\.7,40,0,20,/);
});

const verification = () => ({
  id: "local",
  label: "node --test",
  platform: "linux",
  at: 3000,
  task: "local-task",
  token: "review",
  command: { kind: "check", program: "node", arguments: ["--test"] },
  outcome: {
    code: 0,
    success: true,
    cancelled: false,
    timedOut: false,
    truncated: false,
    elapsedMs: 300,
    stdout: "OK",
    stderr: "",
  },
  frames: [
    { elapsedMs: 100, text: "running", stream: "stdout" },
    { elapsedMs: 300, text: "\nOK", stream: "stdout" },
  ],
});
test("imported checks are evidence only and cannot authorize a merge or restore a command", () => {
  const local = verification();
  const data = JSON.parse(exportRun(local));
  for (const field of ["id", "task", "token", "command"])
    assert.equal(data.report[field], undefined);
  const forged = {
    ...local,
    label: "pnpm run anything --token sensitive-value",
    source: "local",
    extra: true,
  };
  forged.frames[0].text = "token=sens";
  forged.frames[1].text = "itive-value";
  forged.frames[0].extra = "secret";
  forged.outcome.stderr = "password=sensitive-value";
  const external = importRun(JSON.stringify({ format: data.format, report: forged }));
  assert.equal(external.task, null);
  assert.equal(external.source, "import");
  assert.notEqual(external.id, local.id);
  assert.equal(external.command, undefined);
  assert.equal(external.token, undefined);
  assert.doesNotMatch(JSON.stringify(external), /extra|secret|sensitive-value|local-task/);
  assert.equal(matchesReview(local, local.task, local.token), true);
  assert.equal(
    matchesReview({ ...external, token: local.token, task: local.task }, local.task, local.token),
    false,
  );
  assert.equal(matchesReview({ ...local, token: undefined }, local.task, undefined), false);
  const imported = Array.from({ length: 12 }, (_, i) => ({ ...external, id: "external-" + i }));
  const rows = imported.reduce((all, next) => addReport(all, next), [local]);
  assert.equal(rows.length, 9);
  assert.equal(rows[0].id, "external-11");
  assert.equal(rows.at(-1), local);
});
test("command report import checks times, sizes, exit results and stream names", () => {
  const value = verification(),
    { outcome, frames } = value;
  for (const fields of [
    { at: -1 },
    { label: "\u0000" },
    { platform: "" },
    { label: "x".repeat(2001) },
    { outcome: { ...outcome, success: false } },
    { outcome: { ...outcome, stdout: "a".repeat(18001) } },
    { outcome: { ...outcome, code: 1 } },
    { outcome: { ...outcome, timedOut: true } },
    { frames: [{ ...frames[0], elapsedMs: 301 }] },
    { frames: frames.slice().reverse() },
    { frames: [{ ...frames[0], stream: "input" }] },
    { frames: [{ ...frames[0], text: "a".repeat(12001) }] },
    { frames: Array(162).fill(frames[0]) },
  ]) {
    assert.throws(() => importRun(exportRun({ ...value, ...fields })));
  }
  assert.throws(() => importRun(exportDrag(drag())));
  assert.throws(() => importRun("invalid"));
  const original = importRun(exportRun(value));
  assert.deepEqual(original.outcome, outcome);
  assert.deepEqual(original.frames, frames);
});
