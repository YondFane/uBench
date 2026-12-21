import { tx } from "./i18n.ts";
import {
  methods,
  savedDraft,
  variableReference,
  type ApiDraft,
  type Field,
} from "./api-request.ts";
import { redact, redactContent } from "./workbench/context.ts";

type Format = "curl" | "http";
type Request = { draft: ApiDraft; name?: string };
const enabled = (field: Field) => field.enabled && !field.file && !!field.key.trim();
const encode = (text: string) =>
  encodeURIComponent(text.replace(/\{\{\s*([a-zA-Z_][\w.-]*)\s*\}\}/g, "{{$1}}")).replace(
    /%7B%7B([\w.-]+)%7D%7D/gi,
    "{{$1}}",
  );
const pairs = (fields: Field[]) =>
  fields
    .filter(enabled)
    .map(({ key, value }) => encode(key.trim()) + "=" + encode(redact(value)))
    .join("&");
const invalid = () => Error(tx("请检查请求地址、请求头和正文，移除换行注入或脚本指令。"));

function templateUrl(url: string) {
  const index = url.indexOf("?");
  if (index < 0) return redact(url);
  // Preserve entire variable references, never a credential mixed with literal text.
  // 仅保留完整的变量引用，不能保留夹杂明文的凭据。
  return (
    redact(url.slice(0, index)) +
    "?" +
    url
      .slice(index + 1)
      .split("&")
      .map((pair) => {
        const equals = pair.indexOf("=");
        if (equals > 0 && variableReference(pair.slice(equals + 1)))
          return redact(pair.slice(0, equals)) + pair.slice(equals);
        return redact("?" + pair).slice(1);
      })
      .join("&")
  );
}

function template(request: Request, format: Format, windows: boolean) {
  const draft = savedDraft(request.draft);
  if (!methods.includes(draft.method)) throw Error("API_METHOD");
  if (!draft.url || /[\s\0]/.test(draft.url) || !/^(https?:\/\/|\{\{[\w.-]+\}\})/i.test(draft.url))
    throw Error("API_URL");
  const params = pairs(draft.params);
  const url =
    templateUrl(draft.url) + (params ? (draft.url.includes("?") ? "&" : "?") + params : "");
  const headers = draft.headers.filter(enabled).map(({ key, value }) => {
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(key.trim()) || /[\r\n\0]/.test(value)) throw invalid();
    return key.trim() + ": " + redact(value);
  });
  const contentType = (type: string) => {
    if (!headers.some((h) => /^content-type:/i.test(h))) headers.push("Content-Type: " + type);
  };
  let content: string | undefined;
  const fields: string[] = [];
  if (draft.kind === "form") {
    contentType("application/x-www-form-urlencoded");
    content = pairs(draft.fields);
  } else if (draft.kind === "json" || draft.kind === "text") {
    contentType(draft.kind === "json" ? "application/json" : "text/plain");
    content = redactContent(draft.text, variableReference);
  } else if (draft.kind === "multipart") {
    // The serialized boundary has to match the part delimiters, including after an export.
    // 序列化后的边界必须与实际分隔符一致，导出时应同步生成。
    for (let i = headers.length - 1; i >= 0; i--)
      if (/^content-type:/i.test(headers[i])) headers.splice(i, 1);
    const sections = draft.fields.filter(enabled).map((f) => {
      if (/[\r\n="\0\\]/.test(f.key)) throw invalid();
      return { key: f.key, value: redact(f.value) };
    });
    if (format === "curl") {
      for (const { key, value } of sections) fields.push(key + "=" + value);
    } else if (sections.length) {
      const boundary = "ubench-" + crypto.randomUUID();
      contentType("multipart/form-data; boundary=" + boundary);
      content =
        sections
          .map(
            ({ key, value }) =>
              "--" +
              boundary +
              '\r\nContent-Disposition: form-data; name="' +
              key +
              '"\r\n\r\n' +
              value +
              "\r\n",
          )
          .join("") +
        "--" +
        boundary +
        "--";
    }
  }
  if (content?.includes("\0") || fields.some((v) => v.includes("\0"))) throw invalid();
  if (format === "http") {
    if (content && /^\s*(?:###|<\s|[<>]\s*\{%|>>?\s+)/m.test(content)) throw invalid();
    const name = redact(request.name || draft.method + " " + draft.url.split("?")[0])
      .replace(/[\r\n\0]+/g, " ")
      .slice(0, 130);
    return [
      "### " + name,
      draft.method + " " + url,
      ...headers,
      ...(content === undefined ? [] : ["", content]),
    ].join("\n");
  }
  // The clipboard receives a literal command, never an executed string. --data-raw disables @file.
  // 剪贴板只接收命令文本，不执行命令。用 --data-raw 禁止读取 @文件。
  const quote = (text: string) => {
    if (windows && /[‘’‚‛]/.test(text))
      throw Error(tx("请先将弯引号改为直引号，再导出 PowerShell 命令。"));
    return "'" + text.replaceAll("'", windows ? "''" : "'\\''") + "'";
  };
  const pieces = [
    windows ? "curl.exe" : "curl",
    "--globoff",
    "-X",
    draft.method,
    "--url",
    quote(url),
  ];
  for (const header of headers) pieces.push("-H", quote(header));
  if (content !== undefined) pieces.push("--data-raw", quote(content));
  for (const field of fields) pieces.push("--form-string", quote(field));
  return pieces.join(" ");
}

export function requestExport(requests: Request[], format: Format, windows = false) {
  if (!requests.length || (format === "curl" && requests.length !== 1)) throw Error("API_IMPORT");
  const data = requests.map((item) => template(item, format, windows)).join("\n\n");
  if (new TextEncoder().encode(data).length > 8 * 1024 * 1024) throw Error("API_SIZE");
  return data;
}
