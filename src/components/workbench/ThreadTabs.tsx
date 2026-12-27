import { useLayoutEffect, useRef, useState } from "react";
import { tx } from "../../lib/i18n";
import { busy, type ThreadStore } from "../../lib/workbench/threads";
import {
  closeTab,
  emptyLayout,
  moveTab,
  readLayout,
  reconcileTabs,
  tabName,
  type Direction,
} from "../../lib/workbench/thread-tabs";
import { rowMenuHandlers } from "../../lib/context-menu";
import { SessionIcon } from "../SidebarIcon";
import { Icon } from "./Icons";

export function useThreadTabs(store: ThreadStore, scope: string, create: () => void) {
  const key = "ubench.ai.tabs." + scope;
  const [saved, change] = useState(() => {
    try {
      return readLayout(localStorage.getItem(key));
    } catch {
      return emptyLayout;
    }
  });
  const { threads, active, ready } = store.get();
  const all = new Map(threads.map((t) => [t.id, t]));
  const layout = ready ? reconcileTabs(saved, new Set(all.keys()), active) : emptyLayout;
  const visible = layout.split?.pair ?? (active ? [active] : []);
  useLayoutEffect(() => {
    if (!ready) return;
    store.setPanels(layout.ids, layout.split?.pair ?? [active]);
    if (layout !== saved) change(layout);
    try {
      localStorage.setItem(key, JSON.stringify(layout));
    } catch (err) {
      store.error(err);
    }
  }, [store, key, ready, active, layout, saved]);
  function close(id: string) {
    if (!layout.ids.includes(id)) return;
    const next = closeTab(layout, id);
    change(next);
    if (!next.selected) create();
    else if (next.selected !== active) store.select(next.selected);
  }
  function split(id: string, axis: Direction) {
    const source = all.get(id);
    if (!source) return;
    if (layout.split?.pair.includes(id)) {
      change({ ...layout, split: { axis, pair: layout.split.pair } });
      return;
    }
    store.create({ directory: source.directory, branch: source.branch }, source.agent, true);
    const next = store.get().active;
    change({ ids: [...layout.ids, next], selected: next, split: { axis, pair: [id, next] } });
  }
  return {
    items: layout.ids.map((id) => all.get(id)!),
    visible: visible.map((id) => all.get(id)!),
    axis: layout.split?.axis,
    close,
    split,
    join: () => change({ ...layout, split: undefined }),
    move: (from: string, to: string) => change(moveTab(layout, from, to)),
  };
}

type Tabs = ReturnType<typeof useThreadTabs>;
export function ThreadTabs({
  tabs,
  active,
  select,
  create,
  menu,
}: {
  tabs: Tabs;
  active: string;
  select: (id: string) => void;
  create: () => void;
  menu: (id: string, x: number, y: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const moved = useRef(false);
  const [target, setTarget] = useState("");
  useLayoutEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, tabs.items.length]);
  function activate(index: number) {
    const id = tabs.items[(index + tabs.items.length) % tabs.items.length]?.id;
    if (!id) return;
    select(id);
    list.current?.querySelector<HTMLButtonElement>(`[data-id="${id}"] [role=tab]`)?.focus();
  }
  return (
    <div className="tw-tab-strip" data-tauri-drag-region>
      <div
        className="tw-open-tabs"
        ref={list}
        role="tablist"
        aria-label={tx("已打开的会话")}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {tabs.items.map((t, i) => {
          const selected = t.id === active;
          const title = tabName(t);
          const close = () => tabs.close(t.id);
          return (
            <div
              key={t.id}
              data-id={t.id}
              className="tw-chat-tab"
              data-current={selected || undefined}
              data-visible={tabs.visible.includes(t) || undefined}
              data-drop={target === t.id || undefined}
              onAuxClick={(e) => {
                if (e.button === 1) close();
              }}
              onContextMenu={(e) => {
                if (!(e.target as Element).closest("[role=tab]")) {
                  e.preventDefault();
                  menu(t.id, e.clientX, e.clientY);
                }
              }}
            >
              <button
                role="tab"
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                aria-label={title}
                onClick={(e) => {
                  if (!moved.current || !e.detail) select(t.id);
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  drag.current = e.clientX;
                  moved.current = false;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (drag.current === null || !e.currentTarget.hasPointerCapture(e.pointerId))
                    return;
                  if (Math.abs(drag.current - e.clientX) < 5 && !moved.current) return;
                  moved.current = true;
                  const root = list.current!;
                  const rect = root.getBoundingClientRect();
                  if (e.clientX < rect.left + 12) root.scrollLeft -= 16;
                  else if (e.clientX > rect.right - 12) root.scrollLeft += 16;
                  const over = document
                    .elementFromPoint(e.clientX, e.clientY)
                    ?.closest<HTMLElement>(".tw-chat-tab");
                  setTarget(over?.dataset.id ?? "");
                }}
                onPointerUp={() => {
                  if (moved.current && target) tabs.move(t.id, target);
                  drag.current = null;
                  setTarget("");
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                  setTarget("");
                }}
                {...rowMenuHandlers((_el, x, y) => menu(t.id, x, y))}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") activate(i + 1);
                  else if (e.key === "ArrowLeft") activate(i - 1);
                  else if (e.key === "Home") activate(0);
                  else if (e.key === "End") activate(tabs.items.length - 1);
                  else if (e.key === "Delete") close();
                  else if (e.key === "F10" && e.shiftKey) {
                    const r = e.currentTarget.getBoundingClientRect();
                    menu(t.id, r.left, r.bottom);
                  } else return;
                  e.preventDefault();
                }}
              >
                {busy(t) ? <i className="tw-spin" /> : <SessionIcon agent={t.agent} />}
                <strong>{title}</strong>
                {t.unread && <i className="tw-unread" />}
              </button>
              <button
                className="tw-close-tab"
                title={tx("关闭选项卡")}
                aria-label={tx("关闭选项卡") + " · " + title}
                onClick={close}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          );
        })}
      </div>
      <button className="tw-add-tab" title={tx("新建会话")} onClick={create}>
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}
