import { tx } from "./i18n.ts";

export const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type Method = (typeof methods)[number];
export type BodyKind = "empty" | "json" | "text" | "form" | "multipart";
export type Field = {
  key: string;
  value: string;
  enabled: boolean;
  file?: boolean;
  directory?: string;
};
export type ApiDraft = {
  method: Method;
  url: string;
  params: Field[];
  headers: Field[];
  kind: BodyKind;
  text: string;
  fields: Field[];
  bearer: boolean;
  timeout: number;
};
export type ApiResponse = {
  status: number;
  reason: string;
  size: number;
  elapsedMs: number;
  headers: [string, string][];
  body: string;
  truncated: boolean;
  binary: boolean;
};
export type SavedRequest = { name: string; draft: ApiDraft };
export type ApiEnvironment = { name: string; variables: Field[]; token: string };
export const field = (key = "", value = "", enabled = true): Field => ({ key, value, enabled });
export const blankRequest = (url = ""): ApiDraft => ({
  method: "GET",
  url,
  params: [],
  headers: [],
  kind: "empty",
  text: "",
  fields: [],
  bearer: false,
  timeout: 30,
});

export function apiError(error: unknown) {
  const messages: Record<string, string> = {
    API_URL: tx("请输入有效的 HTTP 或 HTTPS 地址，地址中不能包含登录凭据。"),
    API_METHOD: tx("请求方法无效，GET 和 HEAD 不支持请求体。"),
    API_HEADERS: tx("请求头格式无效，最多 100 项、共 64 KiB。"),
    API_MANAGED_HEADER: tx(
      "请移除由客户端管理的请求头，例如 Host、Content-Length、Accept-Encoding 或上传时的 Content-Type。",
    ),
    API_FILE: tx("请选择当前项目内的普通文件，确认文件仍存在且可以读取。"),
    API_FIELD: tx("请填写有效的字段名。"),
    API_SIZE: tx("内容过大。文本上限为 1 MiB，上传合计最多 8 MiB。"),
    API_BUSY: tx("正在处理其他请求，请稍后重试。"),
    API_TIMEOUT: tx("请求超时。请检查服务端状态后再重试。"),
    API_CANCELLED: tx("已取消等待，请核对服务端是否已处理请求。"),
    API_NETWORK: tx("传输失败。请检查网络和服务端状态。"),
    API_CONNECT: tx("连接失败，请检查服务地址、端口、网络和 TLS 证书。"),
    API_SPEC: tx("无法解析 OpenAPI 文档，请检查版本和 paths。"),
    API_JSON: tx("请求体不是有效的 JSON。"),
    API_IMPORT: tx("没有找到可导入的请求，请检查格式。"),
  };
  const key = error instanceof Error ? error.message : String(error);
  if (key.startsWith("API_SPEC_PRECISION "))
    return tx("无法准确读取 YAML 中的数字 {p0}。请用 JSON 导入，或将 ID 写成字符串。", {
      p0: key.slice("API_SPEC_PRECISION ".length),
    });
  return messages[key] ?? key;
}

export function requestBodyEnabled(method: Method) {
  return method !== "GET" && method !== "HEAD";
}

