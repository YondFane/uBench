import { tx } from "../i18n.ts";
import type { AgentLog, Catalog, CodexSettings, Outcome } from "./types.ts";

export const efforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
export const defaults: CodexSettings = { model: "", effort: "" };

export function validSettings(value: CodexSettings) {
  return (
    !!value &&
    (value.fast === undefined || typeof value.fast === "boolean") &&
    typeof value.model === "string" &&
    (!value.model || /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value.model)) &&
    (value.effort === "" || efforts.includes(value.effort))
  );
}

export function modelLabel(settings: CodexSettings = defaults) {
  return [settings.model || tx("CLI 默认模型"), settings.effort].filter(Boolean).join(" · ");
}

export function catalogStatus(catalog: Catalog, settings: CodexSettings = defaults) {
  const match = catalog.models.find((m) => m.slug === settings.model);
  const lines: string[] = [];
  switch (catalog.warning) {
    case "timeout":
      lines.push(tx("模型列表请求超时，请检查网络或代理。"));
      break;
    case "auth":
      lines.push(tx("模型列表需要授权，请运行 codex login status。"));
      break;
    case "network":
      lines.push(tx("模型列表刷新失败，请检查网络或代理。"));
      break;
    case "unavailable":
      lines.push(tx("无法读取模型列表，请检查 Codex 版本及启动参数。"));
      break;
  }
  if (settings.model && catalog.models.length && !match)
    lines.push(tx("列表中没有 {model}，请核对名称和账号权限。", { model: settings.model }));
  if (
    match?.efforts.length &&
    settings.effort &&
    !match.efforts.some((l) => l.effort === settings.effort)
  )
    lines.push(tx("当前模型未列出此推理强度，请检查选择。"));
  return lines.join(" ");
}

const mcpAuth =
  /AuthRequired|\bmcp\b[^\n]{0,400}(?:oauth|not logged in|requires? auth|unauthorized|401)/i;
const metadata =
  /failed to refresh available models|fallback (?:model )?metadata|model metadata .*not found/i;
// Redaction treats the word after "session:" as a credential, including Codex's "required".
// 脱敏会将“session:”后的首词视为凭据，包括 Codex 报错中的“required”。
const required =
  /(?:required|failed to (?:create|initialize) session:\s*\[…\]) MCP servers?.*(?:fail|not initialized|unavailable)/i;
const transport = /rmcp::transport|mcp startup|mcp (?:client|server)|AuthRequired/i;

export function agentWarnings(stderr: string) {
  const messages: string[] = [];
  if (/project_doc_max_bytes/i.test(stderr))
    messages.push(tx("项目指令可能被截断，请检查 AGENTS.md 的大小和 Codex 指令上限。"));
  if (metadata.test(stderr)) messages.push(tx("模型列表或元数据不可用，Codex 仍返回了结果。"));
  if (mcpAuth.test(stderr))
    messages.push(tx("MCP 授权未完成，已保留本次结果。需要该工具时请运行 codex mcp list 检查。"));
  return messages.join(" ");
}

function diagnosis(o: Outcome) {
  if (o.timedOut) return tx("运行超时，请检查连接或调整任务超时。");
  if (o.success && (o.stdoutIncomplete ?? o.truncated)) return tx("输出不完整，请精简任务后重试。");
  const lines = o.stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.some((l) => required.test(l)))
    return tx("必需的 MCP 服务启动失败。请检查配置和授权后重试。");
  // Prefer the final request error over independent startup warnings.
  // 优先展示最终请求错误，避免将独立的启动警告当成失败原因。
  const final = lines
    .filter((l) => !metadata.test(l) && !transport.test(l) && !/^warn(?:ing)?:/i.test(l))
    .slice(-6)
    .reverse();
  for (const line of final) {
    if (
      /model.*(?:not found|not supported|unsupported|not available|does not exist|invalid)|(?:unknown|unsupported|invalid) model|model_not_found|reasoning[_ ]effort/i.test(
        line,
      )
    )
      return tx("模型或推理强度不可用，请检查选择和账号权限。");
    if (
      /\b(?:401|403)\b|unauthorized|authentication|not logged in|invalid (?:api key|token)|login required|invalid_api_key/i.test(
        line,
      )
    )
      return tx("模型服务授权失败，请检查 CLI 登录状态和账号权限。");
    if (/timed? ?out|deadline exceeded/i.test(line)) return tx("请求超时，请检查模型服务和代理。");
    if (
      /connection (?:refused|reset|closed)|network|dns|error sending request|failed to connect|stream disconnected|ECONN|unreachable|proxy|tls error/i.test(
        line,
      )
    )
      return tx("网络连接失败，请检查网络、代理和模型服务地址。");
    if (/\b(error|fatal)\b/i.test(line)) break;
  }
  if (o.success && !o.stdout.trim()) return tx("Agent 没有输出，请检查命令行配置。");
  if (mcpAuth.test(o.stderr) && !final.some((l) => /\b(error|fatal)\b/i.test(l)))
    return tx("检测到 MCP 授权提示。请用 codex mcp list 核对服务，并检查日志末尾。");
  return tx("Agent 执行失败，请查看终端输出。");
}

export class AgentFailure extends Error {
  log: AgentLog;
  constructor(stage: AgentLog["stage"], outcome: Outcome) {
    const { stdout, stderr, code, elapsedMs, truncated } = outcome;
    const lines = stderr
      .trim()
      .split(/\r?\n/)
      .filter((l) => l.trim() && !metadata.test(l) && !transport.test(l));
    const last =
      lines
        .slice()
        .reverse()
        .find((l) => /\b(error|fatal|failed)\b/i.test(l)) || lines.at(-1);
    const detail = !outcome.success && !outcome.timedOut && last ? last.slice(-360) : "";
    super(
      [diagnosis(outcome), code !== null && code !== 0 ? tx("退出码 {code}", { code }) : "", detail]
        .filter(Boolean)
        .join("\n"),
    );
    this.log = {
      stage,
      at: Date.now(),
      text: [stdout && "stdout\n" + stdout, stderr && "stderr\n" + stderr]
        .filter(Boolean)
        .join("\n"),
      code,
      elapsedMs,
      truncated,
    };
  }
}

export function consultResult(stage: AgentLog["stage"], outcome: Outcome) {
  if (outcome.cancelled) throw Error(tx("已取消任务。"));
  if (!outcome.success || (outcome.stdoutIncomplete ?? outcome.truncated) || !outcome.stdout.trim())
    throw new AgentFailure(stage, outcome);
  return outcome.stdout.trim();
}
