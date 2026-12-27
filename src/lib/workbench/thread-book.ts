import { tx } from "../i18n.ts";
import { activities } from "./types.ts";
import { clipText, redact } from "./context.ts";
import { validSettings } from "./agent-diagnostics.ts";
import { validSteps } from "./timeline.ts";
import type { Thread, ThreadIO, Turn } from "./threads.ts";

export type Book = { version: 1; active: string; threads: Thread[] };
export const busy = (t: Thread) =>
  ["waiting", "running", "stopping"].includes(t.turns.at(-1)?.status ?? "");
const strings = (...values: unknown[]) => values.every((v) => typeof v === "string");
const validId = (s: string) =>
  typeof s === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
export function validate(t: Thread) {
  return (
    t &&
    validId(t.id) &&
    strings(t.title, t.directory, t.branch, t.agent, t.draft) &&
    Number.isFinite(t.at) &&
    [t.readOnly, t.done, t.unread].every((v) => typeof v === "boolean") &&
    (t.access === undefined ||
      (t.agent === "codex" && !t.readOnly && ["ask", "auto", "full"].includes(t.access))) &&
    validSettings(t.settings) &&
    (t.resume === undefined || validId(t.resume)) &&
    Array.isArray(t.queue) &&
    t.queue.every((q) => q && strings(q.text)) &&
    Array.isArray(t.turns) &&
    t.turns.every(
      (m) =>
        m &&
        validId(m.id) &&
        (m.archived === undefined ||
          (m.archived === true && ["complete", "failed", "stopped"].includes(m.status))) &&
        (m.denials === undefined ||
          (Array.isArray(m.denials) && m.denials.every((d) => typeof d === "string"))) &&
        (m.model === undefined || typeof m.model === "string") &&
        (m.author === undefined || typeof m.author === "string") &&
        (m.additions === undefined || (Array.isArray(m.additions) && strings(...m.additions))) &&
        strings(m.prompt, m.answer, m.log, m.error ?? "") &&
        Array.isArray(m.references) &&
        strings(...m.references) &&
        (m.steps === undefined || validSteps(m.steps)) &&
        (m.elapsedMs === undefined || (Number.isSafeInteger(m.elapsedMs) && m.elapsedMs >= 0)) &&
        (m.startedAt === undefined || Number.isSafeInteger(m.startedAt)) &&
        Array.isArray(m.events) &&
        m.events.every((v) => activities.includes(v)) &&
        (m.pendingSteer === undefined || typeof m.pendingSteer === "string") &&
        (m.continuation === undefined || typeof m.continuation === "boolean") &&
        ["waiting", "running", "stopping", "complete", "failed", "stopped", "unconfirmed"].includes(
          m.status,
        ) &&
        Array.isArray(m.files) &&
        m.files.every(
          (f) =>
            f &&
            strings(f.path, f.patch) &&
            Number.isSafeInteger(f.added) &&
            Number.isSafeInteger(f.removed),
        ),
    )
  );
}
export function header(turn: Turn): Turn {
  return {
    id: turn.id,
    author: turn.author,
    status: turn.status,
    continuation: turn.continuation,
    prompt: clipText(turn.prompt, 70),
    archived: true,
    log: "",
    answer: "",
    events: [],
    files: [],
    references: [],
  };
}
// A crash checkpoint retains completed operations, never command bodies or streamed replies.
// 中断快照只保留已结束操作的摘要，不保存命令正文或流式回复。
function checkpoint(turn: Turn) {
  const steps = turn.steps
    ?.filter((s) => s.state !== "running" && s.kind !== "message" && s.kind !== "plan")
    .map((s) => ({
      ...s,
      title:
        s.kind === "retry"
          ? ""
          : s.kind === "command"
            ? tx("执行命令")
            : s.kind === "read"
              ? tx("读取文件")
              : clipText(s.title, 120),
      summaryOnly: s.kind !== "retry",
      input: "",
      paths: undefined,
      action: undefined,
      output: s.kind === "retry" ? clipText(s.output, 512) : "",
      truncated:
        s.truncated || !!s.input || !!s.title || s.output.length > (s.kind === "retry" ? 512 : 0),
    }));
  return steps?.length ? steps : undefined;
}
export function encodeThreads(
  s: Book,
  incremental?: { known: Set<string>; pending: Map<string, Turn> },
) {
  const book: Book = {
    version: 1,
    active: s.active,
    threads: s.threads.map((t) => ({
      ...t,
      access: t.access === "full" ? "ask" : t.access,
      draft: redact(t.draft),
      turns: t.turns.map((turn, i) => {
        if (turn.status === "unconfirmed")
          return {
            ...turn,
            checking: undefined,
            steps: checkpoint(turn),
            answer: "",
            log: "",
            files: [],
          };
        if (i === t.turns.length - 1 && busy(t))
          return {
            ...turn,
            answer: "",
            log: "",
            steps: checkpoint(turn),
            writerWait: undefined,
            reconnecting: undefined,
            prompts: undefined,
            runningAccess: undefined,
            switchingAccess: undefined,
            recovering: undefined,
            live: undefined,
          };
        if (!incremental || turn.archived) return turn;
        if (!incremental.known.has(turn.id)) incremental.pending.set(turn.id, turn);
        return header(turn);
      }),
      attachments: [],
      queue: t.queue.map((q) => ({ text: q.text, attachments: [] })),
    })),
  };
  if (incremental) return JSON.stringify({ ...book, version: 2 });
  // Reclaim older tool details first. Never evict prompts, replies or unsent drafts.
  // 优先回收旧的工具详情，始终保留提问、回复和待发草稿。
  let raw = JSON.stringify(book);
  const bytes = new TextEncoder();
  let size = bytes.encode(raw).length;
  if (size <= 12 * 1024 * 1024) return raw;
  for (const t of [...book.threads].reverse()) {
    t.turns = t.turns.map((turn) => {
      if (size <= 11 * 1024 * 1024 || !turn.steps?.length) return turn;
      size -= bytes.encode(JSON.stringify(turn.steps)).length;
      return { ...turn, steps: undefined, historyClipped: true };
    });
  }
  raw = JSON.stringify(book);
  return raw;
}
export function decodeThreads(raw: string): Book {
  const s: Book = JSON.parse(raw);
  if ((s as { version: number })?.version === 2) s.version = 1;
  if (
    s?.version !== 1 ||
    !Array.isArray(s.threads) ||
    !s.threads.every(validate) ||
    new Set(s.threads.map((t) => t.id)).size !== s.threads.length ||
    !s.threads.some((t) => t.id === s.active)
  )
    throw Error(tx("会话记录格式无效，已保留原文件。"));
  for (const t of s.threads) {
    if (t.access === "full") t.access = "ask";
    t.attachments = [];
    for (const turn of t.turns) {
      delete turn.prompts;
      delete turn.live;
      delete turn.recovering;
      delete turn.checking;
      delete turn.reconnecting;
      delete turn.runningAccess;
      delete turn.switchingAccess;
      delete turn.writerWait;
      if (turn.pendingSteer !== undefined) {
        t.draft = [turn.pendingSteer, t.draft].filter(Boolean).join("\n");
        turn.steerUnconfirmed = true;
        delete turn.pendingSteer;
      }
    }
    if (busy(t)) {
      const turn = t.turns.at(-1)!;
      if (turn.status === "waiting") {
        t.draft = [turn.continuation ? "" : turn.prompt, ...t.queue.map((q) => q.text), t.draft]
          .filter(Boolean)
          .join("\n");
        t.queue = [];
        turn.status = "stopped";
      } else if (t.agent === "codex") {
        turn.status = "unconfirmed";
        turn.steps = turn.steps?.filter((s) => s.state !== "running");
      } else {
        turn.status = "failed";
        turn.error = tx("上次请求中断，请检查工作目录后再试。");
      }
      delete turn.startedAt;
      delete t.resume;
    }
    if (t.turns.at(-1)?.status === "unconfirmed") delete t.resume;
    if (t.queue.length) {
      t.draft = [...t.queue.map((q) => q.text), t.draft].filter(Boolean).join("\n");
      t.queue = [];
    }
  }
  return s;
}
export function matchingThreads(threads: Thread[], needle: string, historyHits: Set<string>) {
  return threads
    .filter(
      (t) =>
        (t.turns.length || t.draft.trim() || t.attachments.length) &&
        (!needle ||
          t.turns.some((m) => historyHits.has(m.id)) ||
          [
            t.title,
            t.agent,
            t.branch,
            t.draft,
            ...t.turns.flatMap((m) => [m.prompt, m.answer, ...(m.additions ?? [])]),
          ].some((s) => s.toLowerCase().includes(needle))),
    )
    .sort((a, b) => b.at - a.at);
}

export async function searchProject(
  io: ThreadIO,
  root: string,
  needle: string,
  loaded?: Thread[],
  signal?: AbortSignal,
) {
  if (signal?.aborted) return [];
  const raw = loaded ? null : (await io.read(root)).data;
  if (signal?.aborted) return [];
  const threads = loaded ?? (raw ? decodeThreads(raw).threads : []);
  const keys = [
    ...new Set(threads.flatMap((t) => t.turns.filter((m) => m.archived).map((m) => m.id))),
  ];
  const hits = keys.length && io.search ? await io.search(root, keys, needle, signal) : [];
  if (signal?.aborted) return [];
  return matchingThreads(threads, needle, new Set(hits)).map(({ id, title, draft, branch }) => ({
    id,
    title: title || clipText(draft, 42),
    branch,
  }));
}
