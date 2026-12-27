import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { tx, getUiLanguage } from "../../lib/i18n";
import {
  ThreadStore,
  busy,
  encodeThreads,
  matchingThreads,
  type Thread,
  type Location,
} from "../../lib/workbench/threads";
import { threadIO } from "../../lib/workbench/thread-transport";
import { SessionIcon } from "../SidebarIcon";
import { useDesk } from "./Bridge";
import { Btn, Sheet, useActions } from "./Common";
import { Icon } from "./Icons";
import { ThreadComposer } from "./ThreadComposer";
import { ThreadTranscript } from "./ThreadTranscript";
import { ThreadFiles } from "./ThreadFiles";
import type { PanelPreview } from "./ThreadChanges";
import { WorkspacePicker, ProjectGroups } from "./ThreadProjects";
import { PanelHandle, useLayoutFlag } from "./ThreadPanelHandle";
import { useShellDock } from "./ThreadDock";
import { ThreadContextMenu, type ChatPoint } from "./ThreadContextMenu";
import { ThreadTabs, useThreadTabs } from "./ThreadTabs";
import { tabName as name, type Direction } from "../../lib/workbench/thread-tabs";
import "./threads.css";
import "./thread-layout.css";
import "./thread-tabs.css";

const library = new Map<string, ThreadStore>();
function libraryFor(root: string) {
  let store = library.get(root);
  if (!store) {
    store = new ThreadStore(root, threadIO);
    library.set(root, store);
  }
  return store;
}
type Options = { agent: boolean; branch: boolean; time: boolean };
const key = "ubench.thread.display";
function preferences(): Options {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    return {
      agent: saved.agent !== false,
      branch: saved.branch === true,
      time: saved.time !== false,
    };
  } catch {
    return { agent: true, branch: false, time: true };
  }
}
function relative(at: number, now: number) {
  const span = Math.max(0, Math.floor((now - at) / 60000));
  return span === 0
    ? tx("刚刚")
    : span < 60
      ? tx("{n} 分钟", { n: span })
      : new Date(at).toLocaleString(
          getUiLanguage(),
          span < 24 * 60
            ? { hour: "2-digit", minute: "2-digit" }
            : { month: "short", day: "numeric" },
        );
}
function SettingsButton() {
  const { host } = useDesk();
  return (
    <button
      className="tw-settings"
      title={tx("设置")}
      aria-label={tx("设置")}
      onClick={() => host.open("settings")}
    >
      <Icon name="settings" size={18} />
    </button>
  );
}

