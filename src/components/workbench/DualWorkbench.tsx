import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ToolbarIcon } from "../SidebarIcon";
import { tx } from "../../lib/i18n";
import { displayLocalPath } from "../../lib/file-target";
import { useUiLanguage } from "../../lib/useUiLanguage";
import { listenDrags, recording, stopRecording } from "../../lib/workbench/reports";
import { ProjectStore } from "../../lib/workbench/store";
import { transport } from "../../lib/workbench/transport";
import {
  allPages,
  aiPages,
  isAi,
  type AiPage,
  type Attachment,
  type Incident,
  type Page,
} from "../../lib/workbench/types";
import {
  attachmentText,
  incident,
  isBusy,
  isFinished,
  safeAttachment,
  taskSeed,
} from "../../lib/workbench/context";
import {
  ResourceContext,
  DeskContext,
  useDesk,
  useBook,
  type Bridge,
  type Editor,
  type Host,
  type ResourceKey,
  type Resource,
} from "./Bridge";
import { Agent, AgentPicker, Btn, Empty, Sheet, useActions } from "./Common";
import { Icon, pageName } from "./Icons";
import logo from "../../../site/icon.svg?url";

const Desk = lazy(() => import("./Desk"));
const Editors = lazy(() => import("./Editors"));

export function DualWorkbench({ host, children }: { host: Host; children: ReactNode }) {
  const language = useUiLanguage();
  const reviewMessage = useRef(host.reviewMessage);
  reviewMessage.current = host.reviewMessage;
  const stores = useRef(new Map<string, ProjectStore>());
  const store = useMemo(() => {
    const current =
      stores.current.get(host.directory) ??
      new ProjectStore(host.directory, transport, () => reviewMessage.current);
    stores.current.set(host.directory, current);
    return current;
  }, [host.directory]);
  useEffect(() => {
    void store.load().then(() => store.refreshMerges());
  }, [store]);
  useEffect(() => {
    if (store.get().ready) void store.refreshMerges();
  }, [host.gitRevision, host.active, store]);
  const resources = useMemo(() => new Map<ResourceKey, Resource>(), [store]);
  const [page, setPage] = useState<AiPage>("tasks");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [recent, setRecent] = useState<Page[]>([]);
  const [selections, setSelections] = useState<Map<ProjectStore, string | null>>(() => new Map());
  const [agentId, chooseAgent] = useState("");
  const [issue, setIssue] = useState<{ store: ProjectStore; item: Incident } | null>(null);
  const dev = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const work = useRef<HTMLDivElement>(null);
  const agent = host.agents.find((a) => a.id === agentId)?.id ?? host.agent;
  const { active, setActive } = host;
  const visited = useRef(false);
  if (active) visited.current = true;
  const selected = selections.get(store) ?? null;
  const select = (id: string | null) => setSelections((old) => new Map(old).set(store, id));
  const current = active ? page : host.current;
  useEffect(() => {
    setRecent((prev) => [current, ...prev.filter((id) => id !== current)].slice(0, 20));
  }, [current]);
  useEffect(() => {
    setEditor(null);
  }, [store]);
  const prev = useRef(active);
  useLayoutEffect(() => {
    if (prev.current === active) return;
    prev.current = active;
    if (active) work.current?.focus({ preventScroll: true });
    else if (lastFocus.current?.isConnected) lastFocus.current.focus({ preventScroll: true });
  }, [active]);
  function back() {
    setEditor(null);
    setActive(false);
  }
  function go(next: Page, id?: string | null) {
    setEditor(null);
    if (isAi(next)) {
      if (id !== undefined) select(id);
      setPage(next);
      setActive(true);
    } else {
      setActive(false);
      host.open(next);
    }
  }
  function read(name?: ResourceKey): Attachment | null {
    const source = name
      ? resources.get(name)?.attachment()
      : ((host.current === "git" ? resources.get("comparison")?.attachment() : null) ??
        (host.current === "files" ? resources.get("files")?.attachment() : null) ??
        host.attachment() ??
        resources
          .get(
            (host.current === "sessions"
              ? resources.has("conversation")
                ? "conversation"
                : "terminal"
              : host.current) as ResourceKey,
          )
          ?.attachment());
    return source ? safeAttachment(source) : null;
  }
  const ctx: Bridge = {
    host,
    store,
    page,
    selected,
    select,
    go,
    back,
    edit: setEditor,
    agent,
    chooseAgent,
    resources,
    ask: (request) =>
      setEditor({ kind: "ask", request: { ...request, source: safeAttachment(request.source) } }),
    assign: (source = read(), goal = "") => {
      const seed = taskSeed(
        agent,
        source?.page ?? current,
        goal,
        source ? attachmentText(source) : "",
      );
      if (!host.directory) {
        setEditor({ kind: "projects" });
        return;
      }
      setEditor({ kind: "task", seed });
    },
    issue: issue?.store === store ? issue.item : null,
    diagnose: (source) => {
      const input = source ?? resources.get(host.current as ResourceKey)?.incident?.();
      const attachment = input ? null : read();
      if (input || attachment)
        setIssue({
          store,
          item: incident(
            input ?? { page: attachment!.page, title: attachment!.title, body: attachment!.text },
          ),
        });
      go("diagnosis");
    },
    remember: (source) => {
      if (!host.directory) {
        setEditor({ kind: "projects" });
        return;
      }
      const item = safeAttachment(source, 16000);
      setEditor({
        kind: "memory",
        memory: {
          id: crypto.randomUUID(),
          title: item.title,
          at: Date.now(),
          version: 1,
          body: item.text,
          source: item.page,
          category: "rule",
          shared: false,
          agents: host.agents.map((a) => a.id),
          reference: item.path,
        },
      });
    },
    read,
    guide: () => setEditor({ kind: "features" }),
    recent,
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        e.repeat ||
        host.busy ||
        document.querySelector(
          "dialog[open]:not(.developer-tools),.branch-menu,.git-file-menu,.context-menu",
        )
      )
        return;
      const mod = host.mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!active && host.customKey(e)) return;
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === "KeyA") {
        e.stopImmediatePropagation();
        e.preventDefault();
        if (active) back();
        else go(page);
      } else if (mod && !e.altKey && !e.shiftKey && e.code === "KeyK") {
        e.stopImmediatePropagation();
        e.preventDefault();
        setEditor({ kind: "search" });
      } else if (
        !mod &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        e.target instanceof HTMLElement &&
        (e.target === document.body || e.target === work.current || e.target.closest(".wb-pager"))
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const index = allPages.indexOf(current);
        go(
          allPages[(index + allPages.length + (e.key === "ArrowLeft" ? -1 : 1)) % allPages.length],
        );
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  return (
    <DeskContext.Provider value={ctx}>
      <ResourceContext.Provider value={resources}>
        <div
          className="dual-workbench"
          lang={language}
          data-ai={active || undefined}
          data-os={host.mac ? "macos" : host.windows ? "windows" : undefined}
        >
          <TopBar />
          <div className="wb-viewport">
            <div
              className="wb-develop"
              inert={active}
              ref={dev}
              onFocusCapture={(e) => {
                if (!active) lastFocus.current = e.target;
              }}
            >
              {children}
            </div>
            <div className="wb-ai" hidden={!active} ref={work} tabIndex={-1}>
              {active && <AiSidebar />}
              <Suspense fallback={<Loading />}>
                {visited.current && <AiContent key={store.directory} />}
              </Suspense>
            </div>
          </div>
          <Foot />
          <Notice />
          {editor && (
            <Suspense fallback={<Loading />}>
              <Editors key={store.directory} editor={editor} />
            </Suspense>
          )}
        </div>
      </ResourceContext.Provider>
    </DeskContext.Provider>
  );
}

