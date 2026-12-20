import { DialogHeader } from "./DialogHeader";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { useDialogBackdrop } from "../lib/useDialogBackdrop";
import {
  databaseError,
  databaseEnvironmentLabel,
  databaseEnvironments,
  databaseKinds,
  databaseNames,
  databasePorts,
  parseElasticsearchAddress,
  validDatabaseConfig,
  validDatabaseHost,
  validDatabaseIdentifier,
  type DatabaseConfig,
  type DatabaseKind,
} from "../lib/database";
import { sshTargetFor, type SshConnection } from "../lib/workspace";
import { DatabaseComponents } from "./DatabaseComponents";
import { ToolbarIcon } from "./SidebarIcon";

type Issue = { message: string; field?: keyof DatabaseConfig | "password"; components?: boolean };

function newProfile(kind: DatabaseKind, id: string): DatabaseConfig {
  return {
    id,
    name: "",
    environment: "development",
    kind,
    host: "127.0.0.1",
    port: databasePorts[kind],
    database: "",
    username: "",
    tls: true,
    ca_file: "",
    credential_id: null,
  };
}

function defaultName({ kind, host, port }: DatabaseConfig) {
  return `${databaseNames[kind]} ${host}:${port}`.slice(0, 200);
}

function testIssue(reason: unknown): Issue {
  const code = String(reason);
  if (code.includes("DB_COMPONENT_MISSING") || code.includes("DB_JAVA"))
    return { message: databaseError(reason), components: true };
  if (code.includes("DB_CA_FAILED"))
    return { field: "ca_file", message: tx("请检查 CA 证书路径，使用不超过 1 MB 的 PEM 文件。") };
  if (code.includes("DB_HTTP_AUTH") || /DB_SQL:(-?\d+:28|1017:)/.test(code))
    return { field: "password", message: tx("认证失败或权限不足，请检查凭据和服务端权限。") };
  if (code.includes("DB_CREDENTIAL")) return { field: "password", message: databaseError(reason) };
  if (code.includes("DB_TIMEOUT") || code.includes("DB_DISCONNECTED"))
    return { message: tx("无法连接到数据库，请检查主机、端口、TLS 和 SSH 隧道。") };
  return { message: databaseError(reason) };
}

