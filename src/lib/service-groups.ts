import { tx } from "./i18n.ts";
import { projectRunRootKey } from "./useProjectRunSummary.ts";
import { runLanguages, taskLanguage, isProjectLaunch, type RunLanguage } from "./run-tabs.ts";
import { javaError, parseJavaEnvironment, type JavaTask } from "./java-build.ts";
import { pythonError } from "./python-run.ts";
import { frontendError } from "./frontend-run.ts";
import type { Workspace } from "./workspace.ts";

export type Service = {
  id: string;
  name: string;
  directory: string;
  language: RunLanguage;
  folder: string;
  manager: string;
  script: string;
  dependsOn: string[];
  port: number;
  path: string;
  timeout: number;
};
export type ServiceGroup = {
  id: string;
  name: string;
  services: Service[];
  strategy?: "sequential" | "parallel";
};
export type Binding = { id: string; generation: string };
export type ServiceBook = {
  groups: ServiceGroup[];
  bindings: Record<string, Binding>;
  previousRuns?: (Binding & { service: string })[];
};
export const serviceBookPrefix = "ubench.services.v1.";
// Match the host's completed-task replay window. Stopping always uses only the current binding.
// 与宿主已完成任务的回放数量一致，停止任务时仍只使用当前绑定。
const completedLimit = 32;
export function linkService(book: ServiceBook, service: Service, task: JavaTask): ServiceBook {
  const old = book.bindings[service.id];
  const binding = { id: task.spec.id, generation: task.generation };
  const next = { ...book, bindings: { ...book.bindings, [service.id]: binding } };
  if (old && (old.id !== binding.id || old.generation !== binding.generation))
    next.previousRuns = [{ ...old, service: service.id }, ...(book.previousRuns ?? [])].slice(
      0,
      completedLimit,
    );
  return next;
}
export type RunProfile = "development" | "test";
export type Action = "start" | "restart" | "stop" | "force";
export type Phase =
  "checking" | "starting" | "waiting" | "running" | "stopping" | "stopped" | "failed" | "cancelled";
export type Selection = { directory: string; label: string };

export function serviceRoots(workspace: Workspace | null): Selection[] {
  if (!workspace) return [];
  const result = new Map<string, Selection>();
  for (const p of workspace.projects) {
    if ((p.workspaceId ?? "local") !== (workspace.selectedWorkspace ?? "local")) continue;
    if (!p.directoryMissing)
      result.set(projectRunRootKey(p.directory), { directory: p.directory, label: p.name });
    for (const w of p.worktrees ?? []) {
      if (!w.missing)
        result.set(projectRunRootKey(w.path), {
          directory: w.path,
          label: p.name + " / " + w.name,
        });
    }
  }
  return [...result.values()];
}
export function newGroup(): ServiceGroup {
  return { id: crypto.randomUUID(), name: tx("新服务组"), services: [] };
}
export function newService(root: Selection, language: RunLanguage): Service {
  return {
    id: crypto.randomUUID(),
    name: root.label,
    directory: root.directory,
    language,
    folder: ".",
    manager: "",
    script: "",
    dependsOn: [],
    port: 0,
    path: "",
    timeout: 60,
  };
}
export function cloneGroup(group: ServiceGroup): ServiceGroup {
  const ids = new Map(group.services.map((s) => [s.id, crypto.randomUUID()]));
  return {
    ...newGroup(),
    ...(group.strategy ? { strategy: group.strategy } : {}),
    name: tx("{p0} 副本", { p0: group.name.slice(0, 60) }),
    services: group.services.map((s) => ({
      ...s,
      id: ids.get(s.id)!,
      dependsOn: s.dependsOn.map((id) => ids.get(id)!),
    })),
  };
}
export function serviceRoot(service: Service) {
  if (service.language !== "frontend" || service.folder === ".")
    return projectRunRootKey(service.directory);
  return projectRunRootKey(service.directory.replace(/[\\/]+$/, "") + "/" + service.folder);
}
function identity(service: Service) {
  return JSON.stringify([
    serviceRoot(service),
    service.language,
    service.language === "frontend" ? service.script : "",
  ]);
}

