import type { JavaTask } from "./java-build.ts";

export interface Usage {
  generation: string;
  members: number[];
  cpuMs: number;
  memoryBytes: number;
}
export interface Samples {
  values: Record<string, Usage>;
  time: number;
}
export type Reading = { generation: string; cpu: number | null; memory: number };

export function compareSamples(current: Samples, previous?: Samples) {
  const result = new Map<string, Reading>();
  const elapsed = current.time - (previous?.time ?? current.time);
  for (const [id, row] of Object.entries(current.values)) {
    if (!row.members.length || !Number.isSafeInteger(row.memoryBytes) || row.memoryBytes < 0)
      continue;
    const prior = previous?.values[id];
    // Never subtract across restarts, changes to the process tree, or a suspended window.
    // 进程重启、进程树变化或窗口暂停后不能直接比较累计值。
    const comparable =
      prior &&
      prior.generation === row.generation &&
      elapsed >= 300 &&
      elapsed < 10000 &&
      prior.members.length === row.members.length &&
      row.members.every((pid, index) => prior.members[index] === pid) &&
      row.cpuMs >= prior.cpuMs;
    result.set(id, {
      generation: row.generation,
      memory: row.memoryBytes,
      cpu: comparable ? (100 * (row.cpuMs - prior!.cpuMs)) / elapsed : null,
    });
  }
  return result;
}

export function readingFor(samples: Map<string, Reading>, task?: JavaTask) {
  if (!task?.running) return;
  const sample = samples.get(task.spec.id);
  if (sample?.generation === task.generation) return sample;
}
export function taskTime(start: number, end: number) {
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  const unit = (value: number) => String(value).padStart(2, "0");
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(unit)
    .join(":");
}

type Pair = [number, number] | null;
export interface Resources {
  cpu: Pair;
  memory: Pair;
  disk: Pair;
}
export function usagePercent(current: Pair, previous?: Pair) {
  if (!current || previous === null) return null;
  const used = current[0] - (previous?.[0] ?? 0);
  const total = current[1] - (previous?.[1] ?? 0);
  return Number.isFinite(used) && Number.isFinite(total) && total > 0 && used >= 0 && used <= total
    ? Math.round((100 * used) / total)
    : null;
}

export function capacityReading(pair: Pair, available = false) {
  if (!pair || usagePercent(pair) === null) return null;
  const [used, total] = pair;
  const gb = (bytes: number) => Number((bytes / 1024 ** 3).toFixed(1));
  return { value: gb(available ? total - used : used), total: gb(total) };
}