export function prepareRequest(draft: ApiDraft, env: ApiEnvironment, directory?: string) {
  const variables = new Map<string, string>();
  for (const { key, value, enabled } of env.variables) {
    if (!enabled || (!key && !value)) continue;
    if (!/^[a-zA-Z_][\w.-]*$/.test(key) || variables.has(key))
      throw Error(tx("变量名无效或重复，请检查环境配置。"));
    variables.set(key, value);
  }
  let budget = 2 * 1024 * 1024;
  const render = (text: string) => {
    if (text.length > 1024 * 1024) throw Error("API_SIZE");
    const result = text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key: string) => {
      if (!variables.get(key)) throw Error(tx("请先填写环境变量 {p0}。", { p0: key }));
      const value = variables.get(key)!;
      budget -= value.length;
      if (budget < 0) throw Error("API_SIZE");
      return value;
    });
    if (result.length > 1024 * 1024) throw Error("API_SIZE");
    return result;
  };
  const pairs = (items: Field[]): [string, string][] =>
    items
      .filter((f) => f.enabled && (f.key || f.value))
      .map(({ key, value }) => {
        if (!key.trim()) throw Error("API_FIELD");
        return [render(key.trim()), render(value)];
      });
  if (
    [draft.params, draft.headers, draft.fields, env.variables].some((items) => items.length > 100)
  )
    throw Error("API_SIZE");
  const raw = render(draft.url.trim());
  let url: URL;
  try {
    if (!/^https?:\/\//i.test(raw) || /[\r\n]/.test(raw) || raw.includes("{{")) throw Error();
    url = new URL(raw);
    if (url.username || url.password || url.href.length > 16384) throw Error();
  } catch {
    throw Error("API_URL");
  }
  for (const [key, value] of pairs(draft.params)) url.searchParams.append(key, value);
  url.hash = "";
  if (url.href.length > 16384) throw Error("API_URL");
  const headers = pairs(draft.headers);
  if (draft.bearer) {
    if (!env.token.trim()) throw Error(tx("请在当前环境中填写 Bearer Token。"));
    if (headers.some(([name]) => name.toLowerCase() === "authorization"))
      throw Error(tx("请删除重复的 Authorization 请求头。"));
    headers.push(["Authorization", "Bearer " + env.token.trim()]);
  }
  if (headers.some(([k, v]) => !/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(k) || /[\r\n\0]/.test(v)))
    throw Error("API_HEADERS");
  if (!Number.isInteger(draft.timeout) || draft.timeout < 1 || draft.timeout > 120)
    throw Error(tx("超时时间应为 1 到 120 秒。"));
  const kind = requestBodyEnabled(draft.method) ? draft.kind : "empty";
  const body = () => {
    if (kind === "multipart")
      return {
        kind,
        fields: draft.fields
          .filter((f) => f.enabled && (f.key || f.value || f.file))
          .map((f) => {
            if (!f.key.trim()) throw Error("API_FIELD");
            if (f.file && (!directory || f.directory !== directory || !f.value))
              throw Error("API_FILE");
            return {
              key: render(f.key.trim()),
              value: f.file ? f.value : render(f.value),
              file: !!f.file,
            };
          }),
      };
    if (kind === "form") return { kind, fields: pairs(draft.fields.filter((f) => !f.file)) };
    if (kind === "empty") return { kind };
    const text = render(draft.text);
    if (kind === "json") {
      try {
        JSON.parse(text);
      } catch {
        throw Error("API_JSON");
      }
    }
    return { kind, text };
  };
  return {
    method: draft.method,
    url: url.href,
    timeout: draft.timeout,
    headers,
    body: body(),
    directory: directory || null,
  };
}

const sensitive =
  /(?:authorization|cookie|pass(?:word|wd|code|phrase|key)|pass$|token|secret|api[-_]?key|signature|credential|session|^key$|^auth$|^sig$|^pwd$|(?:access|private)[-_]?key)/i;
export function variableReference(value: string) {
  return /^(?:Bearer )?\{\{\s*[a-zA-Z_][\w.-]*\s*\}\}$/.test(value);
}
function safeField(f: Field) {
  if (f.file) return { ...field(f.key, "", false), file: true };
  return sensitive.test(f.key) && !variableReference(f.value)
    ? field(f.key, "", false)
    : field(f.key, f.value, f.enabled);
}
const jsonParts = /"(?:\\.|[^"\\])*"|\{\{\s*[a-zA-Z_][\w.-]*\s*\}\}|[{}[\],:]|[^\s{}[\],:"]+/g;

// Replace only the value spans. Re-serializing a parsed object could round IDs or collapse duplicate keys.
// 仅替换敏感值所在的文本区间。重新序列化对象可能损失大整数精度或合并同名字段。
function clearJsonFields(text: string) {
  JSON.parse(
    text.includes("{{")
      ? text.replace(jsonParts, (token) => (token.startsWith("{{") ? "null" : token))
      : text,
  );
  let output = "",
    copied = 0,
    depth = 0,
    previous = "",
    clear = false;
  for (const match of text.matchAll(jsonParts)) {
    const token = match[0];
    const opening = token === "[" || token === "{";
    if (depth) {
      if (opening) depth++;
      if (token === "]" || token === "}") depth--;
      if (!depth) copied = match.index + token.length;
    } else if (clear) {
      clear = false;
      if (!variableReference(token.startsWith('"') ? JSON.parse(token) : token)) {
        output += text.slice(copied, match.index) + '""';
        if (opening) depth = 1;
        else copied = match.index + token.length;
      }
    } else if (token === ":" && previous.startsWith('"')) {
      clear = sensitive.test(JSON.parse(previous).trim());
    }
    previous = token;
  }
  return output + text.slice(copied);
}