export function matchesService(service: Service, task: JavaTask) {
  return (
    projectRunRootKey(task.task.root) === serviceRoot(service) &&
    taskLanguage(task) === service.language &&
    (service.language !== "frontend" ||
      task.task.action === "frontend:install" ||
      task.task.action === "frontend:run|" + service.script)
  );
}
export function ownedTask(service: Service, tasks: JavaTask[], bindings: ServiceBook["bindings"]) {
  const linked = bindings[service.id];
  return (
    linked &&
    tasks.find(
      (t) =>
        t.spec.id === linked.id &&
        t.generation === linked.generation &&
        isProjectLaunch(t) &&
        matchesService(service, t),
    )
  );
}

export function serviceOrder(group: ServiceGroup): Service[] {
  const ordered: Service[] = [];
  const seen = new Set<string>();
  const pending = group.services.slice();
  while (pending.length) {
    const index = pending.findIndex((s) => s.dependsOn.every((d) => seen.has(d)));
    if (index === -1) throw Error(tx("服务依赖不存在或形成循环，请调整依赖关系。"));
    const [next] = pending.splice(index, 1);
    ordered.push(next);
    seen.add(next.id);
  }
  return ordered;
}

function validId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[a-zA-Z0-9][\w-]{0,99}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value)
  );
}
function validName(value: unknown, limit = 80): value is string {
  return (
    typeof value === "string" && !!value.trim() && value.length <= limit && !/[\r\n\0]/.test(value)
  );
}
export function validateGroup(group: ServiceGroup, roots?: Selection[]) {
  if (
    !validId(group?.id) ||
    !validName(group.name) ||
    (group.strategy !== undefined &&
      group.strategy !== "sequential" &&
      group.strategy !== "parallel") ||
    !Array.isArray(group.services) ||
    !group.services.length ||
    group.services.length > 12
  ) {
    throw Error(tx("请填写服务组名称，并添加 1 到 12 个服务。"));
  }
  const names = new Set<string>(),
    ports = new Set<number>(),
    ids = new Set<string>(),
    tasks = new Set<string>();
  for (const s of group.services) {
    if (
      !validId(s?.id) ||
      typeof s.folder !== "string" ||
      typeof s.script !== "string" ||
      typeof s.manager !== "string" ||
      ids.has(s.id) ||
      !validName(s.name) ||
      names.has(s.name.trim()) ||
      !runLanguages.includes(s.language) ||
      !validName(s.directory, 4096) ||
      !Array.isArray(s.dependsOn) ||
      s.dependsOn.length > 11 ||
      !s.dependsOn.every(validId) ||
      new Set(s.dependsOn).size !== s.dependsOn.length
    ) {
      throw Error(tx("请检查服务名称和项目。组内的服务名称不能重复。"));
    }
    if (roots && !roots.some((v) => v.directory === s.directory))
      throw Error(tx("找不到 {p0} 对应的项目，请重新选择。", { p0: s.name }));
    if (
      s.language === "frontend" &&
      (s.script.startsWith("-") ||
        !["npm", "pnpm", "yarn", "bun"].includes(s.manager) ||
        !validName(s.folder, 1024) ||
        (s.folder !== "." && s.folder.split(/[\\/]/).some((v) => !v || v === "." || v === "..")) ||
        !validName(s.script, 256) ||
        !validName(s.manager, 64))
    ) {
      throw Error(tx("请为 {p0} 选择前端目录、包管理器和脚本。", { p0: s.name }));
    }
    if (
      !Number.isInteger(s.port) ||
      s.port < 0 ||
      s.port > 65535 ||
      (s.port > 0 && ports.has(s.port))
    ) {
      throw Error(tx("请填写 1 到 65535 之间的端口，组内端口不能重复。"));
    }
    if (
      !Number.isInteger(s.timeout) ||
      s.timeout < 1 ||
      s.timeout > 600 ||
      typeof s.path !== "string" ||
      s.path.length > 512 ||
      (s.path && (!s.port || !/^\/(?!\/)[^\s\\#\0]*$/.test(s.path)))
    ) {
      throw Error(tx("健康检查需要端口和以 / 开头的本机路径，超时时间为 1 到 600 秒。"));
    }
    if (tasks.has(identity(s))) throw Error(tx("同一项目不能重复添加相同的运行任务。"));
    names.add(s.name.trim());
    ids.add(s.id);
    ports.add(s.port);
    tasks.add(identity(s));
  }
  return serviceOrder(group);
}

export function readServiceBook(text: string | null): ServiceBook {
  if (text === null) return { groups: [], bindings: {} };
  const book: ServiceBook = JSON.parse(text);
  if (
    !Array.isArray(book?.groups) ||
    book.groups.length > 40 ||
    !book.bindings ||
    typeof book.bindings !== "object" ||
    Array.isArray(book.bindings)
  )
    throw Error("SERVICE_STORE");
  const ids = new Set<string>();
  for (const group of book.groups) {
    validateGroup(group);
    for (const entry of [group, ...group.services]) {
      if (ids.has(entry.id)) throw Error("SERVICE_STORE");
      ids.add(entry.id);
    }
  }
  for (const [id, binding] of Object.entries(book.bindings)) {
    if (!ids.has(id) || !validId(binding?.id) || !validId(binding.generation))
      throw Error("SERVICE_STORE");
  }
  if (
    book.previousRuns !== undefined &&
    (!Array.isArray(book.previousRuns) ||
      book.previousRuns.length > completedLimit ||
      book.previousRuns.some(
        (r) => !ids.has(r?.service) || !validId(r?.id) || !validId(r?.generation),
      ))
  )
    throw Error("SERVICE_STORE");
  return book;
}

export function replaceGroup(book: ServiceBook, group: ServiceGroup, remove = false): ServiceBook {
  const groups = book.groups.filter((g) => g.id !== group.id);
  if (!remove) {
    if (groups.length >= 40 || groups.some((g) => g.name.trim() === group.name.trim()))
      throw Error(tx("请使用不同的服务组名称。每个工作区最多 40 组。"));
    groups.unshift(group);
  }
  const living = new Set(groups.flatMap((g) => g.services.map((s) => s.id)));
  const previousRuns = book.previousRuns?.filter((run) => living.has(run.service));
  return {
    groups,
    ...(previousRuns?.length ? { previousRuns } : {}),
    bindings: Object.fromEntries(Object.entries(book.bindings).filter(([id]) => living.has(id))),
  };
}

export function serviceError(reason: unknown) {
  const text = reason instanceof Error ? reason.message : String(reason);
  if (text === "SERVICE_PROBE_INVALID")
    return tx("健康检查需要端口和以 / 开头的本机路径，超时时间为 1 到 600 秒。");
  if (text.includes("PYTHON_")) return pythonError(text);
  if (text.includes("FRONTEND_")) return frontendError(text);
  return javaError(text);
}

export type Probe = { ready: boolean; status: number | null };
type Hooks = {
  tasks: () => Promise<JavaTask[]>;
  prepare: (
    service: Service,
    environment: Record<string, string>,
  ) => Promise<() => Promise<JavaTask>>;
  stop: (task: JavaTask, force: boolean) => Promise<void>;
  probe: (service: Service, available: boolean, budgetMs?: number) => Promise<Probe>;
  phase: (service: Service, phase: Phase) => void;
  link: (service: Service, task: JavaTask) => void;
  wait: (ms: number) => Promise<void>;
  now: () => number;
};
type Plan = {
  group: ServiceGroup;
  roots: Selection[];
  bindings: ServiceBook["bindings"];
  variables: Record<string, string>;
  action: Action;
  signal: AbortSignal;
};

export async function runServiceGroup(plan: Plan, host: Hooks) {
  const { group, action, signal, roots } = plan;
  const stopOnly = action === "stop" || action === "force";
  const order = validateGroup(group, stopOnly ? undefined : roots);
  const bindings = { ...plan.bindings };
  const starters = new Map<string, () => Promise<JavaTask>>();
  let current: Service | undefined;
  let failure: { service: Service; reason: unknown } | undefined;
  function check() {
    if (failure) throw failure.reason;
    if (signal.aborted) throw Error(tx("已取消后续操作，已经启动的服务保留运行。"));
  }
  function select(service: Service, phase: Phase) {
    check();
    current = service;
    host.phase(service, phase);
  }
  function active(s: Service, tasks: JavaTask[]) {
    const task = ownedTask(s, tasks, bindings);
    return task?.running ? task : undefined;
  }
  function conflict(s: Service, tasks: JavaTask[]) {
    if (tasks.some((t) => t.running && matchesService(s, t) && t !== active(s, tasks))) {
      throw Error(tx("已有其他任务占用此运行配置。请在运行面板中检查，原任务未受影响。"));
    }
  }
  async function available(s: Service) {
    if (s.port && !(await host.probe(s, true)).ready)
      throw Error(tx("端口 {p0} 已占用或不可用。", { p0: s.port }));
  }
  const started: Service[] = [];
  function verifyStarted(tasks: JavaTask[]) {
    check();
    for (const service of started) {
      if (!active(service, tasks)) throw Error(tx("依赖服务 {p0} 已退出。", { p0: service.name }));
    }
  }
  async function ready(s: Service) {
    const until = host.now() + s.timeout * 1000;
    select(s, "waiting");
    let lastStatus: number | null = null;
    while (host.now() < until) {
      check();
      const remaining = Math.ceil(until - host.now());
      if (remaining <= 0) break;
      const state = s.port ? await host.probe(s, false, remaining) : { ready: true, status: null };
      if (!s.port) await host.wait(350);
      check();
      const onTime = host.now() <= until;
      if (onTime && !state.ready) lastStatus = state.status ?? lastStatus;
      const latest = await host.tasks();
      verifyStarted(latest);
      if (!active(s, latest)) throw Error(tx("进程已退出。请在聚合日志中检查启动输出。"));
      if (state.ready && onTime) return;
      const delay = Math.min(450, until - host.now());
      if (delay <= 0) break;
      await host.wait(delay);
    }
    throw Error(
      lastStatus
        ? tx("健康检查超时，最后一次返回 HTTP {p0}。", { p0: lastStatus })
        : s.path
          ? tx("健康检查超时，请检查路径 {p0} 和服务响应时间。", { p0: s.path })
          : tx("等待端口就绪超时，请检查服务监听地址和端口。"),
    );
  }
  try {
    if (!stopOnly) {
      const snapshot = await host.tasks();
      // Check every target before starting anything or stopping a healthy group for a restart.
      // 在启动服务或重启正常运行的组之前，先检查所有目标。
      for (const s of order) {
        select(s, "checking");
        conflict(s, snapshot);
        if (!active(s, snapshot)) await available(s);
        const variables = parseJavaEnvironment(plan.variables[s.id] ?? "");
        starters.set(s.id, await host.prepare(s, variables));
      }
    }
    if (action !== "start") {
      for (const s of [...order].reverse()) {
        select(s, "stopping");
        const task = active(s, await host.tasks());
        if (task) {
          check();
          await host.stop(task, action === "force");
          const until = host.now() + 6000;
          while (active(s, await host.tasks())) {
            check();
            if (host.now() >= until) throw Error(tx("进程尚未退出，请检查日志或选择强制停止。"));
            await host.wait(200);
          }
        }
        select(s, "stopped");
      }
      if (stopOnly) return;
    }
    async function start(s: Service) {
      select(s, "starting");
      const snapshot = await host.tasks();
      conflict(s, snapshot);
      verifyStarted(snapshot);
      if (!active(s, snapshot)) {
        await available(s);
        if (s.port && started.length) verifyStarted(await host.tasks());
        check();
        const launched = await starters.get(s.id)!();
        bindings[s.id] = { id: launched.spec.id, generation: launched.generation };
        host.link(s, launched);
      }
      await ready(s);
      select(s, "running");
    }
    const waiting = new Set(order);
    const complete = new Set<string>();
    while (waiting.size) {
      // Freeze ready dependencies until the batch settles so a slow snapshot cannot miss a sibling.
      // 同一批次共享已就绪的依赖列表，避免慢返回的快照误判同批服务已退出。
      const batch = [...waiting]
        .filter((s) => s.dependsOn.every((id) => complete.has(id)))
        .slice(0, group.strategy === "parallel" ? 4 : 1);
      await Promise.all(
        batch.map(async (service) => {
          try {
            await start(service);
          } catch (reason) {
            if (!failure) failure = { service, reason };
            else host.phase(service, "cancelled");
          }
        }),
      );
      if (failure) {
        current = failure.service;
        throw failure.reason;
      }
      for (const service of batch) {
        waiting.delete(service);
        complete.add(service.id);
        started.push(service);
      }
    }
    verifyStarted(await host.tasks());
  } catch (e) {
    if (current) host.phase(current, signal.aborted ? "cancelled" : "failed");
    const reason = serviceError(e);
    throw Error(current ? current.name + " · " + reason : reason);
  }
}