function Loading() {
  return (
    <div className="wb-loading" role="status">
      {tx("正在加载…")}
    </div>
  );
}
function AiContent() {
  const { store, host, edit, page } = useDesk();
  const state = useSyncExternalStore(store.subscribe, store.get);
  return (
    <div className="wb-panel wb-ai-view">
      {!host.directory && page === "diagnosis" ? (
        <Desk />
      ) : !host.directory ? (
        <Empty title={tx("选择本地项目开始工作")} icon="files">
          <p>{tx("任务、记忆和验收记录按项目保存。")}</p>
          <div className="wb-row">
            <Btn icon="plus" onClick={host.addProject}>
              {tx("添加项目")}
            </Btn>
            <Btn tone="primary" icon="files" onClick={() => edit({ kind: "projects" })}>
              {tx("选择项目")}
            </Btn>
          </div>
        </Empty>
      ) : !state.ready ? (
        state.error ? (
          <Empty title={state.error} icon="warning">
            <Btn onClick={() => void store.load()}>{tx("重试读取")}</Btn>
          </Empty>
        ) : (
          <Loading />
        )
      ) : (
        <Desk />
      )}
    </div>
  );
}

function TopBar() {
  const { host, go, back, guide, page, edit } = useDesk();
  const { tasks, memories, calls } = useBook();
  const running = tasks.filter(isBusy).length;
  const shortcut = host.mac ? "⌥ A" : "Alt+A";
  const aiLabel = running
    ? tx("AI 工作台") + " · " + tx("{n} 项运行中", { n: running })
    : tx("AI 工作台");
  const waiting =
    tasks.some((t) => ["review", "failed", "passed", "paused"].includes(t.phase)) ||
    calls.some((c) => !c.success) ||
    memories.some((m) => !m.shared);
  const search = () => edit({ kind: "search" });
  return (
    <header
      className="wb-top wb-panel"
      data-tauri-drag-region
      data-file-drop-target={!host.active && host.fileDrop ? "open" : undefined}
    >
      <button
        type="button"
        className="wb-brand"
        aria-label={tx("全部功能")}
        title={tx("全部功能")}
        onClick={guide}
      >
        <img src={logo} alt="" />
        <b>uBench</b>
        <Icon name="workspace" size={15} />
      </button>
      <div className="wb-switch" role="group" aria-label={tx("工作台模式")}>
        <button
          type="button"
          aria-pressed={!host.active}
          aria-label={tx("开发工作台")}
          title={`${tx("开发工作台")} (${shortcut})`}
          onClick={back}
        >
          <Icon name="terminal" />
        </button>
        <button
          type="button"
          aria-pressed={host.active}
          aria-label={aiLabel}
          title={`${aiLabel} (${shortcut})`}
          data-running={running || undefined}
          onClick={() => go(page)}
        >
          <Icon name="sparkle" />
        </button>
      </div>
      <span className="wb-sep" />
      {!host.active && host.workspacePicker}
      <button
        type="button"
        className="wb-project"
        onClick={() => edit({ kind: "projects" })}
        title={displayLocalPath(host.directory) || tx("选择项目")}
        onContextMenu={
          host.copyDirectory
            ? (event) => {
                event.preventDefault();
                host.copyDirectory?.();
              }
            : undefined
        }
      >
        <Icon name="files" />
        <span>{host.project || tx("选择项目")}</span>
        <Icon name="down" size={13} />
      </button>
      {!host.active && host.viewTitle ? (
        <h1 className="wb-view-title" title={host.viewTitle} data-tauri-drag-region>
          {host.viewTitle}
        </h1>
      ) : (
        host.branchPicker ||
        (host.directory && (
          <button
            type="button"
            className="wb-branch"
            title={pageName("branches")}
            onClick={() => go("branches")}
          >
            <Icon name="branches" />
            <span>{host.branch || tx("分支")}</span>
            <Icon name="down" size={13} />
          </button>
        ))
      )}
      <span className="wb-fill wb-drag" data-tauri-drag-region />
      <button
        type="button"
        className="wb-find"
        aria-label={tx("搜索功能、任务或文件")}
        title={tx("搜索功能、任务或文件")}
        onClick={search}
      >
        <Icon name="search" size={15} />
        <span>{tx("搜索功能、任务或文件")}</span>
        <kbd>{host.mac ? "⌘ K" : "Ctrl K"}</kbd>
      </button>
      {!host.active && host.workspaceActions}
      <Btn
        tone="bare"
        icon="history"
        className="wb-history"
        aria-label={tx("最近使用")}
        title={tx("最近使用")}
        onClick={() => edit({ kind: "history" })}
      />
      <Btn
        tone="bare"
        icon="bell"
        className={waiting ? "wb-attention" : ""}
        title={tx("通知中心")}
        aria-label={tx("通知中心")}
        onClick={() => edit({ kind: "notifications" })}
      />
      <Btn
        tone="bare"
        className="wb-global-settings"
        aria-label={tx("设置")}
        title={tx("设置")}
        onClick={() => go("settings")}
      >
        <ToolbarIcon name="settings" />
      </Btn>
      <button
        type="button"
        className="wb-avatar"
        aria-label={tx("工作区信息")}
        title={tx("工作区信息")}
        onClick={() => edit({ kind: "profile" })}
      >
        {Array.from(host.workspace || "U")[0]?.toUpperCase()}
      </button>
      {host.controls}
    </header>
  );
}

