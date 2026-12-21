import { useUiLanguage } from "../lib/useUiLanguage";
import { tx, getUiLanguage, localizeMessage } from "../lib/i18n";
import type { ReminderType } from "../lib/settings";
import { useSettings } from "../lib/SettingsContext";
import { useEffect, useId, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AgentDefinition, RuntimeInfo } from "../lib/desktop";
import { agentNames, SessionIcon, ToolbarIcon } from "./SidebarIcon";
import { agentHookAgents, agentInstallers } from "../lib/agent-install";
import { downloadError } from "../lib/download-error";
import { quotaAgent } from "../lib/usage";
export const notificationKey = "uterm.desktop.agentNotifications";
interface Usage {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  records: number;
  partial: boolean;
  notice: string | null;
  windows: { label: string; percent: number; seconds?: number; resetsAt?: string | number }[];
}
export function AgentPanel({
  runtime,
  close,
  reload,
}: {
  runtime: RuntimeInfo;
  close: () => void;
  reload: () => Promise<void>;
}) {
  useUiLanguage();

  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const backdrop = useDialogBackdrop(close);
  useEffect(() => {
    dialog.current?.showModal();
    title.current?.focus();
  }, []);
  return (
    <dialog
      {...backdrop}
      ref={dialog}
      className="name-dialog agent-dialog"
      aria-labelledby="agent-dialog-title"
      onCancel={close}
    >
      <header className="inspector-header">
        <h2 id="agent-dialog-title" ref={title} tabIndex={-1}>
          Agent
        </h2>
        <button className="dialog-close" onClick={close} aria-label={tx("关闭 Agent 设置")}>
          <ToolbarIcon name="close" plain />
        </button>
      </header>
      <AgentSettings runtime={runtime} reload={reload} />
    </dialog>
  );
}

