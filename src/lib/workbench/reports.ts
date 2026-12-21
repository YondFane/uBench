import { tx } from "../i18n.ts";
import type { DragReport, DragStep, Frame, RunReport } from "./types.ts";
import { redact } from "./context.ts";
import { panelInput } from "./panel-check.ts";

export function percentile(samples: number[], p: number) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}
export function dragSummary(report: DragReport) {
  const values = report.steps.flatMap((step) => step.frames);
  const p95 = percentile(values, 0.95);
  const worst = Math.max(0, ...report.steps.map((step) => step.settle));
  const stalls = values.filter((value) => value > 50).length;
  const sampled = report.steps.filter((s) => s.frames.length > 0).length;
  return {
    p95,
    worst,
    stalls,
    samples: values.length,
    sampled,
    passed:
      sampled === report.steps.length &&
      p95 !== null &&
      values.length >= 10 &&
      p95 <= 20 &&
      worst <= 50 &&
      stalls === 0,
  };
}
const numeric = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 86400000;
const coordinate = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) < 1_000_000;
const short = (s: unknown) => typeof s === "string" && s.length < 300;
export function validDrag(d: DragReport) {
  return (
    d &&
    short(d.title) &&
    short(d.id) &&
    short(d.platform) &&
    (d.task === null || short(d.task)) &&
    Number.isSafeInteger(d.at) &&
    d.at >= 0 &&
    d.at < 8640000000000000 &&
    numeric(d.duration) &&
    (d.source === "import" || d.source === "local") &&
    (d.automatic === undefined || typeof d.automatic === "boolean") &&
    Array.isArray(d.steps) &&
    d.steps.length > 0 &&
    d.steps.length <= 60 &&
    d.steps.every(
      (s: DragStep, i: number) =>
        s &&
        short(s.panel) &&
        numeric(s.start) &&
        numeric(s.end) &&
        s.start >= (d.steps[i - 1]?.end ?? 0) &&
        s.end >= s.start &&
        s.end <= d.duration &&
        coordinate(s.from) &&
        coordinate(s.to) &&
        (!("axis" in s) || s.axis === "x" || s.axis === "y") &&
        (s.points === undefined ||
          (Array.isArray(s.points) &&
            s.points.length <= 240 &&
            s.points.every(
              (point, i, points) =>
                Array.isArray(point) &&
                point.length === 2 &&
                numeric(point[0]) &&
                point[0] >= (points[i - 1]?.[0] ?? s.start) &&
                point[0] <= s.end &&
                coordinate(point[1]),
            ))) &&
        numeric(s.settle) &&
        Array.isArray(s.frames) &&
        s.frames.every(numeric),
    ) &&
    d.steps.reduce((count, step) => count + step.frames.length, 0) <= 6000 &&
    d.steps.reduce((sum, s) => sum + (s.points?.length ?? 0), 0) <= 3600
  );
}
export function importDrag(text: string): DragReport {
  if (text.length > 512000) throw Error(tx("报告格式无效或超出限制。"));
  const data = JSON.parse(text);
  if (data?.format !== "ubench-drag-v1" || !validDrag(data.report))
    throw Error(tx("报告格式无效或超出限制。"));
  const { at, platform, title, duration, steps } = data.report as DragReport;
  return {
    id: crypto.randomUUID(),
    source: "import",
    ...(data.report.automatic ? { automatic: true } : {}),
    task: null,
    at,
    platform,
    title,
    duration,
    steps: steps.map(({ panel, start, end, from, to, settle, frames, axis, points }) => ({
      ...(axis ? { axis } : {}),
      ...(points ? { points } : {}),
      panel,
      start,
      end,
      from,
      to,
      settle,
      frames,
    })),
  };
}
export function exportDrag(report: DragReport) {
  return JSON.stringify(
    { format: "ubench-drag-v1", report, summary: dragSummary(report) },
    null,
    2,
  );
}