function AiSidebar() {
  const { go, host, back, page, guide, chooseAgent, agent, issue } = useDesk();
  const { tasks } = useBook();
  const counts = {
    tasks: tasks.filter((t) => !isFinished(t)).length,
    review: tasks.filter((t) => (t.phase === "review" && !t.result) || t.phase === "passed").length,
  };
  return (
    <aside className="wb-nav wb-panel">
      <button className="wb-return" type="button" onClick={back} title={tx("返回开发工作台")}>
        <span>
          <Icon name="back" size={14} />
          {tx("返回开发工作台")}
        </span>
        <span>
          <Icon name={host.current} size={14} />
          {host.label || pageName(host.current)}
        </span>
      </button>
      <div className="wb-nav-list">
        {aiPages.map((item, i) => (
          <div key={item}>
            {i === 0 && <small>{tx("AI 开发")}</small>}
            {i === 4 && <small>{tx("工具与知识")}</small>}
            {i === 6 && <small>{tx("审查与交付")}</small>}
            <button
              type="button"
              title={pageName(item)}
              aria-current={item === page ? "page" : undefined}
              onClick={() => go(item)}
              data-page={item}
            >
              <Icon name={item} />
              <span>{pageName(item)}</span>
              {(item === "tasks" || item === "review") && counts[item] > 0 && <b>{counts[item]}</b>}
              {item === "diagnosis" && issue && <i />}
            </button>
          </div>
        ))}
      </div>
      <div className="wb-nav-select">
        <AgentPicker value={agent} onChange={chooseAgent} />
      </div>
      <div className="wb-agent-list">
        <small>
          {tx("项目 Agent")}
          <span>{host.agents.length}</span>
        </small>
        {host.agents.map((a) => (
          <button
            type="button"
            key={a.id}
            onClick={() => chooseAgent(a.id)}
            aria-pressed={agent === a.id}
          >
            <Agent id={a.id} />
            <i />
          </button>
        ))}
        {!host.agents.length && (
          <Btn icon="plus" tone="bare" onClick={() => go("agents")}>
            {tx("启用 Agent")}
          </Btn>
        )}
      </div>
      <Btn tone="bare" icon="workspace" className="wb-guide" onClick={guide}>
        {tx("全部功能")}
        <Icon name="next" size={14} />
      </Btn>
    </aside>
  );
}