export function AgentSettings({
  runtime,
  reload,
  showUsage = false,
}: {
  runtime: RuntimeInfo;
  reload: () => Promise<void>;
  showUsage?: boolean;
}) {
  useUiLanguage();

  const { settings, save: saveSettings } = useSettings();
  const [definitions, setDefinitions] = useState(runtime.agent_definitions);
  const [selected, setSelected] = useState(() => runtime.agents[0] ?? "claude");
  const [trigger, setTrigger] = useState<ReminderType>("review");
  const [reminders, setReminders] = useState(settings.agentReminders);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const detailId = useId();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AgentDefinition | null>(null);
  const [argumentsText, setArgumentsText] = useState("[]");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installTarget, setInstallTarget] = useState<string | null>(null);
  const [notifications, setNotifications] = useState(
    () => localStorage.getItem(notificationKey) === "true",
  );
  const ids = [
    ...new Set([
      "claude",
      "codex",
      "gemini",
      "opencode",
      "kimi",
      "grok",
      "hermes",
      "pi",
      "minimax",
      "qwen",
      "copilot",
      "iflow",
      "trae",
      ...definitions.map((item) => item.id),
    ]),
  ];
  const name = (id: string) =>
    definitions.find((item) => item.id === id)?.name ?? agentNames[id] ?? id;
  const visibleIds = ids.filter((id) => {
    const definition = definitions.find((item) => item.id === id);
    const search = query.trim().toLowerCase();
    return (
      `${name(id)} ${id} ${definition?.program ?? agentInstallers[id]?.program ?? id}`
        .toLowerCase()
        .includes(search) &&
      (filter !== "available" || runtime.agents.includes(id)) &&
      (filter !== "enabled" || settings.enabledAgents.includes(id))
    );
  });
  const activeId = visibleIds.includes(selected) ? selected : visibleIds[0];
  const programName = definitions
    .find((item) => item.id === activeId)
    ?.program.trim()
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/\.(exe|cmd)$/i, "")
    .toLowerCase();
  const usageAgent = quotaAgent(activeId) ?? quotaAgent(programName);
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (reason) {
      const message = downloadError(reason);
      setError(
        message
          ? `${message}\n${String(reason)
              .replace(/^Error: /, "")
              .split("\n")
              .slice(1)
              .join("\n")}`
          : String(reason),
      );
    } finally {
      setBusy(false);
    }
  }
  async function save(next: AgentDefinition[]) {
    await invoke("save_agents", { definitions: next });
    setDefinitions(next);
    await reload();
  }
  return (
    <div className="agent-settings">
      {error && (
        <p role="alert">
          {error
            .split("\n")
            .map((line) => localizeMessage(line))
            .join("\n")}
        </p>
      )}
      {notice && <p role="status">{localizeMessage(notice)}</p>}
      <div className="agent-catalog-toolbar">
        <input
          type="search"
          aria-label={tx("搜索 Agent")}
          placeholder={tx("搜索 Agent")}
          value={query}
          disabled={busy}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          aria-label={tx("筛选 Agent")}
          value={filter}
          disabled={busy}
          onChange={(event) => setFilter(event.target.value)}
        >
          <option value="all">{tx("全部 Agent")}</option>
          <option value="available">{tx("可用")}</option>
          <option value="enabled">{tx("已启用")}</option>
        </select>
        <button
          disabled={busy}
          onClick={() => {
            setCreating(true);
            setEditing({ id: "", name: "", program: "", arguments: [] });
            setArgumentsText("[]");
          }}
        >
          {tx("添加 Agent")}
        </button>
      </div>
      <div className="agent-catalog">
        <div className="agent-list" role="group" aria-label={tx("Agent 列表")}>
          {visibleIds.map((id) => {
            const available = runtime.agents.includes(id);
            return (
              <div key={id} className="agent-list-row" data-selected={activeId === id}>
                <button
                  className="agent-select"
                  aria-pressed={activeId === id}
                  aria-controls={detailId}
                  disabled={busy}
                  onClick={() => {
                    setSelected(id);
                    setEditing(null);
                    setInstallTarget(null);
                  }}
                >
                  <SessionIcon agent={id} />
                  <span className="agent-list-name">{name(id)}</span>
                  <span
                    className="agent-availability"
                    data-available={available}
                    role="img"
                    aria-label={available ? tx("可用") : tx("未找到程序")}
                    title={available ? tx("可用") : tx("未找到程序")}
                  />
                </button>
                <input
                  className="agent-enable"
                  type="checkbox"
                  role="switch"
                  aria-label={tx("启用 {p0}", { p0: name(id) })}
                  title={tx("启用后显示新建入口")}
                  checked={settings.enabledAgents.includes(id)}
                  disabled={
                    busy || (!runtime.agents.includes(id) && !settings.enabledAgents.includes(id))
                  }
                  onChange={(event) => {
                    const enabled = event.target.checked;
                    void perform(async () => {
                      saveSettings(
                        {
                          ...settings,
                          enabledAgents: enabled
                            ? [...settings.enabledAgents, id]
                            : settings.enabledAgents.filter((agent) => agent !== id),
                        },
                        runtime.platform === "macos",
                      );
                    });
                  }}
                />
              </div>
            );
          })}
          {!visibleIds.length && <p className="muted">{tx("没有匹配的条目。")}</p>}
        </div>
        <div className="agent-detail" id={detailId}>
          {(activeId ? [activeId] : []).map((id) => {
            const definition = definitions.find((item) => item.id === id);
            const installer = agentInstallers[id];
            const program = installer?.program ?? id;
            const automatic =
              (installer?.package || installer?.script) &&
              (!definition || definition.program === program);
            return (
              <section key={id} className="agent-definition">
                <header>
                  <SessionIcon agent={id} />
                  <strong>{definition?.name ?? agentNames[id] ?? id}</strong>
                  <span>{runtime.agents.includes(id) ? tx("可用") : tx("未找到程序")}</span>
                </header>
                <code className="agent-program">{definition?.program ?? program}</code>
                <label className="agent-launch">
                  {tx("启动方式")}
                  <select
                    disabled={busy}
                    value={settings.terminalAgents.includes(id) ? "terminal" : "interactive"}
                    onChange={(event) => {
                      const keep = event.target.value === "terminal";
                      void perform(async () =>
                        saveSettings(
                          {
                            ...settings,
                            terminalAgents: keep
                              ? [...settings.terminalAgents, id]
                              : settings.terminalAgents.filter((a) => a !== id),
                          },
                          runtime.platform === "macos",
                        ),
                      );
                    }}
                  >
                    <option value="interactive">{tx("交互会话")}</option>
                    <option value="terminal">{tx("在终端中运行")}</option>
                  </select>
                </label>
                <small className="muted">
                  {settings.terminalAgents.includes(id)
                    ? tx("新会话正常退出后保留终端和输出。")
                    : tx("新会话正常退出后自动关闭。")}
                </small>
                <div className="agent-buttons">
                  {!runtime.agents.includes(id) && (
                    <button disabled={busy} onClick={() => setInstallTarget(id)}>
                      {tx("安装程序")}
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => {
                      setCreating(false);
                      setEditing(
                        definition ?? { id, name: agentNames[id] ?? id, program, arguments: [] },
                      );
                      setArgumentsText(JSON.stringify(definition?.arguments ?? []));
                    }}
                  >
                    {tx("配置")}
                  </button>
                  {agentHookAgents.includes(id) && (
                    <>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void perform(async () => {
                            setNotice(
                              await invoke<string>("agent_hooks", { agent: id, enabled: true }),
                            );
                          })
                        }
                      >
                        {tx("安装 Hooks")}
                      </button>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void perform(async () => {
                            setNotice(
                              await invoke<string>("agent_hooks", { agent: id, enabled: false }),
                            );
                          })
                        }
                      >
                        {tx("移除 Hooks")}
                      </button>
                    </>
                  )}
                  {installer?.hookGuide && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          await invoke("open_external", { url: installer.hookGuide });
                        })
                      }
                    >
                      {tx("Hook 配置说明")}
                    </button>
                  )}
                  {definition && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void perform(() => save(definitions.filter((item) => item.id !== id)))
                      }
                    >
                      {agentNames[id] ? tx("恢复默认") : tx("移除配置")}
                    </button>
                  )}
                </div>
                {id === "hermes" && (
                  <p className="muted">{tx("Hermes Hook 需按官方说明手动配置。")}</p>
                )}
                {installTarget === id && (
                  <div className="agent-editor">
                    <p>
                      {automatic
                        ? installer.script
                          ? tx("将运行官方安装脚本，下载程序及所需依赖，不会自动提权或配置登录。")
                          : tx("将通过 npm 全局安装程序，需要 Node.js 和网络连接，不会自动提权。")
                        : tx("请按发布方说明安装程序，再配置可执行文件路径。")}
                    </p>
                    {automatic && installer.package && (
                      <code>{`npm install -g ${installer.package}${installer.npmArgs?.length ? " " + installer.npmArgs.join(" ") : ""}`}</code>
                    )}
                    <div className="agent-buttons">
                      {automatic && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            void perform(async () => {
                              setInstalling(id);
                              try {
                                const available = await invoke<boolean>("install_agent", {
                                  agent: id,
                                });
                                setNotice(
                                  available
                                    ? tx("安装完成，程序已可用。")
                                    : tx(
                                        "安装命令已完成，但未找到程序。请配置程序路径或重启 uBench 后重新检测。",
                                      ),
                                );
                                await reload();
                              } finally {
                                setInstalling(null);
                              }
                            })
                          }
                        >
                          {installing === id ? tx("正在安装…") : tx("确认安装")}
                        </button>
                      )}
                      {installer && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            void perform(async () => {
                              await invoke("open_external", { url: installer.url });
                            })
                          }
                        >
                          {tx("官方安装说明")}
                        </button>
                      )}
                      <button disabled={busy} onClick={() => void perform(reload)}>
                        {tx("重新检测")}
                      </button>
                      <button disabled={busy} onClick={() => setInstallTarget(null)}>
                        {tx("取消")}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
          {editing && (creating || editing.id === activeId) && (
            <form
              className="agent-editor"
              onSubmit={(event) => {
                event.preventDefault();
                void perform(async () => {
                  if (creating && ids.includes(editing.id))
                    throw new Error(tx("Agent 标识已存在，请使用其他标识。"));
                  const argumentsValue: unknown = JSON.parse(argumentsText);
                  if (
                    !Array.isArray(argumentsValue) ||
                    !argumentsValue.every((value) => typeof value === "string")
                  )
                    throw new Error(tx('参数应为字符串数组，例如 ["--model", "模型名"]。'));
                  const next = { ...editing, arguments: argumentsValue as string[] };
                  await save([...definitions.filter((item) => item.id !== next.id), next]);
                  setSelected(next.id);
                  setQuery("");
                  setFilter("all");
                  setEditing(null);
                });
              }}
            >
              <label>
                {tx("标识")}
                <input
                  required
                  value={editing.id}
                  disabled={!creating}
                  pattern="[a-zA-Z0-9_-]{1,80}"
                  onChange={(event) => setEditing({ ...editing, id: event.target.value })}
                />
              </label>
              <label>
                {tx("名称")}
                <input
                  required
                  value={editing.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                />
              </label>
              <label>
                {tx("程序路径或命令")}
                <input
                  required
                  value={editing.program}
                  onChange={(event) => setEditing({ ...editing, program: event.target.value })}
                />
              </label>
              <label>
                {tx("参数（JSON 数组）")}
                <input
                  value={argumentsText}
                  onChange={(event) => setArgumentsText(event.target.value)}
                />
              </label>
              <div>
                <button type="button" onClick={() => setEditing(null)}>
                  {tx("取消")}
                </button>
                <button disabled={busy}>{tx("保存")}</button>
              </div>
            </form>
          )}
          {showUsage && activeId && <AgentUsage agent={usageAgent} runtime={runtime} />}
        </div>
      </div>
      <details className="agent-reminders">
        <summary>{tx("应用内提醒")}</summary>
        <p className="muted">{tx("为每种事件设置一条提醒，留空即可关闭。提醒仅在应用内显示。")}</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void perform(async () => {
              const next = {
                done: reminders.done.trim(),
                waiting: reminders.waiting.trim(),
                review: reminders.review.trim(),
              };
              saveSettings({ ...settings, agentReminders: next }, runtime.platform === "macos");
              setReminders(next);
              setNotice(tx("提醒已保存。"));
            });
          }}
        >
          <select
            aria-label={tx("触发条件")}
            value={trigger}
            onChange={(e) => setTrigger(e.target.value as ReminderType)}
          >
            <option value="review">{tx("任务准备审查")}</option>
            <option value="waiting">{tx("会话等待输入")}</option>
            <option value="done">{tx("会话任务结束")}</option>
          </select>
          <input
            aria-label={tx("提醒内容")}
            value={reminders[trigger]}
            placeholder={tx("提醒内容")}
            maxLength={120}
            onChange={(event) => setReminders({ ...reminders, [trigger]: event.target.value })}
          />
          <button type="submit" disabled={busy}>
            {tx("保存提醒")}
          </button>
        </form>
      </details>
      <label className="notification-toggle">
        <input
          type="checkbox"
          checked={notifications}
          disabled={busy}
          onChange={(event) => {
            const checked = event.target.checked;
            void perform(async () => {
              // Query native permissions because the WebView cache can disagree on Windows.
              // 查询原生权限，因为 Windows 下 WebView 缓存的权限可能与其不同。
              if (
                checked &&
                !(await invoke<boolean | null>("plugin:notification|is_permission_granted")) &&
                (await invoke<string>("plugin:notification|request_permission")) !== "granted"
              )
                throw new Error(tx("通知权限未开启，请在系统设置中允许通知。"));
              localStorage.setItem(notificationKey, String(checked));
              setNotifications(checked);
            });
          }}
        />
        {tx("任务完成或需要处理时通知")}
      </label>
      <p className="muted">
        {tx(
          "通知无需安装 Hooks。Codex 和 OpenCode 可提供精确事件；其他情况的终端通知或响铃显示为通用提醒。",
        )}
      </p>
      {runtime.debug && <p className="muted">{tx("开发构建不发送任务通知。")}</p>}
      {busy && <p role="status">{tx("正在处理…")}</p>}
    </div>
  );
}

