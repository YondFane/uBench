import {
  Fragment,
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
import { ResourceReadings } from "./ResourceReadings";
import { ToolbarIcon } from "../SidebarIcon";
import { tx } from "../../lib/i18n";
import { displayLocalPath } from "../../lib/file-target";
import { useUiLanguage } from "../../lib/useUiLanguage";
import { ProjectStore } from "../../lib/workbench/store";
import { transport } from "../../lib/workbench/transport";
import { devPages, type Attachment, type Page } from "../../lib/workbench/types";
import { incidentSummary, relatedLogs, safeAttachment } from "../../lib/workbench/context";
import {
  ResourceContext,
  DeskContext,
  useDesk,
  type Bridge,
  type Editor,
  type Host,
  type ResourceKey,
  type Resource,
} from "./Bridge";
import { Btn, Sheet, useActions } from "./Common";
import { Icon, pageName } from "./Icons";
import logo from "../../../site/icon.svg?url";

const ThreadWorkbench = lazy(() => import("./ThreadWorkbench"));
const Editors = lazy(() => import("./Editors"));

export function DualWorkbench({ host, children }: { host: Host; children: ReactNode }) {
  const language = useUiLanguage();
  const stores = useRef(new Map<string, ProjectStore>());
  const store = useMemo(() => {
    const current =
      stores.current.get(host.directory) ?? new ProjectStore(host.directory, transport);
    stores.current.set(host.directory, current);
    return current;
  }, [host.directory]);
  useEffect(() => {
    void store.load();
  }, [store]);
  const resources = useMemo(() => new Map<ResourceKey, Resource>(), [store]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [recent, setRecent] = useState<Page[]>([]);
  const [agentId, chooseAgent] = useState("");
  const dev = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const work = useRef<HTMLDivElement>(null);
  const agent = host.agents.find((a) => a.id === agentId)?.id ?? host.agent;
  const { active, setActive } = host;
  const current = host.current;
  useEffect(() => {
    if (active) return;
    setRecent((prev) => [current, ...prev.filter((id) => id !== current)].slice(0, 20));
  }, [current, active]);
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
  function enterThreads() {
    setEditor(null);
    setActive(true);
  }
  function go(next: Page) {
    setEditor(null);
    setActive(false);
    host.open(next);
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
    go,
    back,
    edit: setEditor,
    agent,
    chooseAgent,
    resources,
    ask: (request) =>
      setEditor({ kind: "ask", request: { ...request, source: safeAttachment(request.source) } }),
    enterThreads,
    diagnose: (item) => {
      if (!item) return;
      setEditor({
        kind: "ask",
        request: {
          title: tx("AI 排障"),
          instruction: tx("根据所选输出分析可能原因，列出验证步骤和修复建议。"),
          source: safeAttachment({
            page: item.page,
            title: item.title,
            text: incidentSummary(item, relatedLogs(item, resources.get("logs")?.logs?.() ?? [])),
          }),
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
        else enterThreads();
      } else if (active) {
        return;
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
        (e.target === document.body || e.target === work.current)
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const index = devPages.indexOf(current);
        go(
          devPages[(index + devPages.length + (e.key === "ArrowLeft" ? -1 : 1)) % devPages.length],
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
          data-threads={active || undefined}
          data-os={host.mac ? "macos" : host.windows ? "windows" : undefined}
        >
          <TopBar enterThreads={enterThreads} />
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
              <Suspense fallback={<Loading />}>{active && <ThreadWorkbench />}</Suspense>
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
function TopBar({ enterThreads }: { enterThreads: () => void }) {
  const { host, go, back, guide, edit } = useDesk();
  const shortcut = host.mac ? "⌥ A" : "Alt+A";
  const aiLabel = tx("AI 工作台");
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
          onClick={enterThreads}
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
        aria-label={tx("搜索功能或文件")}
        title={tx("搜索功能或文件")}
        onClick={search}
      >
        <Icon name="search" size={15} />
        <span>{tx("搜索功能或文件")}</span>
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

function LaunchBar() {
  const { host, go } = useDesk();
  const pages = ["terminal", "run", "services", "logs", "branches"] as const;
  return (
    <div className="wb-launch">
      {pages.map((p) => {
        if (p === "run" && host.runButton) return <Fragment key={p}>{host.runButton}</Fragment>;
        const history = p === "branches";
        const label = history ? tx("Git 分支") : p === "terminal" ? tx("终端") : pageName(p);
        return (
          <button
            key={p}
            type="button"
            className={history ? "git-history-launcher" : undefined}
            aria-controls={history ? "workspace-run-dock" : undefined}
            aria-pressed={history ? !!host.closeHistory : host.current === p}
            onClick={() => (history && host.closeHistory ? host.closeHistory() : go(p))}
            title={pageName(p)}
            aria-label={label}
          >
            <Icon name={p} size={15} />
            <span>{label}</span>
          </button>
        );
      })}
      <ResourceReadings key={host.directory} directory={host.directory} />
    </div>
  );
}
function Foot() {
  const { host, go, back, store } = useDesk();
  const { saving } = useSyncExternalStore(store.subscribe, store.get);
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
      {host.active ? <span className="wb-fill" /> : <LaunchBar />}
      {saving && (
        <span className="wb-saving" role="status" title={tx("正在保存…")}>
          {tx("正在保存…")}
        </span>
      )}
      {host.active && (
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
      )}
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