function LaunchBar() {
  const { host, go, assign, diagnose, read } = useDesk();
  const active = host.current;
  const pages = ["terminal", "run", "services", "logs", "branches"] as const;
  return (
    <div className="wb-launch">
      {pages.map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={active === p}
          onClick={() => go(p)}
          title={pageName(p)}
          aria-label={pageName(p)}
        >
          <Icon name={p} size={15} />
          <span>
            {p === "branches" ? tx("Git 分支") : p === "terminal" ? tx("终端") : pageName(p)}
          </span>
          {p === "run" && host.running > 0 && <b>{host.running}</b>}
        </button>
      ))}
      <span className="wb-fill" />
      <Btn
        tone="bare"
        icon="sparkle"
        aria-label={tx("派任务")}
        title={tx("派任务")}
        onClick={() => assign(read())}
      >
        <span>{tx("派任务")}</span>
      </Btn>
      <Btn
        tone="bare"
        icon="diagnosis"
        aria-label={tx("AI 排障")}
        title={tx("AI 排障")}
        onClick={() => diagnose()}
      >
        <span>{tx("排障")}</span>
      </Btn>
      <Btn
        tone="bare"
        icon="review"
        aria-label={tx("AI 审查")}
        title={tx("AI 审查")}
        onClick={() => go("review", null)}
      >
        <span>{tx("审查")}</span>
      </Btn>
      <Btn
        tone="bare"
        icon="checks"
        aria-label={pageName("checks")}
        title={pageName("checks")}
        onClick={() => go("checks", null)}
      >
        <span>{pageName("checks")}</span>
      </Btn>
      <Btn
        tone="bare"
        icon="delivery"
        aria-label={pageName("delivery")}
        title={pageName("delivery")}
        onClick={() => go("delivery")}
      >
        <span>{pageName("delivery")}</span>
      </Btn>
    </div>
  );
}
function Foot() {
  const { host, edit, guide, go, page, back, store } = useDesk();
  const dragCount = useSyncExternalStore(listenDrags, recording);
  const { book, saving } = useSyncExternalStore(store.subscribe, store.get);
  const running = book.tasks.filter(isBusy).length;
  const waiting = book.tasks.filter((t) =>
    ["review", "failed", "passed", "paused"].includes(t.phase),
  ).length;
  const index = allPages.indexOf(host.active ? page : host.current);
  return (
    <footer className="wb-foot wb-panel">
      <button
        type="button"
        title={tx("工作区管理")}
        className="wb-origin"
        aria-label={host.workspace || tx("本地工作区")}
        onClick={() => go("workspace")}
      >
        <i />
        <span>{host.workspace || tx("本地工作区")}</span>
      </button>
      {host.active && host.branch && (
        <button type="button" className="wb-foot-branch" onClick={() => go("branches")}>
          <Icon name="branches" size={13} />
          {host.branch}
        </button>
      )}
      <button
        type="button"
        className="wb-running"
        onClick={() => go("tasks")}
        title={tx("运行中 {n}", { n: running })}
        aria-label={tx("运行中 {n}", { n: running })}
      >
        <Icon name="clock" size={13} />
        <span>{tx("运行中 {n}", { n: running })}</span>
        <b aria-hidden="true">{running}</b>
      </button>
      {waiting > 0 && (
        <button
          type="button"
          className="wb-waiting"
          title={tx("{n} 个待处理", { n: waiting })}
          aria-label={tx("{n} 个待处理", { n: waiting })}
          onClick={() => edit({ kind: "notifications" })}
        >
          <span>{tx("{n} 个待处理", { n: waiting })}</span>
          <b aria-hidden="true">! {waiting}</b>
        </button>
      )}
      {dragCount >= 0 && (
        <button
          type="button"
          className="wb-record-stop"
          title={tx("结束录制（{n}）", { n: dragCount })}
          aria-label={tx("结束录制（{n}）", { n: dragCount })}
          onClick={stopRecording}
        >
          <Icon name="stop" size={14} />
          <span>{tx("结束录制（{n}）", { n: dragCount })}</span>
        </button>
      )}
      {saving && (
        <span className="wb-saving" role="status" title={tx("正在保存…")}>
          {tx("正在保存…")}
        </span>
      )}
      {host.active ? (
        <>
          <span className="wb-fill" />
          <button
            type="button"
            className="wb-switch-back"
            onClick={back}
            title={tx("返回 {name}", { name: host.label || pageName(host.current) })}
          >
            <Icon name="back" size={14} />
            {tx("返回 {name}", { name: host.label || pageName(host.current) })}
            <kbd>{host.mac ? "⌥ A" : "Alt A"}</kbd>
          </button>
        </>
      ) : (
        <LaunchBar />
      )}
      <button
        type="button"
        className="wb-all"
        onClick={guide}
        title={tx("全部功能")}
        aria-label={tx("全部功能")}
      >
        <Icon name="workspace" size={14} />
        <span>{tx("全部功能")}</span>
      </button>
      <div className="wb-pager">
        <button
          type="button"
          aria-label={tx("上一个功能")}
          onClick={() => go(allPages[(index + allPages.length - 1) % allPages.length])}
        >
          ‹
        </button>
        <span>
          {String(index + 1).padStart(2, "0")} / {allPages.length}
        </span>
        <button
          type="button"
          aria-label={tx("下一个功能")}
          onClick={() => go(allPages[(index + 1) % allPages.length])}
        >
          ›
        </button>
      </div>
    </footer>
  );
}
function Notice() {
  const { store, host } = useDesk();
  const last = useRef<Host["sessionNotices"][number] | null>(null);
  useEffect(() => {
    const next = host.sessionNotices[0];
    if (next && next !== last.current && next.at > (last.current?.at ?? 0)) {
      last.current = next;
      store.tell(next.agent + " · " + next.text);
    }
  }, [host.sessionNotices, store]);
  const { error, ready, notice, book, dirty } = useSyncExternalStore(store.subscribe, store.get);
  const { exportFile } = useActions();
  const [choice, setChoice] = useState(false);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => store.tell(""), 6500);
      return () => clearTimeout(timer);
    }
  }, [store, notice]);
  return (
    <>
      {notice && (
        <div role="status" className="wb-notice wb-panel">
          <span>{notice}</span>
          <Btn icon="close" tone="bare" onClick={() => store.tell("")} aria-label={tx("关闭")} />
        </div>
      )}
      {error && ready && (
        <div role="alert" className="wb-error wb-panel">
          <span>{error}</span>
          <Btn onClick={() => void store.flush()}>{tx("重试")}</Btn>
          <Btn onClick={() => void exportFile("draft", JSON.stringify(book))}>{tx("导出草稿")}</Btn>
          <Btn onClick={() => setChoice(true)}>{tx("重新载入")}</Btn>
        </div>
      )}
      {choice && (
        <Sheet
          title={tx("重新载入")}
          close={() => setChoice(false)}
          footer={
            <>
              <Btn onClick={() => setChoice(false)}>{tx("取消")}</Btn>
              <Btn
                tone="danger"
                onClick={() => {
                  setChoice(false);
                  void store.load(true);
                }}
              >
                {tx("重新载入")}
              </Btn>
            </>
          }
        >
          {dirty && tx("本窗口未保存的工作台变更将丢失。请先导出草稿。")}
        </Sheet>
      )}
    </>
  );
}