type UsageAgent = NonNullable<ReturnType<typeof quotaAgent>>;

function AgentUsage({ agent, runtime }: { agent: UsageAgent | null; runtime: RuntimeInfo }) {
  const { settings, save } = useSettings();
  const titleId = useId();
  const [results, setResults] = useState<Partial<Record<UsageAgent, Usage>>>({});
  const [errors, setErrors] = useState<Partial<Record<UsageAgent, string>>>({});
  const [busyAgents, setBusyAgents] = useState<Partial<Record<UsageAgent, boolean>>>({});
  const [intervalError, setIntervalError] = useState("");
  const pendingAgents = useRef(new Set<UsageAgent>());
  const requestQueue = useRef(Promise.resolve());
  const mounted = useRef(false);
  function readUsage(target: UsageAgent, allowKeychain = false) {
    if (pendingAgents.current.has(target)) return;
    pendingAgents.current.add(target);
    setBusyAgents((previous) => ({ ...previous, [target]: true }));
    setErrors((previous) => ({ ...previous, [target]: undefined }));
    const request = requestQueue.current.then(() =>
      mounted.current
        ? invoke<Usage>("agent_usage", {
            agent: target,
            remote: true,
            ...(allowKeychain ? { allowKeychain: true } : {}),
          })
        : undefined,
    );
    requestQueue.current = request.then(
      () => undefined,
      () => undefined,
    );
    void request
      .then((value) => {
        if (mounted.current && value) setResults((previous) => ({ ...previous, [target]: value }));
      })
      .catch((reason) => {
        if (mounted.current) setErrors((previous) => ({ ...previous, [target]: String(reason) }));
      })
      .finally(() => {
        pendingAgents.current.delete(target);
        if (mounted.current) setBusyAgents((previous) => ({ ...previous, [target]: false }));
      });
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (agent) readUsage(agent);
  }, [agent]);

  const result = agent ? results[agent] : undefined;
  const error = agent ? errors[agent] : undefined;
  const busy = agent ? busyAgents[agent] : false;
  return (
    <section className="agent-usage-settings" aria-labelledby={titleId}>
      <h4 id={titleId}>{tx("用量")}</h4>
      <label className="agent-usage-interval">
        {tx("用量查询间隔（秒）")}
        <input
          type="number"
          min={10}
          max={3600}
          step={1}
          defaultValue={settings.usageRefreshInterval}
          key={settings.usageRefreshInterval}
          onBlur={(event) => {
            const input = event.currentTarget;
            const value = input.valueAsNumber;
            if (!Number.isInteger(value) || value < 10 || value > 3600) {
              input.value = String(settings.usageRefreshInterval);
              setIntervalError(tx("用量查询间隔必须为 10 至 3600 秒的整数。"));
              return;
            }
            try {
              if (value !== settings.usageRefreshInterval)
                save({ ...settings, usageRefreshInterval: value }, runtime.platform === "macos");
              setIntervalError("");
            } catch (reason) {
              input.value = String(settings.usageRefreshInterval);
              setIntervalError(String(reason));
            }
          }}
        />
      </label>
      {intervalError && <p role="alert">{localizeMessage(intervalError)}</p>}
      {agent ? (
        <>
          {agent === "claude" && runtime.platform === "macos" && (
            <div className="agent-buttons">
              <button disabled={busy} onClick={() => readUsage(agent, true)}>
                {tx("通过钥匙串读取用量")}
              </button>
            </div>
          )}
          {busy && <p role="status">{tx("正在处理…")}</p>}
          {error && <p role="alert">{localizeMessage(error)}</p>}
          {result && <UsageResult agent={agentNames[agent] ?? agent} usage={result} />}
        </>
      ) : (
        <p className="muted">{tx("此 Agent 尚未提供可读取的用量记录。")}</p>
      )}
    </section>
  );
}

