import { parse, stringify } from "lossless-json";
import { tx } from "../i18n.ts";
import type { Attachment, Incident, LogSample } from "./types.ts";

const graphemes =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

// Respect UTF-16 budgets without sending half a character through JSON. Negative limits keep the tail.
// 按 UTF-16 长度限制裁剪，避免经 JSON 传输半个字符。负数表示保留末尾。
export function clipText(text: string, limit: number) {
  if (text.length <= Math.abs(limit)) return text;
  const boundary = limit < 0 ? text.length + limit : limit;
  const part = graphemes?.segment(text).containing(boundary);
  let start = boundary,
    end = boundary;
  if (part && part.index < boundary) {
    start = part.index;
    end = start + part.segment.length;
  } else if (!part && (text.codePointAt(boundary - 1) ?? 0) > 0xffff) {
    start--;
    end++;
  }
  return limit < 0 ? text.slice(end) : text.slice(0, start);
}

const hidden = "[…]";
const credential =
  /^(?:proxy[-_]?authorization|authorization|(?:set[-_]?)?cookie|x[-_]?(?:access[-_]?)?(?:token|api[-_]?key|auth)|.*(?:password|passwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|client[-_]?secret)|pwd|credentials?|session(?:[-_]?id)?|signature|sig|auth|key)$/i;
