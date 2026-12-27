import { displayLocalPath } from "./file-target.ts";
import { tx } from "./i18n.ts";
import { isProjectLaunch, runLabel, taskLanguage } from "./run-tabs.ts";
import type { JavaTask } from "./java-build.ts";
import {
  projectRunRootKey,
  runTaskDirectory,
  relativeRunDirectory,
} from "./useProjectRunSummary.ts";
import { matchesService, serviceRoots, type ServiceBook, type Service } from "./service-groups.ts";
import type { Workspace } from "./workspace.ts";

export const levels = ["ERROR", "WARN", "INFO", "DEBUG", "TRACE"] as const;
export type Level = (typeof levels)[number] | "";
export type Source = {
  id: string;
  generation: string;
  key: string;
  root: string;
  title: string;
  created: number;
  group?: string;
  port?: number;
  running: boolean;
};
export type LogBatch = {
  id: string;
  generation: string;
  sequence: number;
  gap: boolean;
  exited: boolean;
  error: string | null;
  chunks: [number, string][];
};
type Meta = { level: Level; thread: string; trace: string };
export type LogLine = Meta & {
  id: number;
  source: Source;
  time: number;
  text: string;
  gap?: boolean;
};
export type Filters = {
  service: string;
  group: string;
  level: Level;
  thread: string;
  trace: string;
  search: string;
  from: string;
  until: string;
};
export const blankFilter: Filters = {
  service: "",
  group: "",
  level: "",
  thread: "",
  trace: "",
  search: "",
  from: "",
  until: "",
};
export const keyOf = (v: { id: string; generation: string }) => v.id + "/" + v.generation;
export function otherWorkspaceRuns(workspace: Workspace | null, read: (id: string) => ServiceBook) {
  const scopes = new Set(workspace?.projects.map((p) => p.workspaceId ?? "local"));
  for (const group of workspace?.groups ?? []) scopes.add(group.id);
  scopes.delete(workspace?.selectedWorkspace ?? "local");
  const foreign = new Set<string>();
  for (const scope of scopes) {
    const book = read(scope);
    for (const run of [...Object.values(book.bindings), ...(book.previousRuns ?? [])])
      foreign.add(keyOf(run));
  }
  return foreign;
}
export function logSources(
  tasks: JavaTask[],
  workspace: Workspace | null,
  book: ServiceBook,
  foreign?: ReadonlySet<string>,
) {
  const roots = serviceRoots(workspace);
  const sources: Source[] = [];
  const services = new Map<string, { service: Service; group: string }>();
  for (const group of book.groups) {
    for (const service of group.services) services.set(service.id, { service, group: group.id });
  }
  const owners = new Map<string, string>();
  for (const run of book.previousRuns ?? []) owners.set(keyOf(run), run.service);
  for (const [service, run] of Object.entries(book.bindings)) owners.set(keyOf(run), service);
  for (const t of tasks) {
    if (!isProjectLaunch(t)) continue;
    const ref = { id: t.spec.id, generation: t.generation };
    const key = keyOf(ref);
    if (foreign?.has(key)) continue;
    const alias = services.get(owners.get(key) ?? "");
    if (alias && !matchesService(alias.service, t)) continue;
    const base = alias?.service.directory ?? runTaskDirectory(workspace, t);
    const project = roots.find((r) => projectRunRootKey(r.directory) === projectRunRootKey(base));
    if (!project) continue;
    const relative = relativeRunDirectory(base, t.task.root);
    const label =
      alias?.service.name ??
      [
        project.label,
        relative === "." ? "" : relative,
        taskLanguage(t) === "frontend" ? t.task.name : runLabel(taskLanguage(t)),
      ]
        .filter(Boolean)
        .join(" / ");
    sources.push({
      ...ref,
      key,
      root: t.task.root,
      title: label,
      group: alias?.group,
      ...(alias &&
      book.bindings[alias.service.id] &&
      keyOf(book.bindings[alias.service.id]) === key &&
      alias.service.port
        ? { port: alias.service.port }
        : {}),
      created: t.task.created,
      running: t.running,
    });
  }
  return sources.sort((a, b) => Number(b.running) - Number(a.running) || b.created - a.created);
}