export function dragCsv(reports: DragReport[]) {
  // Platform and title may come from an imported file. Keep them literal in spreadsheets.
  // 平台和标题可能来自导入的报告，在电子表格中只应作为文本显示。
  const cell = (value: string | number | null) => {
    if (typeof value === "number") return String(value);
    const clean = (value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ");
    const escaped = /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(clean) ? "'" + clean : clean;
    return '"' + escaped.replaceAll('"', '""') + '"';
  };
  const rows: (string | number | null)[][] = [
    [
      tx("平台"),
      tx("名称"),
      "UTC",
      tx("来源"),
      tx("验收方式"),
      tx("对比基线") + " P95 (ms)",
      "P95 (ms)",
      tx("松手后两帧") + " (ms)",
      tx("超过 50 ms"),
      tx("采样帧数"),
      tx("验收结果"),
    ],
  ];
  for (const report of reports) {
    const summary = dragSummary(report);
    const before = baseline(reports, report);
    rows.push([
      report.platform,
      report.title,
      new Date(report.at).toISOString(),
      report.source === "import" ? tx("导入") : tx("本机"),
      report.automatic ? tx("自动拖拽") : tx("手动拖拽"),
      before ? dragSummary(before).p95 : null,
      summary.p95,
      summary.worst,
      summary.stalls,
      summary.samples,
      dragVerdict(report, summary),
    ]);
  }
  return "\ufeff" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
export function baseline(reports: DragReport[], report: DragReport) {
  return reports
    .filter(
      (r) =>
        r.at < report.at && r.platform === report.platform && !!r.automatic === !!report.automatic,
    )
    .sort((a, b) => b.at - a.at)[0];
}
export function dragVerdict(report: DragReport, summary = dragSummary(report)) {
  return summary.samples < 10 || summary.sampled < report.steps.length
    ? tx("样本不足")
    : summary.passed
      ? tx("验收通过")
      : tx("未通过");
}

export function compactFrames(
  frames: Frame[],
  max = 12000,
  partial: ReadonlySet<Frame["stream"]> = new Set(),
) {
  // A secret can cross IPC packets or be interrupted by the other stream.
  // 敏感内容可能跨越多个 IPC 数据包，也可能与另一条流的输出交错。
  const clean = new Map<Frame, string>();
  for (const stream of ["stdout", "stderr"] as const) {
    const chunks = frames.filter((frame) => frame.stream === stream);
    const last = chunks.at(-1);
    if (!last) continue;
    const raw = chunks.map((f) => f.text).join("");
    // Never reveal the suffix of a credential whose key has rolled out of the buffer.
    // 凭据名称滚出缓冲区后，不能泄露剩余的值。
    const boundary = partial.has(stream) ? raw.indexOf("\n") + 1 : 0;
    if (partial.has(stream) && !boundary) continue;
    const sanitized = redact(raw.slice(boundary));
    if (sanitized === raw) {
      for (const chunk of chunks) clean.set(chunk, chunk.text);
    } else {
      // Preserve timestamps when masks are self-contained, otherwise replay the sanitized stream once.
      // 单帧内能完成脱敏时保留时间戳，跨帧时将脱敏后的流一次性回放。
      const masked = chunks.map((f) => redact(f.text));
      if (masked.join("") === sanitized) chunks.forEach((chunk, i) => clean.set(chunk, masked[i]));
      else clean.set(last, sanitized);
    }
  }
  const result: Frame[] = [];
  let remaining = max;
  for (let i = frames.length - 1; i >= 0 && remaining > 0 && result.length < 160; i--) {
    const frame = frames[i];
    const text = clean.get(frame)?.slice(-remaining);
    if (!text) continue;
    result.unshift({ ...frame, text });
    remaining -= text.length;
  }
  return result;
}

export function exportRun(report: RunReport) {
  const { at, label, platform, frames, outcome } = report;
  return JSON.stringify(
    { format: "ubench-run-v1", report: { at, label, platform, frames, outcome } },
    null,
    2,
  );
}

function cleanLabel(label: string, max: number) {
  const text = redact(label)
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, " ")
    .trim()
    .slice(0, max);
  if (!text) throw Error(tx("报告格式无效或超出限制。"));
  return text;
}

export function importRun(text: string): RunReport {
  const invalid = () => Error(tx("报告格式无效或超出限制。"));
  if (text.length > 512000) throw invalid();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (data?.format !== "ubench-run-v1" || !data.report?.outcome) throw invalid();
  const { at, label, platform, frames, outcome: o } = data.report as RunReport;
  if (
    !Number.isSafeInteger(at) ||
    at < 0 ||
    at >= 8640000000000000 ||
    !short(platform) ||
    typeof label !== "string" ||
    label.length > 2000 ||
    !numeric(o.elapsedMs) ||
    (o.code !== null && !(Number.isSafeInteger(o.code) && Math.abs(o.code) < 2 ** 32)) ||
    ![o.truncated, o.timedOut, o.cancelled, o.success].every((flag) => typeof flag === "boolean") ||
    o.success !== (!o.timedOut && !o.cancelled && o.code === 0) ||
    typeof o.stdout !== "string" ||
    o.stdout.length > 18000 ||
    typeof o.stderr !== "string" ||
    o.stderr.length > 12000 ||
    !Array.isArray(frames) ||
    frames.length > 160 ||
    !frames.every(
      (f, i) =>
        f &&
        numeric(f.elapsedMs) &&
        f.elapsedMs >= (frames[i - 1]?.elapsedMs ?? 0) &&
        f.elapsedMs <= o.elapsedMs &&
        (f.stream === "stdout" || f.stream === "stderr") &&
        typeof f.text === "string",
    ) ||
    frames.reduce((n, f) => n + f.text.length, 0) > 12000
  )
    throw invalid();
  // Imported reports are playback evidence only. Keep no runnable command, local identity or review token.
  // 导入报告仅供回放，不接受可执行命令、本机标识或审查令牌。
  const stdout = redact(o.stdout),
    stderr = redact(o.stderr);
  return {
    source: "import",
    id: crypto.randomUUID(),
    task: null,
    at,
    label: cleanLabel(label, 2000),
    platform: cleanLabel(platform, 299),
    frames: compactFrames(
      frames.map(({ text, elapsedMs, stream }) => ({ text, elapsedMs, stream })),
    ),
    outcome: {
      code: o.code,
      success: o.success,
      cancelled: o.cancelled,
      timedOut: o.timedOut,
      elapsedMs: o.elapsedMs,
      truncated: o.truncated || stdout.length > 18000 || stderr.length > 12000,
      stdout: stdout.slice(-18000),
      stderr: stderr.slice(-12000),
    },
  };
}

export function addReport(rows: RunReport[], next: RunReport) {
  let local = 0,
    imported = 0;
  return [next, ...rows].filter((r) => (r.source === "import" ? ++imported <= 8 : ++local <= 24));
}

export function matchesReview(report: RunReport, task: string | null, token?: string) {
  return (
    report.source !== "import" && report.task === task && !!report.token && report.token === token
  );
}

export function dragPosition(step: DragStep, time: number) {
  const points: [number, number][] = [
    [step.start, step.from],
    ...(step.points ?? []),
    [step.end, step.to],
  ];
  let value = step.from;
  for (let i = 1; i < points.length; i++) {
    const [at, to] = points[i];
    if (time >= at) {
      value = to;
      continue;
    }
    const [start, from] = points[i - 1];
    value = from + ((to - from) * Math.max(0, time - start)) / (at - start || 1);
    break;
  }
  const values = points.map((point) => point[1]);
  const min = Math.min(...values),
    max = Math.max(...values);
  return { value: Math.round(value), fraction: max === min ? 0.5 : (value - min) / (max - min) };
}

type Recording = {
  auto: boolean;
  controller: AbortController;
  task: string | null;
  platform: string;
  title: string;
  start: number;
  end?: number;
  steps: DragStep[];
  pending: Set<() => void>;
  finish: (report: DragReport | null) => void;
  timeout: ReturnType<typeof setTimeout>;
};
let active: Recording | null = null;
const ms = (n: number) => Math.round(n * 10) / 10;
const listeners = new Set<() => void>();
export const recording = () => (active ? active.steps.length : -1);
export const listenDrags = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const notify = () => {
  for (const fn of listeners) fn();
};
let pointer:
  | { id: number; axis: "x" | "y"; move: (value: number) => void; finish: (value?: number) => void }
  | undefined;
function down(event: PointerEvent) {
  if (active?.auto && !panelInput(event)) {
    stopRecording();
    return;
  }
  const el =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>('.app-shell [role="separator"]')
      : null;
  if (!el || event.button !== 0 || pointer) return;
  const axis = el.getAttribute("aria-orientation") === "horizontal" ? "y" : "x";
  const watch = observeDrag(
    el.getAttribute("aria-label") || el.className,
    axis === "y" ? event.clientY : event.clientX,
    axis,
  );
  if (watch) pointer = { id: event.pointerId, axis, ...watch };
}
function move(event: PointerEvent) {
  if (pointer && pointer.id === event.pointerId)
    pointer.move(pointer.axis === "y" ? event.clientY : event.clientX);
}
function up(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId) return;
  const current = pointer;
  pointer = undefined;
  current.finish(
    event.type === "pointercancel"
      ? undefined
      : current.axis === "y"
        ? event.clientY
        : event.clientX,
  );
}
export function recordDrags(
  task: string | null,
  platform: string,
  title: string,
  finish: Recording["finish"],
  auto = false,
) {
  if (active) throw Error(tx("已有一个录制正在进行。"));
  const controller = new AbortController();
  active = {
    auto,
    controller,
    task,
    platform,
    title: title.slice(0, 250),
    start: performance.now(),
    steps: [],
    pending: new Set(),
    finish,
    timeout: setTimeout(stopRecording, 120000),
  };
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  if (auto) window.addEventListener("keydown", interrupt, true);
  notify();
  return controller.signal;
}
function interrupt(e: KeyboardEvent) {
  if (e.key === "Escape" && active?.auto) {
    e.preventDefault();
    e.stopImmediatePropagation();
    stopRecording();
  }
}
function finalize(current: Recording) {
  if (current !== active || current.end === undefined || current.pending.size) return;
  clearTimeout(current.timeout);
  active = null;
  notify();
  const { task, platform, title, steps } = current;
  current.finish(
    steps.length
      ? {
          task,
          platform,
          title,
          steps,
          id: crypto.randomUUID(),
          at: Date.now(),
          source: "local",
          ...(current.auto ? { automatic: true } : {}),
          duration: ms(current.end - current.start),
        }
      : null,
  );
}
export function stopRecording() {
  const current = active;
  if (!current || current.end !== undefined) return;
  current.end = performance.now();
  window.removeEventListener("pointerdown", down, true);
  window.removeEventListener("pointermove", move, true);
  window.removeEventListener("pointerup", up, true);
  window.removeEventListener("pointercancel", up, true);
  window.removeEventListener("keydown", interrupt, true);
  current.controller.abort();
  pointer?.finish();
  pointer = undefined;
  clearTimeout(current.timeout);
  // Preserve the last mouse-up even if Stop arrives before its second paint.
  // 即使在松手后第二次绘制前点击停止，也保留最后一次拖拽。
  if (current.pending.size)
    current.timeout = setTimeout(() => {
      for (const settle of current.pending) settle();
    }, 3000);
  finalize(current);
}
function observeDrag(panel: string, position: number, axis: "x" | "y") {
  const session = active;
  if (!session || session.end !== undefined) return;
  const start = performance.now();
  // Automatic input starts in a frame callback. Manual input can arrive midway through a frame.
  // 自动输入从帧回调开始，手动输入可能发生在两帧之间。
  let last: number | null = session.auto ? start : null;
  let done = false;
  const frames: number[] = [];
  const points: [number, number][] = [];
  const sample = (now: number) => {
    if (session !== active || done) return;
    if (last !== null && ms(now - last) > 0) frames.push(ms(now - last));
    last = now;
    window.requestAnimationFrame(sample);
  };
  window.requestAnimationFrame(sample);
  const move = (value: number) => {
    if ((points.at(-1)?.[1] ?? position) === value) return;
    if (points.length >= 240)
      points.splice(0, points.length, ...points.filter((_, i) => i % 2 === 0));
    points.push([ms(performance.now() - session.start), ms(value)]);
  };
  const finish = (to?: number) => {
    if (done || session !== active) return;
    done = true;
    if (to === undefined || (!points.length && position === to)) return;
    const released = performance.now();
    const used = session.steps.reduce((sum, step) => sum + step.frames.length, 0);
    const left = 3600 - session.steps.reduce((sum, step) => sum + (step.points?.length ?? 0), 0);
    const step: DragStep = {
      panel: panel.slice(0, 250),
      axis,
      start: ms(start - session.start),
      end: ms(released - session.start),
      from: ms(position),
      to: ms(to),
      points: points.slice(0, left),
      frames: frames.slice(0, 6000 - used),
      settle: 0,
    };
    session.steps.push(step);
    const settle = () => {
      if (!session.pending.delete(settle)) return;
      step.settle = ms(performance.now() - released);
      notify();
      finalize(session);
    };
    session.pending.add(settle);
    window.requestAnimationFrame(() => window.requestAnimationFrame(settle));
    if ((!session.auto && session.steps.length >= 60) || used + frames.length >= 6000)
      stopRecording();
  };
  return { move, finish };
}
