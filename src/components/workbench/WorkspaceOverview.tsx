import { useEffect, useRef, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { localizeMessage, tx } from "../../lib/i18n";
import { displayLocalPath } from "../../lib/file-target";
import { sessionRosters, type Project, type Worktree, type Workspace } from "../../lib/workspace";
import type { TerminalStatus } from "../../lib/ssh";
import { usagePercent, type Resources } from "../../lib/task-usage";
import type { SidebarMenu } from "../Sidebar";
import type { SessionControls } from "../TerminalView";
import { SessionIcon } from "../SidebarIcon";
import { useDesk } from "./Bridge";
import { Btn, CardTitle, Head } from "./Common";
import { Icon, pageName } from "./Icons";

function Machine({ directory }: { directory: string }) {
  const { host } = useDesk();
  const [values, show] = useState<(number | null)[]>([null, null, null]);
  const [error, fail] = useState("");
  useEffect(() => {
    if (host.active) return;
    let previous: Resources["cpu"] = null;
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false,
      busy = false;
    async function poll() {
      clearTimeout(timer);
      if (document.hidden) {
        previous = null;
        return;
      }
      if (disposed || busy) return;
      busy = true;
      try {
        const data = await invoke<Resources>("workbench_resources", {
          directory: directory || null,
        });
        if (disposed || document.hidden) return;
        show([
          usagePercent(data.cpu, previous),
          usagePercent(data.memory),
          usagePercent(data.disk),
        ]);
        previous = data.cpu;
        fail("");
      } catch (reason) {
        previous = null;
        if (!disposed) {
          fail(localizeMessage(reason));
          show([null, null, null]);
        }
      } finally {
        busy = false;
        if (!disposed && !document.hidden) timer = setTimeout(poll, 2000);
      }
    }
    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [host.active, directory]);
  return (
    <section className="wb-card">
      <CardTitle
        title={tx("工作区资源")}
        actions={<small className="wb-green">● {tx("本机")}</small>}
      />
      <div className="wb-pad wb-stack wb-resources">
        {["CPU", tx("内存"), tx("磁盘")].map((name, i) => (
          <div key={name} title={i === 2 ? displayLocalPath(directory) : undefined}>
            <span>{name}</span>
            <b>{values[i] === null ? "—" : values[i] + "%"}</b>
            <progress aria-label={name} max={100} value={values[i] ?? 0} />
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
        <small>{tx("CPU 和内存为整机占用，磁盘按当前目录所在卷计算。")}</small>
      </div>
    </section>
  );
}

interface Props {
  workspace: Workspace;
  controls: SessionControls;
  statuses: Record<string, TerminalStatus>;
  creating: boolean;
  add: (batch: boolean) => void;
  addDirectory: () => void;
  settings: () => void;
  menu: (args: SidebarMenu) => void;
  create: (project: Project) => void;
  discover: () => Promise<void>;
  close: () => void;
}
export function WorkspaceOverview({
  workspace,
  controls,
  statuses,
  creating,
  add,
  addDirectory,
  settings,
  menu,
  create,
  discover,
  close,
}: Props) {
  const { host, go } = useDesk();
  const ref = useRef<HTMLElement>(null);
  const [pending, changing] = useState("");
  const [feedback, setFeedback] = useState("");
  const [error, fail] = useState("");
  const group = workspace.groups?.find((g) => g.id === workspace.selectedWorkspace);
  const scope = workspace.selectedWorkspace ?? "local";
  const projects = workspace.projects.filter((p) => (p.workspaceId ?? "local") === scope);
  const selected = projects.find((p) => p.id === workspace.selectedProject);
  const sessions = sessionRosters(workspace)
    .filter((r) => r.workspaceId === scope)
    .flatMap((r) =>
      r.sessions.map((s) => {
        const owner = projects.find((p) => p.id === r.projectId);
        const tree = owner?.worktrees?.find((t) => t.id === s.worktreeId);
        return {
          s,
          label: [r.connection?.name ?? owner?.name, tree?.name].filter(Boolean).join(" / "),
        };
      }),
    );
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  const statusLabel: Record<TerminalStatus, string> = {
    running: tx("运行中"),
    idle: tx("未运行"),
    disconnected: tx("已断开"),
    suspended: tx("会话已分离"),
    starting: tx("正在启动"),
    exited: tx("已退出"),
    closing: tx("正在关闭"),
  };
  const run = async (id: string, job: () => Promise<void>) => {
    if (pending) return;
    changing(id);
    setFeedback("");
    fail("");
    try {
      await job();
    } catch (reason) {
      fail(localizeMessage(reason));
    } finally {
      changing("");
    }
  };
  function row(project: Project, tree?: Worktree) {
    const path = displayLocalPath(tree?.path ?? project.directory);
    const current =
      selected === project && (workspace.selectedWorktree ?? null) === (tree?.id ?? null);
    const missing = tree ? tree.missing : project.directoryMissing;
    const more = (event: MouseEvent) => {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      menu({
        kind: tree ? "worktree" : "project",
        id: tree?.id ?? project.id,
        project: project.id,
        x: event.clientX || rect.right,
        y: event.clientY || rect.top,
      });
    };
    return (
      <div
        key={tree?.id ?? project.id}
        className="wb-overview-item"
        data-tree={!!tree || undefined}
        onContextMenu={more}
      >
        <Icon name={tree ? "branches" : "files"} size={20} />
        <div className="wb-flex">
          <b className="wb-truncate">{tree?.branch || tree?.name || project.name}</b>
          <small title={path} className="wb-truncate">
            {tree ? "Worktree · " : ""}
            {path}
          </small>
        </div>
        <Btn
          tone={current ? "blue" : "bare"}
          disabled={missing}
          onClick={() => host.selectProject(project.id, tree?.id)}
        >
          {missing ? tx("目录不存在") : current ? tx("当前项目") : tree ? tx("切换") : tx("打开")}
        </Btn>
        <Btn tone="bare" aria-label={tx("更多操作")} title={tx("更多操作")} onClick={more}>
          •••
        </Btn>
      </div>
    );
  }
  const links = [
    ["ssh", tx("远程终端与文件")],
    ["database", tx("关系型与文档数据库")],
    ["redis", tx("键值与集合")],
    ["agents", tx("本地 CLI 和 Hooks")],
    ["parallel", tx("独立工作目录与任务")],
  ] as const;
  return (
    <section
      tabIndex={-1}
      ref={ref}
      className="wb-overview wb-panel wb-stack"
      aria-label={pageName("workspace")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(".context-menu")) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <Head page="workspace" detail={host.workspace}>
        <Btn icon="files" onClick={addDirectory}>
          {tx("目录工作区")}
        </Btn>
        {!group?.directoryRoot && <Btn onClick={() => add(true)}>{tx("批量添加项目")}</Btn>}
        <Btn tone="blue" icon={group?.directoryRoot ? "open" : "plus"} onClick={() => add(false)}>
          {group?.directoryRoot ? tx("打开根目录") : tx("添加项目")}
        </Btn>
        <Btn icon="settings" tone="bare" title={tx("管理工作区")} onClick={settings} />
        <Btn icon="close" tone="bare" title={tx("关闭")} onClick={close} />
      </Head>
      <div className="wb-overview-layout">
        <div className="wb-stack">
          <section className="wb-card wb-overview-projects">
            <CardTitle
              title={tx("工作区项目")}
              actions={
                selected &&
                !selected.directoryMissing && (
                  <Btn
                    icon="branches"
                    disabled={creating}
                    tone="bare"
                    onClick={() => create(selected)}
                  >
                    {tx("新建 Worktree")}
                  </Btn>
                )
              }
            />
            <div className="wb-overview-list">
              {projects.map((p) => (
                <div key={p.id}>
                  {row(p)}
                  {p.worktrees?.map((t) => row(p, t))}
                </div>
              ))}
              {!projects.length && <p className="wb-pad">{tx("此工作区还没有项目。")}</p>}
            </div>
          </section>
          <section className="wb-card wb-overview-sessions">
            <CardTitle
              title={tx("后台会话")}
              actions={
                <Btn
                  disabled={!!pending}
                  tone="bare"
                  icon="refresh"
                  onClick={() =>
                    void run("discover", async () => {
                      await discover();
                      setFeedback(tx("已刷新后台会话。"));
                    })
                  }
                >
                  {tx("发现会话")}
                </Btn>
              }
            />
            {feedback && (
              <p className="wb-pad wb-green" role="status">
                {feedback}
              </p>
            )}
            {error && (
              <p className="wb-pad wb-error-text" role="alert">
                {error}
              </p>
            )}
            <div className="wb-overview-list">
              {sessions.map(({ s, label }) => {
                const state = statuses[s.id] ?? "idle";
                const toggle = state === "running" || state === "suspended";
                return (
                  <div key={s.id} className="wb-overview-item" data-session-state={state}>
                    {s.ssh ? <Icon name="ssh" size={20} /> : <SessionIcon agent={s.agent} />}
                    <div className="wb-flex">
                      <b className="wb-truncate">{s.name}</b>
                      <small className="wb-truncate">
                        <span>{statusLabel[state]}</span>
                        {label ? " · " + label : ""}
                      </small>
                    </div>
                    {toggle && (
                      <Btn
                        disabled={!!pending}
                        icon={state === "running" ? "pause" : "play"}
                        onClick={() =>
                          void run(s.id, async () => {
                            const change = controls.get(s.id);
                            if (!change) throw Error(tx("此会话已关闭。"));
                            const problem = await change(state === "running");
                            if (problem) throw Error(problem);
                          })
                        }
                      >
                        {state === "running" ? tx("分离会话") : tx("重新连接")}
                      </Btn>
                    )}
                    <Btn
                      icon="open"
                      tone="bare"
                      title={tx("打开会话")}
                      disabled={!!pending}
                      onClick={() => host.focusSession(s.id)}
                    />
                  </div>
                );
              })}
              {!sessions.length && <p className="wb-pad">{tx("此工作区暂无后台会话。")}</p>}
            </div>
          </section>
        </div>
        <div className="wb-stack">
          <Machine key={host.directory} directory={host.directory} />
          <section className="wb-card wb-overview-links">
            <CardTitle title={tx("连接分类")} />
            {links.map(([id, text]) => (
              <button className="wb-overview-item" key={id} type="button" onClick={() => go(id)}>
                <Icon name={id} size={19} />
                <div className="wb-flex">
                  <b>{pageName(id)}</b>
                  <small>{text}</small>
                </div>
                <Icon name="next" />
              </button>
            ))}
          </section>
        </div>
      </div>
    </section>
  );
}