function meta(line: string, previous?: Meta): Meta {
  const part = line.slice(0, 3000);
  if (
    previous &&
    /^\s*(?:at\s+\S+|Caused by:|Suppressed:|\.\.\. \d+ more\b|File "[^"]+", line \d+)/.test(part)
  )
    return previous;
  const match = /(?:^|[\s\[:=|"])(ERROR|FATAL|WARN(?:ING)?|INFO|DEBUG|TRACE)(?=$|[\s\]:|",])/i.exec(
    part,
  );
  const level = match?.[1].toUpperCase();
  const thread =
    /(?:["']?thread(?:_?name)?["']?\s*[:=]\s*["']?)([^\s"',}\]]+)/i.exec(part)?.[1] ??
    /\[\s*((?:main|[^\]\[\s]{0,80}(?:pool|nio|worker|exec|thread|task|reactor)[^\]\[]{0,80}))\s*\]/i
      .exec(part)?.[1]
      ?.trim() ??
    "";
  const trace =
    /(?:\b(?:x-b3-)?trace[_-]?id|\btid)["']?\s*[=:]\s*["']?([\w.:-]+)/i.exec(part)?.[1] ?? "";
  if (
    !level &&
    !thread &&
    !trace &&
    previous &&
    /^(?:\s+|Caused by:|Suppressed:|\.\.\. \d+ more)/.test(line)
  )
    return previous;
  return {
    level: level === "WARNING" ? "WARN" : level === "FATAL" ? "ERROR" : ((level ?? "") as Level),
    thread,
    trace,
  };
}
function lineTime(text: string, captured: number) {
  const match = /^\[?(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:[.,]\d{1,9})?(?:Z|[+-]\d\d:?\d\d)?)/.exec(
    text,
  );
  if (!match) return captured;
  const timestamp = Date.parse(match[1].replace(" ", "T").replace(",", "."));
  return Number.isFinite(timestamp) ? timestamp : captured;
}

const maxText = 12288;
const maxLines = 5000;
const maxInactiveStreams = 128;
const maxChars = 2 * 1024 * 1024;
const escapes =
  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()][0-2A-Z]|[@-_])|[\x00-\x08\x0b-\x1f\x7f]/g;
type Stream = {
  decoder: TextDecoder;
  after?: number;
  ended: boolean;
  carry: string;
  time: number;
  clipped: boolean;
  previous?: Meta;
  previousTime?: number;
  preview?: LogLine;
};
function newStream(): Stream {
  return { decoder: new TextDecoder(), ended: false, carry: "", time: 0, clipped: false };
}
function decode(value: string) {
  const bytes = atob(value);
  const array = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) array[i] = bytes.charCodeAt(i);
  return array;
}
const chronological = (a: LogLine, b: LogLine) => a.time - b.time || a.id - b.id;

function firstKept(lines: LogLine[]) {
  let first = lines.length,
    chars = 0;
  while (first > 0 && lines.length - first < maxLines) {
    chars += lines[first - 1].text.length;
    if (chars > maxChars) break;
    first--;
  }
  return first;
}

export class LogBuffer {
  private revision = 0;
  private streams = new Map<string, Stream>();
  private checkpoints = new Map<string, Pick<Stream, "ended" | "after">>();
  private lines: LogLine[] = [];
  private nextId = 1;
  private sourceOffset = 0;
  dropped = 0;
  cursors(sources: Source[]) {
    const keys = new Set(sources.map((s) => s.key));
    // Keep partial UTF-8 and line state across short absences. Older retained rows still need a cursor.
    // 来源短暂消失时保留未解码完的 UTF-8 和半行内容。较早的留存日志也需要游标。
    for (const key of keys) {
      const checkpoint = this.checkpoints.get(key);
      if (checkpoint) {
        this.streams.set(key, { ...newStream(), ...checkpoint });
        this.checkpoints.delete(key);
      }
    }
    if (this.streams.size > maxInactiveStreams) {
      const inactive = Array.from(this.streams.keys()).filter((key) => !keys.has(key));
      if (inactive.length > maxInactiveStreams) {
        const retained = new Set(this.lines.map((line) => line.source.key));
        for (const key of this.checkpoints.keys())
          if (!retained.has(key)) this.checkpoints.delete(key);
        for (const key of inactive.slice(0, -maxInactiveStreams)) {
          const { after, ended } = this.streams.get(key)!;
          if (retained.has(key)) this.checkpoints.set(key, { after, ended });
          this.streams.delete(key);
        }
      }
    }
    const pending = sources.filter((s) => !this.streams.get(s.key)?.ended);
    if (!pending.length) return [];
    const start = this.sourceOffset % pending.length;
    const batch = [...pending.slice(start), ...pending.slice(0, start)].slice(0, 16);
    this.sourceOffset = (start + batch.length) % pending.length;
    return batch.map((s) => ({
      id: s.id,
      generation: s.generation,
      after: this.streams.get(s.key)?.after ?? null,
    }));
  }
  clear() {
    this.revision++;
    this.lines = [];
    this.dropped = 0;
    for (const [key, state] of this.streams)
      this.streams.set(key, { ...newStream(), after: state.after, ended: state.ended });
  }
  snapshot() {
    const partial = Array.from(this.streams.values()).flatMap((s) =>
      s.preview ? [s.preview] : [],
    );
    const all = this.lines.concat(partial).sort(chronological);
    return partial.length ? all.slice(firstKept(all)) : all;
  }
  // Yield between chunks of a burst without publishing thousands of intermediate renders.
  // 日志突发时分段让出界面线程，避免触发成千上万次中间渲染。
  async receive(sources: Source[], batches: LogBatch[]) {
    const revision = this.revision;
    let start = performance.now();
    const work = this.consume(sources, batches);
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
      if (performance.now() - start < 5) continue;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (this.revision !== revision) return false;
      start = performance.now();
    }
  }
  private *consume(sources: Source[], batches: LogBatch[]) {
    let changed = false;
    let processed = 0;
    const incoming: LogLine[] = [];
    for (const batch of batches) {
      const key = keyOf(batch);
      const source = sources.find((s) => s.key === key);
      if (!source) continue;
      let stream = this.streams.get(key) ?? newStream();
      const closing = batch.exited && !stream.ended && batch.sequence === stream.after;
      if (stream.after !== undefined && batch.sequence <= stream.after && !batch.gap && !closing)
        continue;
      if (batch.gap) {
        stream = newStream();
        incoming.push({
          source,
          time: batch.chunks[0]?.[0] ?? Date.now(),
          id: this.nextId++,
          gap: true,
          text: tx("输出过快或回放已过期，部分日志已跳过。"),
          level: "WARN",
          thread: "",
          trace: "",
        });
      }
      if (stream.preview) changed = true;
      stream.preview = undefined;
      stream.ended = batch.exited;
      stream.after = batch.sequence;
      this.streams.delete(key);
      this.streams.set(key, stream);
      const emit = (preview = false) => {
        const raw = stream.carry.replace(/\r$/, "").split("\r").at(-1) ?? "";
        const text = raw.replace(escapes, "") + (stream.clipped ? " …" : "");
        if (text) {
          const fields = meta(text, stream.previous);
          const entry: LogLine = {
            ...fields,
            source,
            id: this.nextId++,
            text,
            time:
              fields === stream.previous
                ? (stream.previousTime ?? stream.time)
                : lineTime(text, stream.time),
          };
          if (preview) {
            stream.preview = entry;
            changed = true;
          } else {
            incoming.push(entry);
            stream.previous = fields;
            stream.previousTime = entry.time;
            if (incoming.length >= maxLines * 2) {
              incoming.sort(chronological).splice(0, maxLines);
              this.dropped += maxLines;
            }
          }
        }
        if (!preview) {
          stream.carry = "";
          stream.time = 0;
          stream.clipped = false;
        }
      };
      function* append(text: string, time: number) {
        let start = 0;
        while (start < text.length) {
          if (!stream.time) stream.time = time;
          const newline = text.indexOf("\n", start);
          const end = newline === -1 ? text.length : newline;
          const remaining = maxText - stream.carry.length;
          stream.carry += text.slice(start, Math.min(end, start + remaining));
          if (end - start > remaining) stream.clipped = true;
          if (newline === -1) break;
          emit();
          start = end + 1;
          if (++processed % 1024 === 0) yield;
        }
      }
      for (const [time, data] of closing && !batch.gap ? [] : batch.chunks) {
        yield* append(stream.decoder.decode(decode(data), { stream: true }), time);
      }
      if (batch.exited) yield* append(stream.decoder.decode(), Date.now());
      if (stream.carry) emit(!batch.exited);
      yield;
    }
    if (!incoming.length) return changed;
    const all = this.lines.concat(incoming).sort(chronological);
    const first = firstKept(all);
    this.dropped += first;
    this.lines = all.slice(first);
    return true;
  }
}

