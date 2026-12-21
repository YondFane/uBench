import { test } from "node:test";
import assert from "node:assert/strict";
import {
  capacityReading,
  compareSamples,
  readingFor,
  taskTime,
  usagePercent,
} from "../src/lib/task-usage.ts";

const sample = (time, cpuMs, overrides = {}) => ({
  time,
  values: { s: { generation: "gen", members: [1, 4], cpuMs, memoryBytes: 2080000, ...overrides } },
});
test("CPU uses elapsed time, counts multiple cores, and ignores stale measurements", () => {
  const last = sample(30, 520);
  const next = sample(2030, 3520);
  const rows = compareSamples(next, last);
  const task = { running: true, spec: { id: "s" }, generation: "gen" };
  assert.deepEqual(readingFor(rows, task), { generation: "gen", memory: 2080000, cpu: 150 });
  assert.equal(readingFor(rows, { ...task, generation: "another" }), undefined);
  assert.equal(readingFor(rows, { ...task, running: false }), undefined);
  assert.equal(compareSamples(last).get("s").cpu, null);
  for (const current of [
    sample(31, 521),
    sample(50000, 999),
    sample(2000, 500),
    sample(2030, 1000, { generation: "new" }),
    sample(2030, 1000, { members: [1, 11] }),
  ]) {
    assert.equal(compareSamples(current, last).get("s").cpu, null);
  }
  assert.equal(compareSamples(sample(1520, 760, { memoryBytes: -1 }), last).size, 0);
});
test("uptime remains nonnegative and can display runs longer than one day", () => {
  assert.equal(taskTime(1000, 500), "00:00:00");
  assert.equal(taskTime(2000, 65000), "00:01:03");
  assert.equal(taskTime(0, 91867000), "25:31:07");
});

test("system usage needs monotonic CPU deltas, physical memory and disk use absolute counters", () => {
  assert.equal(usagePercent([16, 50]), 32);
  assert.equal(usagePercent([116, 210], [100, 170]), 40);
  assert.equal(usagePercent([116, 210], null), null);
  assert.equal(usagePercent([149, 210], [100, 170]), null);
  assert.equal(usagePercent([16, 50], [30, 40]), null);
  assert.equal(usagePercent([0, 0]), null);
  assert.equal(usagePercent(null), null);
  assert.equal(usagePercent([10, 20], [10, 10]), 0);
});

test("footer reports memory used and disk available in GB, with unknown distinct from zero", () => {
  const gb = 1024 ** 3;
  assert.deepEqual(capacityReading([21.1 * gb, 32 * gb]), { value: 21.1, total: 32 });
  assert.deepEqual(capacityReading([491.5 * gb, 512 * gb], true), { value: 20.5, total: 512 });
  assert.deepEqual(capacityReading([gb, gb], true), { value: 0, total: 1 });
  for (const pair of [null, [0, 0], [-1, 1], [3, 2], [2, Infinity]]) {
    assert.equal(capacityReading(pair), null);
    assert.equal(capacityReading(pair, true), null);
  }
});
