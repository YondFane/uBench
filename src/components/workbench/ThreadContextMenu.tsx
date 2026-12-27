import { useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../lib/i18n";
import { positionRowMenu } from "../../lib/context-menu";
import { busy, readAgents, type Thread, type ThreadStore } from "../../lib/workbench/threads";
import { chatContext, type Direction } from "../../lib/workbench/thread-tabs";
import { useDesk } from "./Bridge";
import { useActions } from "./Common";
import { Icon, type SymbolName } from "./Icons";

export type ChatPoint = { id: string; x: number; y: number; selection?: string };
type Entry = {
  label: string;
  icon?: SymbolName;
  key?: string;
  danger?: boolean;
  run?: () => void;
  children?: Entry[];
};
export function ThreadContextMenu({
  point,
  thread,
  store,
  close,
  closeTab,
  split,
  join,
  find,
  insert,
  terminal,
  manage,
}: {
  point: ChatPoint;
  thread: Thread;
  store: ThreadStore;
  close: () => void;
  closeTab: () => void;
  split: (axis: Direction) => void;
  join?: () => void;
  find: () => void;
  insert: (text: string) => void;
  terminal?: (source: { thread: string; run: string }) => void;
  manage: () => void;
}) {
  const { host } = useDesk();
  const { copy } = useActions();
  const root = useRef<HTMLDivElement>(null);
  const child = useRef<HTMLDivElement>(null);
  const [sub, show] = useState<string>();
  const mod = host.mac ? "⌘" : "Ctrl+";
  const latest = thread.turns.at(-1);
  const run =
    terminal && thread.agent === "codex" && !busy(thread) && thread.resume === latest?.id
      ? thread.resume
      : undefined;
  const [verified, setVerified] = useState<{
    point: ChatPoint;
    directory: string;
    run: string;
    id: string;
  }>();
  useLayoutEffect(() => {
    setVerified(undefined);
    if (!run) return;
    let cancelled = false;
    const directory = thread.directory;
    void invoke<string | null>("workbench_thread_provider_id", {
      directory,
      thread: thread.id,
      run,
    })
      .then((id) => {
        if (!cancelled && id) setVerified({ point, directory, run, id });
      })
      .catch((err) => {
        if (!cancelled) store.error(err);
      });
    return () => {
      cancelled = true;
    };
  }, [point, thread.id, thread.directory, run, store]);
  const native =
    verified?.point === point && verified.run === run && verified.directory === thread.directory
      ? verified.id
      : undefined;
  const copyContext = async () => {
    if (!(await store.hydrate(thread.id)) || store.active?.id !== thread.id) return;
    const context = chatContext(store.active);
    if (context) await copy(context);
    else store.error(tx("此会话暂无可复制的上下文。"));
  };
  const agents = host.agents.filter(
    (a) => a.id !== thread.agent && (!thread.readOnly || readAgents.has(a.id)),
  );
  const entries: (Entry | null | false | undefined)[] = [
    point.selection
      ? { label: tx("复制"), icon: "copy", run: () => void copy(point.selection!) }
      : false,
    point.selection
      ? { label: tx("加入对话"), icon: "compose", run: () => insert(point.selection!) }
      : false,
    !!latest && { label: tx("在聊天中查找"), icon: "search", key: mod + "F", run: find },
    {
      label: tx("快捷命令"),
      icon: "play",
      children: [
        tx("总结当前进展和下一步。"),
        tx("检查本次变更，列出潜在问题。"),
        tx("运行相关测试并报告结果。"),
      ].map((text) => ({ label: text, run: () => insert(text) })),
    },
    agents.length > 0 &&
      thread.turns.some((t) => t.status === "complete") && {
        label: tx("交接给智能体"),
        icon: "handoff",
        children: agents.map((a) => ({
          label: a.name,
          icon: "agents",
          run: () => store.handoff(thread.id, a.id),
        })),
      },
    !!latest && { label: tx("复制上下文"), icon: "copy", run: () => void copyContext() },
    !!native &&
      !!run &&
      !!terminal && {
        label: tx("在终端中打开副本"),
        icon: "terminal",
        run: () => {
          const active = store.active;
          if (
            active?.id === thread.id &&
            active.directory === thread.directory &&
            active.resume === run &&
            !busy(active)
          )
            terminal({ thread: thread.id, run });
        },
      },
    null,
    { label: tx("向右拆分"), icon: "splitRight", key: mod + "D", run: () => split("right") },
    {
      label: tx("向下拆分"),
      icon: "splitDown",
      key: mod + (host.mac ? "⇧" : "Shift+") + "D",
      run: () => split("down"),
    },
    join && { label: tx("合并窗格"), icon: "panelLeft", run: join },
    null,
    {
      label: tx("复制 ID"),
      icon: "copy",
      children: [
        { label: tx("会话 ID"), run: () => void copy(thread.id) },
        ...(latest ? [{ label: tx("轮次 ID"), run: () => void copy(latest.id) }] : []),
        ...(native ? [{ label: tx("Codex 会话 ID"), run: () => void copy(native) }] : []),
      ],
    },
    { label: tx("会话操作"), icon: "more", run: manage },
    null,
    { label: tx("关闭选项卡"), icon: "close", danger: true, key: mod + "W", run: closeTab },
  ];
  const group = entries.find((item) => item && item.label === sub);
  useLayoutEffect(() => {
    const el = root.current!;
    positionRowMenu(el, point);
    el.querySelector("button")?.focus({ preventScroll: true });
    const out = (event: Event) => {
      if (!el.contains(event.target as Node)) close();
    };
    const dismiss = () => close();
    window.addEventListener("pointerdown", out, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      window.removeEventListener("pointerdown", out, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [point, close]);
  useLayoutEffect(() => {
    if (native && root.current) positionRowMenu(root.current, point);
  }, [native, point]);
  useLayoutEffect(() => {
    const el = child.current;
    const button = root.current?.querySelector('[aria-expanded="true"]');
    if (!el || !button) return;
    const rect = button.getBoundingClientRect();
    const x =
      rect.right + el.offsetWidth + 10 > innerWidth ? rect.left - el.offsetWidth : rect.right;
    el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top = Math.max(8, Math.min(rect.top - 6, innerHeight - el.offsetHeight - 8)) + "px";
  }, [sub, native]);
  function item(entry: Entry) {
    const open = entry.label === sub && !!entry.children;
    return (
      <button
        key={entry.label}
        role="menuitem"
        data-danger={entry.danger}
        aria-haspopup={entry.children ? "menu" : undefined}
        aria-expanded={entry.children ? open : undefined}
        onPointerEnter={(e) => {
          if (e.currentTarget.parentElement === root.current)
            show(entry.children ? entry.label : undefined);
        }}
        onClick={() => {
          if (entry.children) {
            show(entry.label);
            requestAnimationFrame(() => child.current?.querySelector("button")?.focus());
          } else {
            close();
            entry.run?.();
          }
        }}
      >
        {entry.icon && <Icon name={entry.icon} size={15} />}
        <span>{entry.label}</span>
        {entry.key && <kbd>{entry.key}</kbd>}
        {entry.children && <Icon name="next" size={13} />}
      </button>
    );
  }
  return (
    <div
      ref={root}
      role="menu"
      className="tw-pop tw-chat-menu"
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        const nested = child.current?.contains(target);
        const parent = nested ? child.current : root.current;
        const buttons = Array.from(
          parent?.querySelectorAll<HTMLButtonElement>(":scope > button") ?? [],
        );
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const i = buttons.indexOf(target as HTMLButtonElement);
          buttons[
            (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length
          ]?.focus();
        } else if (e.key === "ArrowRight" && target.hasAttribute("aria-haspopup")) target.click();
        else if (sub && (e.key === "ArrowLeft" || e.key === "Escape")) {
          root.current?.querySelector<HTMLButtonElement>("[aria-expanded=true]")?.focus();
          show(undefined);
        } else if (e.key === "Escape" || e.key === "Tab") close();
        else return;
        e.stopPropagation();
        e.preventDefault();
      }}
    >
      {entries.map((entry, i) => (entry === null ? <hr key={i} /> : entry && item(entry)))}
      {group && group.children && (
        <div role="menu" className="tw-pop tw-chat-menu tw-submenu" ref={child}>
          {group.children.map(item)}
        </div>
      )}
    </div>
  );
}
