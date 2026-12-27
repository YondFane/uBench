import { memo, useState, useSyncExternalStore, useCallback, useLayoutEffect, useRef } from "react";
import { tx } from "../../lib/i18n";
import { TerminalView } from "../TerminalView";
import { Icon } from "./Icons";

import { PanelHandle } from "./ThreadPanelHandle";
type Tab = { id: string; number: number; fork?: true };
type Fork = { thread: string; run: string };
type Shells = { tabs: Tab[]; selected: string; open: boolean };
const cache = new Map<string, Shells>();
const empty: Shells = { tabs: [], selected: "", open: false };
// Close acknowledgements can arrive after a different dock has reattached to the same shell.
// 关闭回执到达时，重新挂载的终端面板可能已连接到同一个 Shell。
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function read(scope: string): Shells {
  const memoized = cache.get(scope);
  if (memoized) return memoized;
  try {
    const saved = JSON.parse(localStorage.getItem(scope) || "null");
    if (
      Array.isArray(saved?.tabs) &&
      saved.tabs.length <= 12 &&
      saved.tabs.every(
        (tab: Tab) =>
          /^[0-9a-f-]{36}$/.test(tab.id) && Number.isSafeInteger(tab.number) && tab.number > 0,
      ) &&
      new Set(saved.tabs.map((tab: Tab) => tab.id)).size === saved.tabs.length &&
      saved.tabs.some((tab: Tab) => tab.id === saved.selected)
    ) {
      const state: Shells = { tabs: saved.tabs, selected: saved.selected, open: false };
      cache.set(scope, state);
      return state;
    }
  } catch {}
  return empty;
}

const noop = () => {};
const Shell = memo(function Shell({
  tab,
  directory,
  active,
  closed,
  takeFork,
}: {
  tab: Tab;
  directory: string;
  active: boolean;
  closed: (tab: Tab) => void;
  takeFork: (tab: Tab) => Fork | undefined;
}) {
  const [close, setClose] = useState(0);
  const name = tx("终端") + " " + tab.number;
  return (
    <div className="tw-pty" hidden={!active}>
      <TerminalView
        takeCodexFork={tab.fork ? () => takeFork(tab) : undefined}
        session={{
          id: tab.id,
          name,
          shell: "default",
          ...(tab.fork && { agent: "codex", agentTerminal: true as const }),
        }}
        directory={directory}
        active={active}
        visible={active}
        focusRequest={tab.id}
        closeRequest={close}
        onAgentState={noop}
        onFocus={noop}
        onPaneDragStart={noop}
        onDetectedAgent={noop}
        onClosed={() => closed(tab)}
      />
      <button
        className="tw-end"
        aria-label={tx("结束终端进程")}
        title={tx("结束终端进程")}
        onClick={() => setClose((n) => n + 1)}
      >
        <Icon name="close" size={15} />
      </button>
    </div>
  );
});

export function useShellDock(
  workspace: string,
  directory: string,
  conversation: string,
  error: (reason: unknown) => void,
) {
  const scope = "ubench.ai.shell." + JSON.stringify([workspace, directory]);
  const current = useSyncExternalStore(subscribe, () => read(scope));
  // Only the initiating pane may start a fork. Saved tabs can only reattach.
  // 只有发起操作的窗格可以创建副本，保存的标签只能重新连接。
  const pending = useRef<{ tab: Tab; source: Fork } | null>(null);
  useLayoutEffect(
    () => () => {
      pending.current = null;
    },
    [scope, conversation],
  );
  const takeFork = useCallback(
    (tab: Tab) => {
      const request = pending.current;
      if (!request || request.tab !== tab || request.source.thread !== conversation) return;
      pending.current = null;
      return request.source;
    },
    [conversation],
  );
  const update = useCallback(
    (next: Shells) => {
      cache.set(scope, next);
      try {
        if (next.tabs.length)
          localStorage.setItem(scope, JSON.stringify({ tabs: next.tabs, selected: next.selected }));
        else {
          localStorage.removeItem(scope);
          cache.delete(scope);
        }
      } catch (e) {
        error(e);
      }
      for (const notify of listeners) notify();
    },
    [scope, error],
  );
  function add(fork?: Fork) {
    const current = read(scope);
    if (!directory) return;
    if (current.tabs.length >= 12) return error(tx("终端数量已达上限，请先关闭一个终端。"));
    const tab: Tab = { id: crypto.randomUUID(), number: (current.tabs.at(-1)?.number ?? 0) + 1 };
    if (fork) {
      if (fork.thread !== conversation) return;
      tab.fork = true;
      pending.current = { tab, source: fork };
    }
    update({ tabs: [...current.tabs, tab], selected: tab.id, open: true });
  }
  const remove = useCallback(
    (tab: Tab) => {
      if (pending.current?.tab === tab) pending.current = null;
      const state = read(scope);
      const tabs = state.tabs.filter((t) => t.id !== tab.id);
      if (tabs.length === state.tabs.length) return;
      const selected = state.selected === tab.id ? (tabs.at(-1)?.id ?? "") : state.selected;
      update({ tabs, selected, open: !!tabs.length && state.open });
    },
    [scope, update],
  );
  function toggle() {
    if (!directory) return;
    if (!current.tabs.length) add();
    else update({ ...current, open: !current.open });
  }
  const opened = !!directory && current.open;
  return {
    opened,
    toggle,
    fork: add,
    panel: opened && (
      <section className="tw-dock" aria-label={tx("终端")} key={scope}>
        <PanelHandle edge="bottom" />
        <div className="tw-tabs">
          <div>
            {current.tabs.map((t) => (
              <button
                key={t.id}
                aria-pressed={t.id === current.selected}
                onClick={() => update({ ...current, selected: t.id })}
              >
                <Icon name="terminal" size={14} />
                {tx("终端")} {t.number}
              </button>
            ))}
          </div>
          <button title={tx("新建终端")} disabled={current.tabs.length >= 12} onClick={() => add()}>
            <Icon name="plus" size={16} />
          </button>
          <button title={tx("收起终端")} onClick={toggle}>
            <Icon name="down" size={16} />
          </button>
        </div>
        <div className="tw-shells">
          {current.tabs
            .filter((t) => t.id === current.selected)
            .map((t) => (
              <Shell
                key={t.id}
                tab={t}
                directory={directory}
                active
                closed={remove}
                takeFork={takeFork}
              />
            ))}
        </div>
      </section>
    ),
  };
}