export function DatabaseConnectionDialog({
  connection,
  ssh,
  workspaceId,
  save,
  close,
  report,
}: {
  connection?: DatabaseConfig;
  ssh: SshConnection[];
  workspaceId: string;
  save: (config: DatabaseConfig, password: string) => boolean;
  close: () => void;
  report: (message: string) => void;
}) {
  useUiLanguage();
  ssh = ssh.filter((item) => !item.temporary);
  const [config, setConfig] = useState<DatabaseConfig>(
    () => connection ?? newProfile("mysql", crypto.randomUUID()),
  );
  const [password, setPassword] = useState("");
  const [downgrade, setDowngrade] = useState("");
  const removingProtection =
    connection?.environment === "production" && config.environment !== "production";
  const [remember, setRemember] = useState(!!connection?.credential_id);
  const drafts = useRef(
    new Map<DatabaseKind, { config: DatabaseConfig; remember: boolean; password: string }>(),
  );
  const [pending, setPending] = useState<"test" | "save" | null>(null);
  const busy = pending !== null;
  const [issue, setIssue] = useState<Issue | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [componentsOpen, setComponentsOpen] = useState(false);
  const components = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (componentsOpen) components.current?.scrollIntoView?.({ block: "start" });
  }, [componentsOpen]);
  const apiKey = config.kind === "elasticsearch" && config.auth_mode === "api_key";
  const dialog = useRef<HTMLDialogElement>(null);
  const initialField = useRef<HTMLInputElement>(null);
  const backdrop = useDialogBackdrop(() => {
    if (!busy) close();
  });
  useEffect(() => {
    dialog.current?.showModal();
    initialField.current?.focus();
  }, []);
  useEffect(() => {
    if (issue?.field && !busy)
      dialog.current?.querySelector<HTMLElement>(`[name="${issue.field}"]`)?.focus();
  }, [issue, busy]);

  function switchKind(kind: DatabaseKind) {
    drafts.current.set(config.kind, { config, remember, password });
    const draft = drafts.current.get(kind);
    setConfig({
      ...(draft?.config ?? newProfile(kind, config.id)),
      environment: config.environment,
    });
    setPassword(draft?.password ?? "");
    setRemember(draft?.remember ?? false);
  }
  function control(name: NonNullable<Issue["field"]>) {
    const invalid = issue?.field === name;
    return {
      name,
      "aria-invalid": invalid,
      "aria-describedby": invalid ? "database-feedback" : undefined,
    };
  }
  const field = <K extends keyof DatabaseConfig>(key: K, value: DatabaseConfig[K]) =>
    setConfig((previous) => ({ ...previous, [key]: value }));
  const invalid = (field: Issue["field"], message: string) => {
    setIssue({ field, message });
    return null;
  };
  function normalizeAddress(reportError = true) {
    if (config.kind !== "elasticsearch") return config;
    const address = parseElasticsearchAddress(config.host);
    if (!address && !reportError) return null;
    if (!address)
      return invalid(
        "host",
        tx(
          "请输入有效的域名、IP 或 HTTP/HTTPS 根地址，不支持 URL 中的凭据、路径、查询参数或片段。",
        ),
      );
    const next = { ...config, ...address };
    setConfig(next);
    return next;
  }
  function validatedProfile(saving: boolean) {
    setElapsed(null);
    setIssue(null);
    const normalized = normalizeAddress();
    if (!normalized) return null;
    if (!validDatabaseHost(normalized.host) || /^[^:]+:[^:]*$/.test(normalized.host))
      return invalid("host", tx("数据库连接配置无效。请填写域名或 IP，端口单独填写。"));
    if (!Number.isInteger(normalized.port) || normalized.port < 1 || normalized.port > 65535)
      return invalid("port", tx("端口必须是 1 到 65535 之间的整数。"));
    if (normalized.kind === "oracle" && !normalized.database)
      return invalid("database", tx("请输入 Oracle 服务名。"));
    if (!validDatabaseIdentifier(normalized.database))
      return invalid(
        "database",
        tx("仅支持英文字母、数字、下划线、点、美元符号和连字符，最多 255 个字符。"),
      );
    if (
      normalized.kind === "mongodb" &&
      normalized.auth_source !== undefined &&
      (!normalized.auth_source || !validDatabaseIdentifier(normalized.auth_source))
    )
      return invalid("auth_source", tx("请填写认证数据库，默认值为 admin。"));
    const next = {
      ...normalized,
      name: normalized.name.trim() || defaultName(normalized),
      credential_id: remember ? normalized.credential_id : null,
    };
    if (!validDatabaseConfig(next)) return invalid(undefined, tx("数据库连接配置无效。"));
    if (!password && !next.credential_id) {
      if (saving && remember)
        return invalid("password", apiKey ? tx("请输入 API Key。") : tx("请输入需要保存的密码。"));
      if (!saving && apiKey) return invalid("password", tx("请输入 API Key。"));
    }
    return next;
  }
  async function test() {
    if (busy) return;
    const next = validatedProfile(false);
    if (!next) return;
    setPending("test");
    const start = performance.now();
    try {
      const { handle } = await invoke<{ handle: string }>("database_connect", {
        config: next,
        password: password || null,
      });
      const duration = Math.round(performance.now() - start);
      try {
        await invoke("database_disconnect", { handle, discard: false });
        setElapsed(duration);
      } catch {
        setIssue({ message: tx("测试连接已建立，但未能正常断开。") });
      }
    } catch (reason) {
      setIssue(testIssue(reason));
    } finally {
      setPending(null);
    }
  }
  async function submit() {
    if (busy) return;
    if (removingProtection && downgrade !== connection.name.trim()) {
      setIssue({ message: tx("请输入原连接名，确认移除生产环境保护。") });
      return;
    }
    let next = validatedProfile(true);
    if (!next) return;
    setPending("save");
    let created: string | null = null;
    let saved = false;
    try {
      if (remember) {
        const reference = await invoke<string>("database_credential", {
          config: next,
          password: password || null,
          remove: false,
        });
        if (reference !== connection?.credential_id) created = reference;
        next = { ...next, credential_id: reference };
      }
      saved = save(next, remember ? "" : password);
      if (!saved) throw new Error("DB_STORAGE");
      if (connection?.credential_id && connection.credential_id !== next.credential_id)
        await invoke("database_credential", { config: connection, password: null, remove: true });
      close();
    } catch (reason) {
      if (saved) {
        report(tx("连接已保存，但旧凭据清理失败：{message}", { message: databaseError(reason) }));
        close();
      } else {
        let message = String(reason).includes("DB_STORAGE")
          ? tx("连接配置保存失败，请检查本地存储后重试。")
          : databaseError(reason);
        if (created) {
          try {
            await invoke("database_credential", {
              config: { ...next, credential_id: created },
              password: null,
              remove: true,
            });
          } catch (cleanup) {
            message += ` ${databaseError(cleanup)}`;
          }
        }
        setIssue({
          message,
          field: String(reason).includes("DB_CREDENTIAL") ? "password" : undefined,
        });
      }
    } finally {
      setPending(null);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="ssh-dialog database-dialog"
      {...backdrop}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      aria-labelledby="database-dialog-title"
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <DialogHeader id="database-dialog-title" close={close} disabled={busy}>
          {connection ? tx("编辑数据库连接") : tx("添加数据库连接")}
        </DialogHeader>
        <div className="db-setup-body">
          <fieldset
            disabled={busy}
            className="db-setup-fields"
            onChange={() => {
              setIssue(null);
              setElapsed(null);
            }}
          >
            <div className="db-engines" role="radiogroup" aria-labelledby="db-engine-title">
              <h3 id="db-engine-title">{tx("数据库类型")}</h3>
              {databaseKinds.map((kind) => (
                <label key={kind} data-engine={kind}>
                  <input
                    type="radio"
                    name="kind"
                    value={kind}
                    checked={config.kind === kind}
                    onChange={() => switchKind(kind)}
                  />
                  <span aria-hidden="true">
                    {
                      {
                        mysql: "MY",
                        postgresql: "PG",
                        oracle: "OR",
                        elasticsearch: "ES",
                        mongodb: "MG",
                      }[kind]
                    }
                  </span>
                  {databaseNames[kind]}
                </label>
              ))}
            </div>
            <div className="db-profile">
              <section aria-labelledby="database-address-title">
                <h3 id="database-address-title">
                  <ToolbarIcon name="link" />
                  {tx("连接地址")}
                </h3>
                <label>
                  {tx("名称")}
                  <input
                    ref={initialField}
                    value={config.name}
                    onChange={(event) => field("name", event.target.value)}
                    maxLength={200}
                    placeholder={
                      validDatabaseHost(config.host) && config.port
                        ? defaultName(config)
                        : tx("留空自动命名")
                    }
                  />
                </label>
                <label>
                  {config.kind === "oracle"
                    ? tx("Oracle 服务名")
                    : config.kind === "elasticsearch"
                      ? tx("默认索引（可选）")
                      : tx("数据库名称（可选）")}
                  <input
                    {...control("database")}
                    required={config.kind === "oracle"}
                    value={config.database}
                    placeholder={config.kind === "oracle" ? "XEPDB1" : undefined}
                    onChange={(event) => field("database", event.target.value)}
                  />
                </label>
                <div className="db-full db-environment-setting">
                  <label>
                    {tx("连接环境")}
                    <select
                      name="environment"
                      value={config.environment ?? "development"}
                      onChange={(event) => {
                        field("environment", event.target.value as DatabaseConfig["environment"]);
                        setDowngrade("");
                      }}
                    >
                      {databaseEnvironments.map((environment) => (
                        <option key={environment} value={environment}>
                          {databaseEnvironmentLabel(environment)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {config.environment === "production" && (
                    <p>{tx("生产库默认只读并遮盖敏感字段。写入需输入连接名，授权 10 分钟。")}</p>
                  )}
                  {removingProtection && (
                    <label>
                      {tx("输入「{name}」移除生产环境保护", { name: connection.name.trim() })}
                      <input
                        autoComplete="off"
                        value={downgrade}
                        onChange={(event) => setDowngrade(event.target.value)}
                      />
                    </label>
                  )}
                </div>
                <div className="db-endpoint">
                  <label>
                    {tx("主机地址")}
                    <input
                      {...control("host")}
                      required
                      value={config.host}
                      spellCheck={false}
                      placeholder={
                        config.kind === "elasticsearch" ? "https://example.com" : "db.example.com"
                      }
                      onChange={(event) => field("host", event.target.value)}
                      onBlur={() => normalizeAddress(false)}
                    />
                  </label>
                  <label>
                    {tx("端口")}
                    <input
                      {...control("port")}
                      type="number"
                      min={1}
                      max={65535}
                      required
                      value={Number.isNaN(config.port) ? "" : config.port}
                      placeholder={String(databasePorts[config.kind])}
                      onChange={(event) => field("port", event.target.valueAsNumber)}
                    />
                  </label>
                </div>
                {config.kind === "elasticsearch" && (
                  <p className="db-full">{tx("粘贴 HTTP/HTTPS 根地址可自动设置端口和 TLS。")}</p>
                )}
              </section>
              <section aria-labelledby="database-auth-title">
                <h3 id="database-auth-title">
                  <ToolbarIcon name="user" />
                  {tx("身份验证")}
                </h3>
                {config.kind === "elasticsearch" && (
                  <label className={apiKey ? undefined : "db-full"}>
                    {tx("认证方式")}
                    <select
                      name="auth_mode"
                      value={config.auth_mode ?? "basic"}
                      onChange={(event) => {
                        const mode = event.target.value as "basic" | "api_key";
                        const original =
                          connection?.kind === "elasticsearch" &&
                          (connection.auth_mode ?? "basic") === mode;
                        setConfig({
                          ...config,
                          auth_mode: original ? connection.auth_mode : mode,
                          credential_id: original ? connection.credential_id : null,
                        });
                        setPassword("");
                        setRemember(original && !!connection.credential_id);
                      }}
                    >
                      <option value="basic">{tx("用户名和密码")}</option>
                      <option value="api_key">{tx("API Key")}</option>
                    </select>
                  </label>
                )}
                {!apiKey && (
                  <label>
                    {tx("用户名")}
                    <input
                      value={config.username}
                      maxLength={512}
                      onChange={(event) => field("username", event.target.value)}
                      autoComplete="off"
                    />
                  </label>
                )}
                <label>
                  {apiKey ? tx("API Key") : tx("密码")}
                  <input
                    {...control("password")}
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={
                      remember && config.credential_id
                        ? apiKey
                          ? tx("留空使用已保存的 API Key")
                          : tx("留空使用已保存密码")
                        : ""
                    }
                    autoComplete="new-password"
                  />
                </label>
                {config.kind === "mongodb" && (
                  <label>
                    {tx("认证数据库")}
                    <input
                      {...control("auth_source")}
                      value={config.auth_source ?? "admin"}
                      onChange={(event) => field("auth_source", event.target.value)}
                    />
                  </label>
                )}
                <label className="checkbox-label db-full">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(event) => setRemember(event.target.checked)}
                  />
                  {apiKey ? tx("记住 API Key（系统凭据库）") : tx("记住密码（系统凭据库）")}
                </label>
                {remember && config.credential_id && !password && (
                  <p className="db-full">
                    {tx("更改连接目标、账号或安全设置后，请重新输入凭据。")}
                  </p>
                )}
                {connection?.credential_id && (!remember || !config.credential_id) && (
                  <p className="db-full">{tx("保存后将移除原来记住的凭据。")}</p>
                )}
              </section>
              <section aria-labelledby="database-options-title">
                <h3 id="database-options-title">
                  <ToolbarIcon name="shield" />
                  {tx("网络与安全")}
                </h3>
                <label className="checkbox-label db-full">
                  <input
                    type="checkbox"
                    checked={config.tls}
                    onChange={(event) => field("tls", event.target.checked)}
                  />
                  {tx("启用 TLS")}
                </label>
                <label>
                  {tx("SSH 隧道")}
                  <select
                    value={config.ssh_target?.connection_id ?? ""}
                    onChange={(event) => {
                      const selected = ssh.find((item) => item.id === event.target.value);
                      field(
                        "ssh_target",
                        selected ? sshTargetFor(selected, workspaceId) : undefined,
                      );
                    }}
                  >
                    <option value="">{tx("直连")}</option>
                    {ssh.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                {config.tls && (
                  <label>
                    {tx("CA 证书路径（可选）")}
                    <input
                      {...control("ca_file")}
                      value={config.ca_file}
                      placeholder={tx("使用默认信任库")}
                      onChange={(event) => field("ca_file", event.target.value)}
                    />
                  </label>
                )}
                <p className="db-full">
                  {config.tls
                    ? tx("TLS 验证服务器证书和主机名。SSH 隧道由所选 SSH 服务器访问数据库地址。")
                    : tx("TLS 已关闭，数据库客户端不会验证服务器证书。")}
                </p>
              </section>
            </div>
          </fieldset>
          <details
            ref={components}
            className="db-install"
            onToggle={(event) => {
              setComponentsOpen(event.currentTarget.open);
            }}
          >
            <summary>{tx("安装或管理连接组件")}</summary>
            {componentsOpen && (
              <DatabaseComponents selectedKind={config.kind} showHeading={false} />
            )}
          </details>
        </div>
        {issue ? (
          <div className="db-feedback" role="alert" id="database-feedback">
            <ToolbarIcon name="circleAlert" />
            <span>{issue.message}</span>
            {issue.components && (
              <button
                type="button"
                onClick={() => {
                  if (components.current) {
                    components.current.open = true;
                    components.current.querySelector("summary")?.focus();
                    components.current.scrollIntoView?.({ block: "start" });
                  }
                }}
              >
                {tx("数据库组件")}
              </button>
            )}
          </div>
        ) : (
          elapsed !== null && (
            <div className="db-feedback" role="status">
              <ToolbarIcon name="link" />
              {tx("数据库连接测试成功。")} {tx("{elapsed} 毫秒", { elapsed })}
            </div>
          )
        )}
        <footer>
          <button type="button" disabled={busy} onClick={() => void test()}>
            <ToolbarIcon name="play" />
            {pending === "test" ? tx("正在测试连接…") : tx("测试连接")}
          </button>
          <button type="button" disabled={busy} onClick={close}>
            {tx("取消")}
          </button>
          <button
            className="primary"
            disabled={busy || (removingProtection && downgrade !== connection.name.trim())}
          >
            {pending === "save" ? tx("正在保存…") : tx("保存连接")}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
