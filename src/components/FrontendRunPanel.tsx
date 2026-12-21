import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../lib/i18n";
import { displayLocalPath } from "../lib/file-target";
import { isConnectionTimeout } from "../lib/session-sync";
import { useUiLanguage } from "../lib/useUiLanguage";
import { parseJavaArguments, parseJavaEnvironment, type JavaTask } from "../lib/java-build";
import { runDefaults, toolsChanged } from "../lib/runtime-defaults";
import { frontendError } from "../lib/frontend-run";
import type { FrontendPackages } from "../lib/useRunCapabilities";
import { projectRunRootKey, relativeRunDirectory } from "../lib/useProjectRunSummary";
import type { useRunTasks } from "../lib/useRunTasks";
import { TerminalView } from "./TerminalView";
import { ToolbarIcon } from "./SidebarIcon";
import {
  RunConfiguration,
  RunDockHeaderActions,
  useRunConfiguration,
  type RunDockControls,
} from "./RunDock";
interface Info {
  scripts: Record<string, string>;
  manager: string;
  managers: string[];
  node_version: string;
}
interface PanelProps {
  packages?: FrontendPackages | null;
  rescan?: () => void;
  scanning?: boolean;
  directory: string;
  visible: boolean;
  requestedTask?: string;
  onTaskSelected?: (id: string | null) => void;
  restartRequest?: number;
  registerClose: (prepare: (() => Promise<boolean>) | null) => void;
  embedded?: boolean;
  dock?: RunDockControls;
  runTasks: ReturnType<typeof useRunTasks>;
  close: () => void;
}
function rememberedFolder(directory: string) {
  try {
    return (
      localStorage.getItem(`frontend-directory:${directory}`) ||
      runDefaults(directory).folder ||
      null
    );
  } catch {
    return null;
  }
}

export function FrontendRunPanel(props: PanelProps) {
  const { directory, visible, dock, requestedTask, runTasks, packages, rescan, onTaskSelected } =
    props;
  const runConfiguration = useRunConfiguration(visible && !dock?.projectActionsDisabled);
  const [choice, setChoice] = useState<string | null>(() => rememberedFolder(directory));
  const [manual, setManual] = useState<string[]>([]);
  const task =
    requestedTask &&
    runTasks.tasks.find(
      (t) => t.spec.id === requestedTask && t.task.action.startsWith("frontend:"),
    );
  const requestedFolder = task ? relativeRunDirectory(directory, task.task.root) : null;
  const scanned = packages?.directories ?? (rescan ? [] : ["."]);
  const folder = requestedFolder ?? choice ?? scanned[0] ?? "";
  const options = Array.from(new Set([...scanned, ...manual, ...(folder ? [folder] : [])]));
  useEffect(() => {
    if (folder) setChoice(folder);
  }, [folder]);
  function choose(value: string, picked = false) {
    if (picked) setManual((old) => (old.includes(value) ? old : [...old, value]));
    if (value === folder) return;
    onTaskSelected?.(null);
    setChoice(value);
  }
  return (
    <FrontendPackagePanel
      key={JSON.stringify([directory, folder])}
      {...props}
      folder={folder}
      options={options}
      choose={choose}
      runConfiguration={runConfiguration}
    />
  );
}