function maskObject(
  key: string,
  entry: unknown,
  keepVariable?: (value: string) => boolean,
): unknown {
  if (typeof entry === "string" && keepVariable?.(entry)) return entry;
  if (credential.test(key)) return hidden;
  if (typeof entry === "string") return maskText(entry);
  if (entry && typeof entry === "object" && "value" in entry) {
    const name = "name" in entry ? entry.name : "key" in entry ? entry.key : "";
    if (typeof name === "string" && (credential.test(name) || name === hidden))
      return typeof entry.value === "string" && keepVariable?.(entry.value)
        ? entry
        : { ...entry, value: hidden };
  }
  return entry;
}
function maskText(value: string) {
  return value
    .replace(
      /-----BEGIN [^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n]*PRIVATE KEY-----|$)/gi,
      hidden,
    )
    .replace(/^[\s\S]*?-----END [^\r\n]*PRIVATE KEY-----/i, hidden)
    .replace(/([a-z][a-z\d+.-]{0,32}:\/\/)[^\s/@]+@/gi, "$1" + hidden + "@")
    .replace(
      /((?:^|[\s'"])(?:proxy-authorization|authorization|(?:set-)?cookie|x-api-key)\s*:\s*)[^\r\n]+/gim,
      "$1" + hidden,
    )
    .replace(/(\b(?:bearer|basic)\s+)[a-z0-9+_./=-]+/gi, "$1" + hidden)
    .replace(
      /((?:^|[\s?&,;{("'`])(?:[\w.-]*(?:password|passwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|client[-_]?secret)|pwd|authorization|credentials?|session(?:[-_]?id)?|cookie|signature|sig|auth|key)["']?\s*[:=]\s*)("(?:\\.|[^"\\\r\n])*(?:"|$)|'(?:\\.|[^'\\\r\n])*(?:'|$)|[^\n&\s,;}]+)/gim,
      (_, prefix: string, matched: string) =>
        prefix +
        (matched.startsWith('"')
          ? '"' + hidden + '"'
          : matched.startsWith("'")
            ? "'" + hidden + "'"
            : hidden),
    )
    .replace(
      /((?:^|\s)--(?:[\w-]+-)?(?:password|passwd|secret|token|api[-_]?key|auth|cookie|credentials?|key|user)(?:\s+|=))(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s]+)/gi,
      "$1" + hidden,
    )
    .replace(/([?&])([^?#&=\s]{1,100})=([^#&\s]+)/g, (all, delimiter: string, name: string) => {
      try {
        if (credential.test(decodeURIComponent(name))) return delimiter + name + "=" + hidden;
      } catch {
        // Ignore malformed escape sequences in free-form logs.
        // 忽略非结构化日志中无效的转义序列。
      }
      return all;
    })
    .replace(
      /(?:gh[pousr]_[\w]{20,}|github_pat_[\w]{20,}|sk-[\w-]{20,}|AKIA[A-Z0-9]{16}|eyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,})/g,
      hidden,
    );
}

export function redact(text: string) {
  return redactContent(text);
}

export function redactContent(text: string, keepVariable?: (value: string) => boolean) {
  const value = text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\u0000/g, "");
  if (/^\s*[{[]/.test(value)) {
    try {
      // Keep large IDs intact. Applying a text regex to serialized JSON would also remove its quotes.
      // 保留大整数 ID。直接对序列化后的 JSON 做文本替换也会破坏引号。
      let changed = false;
      const masked = parse(value, (key, entry) => {
        const result = maskObject(key, entry, keepVariable);
        if (result !== entry) changed = true;
        return result;
      });
      if (keepVariable && !changed) return value;
      return stringify(masked, null, 2) ?? hidden;
    } catch {
      // Partial responses and mixed logs are plain text.
      // 不完整的响应与混合日志按纯文本处理。
    }
  }
  return maskText(value);
}

export function sensitivePath(path: string) {
  return /(?:^|[\\/])(?:(?:\.ssh|\.gnupg|\.aws|\.kube)[\\/].*|\.git[\\/]config|\.env(?:rc|\..*)?|\.npmrc|\.netrc|\.pypirc|id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?|credentials(?:\.json)?|secrets?(?:\..*)?|[^\\/]+\.(?:p12|pfx|pem|key|p8|pkcs12|jks|kdbx))$/i.test(
    path,
  );
}

export function safeAttachment(a: Attachment, limit = 16000): Attachment {
  const blocked = sensitivePath(a.path ?? a.title);
  const clean = blocked ? tx("敏感文件内容已排除。") : redact(a.text);
  return {
    ...a,
    title: clipText(redact(a.title), 320),
    text: clean.length > limit ? clipText(clean, limit) + "\n…" : clean,
  };
}

export function attachmentText(input: Attachment) {
  const a = safeAttachment(input);
  return [a.title, a.text].join("\n");
}

export function checkedPrompt(prompt: string) {
  if (!prompt.trim() || prompt.includes("\0")) throw Error(tx("任务描述为空或超过 128 KiB。"));
  const bytes = new TextEncoder().encode(prompt).byteLength;
  if (bytes > 128 * 1024)
    throw Error(
      tx("完整提示词超过 128 KiB 上限 {n} 字节，请精简输入或上下文。", {
        n: bytes - 128 * 1024,
      }),
    );
  return prompt;
}

export function extractTrace(value: string) {
  return (
    value
      .match(
        /\b(?:x[-_])?(?:trace[-_]?id|request[-_]?id|correlation[-_]?id|traceparent)["']?\s*[:=]\s*["']?([a-z0-9_.:-]{4,128})/i,
      )?.[1]
      ?.replace(/^00-([a-f\d]{32})-[a-f\d]{16}-[a-f\d]{2}$/i, "$1") ?? ""
  );
}
export function sourceLink(text: string) {
  const match = text.match(
    /(?:^|[\s(@])((?:[\w.@-]+[\\/])*[\w.-]+\.(?:[cm]?[jt]sx?|vue|rs|go|py|java|kt|rb|php|cs|cpp|c|sql)):(\d{1,7})\b/m,
  );
  return match && !match[1].split(/[\\/]/).includes("..")
    ? { path: match[1].replace(/^\.[\\/]/, ""), line: Number(match[2]) }
    : undefined;
}
export function incident(
  input: Partial<Incident> & Pick<Incident, "title" | "page" | "body">,
): Incident {
  const body = redact(input.body).slice(-24000);
  const trace = redact(input.trace?.trim() || extractTrace(body)).slice(0, 128);
  const logs = (input.logs ?? []).slice(-300).map((row) => ({
    ...row,
    message: redact(row.message).slice(0, 2000),
    source: redact(row.source),
  }));
  return {
    at: Date.now(),
    ...sourceLink(body),
    ...input,
    title: redact(input.title),
    body,
    trace,
    logs,
  };
}
export function matchesTrace(message: string, trace: string) {
  if (!trace) return false;
  const explicit = extractTrace(message);
  if (explicit) return explicit === trace;
  let at = -1;
  while ((at = message.indexOf(trace, at + 1)) !== -1) {
    const before = message[at - 1] ?? "",
      after = message[at + trace.length] ?? "";
    if (!/[\w.-]/.test(before) && !/[\w.-]/.test(after)) return true;
  }
  return false;
}
export function relatedLogs(item: Incident, other: LogSample[]) {
  const seen = new Set<string>();
  const trace = item.trace;
  const merged = trace
    ? [...item.logs, ...other.filter((row) => matchesTrace(row.message, trace))]
    : item.logs;
  return merged
    .filter((row) => {
      const key = JSON.stringify([row.at, row.source, row.message]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.at - b.at)
    .slice(-300)
    .map((row) => ({
      ...row,
      message: redact(row.message).slice(0, 2000),
      source: redact(row.source),
    }));
}
export function incidentSummary(item: Incident, logs: LogSample[]) {
  return redact(
    [
      item.title,
      item.trace ? `Trace ID  ${item.trace}` : "",
      item.body,
      ...logs.map(
        (row) => `${new Date(row.at).toISOString()} [${row.source}] ${row.level} ${row.message}`,
      ),
    ]
      .filter(Boolean)
      .join("\n"),
  ).slice(0, 32000);
}
export function extractCode(result: string) {
  return (result.match(/```[^\n]*\n([\s\S]*?)\n?```/)?.[1] ?? result).trim();
}
