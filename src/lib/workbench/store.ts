import { localizeMessage, tx } from "../i18n.ts";
import { emptyBook, readBook } from "./book.ts";
import { checkedPrompt, redact } from "./context.ts";
import { agentWarnings, consultResult } from "./agent-diagnostics.ts";
import { compactFrames } from "./reports.ts";
import type { Advice, Book, Catalog, Frame, Transport } from "./types.ts";
type State = {
  book: Book;
  ready: boolean;
  loading: boolean;
  error: string;
  dirty: boolean;
  saving: boolean;
  notice: string;
};
type RunState = { id: string; stopping?: boolean; frames: Frame[] };
const failure = (reason: unknown) => redact(localizeMessage(reason) || tx("操作失败，请重试。"));
export class ProjectStore {
  readonly directory: string;
  readonly api: Transport;
  private state: State = {
    book: emptyBook(),
    ready: false,
    loading: false,
    error: "",
    dirty: false,
    saving: false,
    notice: "",
  };
  private listeners = new Set<() => void>();
  private liveListeners = new Set<() => void>();
  private revision = "";
  private writer: Promise<boolean> | null = null;
  private live: RunState[] = [];
  private controllers = new Map<string, () => Promise<void>>();
  constructor(directory: string, api: Transport) {
    this.directory = directory;
    this.api = api;
  }
  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getLive = () => this.live;
  subscribeLive = (fn: () => void) => {
    this.liveListeners.add(fn);
    return () => {
      this.liveListeners.delete(fn);
    };
  };
  private signal(values: Partial<State>) {
    this.state = { ...this.state, ...values };
    for (const fn of this.listeners) fn();
  }
  private stream(values: RunState[]) {
    this.live = values;
    for (const fn of this.liveListeners) fn();
  }
  tell = (message: string) => this.signal({ notice: message });
  showError = (reason: unknown) => this.tell(failure(reason));
  async load(reload = false) {
    if (!this.directory || this.state.loading || this.writer || (this.state.ready && !reload))
      return;
    if (this.live.length) {
      this.tell(tx("请等待当前操作结束。"));
      return;
    }
    this.signal({ loading: true, ready: false, error: "" });
    try {
      const { data, revision } = await this.api.read(this.directory);
      const book = readBook(data);
      this.revision = revision;
      this.signal({ book, ready: true, loading: false, dirty: false });
    } catch (err) {
      this.signal({ loading: false, error: failure(err) });
    }
  }
  private async persist() {
    this.signal({ saving: true });
    try {
      while (this.state.dirty) {
        const saved = this.state.book;
        const data = JSON.stringify(saved);
        this.revision = await this.api.save(this.directory, this.revision, data);
        this.signal({ error: "", dirty: saved !== this.state.book });
      }
      return true;
    } catch (err) {
      this.signal({ error: failure(err) });
      return false;
    } finally {
      this.signal({ saving: false });
    }
  }
  flush = async (): Promise<boolean> => {
    if (!this.state.ready) return false;
    if (!this.writer && this.state.dirty)
      this.writer = this.persist().finally(() => {
        this.writer = null;
      });
    const ok = await (this.writer ?? true);
    if (ok && this.state.dirty) return this.flush();
    return ok;
  };
  cancel = async (id: string) => {
    const cancel = this.controllers.get(id);
    if (cancel)
      try {
        await cancel();
      } catch (err) {
        this.showError(err);
      }
  };
  async catalog(id: string, signal: AbortController): Promise<Catalog> {
    if (this.controllers.has(id)) throw Error(tx("请等待当前操作结束。"));
    this.controllers.set(id, async () => {
      signal.abort();
      await this.api.cancel(id);
    });
    try {
      const result = await this.api.codexModels?.(id);
      if (result) return result;
    } catch (err) {
      if (!signal.signal.aborted) this.showError(err);
    } finally {
      this.controllers.delete(id);
    }
    return { models: [], warning: "unavailable" };
  }
  async consult(id: string, title: string, agent: string, prompt: string, page?: Advice["page"]) {
    checkedPrompt(prompt);
    if (this.controllers.has(id)) throw Error(tx("请等待当前操作结束。"));
    const command = { kind: "consult" as const, agent, prompt: redact(prompt) };
    const frames: Frame[] = [];
    const partial = new Set<Frame["stream"]>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frameSize = 0;
    const output = (frame: Frame) => {
      if (!this.controllers.has(id)) return;
      if (frame.text) frames.push(frame);
      frameSize += frame.text.length;
      while (frames.length > 1 && (frames.length > 480 || frameSize > 96000)) {
        const discarded = frames.shift()!;
        frameSize -= discarded.text.length;
        if (discarded.text.endsWith("\n")) partial.delete(discarded.stream);
        else partial.add(discarded.stream);
      }
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined;
          this.stream(
            this.live.map((r) =>
              r.id === id ? { ...r, frames: compactFrames(frames, 16000, partial) } : r,
            ),
          );
        }, 100);
    };
    this.controllers.set(id, async () => {
      const mark = (stopping: boolean) =>
        this.stream(this.live.map((r) => (r.id === id ? { ...r, stopping } : r)));
      mark(true);
      try {
        await this.api.cancel(id);
      } catch (err) {
        mark(false);
        throw err;
      }
    });
    this.stream([{ id, frames: [] }, ...this.live]);
    try {
      const result = await this.api.run({ id, command, timeoutSeconds: 600 }, output);
      const clean = (value: string) => {
        const prompt = command.prompt.replaceAll("\r\n", "\n");
        return redact(
          value
            .replaceAll("\r\n", "\n")
            .replaceAll(prompt, "")
            .replace(/^session id:.*$/gim, "session id: […]"),
        );
      };
      const outcome = { ...result, stdout: clean(result.stdout), stderr: clean(result.stderr) };
      const body = consultResult(outcome);
      const warning = agentWarnings(outcome.stderr);
      if (warning) this.tell(warning);
      if (page && this.state.ready) {
        const note = {
          id,
          title: redact(title),
          at: Date.now(),
          page,
          agent,
          body: body.slice(0, 18000),
        };
        const advice = [note, ...this.state.book.advice].slice(0, 18);
        this.signal({ book: { version: 1, advice }, dirty: true });
        if (!this.state.error) void this.flush();
      }
      return body;
    } finally {
      clearTimeout(timer);
      this.controllers.delete(id);
      this.stream(this.live.filter((r) => r.id !== id));
    }
  }
}