function UsageResult({ agent, usage }: { agent: string; usage: Usage }) {
  return (
    <section className="agent-usage">
      <h5>{tx("{p0} · 近 7 天", { p0: agent })}</h5>
      <dl>
        <dt>{tx("输入")}</dt>
        <dd>{usage.input.toLocaleString(getUiLanguage())}</dd>
        <dt>{tx("输出")}</dt>
        <dd>{usage.output.toLocaleString(getUiLanguage())}</dd>
        <dt>{tx("缓存读取")}</dt>
        <dd>{usage.cache_read.toLocaleString(getUiLanguage())}</dd>
        <dt>{tx("缓存写入")}</dt>
        <dd>{usage.cache_write.toLocaleString(getUiLanguage())}</dd>
      </dl>
      {!usage.records && <p>{tx("未找到近 7 天的 Token 记录。")}</p>}
      {usage.partial && <p>{tx("当前统计仅包含可读取的日志记录。")}</p>}
      {usage.windows.map((window, index) => (
        <div key={index}>
          <span>
            {tx("{p0}：已用 {p1}%", {
              p0: window.seconds
                ? tx("{p0} 小时", { p0: window.seconds / 3600 })
                : localizeMessage(window.label),
              p1: Math.round(window.percent),
            })}
          </span>
          <progress max="100" value={window.percent} />
          {window.resetsAt && (
            <small>
              {tx("重置于 {p0}", {
                p0: new Date(
                  typeof window.resetsAt === "number" ? window.resetsAt * 1000 : window.resetsAt,
                ).toLocaleString(getUiLanguage()),
              })}
            </small>
          )}
        </div>
      ))}
      {usage.notice && <p>{localizeMessage(usage.notice)}</p>}
    </section>
  );
}
import { useDialogBackdrop } from "../lib/useDialogBackdrop";