export function filterLines(lines: LogLine[], filters: Filters) {
  const { group, service, level } = filters;
  const from = filters.from ? Date.parse(filters.from) : -Infinity;
  const until = filters.until ? Date.parse(filters.until) + 60000 : Infinity;
  const [thread, trace, search] = [filters.thread, filters.trace, filters.search].map((value) =>
    value.trim().toLowerCase(),
  );
  return lines.filter(
    (line) =>
      line.time >= from &&
      line.time < until &&
      (!group || line.source.group === group) &&
      (!service || line.source.key === service) &&
      (!level || line.level === level) &&
      (!thread || line.thread.toLowerCase().includes(thread)) &&
      (!trace || line.trace.toLowerCase().includes(trace)) &&
      (!search || line.text.toLowerCase().includes(search)),
  );
}
export function exportLines(lines: LogLine[]) {
  return (
    lines
      .map(
        (l) =>
          new Date(l.time).toISOString() +
          " [" +
          l.source.title.replace(/[\r\n]/g, " ") +
          "] " +
          l.text,
      )
      .join("\n") + "\n"
  );
}
export function logUrl(text: string): string | undefined {
  const raw = /\bhttps?:\/\/[^\s<>"'`]+/i.exec(text)?.[0].replace(/[.,;!?)，。；）]+$/, "");
  if (!raw) return;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return;
    return parsed.href;
  } catch {
    return;
  }
}
export function sourceLocation(text: string, root: string) {
  const value = text.slice(0, 3000);
  const java = /\bat\s+(?:[\w.-]+\/)?((?:[\w$]+\.)*)[\w$]+\.[\w$<>]+\(([\w$]+\.java):(\d+)\)/.exec(
    value,
  );
  if (java && +java[3]) return { relative: java[1].replaceAll(".", "/") + java[2], line: +java[3] };
  const match =
    /\bFile\s+"([^"\r\n]+)",\s*line\s+(\d+)/.exec(value) ??
    /(?:^|[\s(])((?:file:\/\/\/|[a-zA-Z]:[/\\]|\/|\.\.?[/\\])?[^()\s:]+?\.(?:[cm]?[jt]sx?|vue|svelte|py|java|go|rs)):(\d+)(?::\d+)?(?=$|[),\s])/.exec(
      value,
    );
  if (!match || !Number.isSafeInteger(+match[2]) || Number(match[2]) < 1) return;
  let path = match[1];
  if (path.startsWith("file:///")) {
    try {
      path = decodeURIComponent(new URL(path).pathname).replace(/^\/(?=[a-zA-Z]:\/)/, "");
    } catch {
      return;
    }
  }
  path = displayLocalPath(path);
  if (/^[A-Za-z]:[\\/]|^[/\\]/.test(path)) {
    const relative = relativeRunDirectory(root, path);
    if (!relative) return;
    path = relative;
  }
  path = path.replaceAll("\\", "/").replace(/^\.\//, "");
  if (path.split("/").some((v) => !v || v === "." || v === ".." || v.includes(":"))) return;
  return { relative: path, line: +match[2] };
}
