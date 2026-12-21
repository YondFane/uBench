import { useEffect, useId, useRef, useState } from "react";
import { tx } from "../../lib/i18n";
import {
  catalogStatus,
  defaults,
  efforts,
  validSettings,
} from "../../lib/workbench/agent-diagnostics";
import type { AgentLog, Catalog, CodexSettings } from "../../lib/workbench/types";
import { useDesk } from "./Bridge";
import { Btn, Field, time } from "./Common";

export function CodexFields({
  value = defaults,
  change,
  disabled = false,
}: {
  value?: CodexSettings;
  change: (settings: CodexSettings) => void;
  disabled?: boolean;
}) {
  const { store } = useDesk();
  const [catalog, setCatalog] = useState<Catalog>();
  const [checking, setChecking] = useState(false);
  const id = useId();
  const running = useRef("");
  useEffect(
    () => () => {
      if (running.current) void store.cancel(running.current);
      running.current = "";
    },
    [store],
  );
  const check = async () => {
    if (running.current) return;
    const job = crypto.randomUUID();
    running.current = job;
    setChecking(true);
    try {
      const result = await store.catalog(job, null, new AbortController());
      if (running.current === job) setCatalog(result);
    } catch (err) {
      store.showError(err);
    } finally {
      if (running.current === job) {
        running.current = "";
        setChecking(false);
      }
    }
  };
  const levels = catalog?.models.find((m) => m.slug === value.model)?.efforts.map((l) => l.effort);
  const status = !validSettings(value)
    ? tx("请检查 Codex 模型名称和推理强度。")
    : catalog && catalogStatus(catalog, value);
  return (
    <div className="wb-codex-options">
      <div className="wb-codex-row">
        <Field label={tx("Codex 模型")}>
          <input
            type="text"
            value={value.model}
            maxLength={128}
            list={id}
            disabled={disabled}
            placeholder={tx("CLI 默认模型")}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => change({ ...value, model: e.target.value.trim() })}
          />
          <datalist id={id}>
            {catalog?.models.map((m, i) => (
              <option key={i} value={m.slug} />
            ))}
          </datalist>
        </Field>
        <Field label={tx("推理强度")}>
          <select
            disabled={disabled}
            value={value.effort}
            onChange={(e) => change({ ...value, effort: e.target.value })}
          >
            <option value="">{tx("跟随 CLI")}</option>
            {efforts.map((e) => (
              <option value={e} key={e} disabled={!!levels?.length && !levels.includes(e)}>
                {e}
              </option>
            ))}
          </select>
        </Field>
        <Btn disabled={disabled || checking} icon="refresh" onClick={() => void check()}>
          {checking ? tx("正在检查…") : tx("检查模型")}
        </Btn>
      </div>
      <small role="status" data-warning={!!status || undefined}>
        {status ||
          (catalog
            ? tx("已读取 {n} 个模型。列表可能来自缓存，实际权限以请求结果为准。", {
                n: catalog.models.length,
              })
            : tx("留空沿用 CLI 设置。检查只读取模型列表，不发送任务。"))}
      </small>
    </div>
  );
}

export function FailureOutput({ log }: { log: AgentLog }) {
  const stage =
    log.stage === "plan"
      ? tx("开发计划")
      : log.stage === "develop"
        ? tx("开始开发")
        : tx("AI 审查");
  return (
    <details className="wb-failure-log">
      <summary>
        {tx("最近一次失败日志")} · {stage} · {time(log.at)}
      </summary>
      <small>
        {tx("退出码 {code}", { code: log.code ?? "—" })} ·{" "}
        {tx("用时 {seconds} 秒", { seconds: (log.elapsedMs / 1000).toFixed(1) })}
      </small>
      {log.truncated && (
        <p className="wb-caution">{tx("日志超过保留上限或输出中断，仅显示已保存内容。")}</p>
      )}
      <pre className="wb-output">{log.text || tx("Agent 没有输出，请检查命令行配置。")}</pre>
    </details>
  );
}