function FrontendPackagePanel({
  directory,
  visible,
  requestedTask,
  onTaskSelected,
  restartRequest,
  registerClose,
  dock,
  runTasks,
  folder,
  options,
  choose,
  runConfiguration,
  rescan,
  scanning,
  packages,
}: PanelProps & {
  folder: string;
  options: string[];
  choose: (value: string, picked?: boolean) => void;
  runConfiguration: ReturnType<typeof useRunConfiguration>;
}) {
  useUiLanguage();
  const cwd =
    !folder || folder === "." ? directory : directory.replace(/[\\/]+$/, "") + "/" + folder;
  const storageKey = `frontend:${cwd}`;
  const [reload, setReload] = useState(0);
  const configurationOpen = !!dock && runConfiguration.open;
  const [info, setInfo] = useState<Info | null>(null),
    [manager, setManager] = useState("npm"),
    [script, setScript] = useState(""),
    [args, setArgs] = useState(""),
    [environment, setEnvironment] = useState("");
  const [tasks, setTasks] = useState<JavaTask[]>([]),
    [selectedId, setSelectedId] = useState<string | null>(requestedTask ?? null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [urls, setUrls] = useState<string[]>([]);
  const pending = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    registerClose(async () => !pending.current);
    return () => registerClose(null);
  }, [registerClose]);
  useEffect(() => {
    if (requestedTask) setSelectedId(requestedTask);
  }, [requestedTask]);
  useEffect(() => {
    let disposed = false;
    if (!folder) return;
    setInfo(null);
    setError("");
    let preferred;
    try {
      preferred = runDefaults(directory);
    } catch (reason) {
      setError(frontendError(reason));
      return;
    }
    void invoke<Info>("frontend_project", {
      directory,
      workingDirectory: folder,
      node: preferred.node || null,
    })
      .then((value) => {
        if (disposed) return;
        setInfo(value);
        let saved: { manager?: string; script?: string; args?: string } = {};
        try {
          saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
          localStorage.setItem(`frontend-directory:${directory}`, folder);
        } catch {}
        setManager(saved.manager || preferred.manager || value.manager);
        setScript(
          saved.script && value.scripts[saved.script]
            ? saved.script
            : value.scripts.dev
              ? "dev"
              : value.scripts.start
                ? "start"
                : (Object.keys(value.scripts)[0] ?? ""),
        );
        setArgs(saved.args ?? "");
      })
      .catch((reason) => {
        if (!disposed) setError(frontendError(reason));
      });
    return () => {
      disposed = true;
    };
  }, [directory, folder, storageKey, reload]);
  useEffect(() => {
    const refresh = (event: Event) => {
      const scope = (event as CustomEvent<string>).detail;
      if (!scope || scope === directory) setReload((n) => n + 1);
    };
    window.addEventListener(toolsChanged, refresh);
    return () => window.removeEventListener(toolsChanged, refresh);
  }, [directory]);
  useEffect(() => {
    if (!info) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ manager, script, args }));
    } catch {}
  }, [info, storageKey, manager, script, args]);
  useEffect(() => {
    if (!runTasks.ready) return;
    const root = projectRunRootKey(cwd);
    const list = runTasks.tasks
      .filter(
        (task) =>
          projectRunRootKey(task.task.root) === root && task.task.action.startsWith("frontend:"),
      )
      .sort((a, b) => b.task.created - a.task.created);
    setTasks(list);
    setSelectedId((id) => id ?? list[0]?.spec.id ?? null);
  }, [cwd, runTasks.ready, runTasks.tasks]);
  const taskStatusError = runTasks.error
    ? isConnectionTimeout(runTasks.error)
      ? tx("读取本地后台任务状态超时，正在重试。")
      : tx("无法读取本地后台任务状态：{p0}", { p0: frontendError(runTasks.error) })
    : "";
  const selected = tasks.find((t) => t.spec.id === selectedId),
    installing = tasks.find((t) => t.running && t.task.action === "frontend:install"),
    anyRunning = tasks.some((t) => t.running),
    running = tasks.find(
      (t) => t.running && t.task.name === script && t.task.action !== "frontend:install",
    ),
    controlled = running ?? installing;
  useEffect(() => {
    setUrls([]);
    logBuffer.current = "";
  }, [selectedId]);
  async function operation(action: () => Promise<void>, describeError = frontendControlError) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      if (mounted.current) setError(describeError(reason));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function stop(task: JavaTask) {
    await invoke("python_stop", { id: task.spec.id, generation: task.generation, force: true });
  }
  async function start(install = false, restart = false, scriptOverride?: string) {
    await operation(async () => {
      const target = tasks.find(
        (t) =>
          t.running &&
          (install
            ? t.task.action === "frontend:install"
            : t.task.name === (scriptOverride ?? script)),
      );
      const params = {
        directory,
        workingDirectory: folder,
        node: runDefaults(directory).node || null,
        manager,
        script: install ? null : (scriptOverride ?? script),
        arguments: install ? [] : parseJavaArguments(args),
        environment: install ? {} : parseJavaEnvironment(environment),
      };
      if (restart && target) {
        await invoke("frontend_check_launch", params);
        await stop(target);
        let exited = false;
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 250));
          const list = await invoke<JavaTask[]>("project_task_list");
          if (!list.some((t) => t.spec.id === target.spec.id && t.running)) {
            exited = true;
            break;
          }
        }
        if (!exited) throw new Error(tx("任务尚未退出，请先强制停止后再运行。"));
      }
      const task = await invoke<JavaTask>("frontend_start", params);
      if (!mounted.current) return;
      setTasks((previous) => [task, ...previous]);
      setSelectedId(task.spec.id);
      if (configurationOpen) runConfiguration.setOpen(false);
    });
  }
  const logBuffer = useRef("");
  function output(text: string) {
    logBuffer.current = (logBuffer.current + text).slice(-8192);
    const clean = logBuffer.current
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
      .split(/\r?\n/)
      .slice(0, -1)
      .join("\n");
    const found = [
      ...clean.matchAll(/https?:\/\/(?:\[[\da-fA-F:]+\]|[\w.-]+)(?::\d+)?(?:\/[^\s<>"'\x1b]*)?/g),
    ].map((m) => m[0].replace(/[),.;]+$/, ""));
    if (found.length) setUrls((previous) => [...new Set([...previous, ...found])].slice(0, 8));
  }
  useEffect(() => {
    if (selectedId) onTaskSelected?.(selectedId);
  }, [selectedId, onTaskSelected]);
  const restarted = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (
      !restartRequest ||
      restarted.current === restartRequest ||
      busy ||
      !info ||
      (!script && selected?.task.action !== "frontend:install") ||
      !requestedTask ||
      selected?.spec.id !== requestedTask ||
      !selected.running ||
      (selected.task.action !== "frontend:install" &&
        !Object.hasOwn(info.scripts, selected.task.name))
    )
      return;
    restarted.current = restartRequest;
    void start(selected.task.action === "frontend:install", true, selected.task.name);
  }, [restartRequest, requestedTask, busy, info, script, selected]);
  const projectPath = displayLocalPath(cwd);
  async function chooseFolder() {
    await operation(async () => {
      const paths = await invoke<string[] | null>("select_project_directory", {
        directory,
        title: tx("选择前端工作目录"),
        single: true,
      });
      if (!paths?.[0] || !mounted.current) return;
      const path = relativeRunDirectory(directory, paths[0]);
      if (!path) throw new Error("FRONTEND_OUTSIDE_PROJECT");
      if (path === folder) setReload((value) => value + 1);
      choose(path, true);
    }, frontendError);
  }
  const taskStatus = (
    <span
      className={dock ? `java-task-state${controlled ? " running" : ""}` : undefined}
      role="status"
    >
      {controlled || selected?.running
        ? tx("运行中")
        : selected
          ? tx("已退出，退出码 {code}", { code: selected.code ?? tx("未知") })
          : tx("未运行")}
    </span>
  );
  const installButton = (
    <button disabled={busy || scanning || anyRunning || !info} onClick={() => void start(true)}>
      {tx("安装依赖")}
    </button>
  );
  const folderPicker = rescan && (
    <>
      <div className="java-fields frontend-directories">
        <label>
          {tx("工作目录")}
          <select
            title={projectPath}
            value={folder}
            disabled={busy || scanning || !options.length}
            onChange={(e) => choose(e.target.value)}
          >
            {!folder && (
              <option value="">
                {packages === undefined ? tx("正在识别项目类型…") : tx("选择前端工作目录")}
              </option>
            )}
            {options.map((path) => (
              <option key={path} value={path}>
                {path === "." ? `./ · ${tx("项目根目录")}` : path}
              </option>
            ))}
          </select>
        </label>
        <div className="run-dock-configuration-actions">
          <button type="button" disabled={busy || scanning} onClick={() => void chooseFolder()}>
            {tx("选择目录")}
          </button>
          <button
            type="button"
            disabled={busy || scanning}
            onClick={() => {
              rescan();
              setReload((value) => value + 1);
            }}
          >
            {scanning ? tx("正在扫描…") : tx("重新扫描")}
          </button>
          {dock && installButton}
        </div>
      </div>
      {packages?.truncated && (
        <p className="java-help" role="status">
          {tx("扫描未覆盖所有目录，可手动选择包含 package.json 的目录。")}
        </p>
      )}
    </>
  );
  const startButton = (
    <button
      className={dock ? "primary" : undefined}
      disabled={
        dock?.projectActionsDisabled ||
        !info ||
        scanning ||
        busy ||
        !!running ||
        !!installing ||
        !script
      }
      onClick={() => void start()}
    >
      {dock && <ToolbarIcon name="play" />}
      {tx(dock ? "运行" : "启动")}
    </button>
  );
  const restartButton = (
    <button
      className={dock ? "primary" : undefined}
      disabled={busy || scanning || !info || !running || !script}
      onClick={() => void start(false, true)}
    >
      {dock && <ToolbarIcon name="restart" />}
      {tx("重启")}
    </button>
  );
  const stopButton = (
    <button disabled={busy || !controlled} onClick={() => void operation(() => stop(controlled!))}>
      {dock && <ToolbarIcon name="stop" />}
      {tx("停止")}
    </button>
  );
  const configurationFeedback = (
    <>
      {rescan && !error && (packages === null || (!folder && !!packages)) && (
        <p className="java-help" role="status">
          {packages === null
            ? tx("无法识别项目类型，返回窗口后重试。")
            : tx("未找到 package.json，请在配置中选择工作目录。")}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!error && taskStatusError && (
        <p className="error" role="status">
          {taskStatusError}
        </p>
      )}
    </>
  );
  return (
    <section
      className="java-build-panel run-panel-embedded frontend-run-panel"
      aria-label={tx("前端运行")}
    >
      <header className="java-panel-header">
        <ToolbarIcon name="frontend" />
        <strong>{tx("前端运行")}</strong>
        <span className="java-project-path" title={projectPath}>
          {projectPath}
        </span>
        {dock && (
          <>
            {taskStatus}
            <RunDockHeaderActions
              dock={dock}
              id={runConfiguration.id}
              configurationOpen={configurationOpen}
              toggleConfiguration={() => runConfiguration.setOpen(true)}
              closeDisabled={busy}
            >
              {startButton}
              {stopButton}
            </RunDockHeaderActions>
          </>
        )}
      </header>
      {!configurationOpen && configurationFeedback}
      <RunConfiguration
        dock={dock}
        configuration={runConfiguration}
        title={tx("前端运行")}
        directory={directory}
        busy={busy}
        runAction={running ? restartButton : startButton}
      >
        {configurationOpen && configurationFeedback}
        {folderPicker}
        {dock && !rescan && <div className="run-dock-configuration-actions">{installButton}</div>}
        <div className="java-fields">
          <label>
            {tx("包管理器")}
            <select
              value={manager}
              disabled={busy || !info || anyRunning}
              onChange={(e) => setManager(e.target.value)}
            >
              {["npm", "pnpm", "yarn", "bun"].map((m) => (
                <option key={m} value={m}>
                  {m}
                  {info && !info.managers.includes(m) ? ` · ${tx("未检测到")}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tx("运行脚本")}
            <select
              value={script}
              disabled={busy || !info || !!installing}
              onChange={(e) => setScript(e.target.value)}
            >
              {Object.keys(info?.scripts ?? {}).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            {tx("脚本命令")}
            <input readOnly value={info?.scripts[script] ?? ""} />
          </label>
          <label>
            {tx("更多参数")}
            <input value={args} disabled={busy} onChange={(e) => setArgs(e.target.value)} />
          </label>
        </div>
        <details>
          <summary>{tx("高级设置")}</summary>
          <label>
            {tx("环境变量")}
            <textarea
              value={environment}
              disabled={busy}
              onChange={(e) => setEnvironment(e.target.value)}
              placeholder={tx("环境变量")}
            />
          </label>
        </details>
      </RunConfiguration>
      {!dock && (
        <div className="java-form-actions">
          {taskStatus}
          {installButton}
          {startButton}
          {restartButton}
          {stopButton}
        </div>
      )}
      {urls.map((url) => (
        <div className="frontend-url" key={url}>
          <span>{url}</span>
          <button
            onClick={() => void operation(() => invoke("open_external", { url }), frontendError)}
          >
            {tx("浏览器打开")}
          </button>
        </div>
      ))}
      {!!tasks.length && (
        <label className="frontend-log-history">
          {tx("输出日志")}
          <select value={selectedId ?? ""} onChange={(e) => setSelectedId(e.target.value)}>
            {tasks.map((t) => (
              <option value={t.spec.id} key={t.spec.id}>
                {t.task.name} · {new Date(t.task.created).toLocaleTimeString()}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="java-task-output">
        {selected ? (
          <TerminalView
            key={selected.spec.id}
            existingOnly
            logView
            taskLogLanguage="frontend"
            directory={selected.spec.directory}
            session={{ id: selected.spec.id, name: selected.task.name, shell: "default" }}
            active={visible}
            visible={visible}
            frame={{ x: 0, y: 0, width: 1, height: 1 }}
            focusRequest=""
            closeRequest={0}
            onLogData={output}
            onFocus={() => {}}
            onClosed={() => {}}
            onAgentState={() => {}}
            onDetectedAgent={() => {}}
            onPaneDragStart={() => {}}
          />
        ) : (
          <p className="java-help">{tx("选择运行脚本后启动，日志显示在这里。")}</p>
        )}
      </div>
    </section>
  );
}
function frontendControlError(reason: unknown) {
  return isConnectionTimeout(reason)
    ? tx("连接本地后台服务超时，请先确认任务状态再重试。")
    : frontendError(reason);
}
