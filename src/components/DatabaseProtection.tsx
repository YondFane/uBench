import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { databaseEnvironmentLabel, type DatabaseConfig } from "../lib/database";
import { tx } from "../lib/i18n";
import { useOptionalDesk } from "./workbench/Bridge";

type Operation = { time: number; action: string; success: boolean };
type Prompt = "write" | "reveal" | "history";

function operationName(action: string) {
  const labels: Record<string, string> = {
    lock: tx("恢复只读"),
    unlock: tx("授权写入"),
    reveal: tx("显示敏感字段"),
    preflight: tx("SQL 执行前检查"),
    query: tx("执行查询"),
    insert: tx("插入文档"),
    replace: tx("替换文档"),
    delete: tx("删除文档"),
    apply: tx("应用到事务"),
    commit: tx("提交事务"),
    rollback: tx("回滚事务"),
    table: tx("读取表数据"),
    browse: tx("浏览对象"),
    explain: tx("执行计划"),
  };
  return labels[action] ?? tx("数据库操作");
}

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return (
    <span>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

export function useDatabaseProtection({
  config,
  handle,
  active: visible,
  busy,
  writable,
  pending = false,
  run,
  setMode,
}: {
  config: DatabaseConfig;
  handle: string | null;
  active: boolean;
  busy: boolean;
  writable: boolean;
  pending?: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  setMode: (
    enable: boolean,
    confirmation?: string,
    purpose?: string,
  ) => Promise<{ expiresAt?: number }>;
}) {
  const desk = useOptionalDesk();
  const active = visible && !desk?.host.active;
  const production = config.environment === "production";
  const [writeUntil, setWriteUntil] = useState(0);
  const [showUntil, setShowUntil] = useState(0);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [history, setHistory] = useState<Operation[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const autoLock = useRef(false);
  const current = useRef(handle);
  current.current = handle;
  const view = useRef(0);
  useEffect(() => {
    return () => {
      view.current++;
    };
  }, [active, handle]);
  const expired = production && writable && Date.now() >= writeUntil;
  const masked = production && (!active || !handle || Date.now() >= showUntil);
  const connectionName = config.name.trim();

  useEffect(() => {
    if (!handle) {
      setWriteUntil(0);
      setHistory([]);
      autoLock.current = false;
    }
    if (!handle || !active) {
      setShowUntil(0);
      dismiss();
    }
  }, [handle, active]);
  useEffect(() => {
    if (!prompt) return;
    const modal = dialog.current;
    modal?.showModal();
    modal?.querySelector("input")?.focus();
    return () => modal?.close();
  }, [prompt]);

  useEffect(() => {
    if (!writeUntil && !showUntil) return;
    function update() {
      if (writeUntil && Date.now() >= writeUntil) setWriteUntil(0);
      if (showUntil && Date.now() >= showUntil) setShowUntil(0);
    }
    const timer = setInterval(update, 500);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [writeUntil, showUntil]);

  useEffect(() => {
    if (!expired || !handle || busy || pending || autoLock.current) return;
    autoLock.current = true;
    void run(async () => {
      await setMode(false);
    });
  }, [expired, handle, busy, pending, run, setMode]);

  const canAuthorize =
    name === connectionName &&
    !busy &&
    (prompt !== "write" ||
      (!!purpose.trim() && purpose.length <= 200 && !/[\x00-\x1f\x7f-\x9f]/.test(purpose)));
  function dismiss() {
    setPrompt(null);
    setPurpose("");
    setName("");
  }
  function ask(action: Prompt) {
    setName("");
    setPurpose("");
    setPrompt(action);
  }
  function authorize() {
    if (!handle || !prompt || !canAuthorize) return;
    const ticket = view.current;
    dismiss();
    void run(async () => {
      if (prompt === "write") {
        const value = await setMode(true, name, purpose.trim());
        if (handle !== current.current) return;
        autoLock.current = false;
        setWriteUntil(value.expiresAt ?? 0);
      } else if (prompt === "reveal") {
        await invoke("database_request", { handle, request: { op: "reveal", confirmation: name } });
        if (view.current === ticket && handle === current.current) setShowUntil(Date.now() + 60000);
      }
    });
  }

  const controls = production ? (
    <div className="db-protection">
      <strong className="db-environment" data-environment="production">
        {tx("生产")}
      </strong>
      <span className="db-protection-state" role="status">
        {expired ? (
          pending ? (
            tx("授权已过期，可续期或回滚")
          ) : (
            tx("授权已过期")
          )
        ) : writable ? (
          <>
            {tx("允许写入")} <Countdown until={writeUntil} />
          </>
        ) : (
          tx("只读")
        )}
        {" · "}
        {masked ? (
          tx("敏感字段已遮盖")
        ) : (
          <>
            {tx("已显示原文")} <Countdown until={showUntil} />
          </>
        )}
      </span>
      {handle && (
        <>
          {!writable || expired ? (
            <button disabled={busy} onClick={() => ask("write")}>
              {expired ? tx("续期写入") : tx("授权写入")}
            </button>
          ) : (
            <button
              disabled={busy || pending}
              onClick={() =>
                void run(async () => {
                  await setMode(false);
                  setWriteUntil(0);
                })
              }
            >
              {tx("恢复只读")}
            </button>
          )}
          <button
            disabled={busy && masked}
            onClick={() => (masked ? ask("reveal") : setShowUntil(0))}
          >
            {masked ? tx("显示敏感字段") : tx("立即遮盖")}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const ticket = view.current;
                const entries = await invoke<Operation[]>("database_request", {
                  handle,
                  request: { op: "protectionHistory" },
                });
                if (view.current === ticket && current.current === handle) {
                  setHistory(entries);
                  ask("history");
                }
              })
            }
          >
            {tx("操作记录")}
          </button>
        </>
      )}
      {prompt && (
        <dialog
          ref={dialog}
          className="database-confirm-dialog db-protection-dialog"
          onCancel={dismiss}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <h3>
            {prompt === "write"
              ? tx("生产库写入授权")
              : prompt === "reveal"
                ? tx("显示敏感字段")
                : tx("操作记录")}
          </h3>
          <p className="db-protection-target">
            {connectionName} · {config.host}:{config.port} {config.database}
          </p>
          {prompt === "history" ? (
            <>
              <p>{tx("本次运行最多保留 256 条生产库操作，仅显示当前连接的时间、操作和结果。")}</p>
              <div className="db-audit">
                {!history.length && <p>{tx("暂无操作记录")}</p>}
                {history.map((item, index) => (
                  <div key={index}>
                    <time>{new Date(item.time).toLocaleString()}</time>
                    <span>{operationName(item.action)}</span>
                    <b data-success={item.success}>
                      {item.success ? tx("成功") : tx("失败或已阻止")}
                    </b>
                  </div>
                ))}
              </div>
              <button onClick={dismiss}>{tx("关闭")}</button>
            </>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                authorize();
              }}
            >
              <p>
                {prompt === "write"
                  ? tx(
                      "仅此连接允许写入 10 分钟。到期后会阻止新的写入及提交，未提交的事务仍可回滚。",
                    )
                  : tx("本页将在 60 秒内显示原文，复制和导出将包含原始值。切换连接后重新遮盖。")}
              </p>
              <label className="db-typed-confirm">
                {tx("输入连接名「{name}」确认", { name: connectionName })}
                <input
                  autoComplete="off"
                  spellCheck={false}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              {prompt === "write" && (
                <label className="db-typed-confirm">
                  {tx("写入用途（仅用于本次确认，不保留）")}
                  <input
                    autoComplete="off"
                    name="purpose"
                    required
                    maxLength={200}
                    spellCheck={false}
                    value={purpose}
                    onChange={(event) => setPurpose(event.target.value)}
                    placeholder={tx("简述变更原因，请勿填写敏感信息")}
                  />
                </label>
              )}
              <button type="button" onClick={dismiss}>
                {tx("取消")}
              </button>
              <button className="primary" disabled={!canAuthorize}>
                {prompt === "write" ? tx("授权 10 分钟") : tx("显示 60 秒")}
              </button>
            </form>
          )}
        </dialog>
      )}
    </div>
  ) : null;
  const badge = production ? null : (
    <span className="db-environment" data-environment={config.environment ?? "development"}>
      {databaseEnvironmentLabel(config.environment)}
    </span>
  );
  return {
    production,
    expired,
    masked,
    controls,
    badge,
    requestWrite: () => ask("write"),
    expire: () => setWriteUntil(0),
  };
}
