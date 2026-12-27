import {
  createContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { tx } from "../../lib/i18n";
import { gitFileKey } from "../../lib/git-file-status";
import type { FileTarget } from "../../lib/workbench/thread-links";
import { Icon } from "./Icons";

export type Page = FileTarget & {
  receipt?: number;
  scrollTop?: number;
  scrollLeft?: number;
  source?: boolean;
};
export type Transfer = { directory: string; page: Page };
type Tab = { id: number; stack: Page[] };
type Tabs = { items: Tab[]; active?: number; moving?: number };
type Incoming = {
  id: number;
  previous?: Tab;
  active?: number;
  ack?: Promise<void>;
};
type Destination = "main" | "new" | "drop";
// An outgoing transfer can finish while its conversation is unmounted.
// 发出的文件可能在会话切换后才完成传输，因此会话标签共享同一份状态。
class FileSession {
  private listeners = new Set<() => void>();
  readonly directory: string;
  private tabs: Tabs;
  constructor(directory: string, tabs: Tabs) {
    this.directory = directory;
    this.tabs = tabs;
  }
  get = () => this.tabs;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  update = (change: (tabs: Tabs) => Tabs) => {
    this.tabs = change(this.tabs);
    for (const listener of this.listeners) listener();
  };
}
export type FileMemory = Map<string, FileSession>;
export const FileBar = createContext<{
  memory: FileMemory;
  slot: HTMLElement | null;
  browse: () => void;
} | null>(null);
let nextId = 0;
const current = (tab: Tab) => tab.stack[tab.stack.length - 1];

function remove(tabs: Tabs, id: number): Tabs {
  const index = tabs.items.findIndex((t) => t.id === id);
  const items = tabs.items.filter((t) => t.id !== id);
  return {
    ...tabs,
    items,
    active: tabs.active === id ? (items[index] ?? items[index - 1])?.id : tabs.active,
  };
}

export function useFileTabs(
  directory: string,
  receive: boolean,
  error: (err: unknown) => void,
  initial?: Page,
  memory?: FileMemory,
  scope?: string,
) {
  const [session] = useState(() => {
    const saved = scope && memory?.get(scope);
    if (saved && saved.directory === directory) return saved;
    return new FileSession(
      directory,
      initial ? { items: [{ id: 0, stack: [initial] }], active: 0 } : { items: [] },
    );
  });
  const tabs = useSyncExternalStore(session.subscribe, session.get);
  const setTabs = session.update;
  const tab = tabs.items.find((t) => t.id === tabs.active);
  const target = tab && current(tab);
  const body = useRef<HTMLDivElement>(null);
  const moving = tabs.moving;
  const focusTab = useRef(false);
  const [picking, setPicking] = useState<"files" | "panel">();
  function snapshot() {
    const el = body.current;
    if (!el || el.getAttribute("aria-busy") === "true") return;
    return {
      scrollTop: el.scrollTop,
      scrollLeft: el.scrollLeft,
      source: el.dataset.source === "true",
    };
  }
  function withPosition(s: Tabs, position: ReturnType<typeof snapshot>) {
    if (!position) return s;
    return {
      ...s,
      items: s.items.map((t) =>
        t.id === s.active
          ? { ...t, stack: [...t.stack.slice(0, -1), { ...current(t), ...position }] }
          : t,
      ),
    };
  }
  const savePosition = useCallback(() => {
    const position = snapshot();
    if (position) setTabs((s) => withPosition(s, position));
  }, [setTabs]);
  useLayoutEffect(() => {
    if (!memory || !scope) return;
    memory.set(scope, session);
    return savePosition;
  }, [memory, scope, session, savePosition]);
  const pending = useRef<Incoming | undefined>(
    initial?.receipt != null ? { id: initial.receipt } : undefined,
  );
  const open = useCallback(
    (next: Page, follow = false) => {
      const position = snapshot();
      setPicking(undefined);
      const id = ++nextId;
      setTabs((previous) => {
        const s = withPosition(previous, position);
        const key = gitFileKey(directory, next.path);
        const existing = s.items.find((t) => gitFileKey(directory, current(t).path) === key);
        const active = s.items.find((t) => t.id === s.active);
        if (pending.current && next.receipt === pending.current.id) {
          pending.current.active = s.active;
          pending.current.previous = existing;
        }
        if (existing) {
          const jump = next.receipt != null || next.anchor || next.line || next.scrollTop != null;
          const items = jump
            ? s.items.map((t) =>
                t === existing ? { ...t, stack: [...t.stack.slice(0, -1), next] } : t,
              )
            : s.items;
          return { ...s, items, active: existing.id };
        }
        if (follow && active)
          return {
            ...s,
            items: s.items.map((t) =>
              t === active ? { ...t, stack: [...t.stack.slice(-15), next] } : t,
            ),
          };
        return { ...s, items: [...s.items, { id, stack: [next] }], active: id };
      });
    },
    [directory, setTabs],
  );
  const errors = useRef(error);
  errors.current = error;
  const finish = useCallback(
    (id: number, loaded: boolean) => {
      const incoming = pending.current;
      if (!incoming || incoming.id !== id || incoming.ack) return;
      const position = snapshot();
      const undo = () => {
        // Roll back only this receipt, preserving unrelated tabs and any subsequent navigation.
        // 只回退本次传输，保留无关标签和用户后续的浏览操作。
        setTabs((s) => {
          const sent = s.items.find((t) => current(t).receipt === id);
          if (!sent) return s;
          if (loaded && position) {
            const now = s.active === sent.id ? snapshot() : current(sent);
            if (
              now &&
              (now.scrollTop !== position.scrollTop ||
                now.scrollLeft !== position.scrollLeft ||
                now.source !== position.source)
            )
              return s;
          }
          const previous = incoming.previous;
          const next = previous
            ? { ...s, items: s.items.map((t) => (t === sent ? previous : t)) }
            : remove(s, sent.id);
          return s.active === sent.id &&
            (incoming.active == null || next.items.some((t) => t.id === incoming.active))
            ? { ...next, active: incoming.active }
            : next;
        });
      };
      if (!loaded) {
        pending.current = undefined;
        undo();
      }
      incoming.ack = invoke<boolean>("file_window_finish", { id, loaded })
        .then(
          (accepted) => {
            if (loaded && !accepted) undo();
          },
          (e) => {
            if (loaded) undo();
            errors.current(e);
          },
        )
        .finally(() => {
          if (pending.current === incoming) pending.current = undefined;
        });
    },
    [setTabs],
  );
  const cancel = useCallback(() => {
    if (pending.current) finish(pending.current.id, false);
  }, [finish]);
  useLayoutEffect(() => {
    if (!receive || pending.current?.id !== target?.receipt) cancel();
  }, [target, receive, cancel]);
  useLayoutEffect(() => {
    if (!receive || !isTauri()) return;
    let alive = true;
    let sequence = 0;
    const listener = listen<number>("file-tab-incoming", async ({ payload: id }) => {
      if (!alive) return;
      const order = ++sequence;
      try {
        const data = await invoke<Transfer | null>("file_window_take", { id, directory });
        if (!data) return;
        if (pending.current?.ack) await pending.current.ack;
        if (!alive || order !== sequence || data.directory !== directory) {
          await invoke("file_window_finish", { id, loaded: false });
          return;
        }
        cancel();
        pending.current = { id };
        open({ ...data.page, receipt: id });
      } catch (e) {
        errors.current(e);
      }
    });
    listener.catch((e) => errors.current(e));
    return () => {
      alive = false;
      cancel();
      void listener.then((stop) => stop()).catch((e) => errors.current(e));
    };
  }, [receive, directory, open, cancel]);
  const close = useCallback(
    (id?: number) => {
      setTabs((s) => {
        const closing = id ?? s.active;
        return closing == null || s.moving === closing ? s : remove(s, closing);
      });
    },
    [setTabs],
  );
  const hide = useCallback(() => {
    savePosition();
    setTabs((s) => ({ ...s, active: undefined }));
  }, [savePosition, setTabs]);
  function back() {
    if (!tab || moving === tab.id || tab.stack.length < 2) return;
    const previous = tab.stack.at(-2)!;
    const key = gitFileKey(directory, previous.path);
    const other = tabs.items.find(
      (t) => t !== tab && gitFileKey(directory, current(t).path) === key,
    );
    if (other) {
      setTabs((s) => ({ ...remove(s, tab.id), active: other.id }));
    } else
      setTabs((s) => ({
        ...s,
        items: s.items.map((t) => (t.id === tab.id ? { ...t, stack: t.stack.slice(0, -1) } : t)),
      }));
  }
  function select(id: number) {
    if (id === tabs.active) return;
    savePosition();
    setTabs((s) => ({ ...s, active: id }));
  }
  function reorder(from: number, to: number) {
    setTabs((s) => {
      const items = [...s.items];
      const index = items.findIndex((t) => t.id === from);
      const dest = items.findIndex((t) => t.id === to);
      if (index < 0 || dest < 0 || index === dest) return s;
      items.splice(dest, 0, ...items.splice(index, 1));
      return { ...s, items };
    });
  }
  async function move(id: number, destination: Destination) {
    const item = tabs.items.find((t) => t.id === id);
    if (
      !item ||
      session.get().moving != null ||
      (pending.current != null && pending.current.id === current(item).receipt)
    )
      return;
    const page = { ...current(item), ...(tab === item ? snapshot() : undefined) };
    delete page.receipt;
    setTabs((s) => ({ ...s, moving: id }));
    try {
      await invoke("file_window_move", { transfer: { directory, page }, destination });
      setTabs((s) => {
        const sent = s.items.find((t) => t.id === id);
        return sent && current(sent).path === page.path ? remove(s, id) : s;
      });
    } catch (e) {
      error(e);
    } finally {
      setTabs((s) => ({ ...s, moving: undefined }));
    }
  }
  return {
    tabs,
    tab,
    target,
    body,
    focusTab,
    picking,
    setPicking,
    open,
    close,
    hide,
    select,
    reorder,
    move,
    finish,
    moving,
    back: tab && tab.stack.length > 1 ? back : undefined,
  };
}

export function FileTabs({
  reader,
  browse,
}: {
  reader: ReturnType<typeof useFileTabs>;
  browse?: () => void;
}) {
  const { tabs, select, close, move, moving, reorder } = reader;
  const list = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | undefined>(undefined);
  const dragged = useRef(false);
  const [over, setOver] = useState<number>();
  useLayoutEffect(() => {
    const selected = list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    selected?.parentElement?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (reader.focusTab.current) selected?.focus({ preventScroll: true });
  }, [tabs.active, tabs.items.length, reader.focusTab]);
  function hit(x: number, y: number) {
    const node = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-file-tab]");
    return node && list.current?.contains(node) ? Number(node.dataset.fileTab) : undefined;
  }
  return (
    <div className="tw-file-strip">
      <div
        role="tablist"
        ref={list}
        className="tw-open-tabs"
        aria-label={tx("已打开的文件")}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {tabs.items.map(({ id, stack }, i) => {
          const path = stack.at(-1)!.path;
          const selected = tabs.active === id;
          return (
            <div
              key={id}
              className="tw-chat-tab tw-file-tab"
              data-current={selected || undefined}
              data-file-tab={id}
              data-drop={over === id || undefined}
              aria-busy={moving === id}
            >
              <button
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                title={path}
                onClick={(e) => {
                  if (!dragged.current || !e.detail) select(id);
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  start.current = { x: e.clientX, y: e.clientY };
                  dragged.current = false;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!start.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  if (
                    !dragged.current &&
                    Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) < 6
                  )
                    return;
                  dragged.current = true;
                  const el = list.current!;
                  const box = el.getBoundingClientRect();
                  if (e.clientX < box.left + 12) el.scrollLeft -= 16;
                  if (e.clientX > box.right - 12) el.scrollLeft += 16;
                  setOver(hit(e.clientX, e.clientY));
                }}
                onPointerUp={(e) => {
                  if (!start.current || !dragged.current) return;
                  start.current = undefined;
                  setOver(undefined);
                  const { clientX: x, clientY: y } = e;
                  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) void move(id, "drop");
                  else {
                    const to = hit(x, y);
                    if (to !== undefined) reorder(id, to);
                  }
                }}
                onLostPointerCapture={() => {
                  start.current = undefined;
                  setOver(undefined);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && start.current) {
                    e.preventDefault();
                    start.current = undefined;
                    setOver(undefined);
                    return;
                  }
                  if (e.key === "Delete") {
                    e.preventDefault();
                    if (selected && moving !== id && tabs.items.length > 1)
                      reader.focusTab.current = true;
                    close(id);
                    return;
                  }
                  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
                  e.preventDefault();
                  const count = tabs.items.length;
                  const dest =
                    e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? count - 1
                        : (i + (e.key === "ArrowLeft" ? -1 : 1) + count) % count;
                  const next = tabs.items[dest].id;
                  if (next !== tabs.active) {
                    reader.focusTab.current = true;
                    select(next);
                  } else {
                    list.current
                      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                      [dest]?.focus();
                  }
                }}
              >
                <Icon name="file" />
                <strong>{path.split("/").at(-1)}</strong>
              </button>
              <button
                className="tw-close-tab"
                disabled={moving === id}
                aria-label={tx("关闭文件预览") + " " + path}
                onClick={() => close(id)}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          );
        })}
      </div>
      {browse && (
        <button
          className="tw-add-tab"
          title={tx("打开其他文件")}
          aria-label={tx("打开其他文件")}
          onClick={browse}
        >
          <Icon name="plus" />
        </button>
      )}
    </div>
  );
}