function PanelMenu({
  available,
  explorer,
  toggleExplorer,
  terminal,
  toggleShell,
}: {
  available: boolean;
  explorer: boolean;
  toggleExplorer: () => void;
  terminal: boolean;
  toggleShell: () => void;
}) {
  const { host } = useDesk();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = [
    { icon: "files", title: tx("文件和变更文件"), checked: explorer, toggle: toggleExplorer },
    { icon: "terminal", title: tx("终端"), checked: terminal, toggle: toggleShell },
  ] as const;
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    if (!available) {
      setOpen(false);
      return;
    }
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [available, open]);
  return (
    <div className="tw-panels" ref={root}>
      <button
        ref={trigger}
        title={tx("面板")}
        aria-label={tx("面板")}
        aria-haspopup="menu"
        aria-expanded={open}
        data-active={(available && (explorer || terminal)) || undefined}
        disabled={!available}
        onClick={() => setOpen(!open)}
      >
        <Icon name="panels" size={18} />
      </button>
      {open && (
        <div
          className="tw-pop"
          role="menu"
          aria-label={tx("面板")}
          onKeyDown={(e) => {
            if (e.key === "Tab" || ((host.mac ? e.metaKey : e.ctrlKey) && e.code === "KeyE")) {
              close();
              return;
            }
            if (e.key === "Escape") close();
            else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              const rows = Array.from(e.currentTarget.querySelectorAll("button"));
              const index = rows.indexOf(e.target as HTMLButtonElement);
              rows[(index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
            } else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {items.map(({ icon, title, checked, toggle }, index) => (
            <button
              key={icon}
              role="menuitemcheckbox"
              aria-checked={checked}
              aria-label={title}
              tabIndex={-1}
              autoFocus={index === 0}
              onClick={() => {
                close();
                toggle();
              }}
            >
              <Icon name={icon} />
              {title}
              {icon === "files" && <small>{host.mac ? "⌘E" : "Ctrl+E"}</small>}
              {checked && <Icon name="check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const selectedThreads = new Map<string, string>();
export default function ThreadWorkbench() {
  const { host, edit, back } = useDesk();
  const projects = useMemo(
    () => host.projects.filter((p) => (p.workspaceId ?? "local") === host.workspaceId),
    [host.projects, host.workspaceId],
  );
  const project = projects.find((p) => p.id === host.projectId);
  const root = project?.directory || host.directory;
  if (!root || !host.directory)
    return (
      <div className="tw tw-empty wb-empty" data-tauri-drag-region>
        <SettingsButton />
        <WorkspacePicker />
        {projects.map((p) => (
          <Btn
            key={p.id}
            icon="files"
            disabled={p.directoryMissing}
            onClick={() => host.selectProject(p.id)}
          >
            {p.name}
          </Btn>
        ))}
        <Icon name="sparkle" size={32} />
        <strong>{tx("选择本地项目开始工作")}</strong>
        <Btn tone="primary" icon="files" onClick={() => edit({ kind: "projects" })}>
          {tx("选择项目")}
        </Btn>
        <Btn icon="plus" onClick={host.addProject}>
          {tx("添加项目")}
        </Btn>
        <Btn onClick={back}>{tx("返回开发工作台")}</Btn>
      </div>
    );
  const locations: Location[] = [
    ...(project?.directoryMissing ? [] : [{ directory: root, branch: "" }]),
    ...(project?.worktrees ?? [])
      .filter((t) => !t.missing)
      .map((t) => ({ directory: t.path, branch: t.branch })),
  ];
  const current = locations.find((l) => l.directory === host.directory);
  if (current) current.branch = host.branch || current.branch;
  const loc = current ?? { directory: host.directory, branch: host.branch };
  if (!current) locations.push(loc);
  return (
    <ProjectThreads
      key={JSON.stringify([host.workspaceId, host.projectId, root])}
      store={libraryFor(root)}
      locations={locations}
      loc={loc}
    />
  );
}
function ProjectThreads({
  store,
  locations: configured,
  loc,
}: {
  store: ThreadStore;
  locations: Location[];
  loc: Location;
}) {
  const { host, back, agent } = useDesk();
  const projects = useMemo(
    () => host.projects.filter((p) => (p.workspaceId ?? "local") === host.workspaceId),
    [host.projects, host.workspaceId],
  );
  const actions = useActions();
  const state = useSyncExternalStore(store.subscribe, store.get);
  const active = store.active;
  const [fold, setFold] = useLayoutFlag("fold");
  const [explorer, showExplorer] = useLayoutFlag("files");
  const available = !!active && configured.some((l) => l.directory === active.directory);
  const revision = active?.turns.at(busy(active) ? -2 : -1)?.id;
  const directory = available ? active.directory : "";
  const shell = useShellDock(host.workspaceId, directory, state.active, store.error);
  const [preview, setPreview] = useState<PanelPreview>();
  const filesVisible = explorer && (!preview || preview.covers === "terminal");
  const shellVisible = shell.opened && (!preview || preview.covers === "files");
  function toggleExplorer() {
    if (!filesVisible) preview?.close();
    showExplorer(!filesVisible);
  }
  function toggleShell() {
    if (preview && preview.covers !== "files") {
      preview.close();
      if (shell.opened) return;
    }
    shell.toggle();
  }
  const [head, setHead] = useState<Location>();
  const locations =
    head && head.directory === directory
      ? configured.map((l) => (l.directory === directory ? head : l))
      : configured;
  useEffect(() => {
    if (!directory || !isTauri()) return;
    let disposed = false;
    let reading = false;
    // The shell and other Git clients can change HEAD without going through the branch picker.
    // 终端和其他 Git 客户端能直接切换分支，不会触发分支选择器。
    const read = () => {
      if (reading || document.hidden) return;
      reading = true;
      void invoke<string | null>("git_branch", { directory })
        .then((branch) => {
          if (!disposed)
            setHead((prev) =>
              prev?.directory === directory && prev.branch === (branch ?? "")
                ? prev
                : { directory, branch: branch ?? "" },
            );
        })
        .catch((err) => {
          if (!disposed) store.error(err);
        })
        .finally(() => {
          reading = false;
        });
    };
    read();
    const timer = window.setInterval(read, 4000);
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [store, directory, state.active, host.gitRevision, host.branch, shell.opened, revision]);
  const selectionKey = JSON.stringify([host.workspaceId, host.projectId]);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!state.ready) return;
    if (!restored.current) {
      restored.current = true;
      const id = selectedThreads.get(selectionKey);
      if (id && id !== state.active && state.threads.some((t) => t.id === id)) {
        store.select(id);
        return;
      }
    }
    selectedThreads.set(selectionKey, state.active);
  }, [state.active, state.ready, selectionKey, store]);
  const [mobile, setMobile] = useState(false);
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 880);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 880px)");
    const resize = () => {
      setNarrow(media.matches);
      if (!media.matches) setMobile(false);
    };
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState(preferences);
  const [expanded, expand] = useState(false);
  const [terminal, showOutput] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "rename" | "delete" | "reload"; id: string } | null>(
    null,
  );
  const [menu, setMenu] = useState<{ id?: string; x: number; y: number } | null>(null);
  const [now, tick] = useState(Date.now);
  const popup = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const [point, setPoint] = useState<ChatPoint>();
  const dismiss = useCallback(() => setPoint(undefined), []);
  const [finding, setFinding] = useState("");
  const tabs = useThreadTabs(
    store,
    JSON.stringify([host.workspaceId, host.projectId, store.root]),
    create,
  );
  const [focusTarget, requestFocus] = useState("");
  const focusInput = () => requestFocus(store.get().active);
  useLayoutEffect(() => {
    if (!focusTarget) return;
    requestFocus("");
    if (focusTarget !== state.active || focusTarget !== store.get().active) return;
    main.current
      ?.querySelector<HTMLTextAreaElement>(".tw-pane[data-current] .tw-box textarea")
      ?.focus({ preventScroll: true });
  }, [focusTarget, state.active, store]);
  function split(axis: Direction) {
    if (!active) return;
    tabs.split(active.id, axis);
    focusInput();
  }
  const defaultAgent = agent || host.agents[0]?.id || "";
  const menuThread = state.threads.find((t) => t.id === menu?.id);
  const target = state.threads.find((t) => t.id === dialog?.id);
  useLayoutEffect(() => {
    store.configure(
      locations,
      host.agents.map((a) => a.id),
    );
  });
  useEffect(() => {
    store.show(true);
    const flush = () => void store.flush();
    const visible = () => {
      store.show(!document.hidden);
      if (document.hidden) flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", visible);
    const interval = setInterval(() => tick(Date.now()), 30000);
    return () => {
      store.show(false);
      flush();
      clearInterval(interval);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [store]);
  useEffect(() => {
    void store.load(loc, defaultAgent);
  }, [store, loc.directory, loc.branch, defaultAgent]);
  useEffect(() => {
    setMenu(null);
    setDialog(null);
    if (active?.done) expand(true);
  }, [state.active]);
  useLayoutEffect(() => {
    const p = popup.current;
    if (!menu || !p) return;
    p.style.top = Math.max(6, Math.min(menu.y, innerHeight - p.offsetHeight - 8)) + "px";
    p.style.left = Math.max(6, Math.min(menu.x, innerWidth - p.offsetWidth - 8)) + "px";
    const out = (e: PointerEvent) => {
      if (!p.contains(e.target as Node)) setMenu(null);
    };
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", out, true);
    window.addEventListener("resize", close);
    p.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("pointerdown", out, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);
  function clear() {
    setSearch(false);
    setQuery("");
    setMobile(false);
    setMenu(null);
    dismiss();
  }
  function create() {
    clear();
    store.create(locations.find((l) => l.directory === directory) ?? loc, defaultAgent, true);
    focusInput();
  }
  function select(id: string) {
    clear();
    if (store.active?.id !== id) {
      showOutput(false);
      store.select(id);
    }
  }
  function chatMenu(id: string, x: number, y: number, selection?: string) {
    select(id);
    setPoint({ id, x, y, selection });
  }
  function find() {
    if (!active) return;
    if (!active.turns.length) {
      focusInput();
      return;
    }
    setFinding(active.id);
    main.current
      ?.querySelector<HTMLInputElement>(".tw-pane[data-current] .tw-find input")
      ?.select();
  }
  function toggle() {
    if (narrow) setMobile((v) => !v);
    else setFold((v) => !v);
  }
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (
        (e.target instanceof Element && e.target.closest(".tw-dock")) ||
        e.isComposing ||
        e.defaultPrevented ||
        host.busy ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.key === "Escape") {
        if (point) dismiss();
        else if (menu) setMenu(null);
        else if (finding && finding === state.active) setFinding("");
        else if (search) {
          setSearch(false);
          setQuery("");
        } else if (mobile) setMobile(false);
        else if (terminal) showOutput(false);
        else return;
      } else if ((host.mac ? e.metaKey : e.ctrlKey) && !e.altKey && active && !e.repeat) {
        if (e.code === "KeyD") split(e.shiftKey ? "down" : "right");
        else if (e.shiftKey) return;
        else if (e.code === "KeyE" && available) toggleExplorer();
        else if (e.code === "KeyW") tabs.close(active.id);
        else if (e.code === "KeyF") find();
        else if (e.code === "KeyN" || e.code === "KeyT") create();
        else if (e.code === "KeyK") {
          setFold(false);
          setMobile(narrow);
          setSearch(true);
        } else return;
      } else return;
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  const [historyHits, setHistoryHits] = useState(new Set<string>());
  useEffect(() => {
    let alive = true;
    setHistoryHits(new Set());
    const timer = setTimeout(() => {
      void store
        .searchHistory(query.trim().toLowerCase())
        .then((ids) => {
          if (alive) setHistoryHits(new Set(ids));
        })
        .catch((err) => {
          if (alive) store.error(err);
        });
    }, 230);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [store, query, state.active]);
  const visible = useMemo(
    () => matchingThreads(state.threads, query.trim().toLowerCase(), historyHits),
    [state.threads, query, historyHits],
  );
  function row(t: Thread) {
    const label = name(t);
    const last = t.turns.at(-1);
    const asking = last?.status === "running" && !!last.prompts?.length;
    const status = asking
      ? tx("等待你的回复")
      : busy(t)
        ? tx("正在回复")
        : last?.status === "unconfirmed"
          ? last.checking
            ? tx("正在核对上次结果")
            : tx("结果待确认")
          : last?.status === "failed"
            ? tx("执行失败")
            : t.unread
              ? tx("有新回复")
              : t.done
                ? tx("已完成")
                : tx("继续对话");
    const title = [label, t.agent, t.branch, t.directory, status].filter(Boolean).join(" · ");
    const open = (el: HTMLElement) => {
      const { right, bottom } = el.getBoundingClientRect();
      setMenu({ id: t.id, x: right - 175, y: bottom });
    };
    return (
      <div
        className="tw-row"
        data-active={active === t || undefined}
        data-unread={t.unread || undefined}
        key={t.id}
        onMouseDown={(e) => {
          if (e.button !== 2) return;
          e.preventDefault();
          setMenu({ id: t.id, x: e.clientX, y: e.clientY });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ id: t.id, x: e.clientX, y: e.clientY });
        }}
        onKeyDown={(e) => {
          if (e.shiftKey && e.key === "F10") {
            e.preventDefault();
            open(e.currentTarget);
          }
        }}
      >
        <button
          className="tw-thread"
          title={title}
          aria-label={title}
          aria-current={active === t || undefined}
          onClick={() => {
            clear();
            showOutput(false);
            store.select(t.id);
          }}
        >
          {options.agent && <SessionIcon agent={t.agent} />}
          <span className="tw-row-label">
            <span>{label}</span>
            {options.branch && (
              <small>
                <Icon name="branches" size={12} />
                {t.branch || t.directory.split(/[\\/]/).pop()}
              </small>
            )}
          </span>
          <span className="tw-status">
            {asking ? (
              <i className="tw-pending" title={status} />
            ) : last?.checking || busy(t) ? (
              <i className="tw-spin" />
            ) : last?.status === "unconfirmed" ? (
              <i className="tw-pending" title={status} />
            ) : last?.status === "failed" ? (
              <Icon name="warning" size={13} />
            ) : t.unread ? (
              <i className="tw-unread" />
            ) : null}
            {options.time && !busy(t) && <time>{relative(t.at, now)}</time>}
          </span>
        </button>
        <button
          className="tw-row-menu"
          title={tx("会话操作")}
          onClick={(e) => open(e.currentTarget)}
        >
          <Icon name="more" />
        </button>
      </div>
    );
  }
  const archived = visible.filter((t) => t.done);
  const picker = <WorkspacePicker />;
  const backLabel = tx("返回开发工作台");
  const backTitle = `${backLabel} (${host.mac ? "⌥ A" : "Alt+A"})`;
  const switcher = (
    <button className="tw-fold" title={tx("会话列表")} onClick={toggle}>
      <Icon name="panelLeft" size={18} />
    </button>
  );
  const menuButton = (label: string, action: () => void, icon?: ReactNode) => (
    <button
      onClick={() => {
        setMenu(null);
        action();
      }}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div className="tw" data-fold={fold || undefined} data-mobile={mobile || undefined}>
      <aside aria-label={tx("会话列表")}>
        <PanelHandle edge="left" />
        <div className="tw-toolbar" data-tauri-drag-region>
          <button className="tw-back" aria-label={backLabel} title={backTitle} onClick={back}>
            <Icon name="terminal" size={18} />
          </button>
          <button
            title={tx("搜索工作区会话")}
            aria-expanded={search}
            onClick={() => {
              setSearch(!search);
              setQuery("");
            }}
          >
            <Icon name="search" size={18} />
          </button>
          {switcher}
        </div>
        {search ? (
          <div className="tw-search">
            <Icon name="search" />
            <input
              autoFocus
              aria-label={tx("搜索工作区会话")}
              placeholder={tx("搜索工作区会话")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              title={tx("关闭")}
              onClick={() => {
                setSearch(false);
                setQuery("");
              }}
            >
              <Icon name="close" />
            </button>
          </div>
        ) : (
          <button className="tw-new" disabled={!active} onClick={create}>
            <Icon name="compose" size={17} />
            {tx("新建会话")}
            <kbd>{host.mac ? "⌘ N" : "Ctrl N"}</kbd>
          </button>
        )}
        <div className="tw-label">
          {picker}
          <button
            title={tx("列表显示设置")}
            onClick={(e) =>
              setMenu({
                x: e.currentTarget.getBoundingClientRect().left - 155,
                y: e.currentTarget.getBoundingClientRect().bottom,
              })
            }
          >
            <Icon name="config" size={15} />
          </button>
        </div>
        <div className="tw-history">
          <ProjectGroups
            projects={projects}
            current={host.projectId}
            library={library}
            empty={!visible.length}
            create={create}
            query={query}
            select={(p, id) => {
              if (id) selectedThreads.set(JSON.stringify([host.workspaceId, p.id]), id);
              clear();
              host.selectProject(p.id);
            }}
          >
            {visible.filter((t) => !t.done).map(row)}
            {archived.length > 0 && (
              <>
                <button
                  className="tw-archive"
                  aria-expanded={expanded || !!query}
                  onClick={() => expand(!expanded)}
                >
                  <Icon name={expanded || query ? "down" : "next"} size={14} />
                  {tx("已完成")} <span>{archived.length}</span>
                </button>
                {(expanded || query) && archived.map(row)}
              </>
            )}
          </ProjectGroups>
        </div>
      </aside>
      {mobile && (
        <button className="tw-mask" aria-label={tx("收起侧栏")} onClick={() => setMobile(false)} />
      )}
      <main ref={main}>
        <header data-tauri-drag-region>
          <span className="tw-mini">
            {switcher}
            {picker}
          </span>
          {active && (
            <ThreadTabs
              tabs={tabs}
              active={active.id}
              select={select}
              create={create}
              menu={chatMenu}
            />
          )}
          {active && (
            <PanelMenu
              key={active.id}
              available={available}
              explorer={filesVisible}
              toggleExplorer={toggleExplorer}
              terminal={shellVisible}
              toggleShell={toggleShell}
            />
          )}
          <SettingsButton />
          {active && active.turns.length > 0 && (
            <>
              <button
                className="tw-thread-actions"
                title={tx("会话操作")}
                onClick={(e) =>
                  setMenu({
                    id: active.id,
                    x: e.currentTarget.getBoundingClientRect().right - 175,
                    y: e.currentTarget.getBoundingClientRect().bottom + 3,
                  })
                }
              >
                <Icon name="more" size={19} />
              </button>
            </>
          )}
          <button className="tw-miniback" aria-label={backLabel} title={backTitle} onClick={back}>
            <Icon name="back" />
          </button>
        </header>
        {state.saveError && (
          <div className="tw-warning" role="alert">
            {state.saveError}
            <button onClick={() => void actions.exportFile("draft", encodeThreads(state))}>
              {tx("导出草稿")}
            </button>
            <button onClick={() => store.retrySave()}>{tx("重试保存")}</button>
            <button
              disabled={state.threads.some(busy)}
              onClick={() => setDialog({ kind: "reload", id: state.active })}
            >
              {tx("重新载入")}
            </button>
          </div>
        )}
        {state.error && (
          <div className="tw-warning" role="alert">
            {state.error}
            <button
              onClick={() => (active ? store.error("") : void store.load(loc, defaultAgent, true))}
            >
              {active ? tx("关闭") : tx("重试")}
            </button>
          </div>
        )}
        {active ? (
          <div className="tw-panes" data-split={tabs.axis}>
            {tabs.visible.map((thread) => (
              <ChatPane
                key={thread.id}
                thread={thread}
                store={store}
                loc={loc}
                locations={locations}
                focused={thread === active}
                split={!!tabs.axis}
                select={select}
                explorer={thread === active && explorer}
                onPreview={thread === active ? setPreview : undefined}
                closeExplorer={() => showExplorer(false)}
                terminal={thread === active && terminal}
                closeLog={() => showOutput(false)}
                find={thread === active && finding === thread.id}
                closeFind={() => setFinding("")}
                menu={chatMenu}
                close={() => tabs.close(thread.id)}
                showLog={thread.turns.length ? () => showOutput(true) : undefined}
                toggleShell={toggleShell}
                shell={thread === active ? shell.panel : null}
              />
            ))}
          </div>
        ) : (
          !state.error && <div className="tw-empty">{tx("正在加载…")}</div>
        )}
      </main>
      {point && active && point.id === active.id && (
        <ThreadContextMenu
          point={point}
          thread={active}
          store={store}
          close={dismiss}
          closeTab={() => tabs.close(active.id)}
          split={split}
          join={tabs.axis ? tabs.join : undefined}
          find={find}
          terminal={available ? shell.fork : undefined}
          manage={() => setMenu(point)}
          insert={(text) => {
            store.edit({ draft: [active.draft, text].filter(Boolean).join("\n") });
            focusInput();
          }}
        />
      )}
      {menu && (
        <div className="tw-pop" ref={popup}>
          {menuThread ? (
            <>
              {menuThread.turns.length > 0 &&
                menuButton(
                  tx("执行日志"),
                  () => {
                    store.select(menuThread.id);
                    setMobile(false);
                    showOutput(true);
                  },
                  <Icon name="logs" />,
                )}
              {menuButton(
                tx("重命名"),
                () => setDialog({ kind: "rename", id: menuThread.id }),
                <Icon name="edit" />,
              )}
              {busy(menuThread) ? (
                menuButton(
                  tx("停止本轮"),
                  () => void store.stop(menuThread.id),
                  <Icon name="stop" />,
                )
              ) : (
                <>
                  {menuButton(
                    menuThread.done ? tx("移回会话列表") : tx("移到已完成"),
                    () => store.done(menuThread.id),
                    <Icon name="check" />,
                  )}
                  {menuButton(
                    tx("删除会话"),
                    () => setDialog({ kind: "delete", id: menuThread.id }),
                    <Icon name="trash" />,
                  )}
                </>
              )}
            </>
          ) : (
            (["agent", "branch", "time"] as const).map((name) => (
              <button
                key={name}
                onClick={() => {
                  const next = { ...options, [name]: !options[name] };
                  setOptions(next);
                  try {
                    localStorage.setItem(key, JSON.stringify(next));
                  } catch (e) {
                    store.error(e);
                  }
                }}
                aria-pressed={options[name]}
              >
                {
                  { agent: tx("Agent 图标"), branch: tx("分支名称"), time: tx("最近活动时间") }[
                    name
                  ]
                }
                {options[name] && <Icon name="check" />}
              </button>
            ))
          )}
        </div>
      )}
      {dialog && target && (
        <Sheet
          title={
            dialog.kind === "rename"
              ? tx("重命名会话")
              : dialog.kind === "delete"
                ? tx("删除会话")
                : tx("重新载入")
          }
          close={() => setDialog(null)}
          footer={
            <>
              <Btn onClick={() => setDialog(null)}>{tx("取消")}</Btn>
              <Btn
                form="tw-record"
                tone={dialog.kind === "rename" ? "primary" : "danger"}
                type="submit"
              >
                {dialog.kind === "rename"
                  ? tx("保存")
                  : dialog.kind === "delete"
                    ? tx("删除")
                    : tx("重新载入")}
              </Btn>
            </>
          }
        >
          <form
            id="tw-record"
            onSubmit={(e) => {
              e.preventDefault();
              if (dialog.kind === "rename") {
                const title = String(new FormData(e.currentTarget).get("title"));
                if (!title.trim()) return;
                store.rename(target.id, title);
              } else if (dialog.kind === "delete") store.remove(target.id, loc, defaultAgent);
              else void store.load(loc, defaultAgent, true);
              setDialog(null);
            }}
          >
            {dialog.kind === "rename" ? (
              <input
                name="title"
                data-autofocus
                required
                maxLength={100}
                defaultValue={name(target)}
              />
            ) : dialog.kind === "delete" ? (
              <p>
                {tx("删除「{name}」的会话记录？项目文件和分支将保留。", { name: name(target) })}
              </p>
            ) : (
              <p>{tx("重新载入会丢弃本窗口未保存的会话，请先导出草稿。")}</p>
            )}
          </form>
        </Sheet>
      )}
    </div>
  );
}

function ChatPane({
  onPreview,
  store,
  thread,
  loc,
  locations,
  focused,
  split,
  select,
  explorer,
  closeExplorer,
  terminal,
  closeLog,
  find,
  closeFind,
  menu,
  close,
  shell,
  showLog,
  toggleShell,
}: {
  store: ThreadStore;
  thread: Thread;
  onPreview?: (preview?: PanelPreview) => void;
  loc: Location;
  locations: Location[];
  focused: boolean;
  split: boolean;
  select: (id: string) => void;
  explorer: boolean;
  closeExplorer: () => void;
  terminal: boolean;
  closeLog: () => void;
  find: boolean;
  closeFind: () => void;
  menu: (id: string, x: number, y: number, selection?: string) => void;
  close: () => void;
  shell: ReactNode;
  showLog?: () => void;
  toggleShell: () => void;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const available = locations.some((l) => l.directory === thread.directory);
  const activate = () => {
    if (store.active?.id !== thread.id) select(thread.id);
  };
  function context(e: React.MouseEvent<HTMLElement>) {
    if (
      !(e.target instanceof Element) ||
      e.target.closest(
        "input,textarea,[contenteditable=true],.tw-explorer,.tw-doc,.tw-git-preview,.tw-dock,.tw-compose-pop,dialog",
      )
    )
      return;
    e.preventDefault();
    const selected = window.getSelection();
    const text =
      selected?.anchorNode && e.currentTarget.contains(selected.anchorNode)
        ? selected.toString()
        : "";
    menu(thread.id, e.clientX, e.clientY, text);
  }
  return (
    <section
      className="tw-pane"
      data-current={focused || undefined}
      aria-label={name(thread)}
      onPointerDownCapture={activate}
      onFocusCapture={activate}
      onClickCapture={activate}
      onInputCapture={activate}
      onPasteCapture={activate}
      onKeyDownCapture={activate}
      onMouseDown={(e) => {
        if (e.button === 2) context(e);
      }}
      onContextMenu={context}
    >
      {split && (
        <div className="tw-pane-title">
          <button onClick={activate}>
            <SessionIcon agent={thread.agent} />
            <span>{name(thread)}</span>
          </button>
          <button title={tx("关闭选项卡")} onClick={close}>
            <Icon name="close" size={13} />
          </button>
        </div>
      )}
      <ThreadFiles
        onPreview={onPreview}
        key={thread.directory}
        directory={thread.directory}
        available={available}
        revision={thread.turns.at(busy(thread) ? -2 : -1)?.id}
        explorer={explorer}
        closeExplorer={closeExplorer}
        store={store}
        error={store.error}
        showLog={showLog}
        toggleShell={toggleShell}
      >
        {thread.turns.length > 0 && (
          <ThreadTranscript
            store={store}
            thread={thread}
            terminal={terminal}
            close={closeLog}
            find={find}
            closeFind={closeFind}
          />
        )}
        <ThreadComposer
          store={store}
          thread={thread}
          focused={focused}
          input={editor}
          loc={loc}
          locations={locations}
          blocked={!!store.get().saveError || !available}
        />
        {shell}
      </ThreadFiles>
    </section>
  );
}
