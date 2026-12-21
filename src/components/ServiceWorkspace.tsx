import { keyOf } from "../lib/log-center";
import { useState, useRef, useEffect, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../lib/i18n";
import { displayLocalPath } from "../lib/file-target";
import { Assist, useResource } from "./workbench/Bridge";
import { projectRunRootKey, relativeRunDirectory } from "../lib/useProjectRunSummary";
import type { JavaTask } from "../lib/java-build";
import { runLabel } from "../lib/run-tabs";
import type { Workspace } from "../lib/workspace";
import type { useRunTasks } from "../lib/useRunTasks";
import {
  serviceRoots,
  serviceError,
  newGroup,
  cloneGroup,
  ownedTask,
  replaceGroup,
  validateGroup,
  runServiceGroup,
  type ServiceGroup,
  type ServiceBook,
  type Service,
  type Phase,
  type Action,
  type RunProfile,
} from "../lib/service-groups";
import {
  serviceProbe,
  prepareService,
  initialService,
  type ServiceLibrary,
} from "../lib/service-runtime";
import { ToolbarIcon } from "./SidebarIcon";
import { ServiceMonitor, type StageEntry } from "./ServiceMonitor";
import { ServiceEditor } from "./ServiceEditor";

type Props = {
  active: boolean;
  directory?: string;
  workspace: Workspace | null;
  library: ServiceLibrary;
  runTasks: ReturnType<typeof useRunTasks>;
  logs: (groupId?: string, service?: string) => void;
  configure: (s: Service) => void;
  openUrl: (url: string) => void;
};
type Overrides = Record<string, Partial<Record<RunProfile, string>>>;

// A service ID survives edits. Never reuse an override for a different launch target.
// 修改服务时 ID 不变，临时变量不可跨启动目标复用。
function overrideKey(s: Service) {
  return JSON.stringify([s.id, s.directory, s.language, s.folder, s.manager, s.script]);
}
function choice(phase: Phase | undefined, task: JavaTask | undefined, busy: boolean) {
  const labels: Record<Phase, string> = {
    checking: tx("检查中"),
    starting: tx("正在启动"),
    waiting: tx("等待就绪"),
    running: tx("运行中"),
    stopping: tx("正在停止"),
    stopped: tx("已停止"),
    failed: tx("失败"),
    cancelled: tx("已取消"),
  };
  if (task?.running && !busy && (phase === "failed" || phase === "cancelled"))
    return { label: tx("仍在运行"), tone: "warn" };
  if (phase && (busy || phase === "failed" || phase === "cancelled"))
    return {
      label: labels[phase],
      tone: phase === "failed" ? "error" : phase === "running" ? "ok" : "warn",
    };
  if (task?.running) return { label: labels.running, tone: "ok" };
  if (task?.code) return { label: tx("退出码 {p0}", { p0: task.code }), tone: "error" };
  return { label: task ? labels.stopped : tx("未启动"), tone: "" };
}
export function ServiceWorkspace({
  active,
  directory,
  workspace,
  library,
  runTasks,
  logs,
  openUrl,
  configure,
}: Props) {
  const { snapshot: book } = library;
  const roots = useMemo(() => serviceRoots(workspace), [workspace]);
  const [group, setGroup] = useState<ServiceGroup>(() => book.groups[0] ?? newGroup());
  const [member, setMember] = useState(group.services[0]?.id);
  const [project, setProject] = useState("");
  const [profile, setProfile] = useState<RunProfile>("development");
  const [profiles, setProfiles] = useState<Overrides>({});
  const savedProfiles = useRef<Overrides>({});
  const [phases, setPhases] = useState<Record<string, Phase>>({});
  const [overview, setOverview] = useState(!!book.groups[0]?.services.length);
  const [history, setHistory] = useState<StageEntry[]>([]);
  const stage = (s: Service, phase: Phase) => {
    setPhases((old) => ({ ...old, [s.id]: phase }));
    const entry = { at: Date.now(), service: s.name, phase };
    setHistory((old) => [...old.slice(-79), entry]);
  };
  const [busy, setBusy] = useState<Action | "adding">();
  const [confirm, setConfirm] = useState<"force" | "delete">();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const controller = useRef<AbortController | null>(null);
  const saved = book.groups.find((g) => g.id === group.id);
  const dirty =
    saved !== group && (!!saved || group.services.length > 0 || group.name !== tx("新服务组"));
  const selected = group.services.find((s) => s.id === member) ?? group.services[0];
  const target =
    roots.find((r) => r.directory === project) ??
    roots.find(
      (r) => directory && projectRunRootKey(r.directory) === projectRunRootKey(directory),
    ) ??
    roots[0];
  const taskFor = (s: Service) => ownedTask(s, runTasks.tasks, book.bindings);
  const running = group.services.filter((s) => taskFor(s)?.running).length;
  const locked = !!busy || running > 0 || !runTasks.ready;
  const detail = () => ({
    strategy: group.strategy ?? "sequential",
    services: group.services
      .filter((s) => directory && relativeRunDirectory(directory, s.directory) !== null)
      .map((s) => ({
        name: s.name,
        port: s.port,
        language: s.language,
        running: !!taskFor(s)?.running,
        dependsOn: s.dependsOn.map(
          (id) => group.services.find((service) => service.id === id)?.name,
        ),
      })),
  });
  const attachment = () => ({
    page: "services" as const,
    title: group.name,
    text: JSON.stringify(detail()),
  });
  useResource("services", !!directory && group.services.length > 0, { attachment, detail });
  const variables = Object.fromEntries(
    group.services.map((s) => [s.id, profiles[overrideKey(s)]?.[profile] ?? ""]),
  );
  function editVariables(s: Service, text: string) {
    const key = overrideKey(s);
    const next = { ...profiles, [key]: { ...profiles[key], [profile]: text } };
    setProfiles(next);
    if (!dirty) savedProfiles.current = next;
  }
  function store(next: ServiceBook) {
    library.store(next);
    const targets = new Set(next.groups.flatMap((g) => g.services.map(overrideKey)));
    savedProfiles.current = Object.fromEntries(
      Object.entries(profiles).filter(([key]) => targets.has(key)),
    );
    setProfiles(savedProfiles.current);
  }
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!active) setConfirm(undefined);
  }, [active]);
  function clear() {
    setError("");
    setNotice("");
    setConfirm(undefined);
  }
  function edit(next: ServiceGroup) {
    clear();
    setGroup(next);
    setOverview(false);
    setHistory([]);
    setPhases({});
  }
  function select(next: ServiceGroup, monitor = !!next.services.length) {
    edit(next);
    setOverview(monitor);
    setProfiles(savedProfiles.current);
    setMember(next.services[0]?.id);
  }
  function update(patch: Partial<Service>) {
    if (locked || !selected) return;
    clear();
    setGroup((latest) => ({
      ...latest,
      services: latest.services.map((s) => (s.id === selected.id ? { ...s, ...patch } : s)),
    }));
    setPhases({});
  }
  function shift(delta: number) {
    const services = group.services.slice();
    const i = services.indexOf(selected);
    services.splice(i + delta, 0, ...services.splice(i, 1));
    edit({ ...group, services });
  }
  function remove() {
    const services = group.services
      .filter((s) => s !== selected)
      .map((s) => ({ ...s, dependsOn: s.dependsOn.filter((id) => id !== selected.id) }));
    edit({ ...group, services });
    setMember(services[0]?.id);
  }
  async function add() {
    if (!target || locked) return;
    clear();
    setBusy("adding");
    try {
      const s = await initialService(target);
      if (group.services.some((other) => other.name === s.name))
        s.name = (s.name + " · " + runLabel(s.language)).slice(0, 80);
      edit({ ...group, services: [...group.services, s] });
      setMember(s.id);
    } catch (e) {
      setError(serviceError(e));
    } finally {
      setBusy(undefined);
    }
  }
  function save(show = true) {
    try {
      validateGroup(group, roots);
      if (dirty || !saved) store(replaceGroup(book, group));
      if (show) {
        clear();
        setNotice(tx("服务组已保存。"));
      }
      return true;
    } catch (e) {
      setNotice("");
      setError(serviceError(e));
      return false;
    }
  }
  function discard() {
    try {
      const next = replaceGroup(book, group, true);
      store(next);
      select(next.groups[0] ?? newGroup());
    } catch (e) {
      setError(serviceError(e));
    }
  }
  async function stopMember(service: Service) {
    const task = taskFor(service);
    if (!task?.running || busy || controller.current) return;
    clear();
    setBusy("stop");
    stage(service, "stopping");
    try {
      await tStop(task, false);
    } catch (reason) {
      stage(service, "failed");
      setError(serviceError(reason));
    } finally {
      setBusy(undefined);
      runTasks.refresh();
    }
  }
  async function execute(action: Action) {
    if (controller.current || !!busy) return;
    clear();
    if ((action === "start" || action === "restart") && !save(false)) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(action);
    setOverview(true);
    setPhases({});
    try {
      await runServiceGroup(
        { group, roots, bindings: book.bindings, variables, action, signal: abort.signal },
        {
          tasks: () => invoke<JavaTask[]>("project_task_list"),
          probe: serviceProbe,
          prepare: (service, environment) =>
            prepareService(service, environment, action === "restart"),
          stop: tStop,
          now: () => performance.now(),
          wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          phase: stage,
          link: (s, t) => {
            library.link(s, t);
            runTasks.refresh();
          },
        },
      );
      setNotice(
        action === "stop" || action === "force" ? tx("服务组已停止。") : tx("服务组已启动。"),
      );
    } catch (e) {
      setError(serviceError(e));
    } finally {
      controller.current = null;
      setBusy(undefined);
      runTasks.refresh();
    }
  }
  if (library.error)
    return (
      <div hidden={!active} className="flow-error" role="alert">
        {tx("服务组配置无法读取，原数据已保留。")}
      </div>
    );
  const primaryDisabled = !!busy || !group.services.length || !runTasks.ready;
  return (
    <section hidden={!active} className="service-workbench" aria-label={tx("服务组")}>
      <div className="flow-line service-tools">
        <Assist
          title={tx("分析编排")}
          disabled={!group.services.length || !!busy}
          request={() => ({
            title: tx("分析编排"),
            instruction: tx("核对服务依赖、端口冲突和启动顺序。不要执行命令。"),
            source: attachment(),
          })}
        />
        <select
          value={group.id}
          disabled={!!busy || dirty}
          aria-label={tx("选择服务组")}
          onChange={(e) => {
            const next = book.groups.find((g) => g.id === e.target.value);
            if (next) select(next);
          }}
        >
          {!saved && <option value={group.id}>{group.name || tx("新服务组")}</option>}
          {book.groups.map((g) => (
            <option value={g.id} key={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <button disabled={!!busy || dirty} onClick={() => select(newGroup())}>
          <ToolbarIcon name="plus" />
          {tx("新建组")}
        </button>
        <button
          disabled={!!busy || dirty || !saved}
          onClick={() => select(cloneGroup(group), false)}
        >
          {tx("复制组")}
        </button>
        <button className="primary" disabled={locked || !dirty} onClick={() => save()}>
          {tx("保存")}
        </button>
        {dirty ? (
          <button
            disabled={!!busy}
            onClick={() => select(saved ?? book.groups[0] ?? newGroup(), false)}
          >
            {tx("放弃更改")}
          </button>
        ) : (
          <button disabled={locked || !saved} onClick={() => setConfirm("delete")}>
            {tx("删除组")}
          </button>
        )}
        <button
          className="push-end"
          disabled={!group.services.length || !!busy}
          onClick={() => setOverview((v) => !v)}
        >
          {overview ? tx("编辑编排") : tx("服务状态")}
        </button>
        <button onClick={() => logs(saved?.id)}>
          <ToolbarIcon name="logs" />
          {tx("聚合日志")}
        </button>
      </div>
      <div className="flow-line service-run-controls">
        <label>
          {tx("组名")}
          <input
            value={group.name}
            disabled={locked}
            maxLength={80}
            onChange={(e) => edit({ ...group, name: e.target.value })}
          />
        </label>
        <select
          disabled={!!busy}
          aria-label={tx("启动环境")}
          value={profile}
          onChange={(e) => setProfile(e.target.value as RunProfile)}
        >
          <option value="development">{tx("开发环境")}</option>
          <option value="test">{tx("测试环境")}</option>
        </select>
        <select
          aria-label={tx("启动策略")}
          disabled={locked}
          value={group.strategy ?? "sequential"}
          onChange={(e) =>
            edit({ ...group, strategy: e.target.value === "parallel" ? "parallel" : "sequential" })
          }
        >
          <option value="sequential">{tx("依次启动")}</option>
          <option value="parallel">{tx("并行启动")}</option>
        </select>
        <small>{tx("{p0}/{p1} 运行中", { p0: running, p1: group.services.length })}</small>
        {busy && busy !== "adding" ? (
          <button className="push-end" onClick={() => controller.current?.abort()}>
            {tx("取消后续操作")}
          </button>
        ) : (
          <div className="flow-line push-end service-run-actions">
            <button
              className="flow-submit"
              disabled={primaryDisabled || running === group.services.length}
              onClick={() => void execute("start")}
            >
              <ToolbarIcon name="play" />
              {dirty ? tx("保存并启动") : tx("一键启动")}
            </button>
            <button disabled={primaryDisabled || !running} onClick={() => void execute("restart")}>
              {tx("重启")}
            </button>
            <button disabled={primaryDisabled || !running} onClick={() => void execute("stop")}>
              {tx("停止")}
            </button>
            {running > 0 && (
              <button disabled={primaryDisabled} onClick={() => setConfirm("force")}>
                {tx("强制停止")}
              </button>
            )}
          </div>
        )}
      </div>
      {(error || runTasks.error) && (
        <div role="alert" className="flow-error">
          {error || serviceError(runTasks.error)}
        </div>
      )}
      {confirm && (
        <div className="flow-line service-confirm" role="alert">
          <span>
            {confirm === "force"
              ? tx("强制结束此组启动的所有进程？未写入的数据可能丢失。")
              : tx("删除服务组 {p0}？项目和运行配置将保留。", { p0: group.name })}
          </span>
          <button className="push-end" onClick={() => setConfirm(undefined)}>
            {tx("取消")}
          </button>
          <button
            className="danger"
            disabled={!!busy || !runTasks.ready || (confirm === "delete" && !!running)}
            onClick={() => (confirm === "delete" ? discard() : void execute("force"))}
          >
            {tx("确认")}
          </button>
        </div>
      )}
      {notice && !error && (
        <div className="service-notice" role="status">
          {notice}
        </div>
      )}
      <div className="service-split">
        <section className="service-list">
          <div className="flow-line">
            <select
              disabled={locked || !target}
              aria-label={tx("选择服务项目")}
              title={target ? displayLocalPath(target.directory) : ""}
              value={target?.directory ?? ""}
              onChange={(e) => setProject(e.target.value)}
            >
              {!target && <option value="">{tx("请先添加本地项目")}</option>}
              {roots.map((r) => (
                <option value={r.directory} key={r.directory}>
                  {r.label} · {displayLocalPath(r.directory)}
                </option>
              ))}
            </select>
            <button
              disabled={locked || !target || group.services.length >= 12}
              onClick={() => void add()}
            >
              <ToolbarIcon name="plus" />
              {tx("添加服务")}
            </button>
          </div>
          <small>
            {group.strategy === "parallel"
              ? tx("依赖就绪后每批最多并行启动 4 个服务，失败后停止后续批次。")
              : tx("按列表顺序启动，优先满足依赖。停止时顺序相反。")}
          </small>
          <div className="service-rows">
            {!selected && (
              <div className="flow-empty">
                <ToolbarIcon name="services" />
                <strong>{tx("添加第一个服务")}</strong>
                <span>{tx("从当前工作区选择项目或工作树。")}</span>
              </div>
            )}
            {group.services.map((s, i) => {
              const status = choice(phases[s.id], taskFor(s), !!busy);
              return (
                <button
                  key={s.id}
                  aria-pressed={s === selected}
                  onClick={() => setMember(s.id)}
                  title={displayLocalPath(s.directory)}
                >
                  <span>{i + 1}</span>
                  <ToolbarIcon name={s.language} />
                  <span className="service-label">
                    <b>{s.name || "—"}</b>
                    <small>
                      {runLabel(s.language)}
                      {s.script ? " · " + s.script : ""}
                      {s.port ? " · " + s.port : ""}
                      {s.dependsOn.length
                        ? " ← " +
                          s.dependsOn
                            .map((id) => group.services.find((v) => v.id === id)?.name)
                            .join(", ")
                        : ""}
                    </small>
                  </span>
                  <span className="flow-pill" data-status={status.tone}>
                    {status.label}
                  </span>
                </button>
              );
            })}
          </div>
          {selected && (
            <div className="flow-line">
              <button disabled={locked || group.services[0] === selected} onClick={() => shift(-1)}>
                {tx("上移")}
              </button>
              <button
                disabled={locked || group.services.at(-1) === selected}
                onClick={() => shift(1)}
              >
                {tx("下移")}
              </button>
              <button
                disabled={!saved || !book.bindings[selected.id] || !taskFor(selected)}
                title={tx("此服务日志")}
                aria-label={tx("此服务日志")}
                onClick={() => logs(saved?.id, keyOf(book.bindings[selected.id]))}
              >
                <ToolbarIcon name="logs" />
              </button>
              <button className="push-end" disabled={locked} onClick={remove}>
                {tx("移除服务")}
              </button>
            </div>
          )}
        </section>
        {selected && overview ? (
          <ServiceMonitor
            key={group.id}
            openUrl={openUrl}
            group={group}
            active={active}
            busy={!!busy || !runTasks.ready}
            current={taskFor}
            selected={selected.id}
            select={setMember}
            status={(s) => choice(phases[s.id], taskFor(s), !!busy)}
            label={(phase) => choice(phase, undefined, true).label}
            history={history}
            logs={(s) => logs(saved?.id, keyOf(book.bindings[s.id]))}
            stop={(s) => void stopMember(s)}
          />
        ) : selected ? (
          <ServiceEditor
            key={selected.id}
            services={group.services}
            service={selected}
            roots={roots}
            active={active}
            locked={locked}
            variables={variables[selected.id] ?? ""}
            setVariables={(text) => editVariables(selected, text)}
            update={update}
            configure={configure}
          />
        ) : (
          <div className="flow-empty">
            <strong>{tx("一组服务，一次启动")}</strong>
            <span>{tx("Java 和 Python 复用运行面板中保存的配置。前端可按子目录选择脚本。")}</span>
            <span>{tx("仅启动可信项目。运行中的服务不会随面板关闭而停止。")}</span>
          </div>
        )}
      </div>
    </section>
  );
}
function tStop(task: JavaTask, force: boolean) {
  return invoke<void>("java_stop", { id: task.spec.id, generation: task.generation, force });
}
