import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { tx, getUiLanguage } from "../../lib/i18n";
import {
  ThreadStore,
  busy,
  encodeThreads,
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
import logo from "../../../site/icon.svg?url";
import "./threads.css";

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
      branch: saved.branch !== false,
      time: saved.time !== false,
    };
  } catch {
    return { agent: true, branch: true, time: true };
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
function name(t: Thread) {
  return t.title || t.draft.slice(0, 42) || tx("新建会话");
}
export default function ThreadWorkbench() {
  const { host, edit, back } = useDesk();
  const project = host.projects.find((p) => p.id === host.projectId);
  const root = project?.directory || host.directory;
  if (!root || !host.directory)
    return (
      <div className="tw-empty wb-empty" data-tauri-drag-region>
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
    { directory: root, branch: "" },
    ...(project?.worktrees ?? [])
      .filter((t) => !t.missing)
      .map((t) => ({ directory: t.path, branch: t.branch })),
  ];
  const current = locations.find((l) => l.directory === host.directory);
  if (current) current.branch = host.branch || current.branch;
  const loc = current ?? { directory: host.directory, branch: host.branch };
  if (!current) locations.push(loc);
  return <ProjectThreads key={root} store={libraryFor(root)} locations={locations} loc={loc} />;
}
function ProjectThreads({
  store,
  locations,
  loc,
}: {
  store: ThreadStore;
  locations: Location[];
  loc: Location;
}) {
  const { host, edit, back, agent } = useDesk();
  const actions = useActions();
  const state = useSyncExternalStore(store.subscribe, store.get);
  const active = store.active;
  const [fold, setFold] = useState(false);
  const [mobile, setMobile] = useState(false);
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
  const editor = useRef<HTMLTextAreaElement>(null);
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
    showOutput(false);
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
  }
  function create() {
    clear();
    store.create(loc, defaultAgent);
    requestAnimationFrame(() => editor.current?.focus());
  }
  function toggle() {
    if (window.innerWidth <= 880) setMobile((v) => !v);
    else setFold((v) => !v);
  }
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        host.busy ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.key === "Escape") {
        if (menu) setMenu(null);
        else if (search) {
          setSearch(false);
          setQuery("");
        } else if (mobile) setMobile(false);
        else if (terminal) showOutput(false);
        else return;
      } else if ((host.mac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && active) {
        if (e.code === "KeyN") create();
        else if (e.code === "KeyK") {
          setFold(false);
          setMobile(window.innerWidth <= 880);
          setSearch(true);
        } else return;
      } else return;
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return state.threads
      .filter(
        (t) =>
          (t.turns.length || t.draft.trim() || t.attachments.length) &&
          (!needle ||
            [
              t.title,
              t.agent,
              t.branch,
              t.draft,
              ...t.turns.flatMap((m) => [m.prompt, m.answer]),
            ].some((s) => s.toLowerCase().includes(needle))),
      )
      .sort((a, b) => b.at - a.at);
  }, [state.threads, query]);
  function row(t: Thread) {
    const label = name(t);
    const status = busy(t)
      ? tx("正在回复")
      : t.unread
        ? tx("有新回复")
        : t.done
          ? tx("已完成")
          : tx("继续对话");
    const title = [label, t.agent, t.directory, status].join(" · ");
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
            {busy(t) ? (
              <i className="tw-spin" />
            ) : t.unread ? (
              <i className="tw-unread" />
            ) : t.turns.at(-1)?.status === "failed" ? (
              <Icon name="warning" size={13} />
            ) : null}
            {options.time && <time>{relative(t.at, now)}</time>}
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
  const picker = (
    <button
      className="tw-project"
      title={tx("选择项目")}
      onClick={() => edit({ kind: "projects" })}
    >
      <img src={logo} alt="" />
      <strong>{host.project || host.directory}</strong>
      <Icon name="down" size={13} />
    </button>
  );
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
      <aside>
        <div className="tw-toolbar" data-tauri-drag-region>
          <button
            title={tx("搜索当前项目会话")}
            onClick={() => {
              setSearch(!search);
              setQuery("");
            }}
          >
            <Icon name="search" size={18} />
          </button>
          {switcher}
        </div>
        {picker}
        {search ? (
          <div className="tw-search">
            <Icon name="search" />
            <input
              autoFocus
              placeholder={tx("搜索当前项目会话")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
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
            <Icon name="plus" size={18} />
            {tx("新建会话")}
            <kbd>{host.mac ? "⌘ N" : "Ctrl N"}</kbd>
          </button>
        )}
        <div className="tw-label">
          {tx("会话")}
          <button
            title={tx("列表显示设置")}
            onClick={(e) =>
              setMenu({
                x: e.currentTarget.getBoundingClientRect().left - 155,
                y: e.currentTarget.getBoundingClientRect().bottom,
              })
            }
          >
            <Icon name="sort" />
          </button>
        </div>
        <div className="tw-history">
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
          {query && !visible.length && <p>{tx("没有匹配的会话")}</p>}
        </div>
        <button className="tw-back" onClick={back}>
          <Icon name="terminal" size={18} />
          {tx("返回开发工作台")}
          <kbd>{host.mac ? "⌥ A" : "Alt A"}</kbd>
        </button>
      </aside>
      {mobile && (
        <button className="tw-mask" aria-label={tx("收起侧栏")} onClick={() => setMobile(false)} />
      )}
      <main>
        <header data-tauri-drag-region>
          <span className="tw-mini">
            {switcher}
            {picker}
          </span>
          <strong data-tauri-drag-region>{active?.title || tx("新建会话")}</strong>
          {active && busy(active) && (
            <span className="tw-live">
              <i className="tw-spin" />
              {active.turns.at(-1)?.status === "waiting" ? tx("排队中") : tx("正在回复")}
            </span>
          )}
          {active && active.turns.length > 0 && (
            <>
              <button
                title={tx("终端输出")}
                aria-pressed={terminal}
                onClick={() => showOutput(!terminal)}
              >
                <Icon name="terminal" size={18} />
              </button>
              <button
                title={tx("会话操作")}
                onClick={(e) =>
                  setMenu({
                    id: active.id,
                    x: e.currentTarget.getBoundingClientRect().right - 175,
                    y: 48,
                  })
                }
              >
                <Icon name="more" size={19} />
              </button>
            </>
          )}
          <button className="tw-miniback" title={tx("返回开发工作台")} onClick={back}>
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
          <>
            {active.turns.length > 0 && (
              <ThreadTranscript
                key={active.id}
                store={store}
                thread={active}
                terminal={terminal}
                close={() => showOutput(false)}
              />
            )}
            <ThreadComposer
              key={"draft" + active.id}
              store={store}
              thread={active}
              input={editor}
              locations={locations}
              loc={loc}
              blocked={!!state.saveError}
            />
          </>
        ) : (
          !state.error && <div className="tw-empty">{tx("正在加载…")}</div>
        )}
      </main>
      {menu && (
        <div className="tw-pop" ref={popup}>
          {menuThread ? (
            <>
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