function templateBody(text: string) {
  if (!text.trim()) return { text, needsReview: false };
  try {
    if (/^\s*[[{]/.test(text)) return { text: clearJsonFields(text), needsReview: false };
    const pairs = text.split("&");
    if (pairs.every((pair) => !pair || /^[^=&\s]+[ \t]*=/.test(pair))) {
      const decode = (part: string) => decodeURIComponent(part.replace(/\+/g, " "));
      return {
        text: pairs
          .map((pair) => {
            const start = pair.indexOf("=");
            if (start < 0 || !sensitive.test(decode(pair.slice(0, start)).trim())) return pair;
            return variableReference(decode(pair.slice(start + 1)))
              ? pair
              : pair.slice(0, start + 1);
          })
          .join("&"),
        needsReview: false,
      };
    }
  } catch {
    // An unrecognized body must be reviewed before it is persisted.
    // 无法识别的正文必须在本地保存前由用户核对。
  }
  return { text, needsReview: true };
}

export function favoritePreview(draft: ApiDraft): { draft: ApiDraft; needsReview: boolean } {
  const url = draft.url
    .trim()
    .replace(/^(https?:\/\/)[^/?#]*@/i, "$1")
    .split("#")[0]
    .replace(/([?&])([^=&]+)=([^&#]*)/g, (all, separator, name, value) => {
      let decoded = name;
      try {
        decoded = decodeURIComponent(name);
      } catch {
        return separator + name + "=";
      }
      return sensitive.test(decoded) && !variableReference(value) ? separator + name + "=" : all;
    });
  const kind = requestBodyEnabled(draft.method) ? draft.kind : "empty";
  const body = templateBody(kind === "json" || kind === "text" ? draft.text : "");
  return {
    needsReview: body.needsReview,
    draft: {
      method: draft.method,
      bearer: draft.bearer,
      timeout: draft.timeout,
      url,
      kind,
      text: body.text,
      params: draft.params.map(safeField),
      headers: draft.headers.map(safeField),
      fields: kind === "form" || kind === "multipart" ? draft.fields.map(safeField) : [],
    },
  };
}

export function savedDraft(draft: ApiDraft): ApiDraft {
  return favoritePreview(draft).draft;
}

export function missingVariables(draft: ApiDraft, variables: Field[]) {
  const known = new Set(variables.map((f) => f.key));
  const missing = new Set<string>();
  const kind = requestBodyEnabled(draft.method) ? draft.kind : "empty";
  const items = [
    ...draft.params,
    ...draft.headers,
    ...(kind === "form" || kind === "multipart" ? draft.fields : []),
  ];
  const values = items
    .filter((v) => v.enabled)
    .flatMap((f) => (f.file ? [f.key] : [f.key, f.value]));
  for (const text of [draft.url, ...values, kind === "json" || kind === "text" ? draft.text : ""]) {
    for (const match of text.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)) {
      if (missing.size + variables.length >= 100) return [...missing];
      if (!known.has(match[1])) missing.add(match[1]);
    }
  }
  return [...missing];
}
export function readRequests(raw: string | null): SavedRequest[] {
  if (raw === null) return [];
  if (new TextEncoder().encode(raw).byteLength > 1024 * 1024)
    throw Error(tx("无法读取收藏，原有数据已保留。"));
  const saved = JSON.parse(raw);
  function validField(f: Field) {
    return (
      typeof f?.key === "string" &&
      typeof f.value === "string" &&
      typeof f.enabled === "boolean" &&
      (f.file === undefined || typeof f.file === "boolean")
    );
  }
  if (
    !Array.isArray(saved) ||
    saved.length > 50 ||
    saved.some((r: SavedRequest) => {
      const d = r?.draft;
      return (
        typeof r?.name !== "string" ||
        !r.name.trim() ||
        r.name.length > 100 ||
        !d ||
        !methods.includes(d.method) ||
        typeof d.url !== "string" ||
        !["empty", "text", "json", "form", "multipart"].includes(d.kind) ||
        typeof d.text !== "string" ||
        typeof d.bearer !== "boolean" ||
        !Number.isInteger(d.timeout) ||
        d.timeout < 1 ||
        d.timeout > 120 ||
        [d.headers, d.params, d.fields].some(
          (items) => !Array.isArray(items) || items.length > 100 || !items.every(validField),
        )
      );
    })
  )
    throw Error(tx("无法读取收藏，原有数据已保留。"));
  return saved.map(({ name, draft }: SavedRequest) => ({ name, draft: savedDraft(draft) }));
}

// Preserve number literals, duplicate keys and escape sequences while indenting JSON.
// 缩进 JSON 时保留数值原文、重复键与转义序列。
export function formatResponse(text: string): string {
  if (text.length > 1024 * 1024 || !/^\s*[\[{]/.test(text)) return text;
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  const white = (depth: number) => "\n" + "  ".repeat(depth);
  let depth = 0,
    previous = "",
    output = "";
  for (const match of text.matchAll(jsonParts)) {
    const token = match[0];
    const closing = token === "]" || token === "}";
    const opened = previous === "[" || previous === "{";
    if (closing) depth--;
    if ((closing && !opened) || (!closing && opened) || previous === ",") output += white(depth);
    else if (previous === ":") output += " ";
    if (token === "[" || token === "{") depth++;
    if (depth > 64 || output.length > 3 * 1024 * 1024) return text;
    output += token;
    previous = token;
  }
  return output;
}
