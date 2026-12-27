import { parse, stringify } from "lossless-json";
import {
  blankRequest,
  field,
  formatResponse,
  methods,
  type ApiDraft,
  type Field,
  type Method,
} from "./api-request.ts";
import { tx } from "./i18n.ts";

export interface ImportedRequest {
  draft: ApiDraft;
  name: string;
  variables?: Field[];
}
export type ImportMode = "curl" | "http" | "openapi" | "spring";
function imported(draft: ApiDraft, name: string, variables?: Field[]): ImportedRequest {
  if (
    draft.url.length > 16384 ||
    [draft.headers, draft.params, draft.fields, variables ?? []].some((items) => items.length > 100)
  )
    throw Error("API_SIZE");
  return { draft, name: name === draft.url ? name : name.slice(0, 200), variables };
}
function method(value: string): Method {
  const name = methods.find((m) => m === value.toUpperCase());
  if (!name) throw Error("API_METHOD");
  return name;
}
function header(line: string): Field {
  const index = line.indexOf(":");
  if (index <= 0) throw Error("API_HEADERS");
  const key = line.slice(0, index).trim();
  return field(
    key,
    line.slice(index + 1).trim(),
    !/^(host|content-length|accept-encoding|connection|transfer-encoding)$/i.test(key),
  );
}
function withText(draft: ApiDraft, text: string) {
  if (!text) return;
  const content = draft.headers.find((h) => /^content-type$/i.test(h.key))?.value;
  draft.text = text;
  draft.kind = content?.includes("json") || (!content && /^\s*[[{]/.test(text)) ? "json" : "text";
}

// Parse only literal arguments. Never run imported commands or read referenced files.
// 仅解析字面参数，不运行导入的命令，也不读取其中引用的文件。
function curlWords(line: string) {
  const words: string[] = [];
  let value = "",
    quote = "",
    pending = false;
  const powershell = /^\s*curl\.exe\s/i.test(line);
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    // Keep quoted payloads literal. Only a backslash can join lines inside double quotes.
    // 保留引号内的原始正文。双引号内仅反斜杠可用于续行。
    if ((c === "\\" && quote !== "'") || (!quote && (c === "^" || c === "`"))) {
      let end = i + 1;
      if (!quote) while (line[end] === " " || line[end] === "\t") end++;
      if (line[end] === "\r" && line[end + 1] === "\n") end++;
      if (line[end] === "\n") {
        i = end;
        continue;
      }
    }
    if (powershell && quote === "'" && c === "'" && line[i + 1] === "'") {
      value += "'";
      i++;
    } else if (quote && c === quote) quote = "";
    else if (c === "\\" && quote !== "'") {
      const next = line[++i];
      if (!next) throw Error("API_IMPORT");
      if (quote === '"' && !/["\\$`]/.test(next)) value += "\\";
      value += next;
    } else if (quote) value += c;
    else if (c === "'" || c === '"') quote = c;
    else if (/\s/.test(c)) {
      if (pending) words.push(value);
      pending = false;
      value = "";
      continue;
    } else value += c;
    pending = true;
  }
  if (quote) throw Error("API_IMPORT");
  if (pending) words.push(value);
  return words;
}
export function importCurl(input: string): ImportedRequest {
  const tokens = curlWords(input);
  if (!/^curl(?:\.exe)?$/i.test(tokens[0])) throw Error("API_IMPORT");
  const draft = blankRequest();
  let explicit = false;
  let cookie: Field | undefined;
  const data: string[] = [];
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i];
    const match = /^(--[a-z-]+)=([\s\S]*)$|^(-[XHbdF])([\s\S]+)$/.exec(token);
    const flag = match?.[1] ?? match?.[3] ?? token;
    const arg = () => {
      const value = match?.[2] ?? match?.[4] ?? tokens[++i];
      if (value === undefined) throw Error("API_IMPORT");
      return value;
    };
    switch (flag) {
      case "-X":
      case "--request":
        draft.method = method(arg());
        explicit = true;
        break;
      case "-H":
      case "--header":
        draft.headers.push(header(arg()));
        break;
      case "-b":
      case "--cookie": {
        const value = arg();
        if (!value) break;
        if (/[\r\n\0]/.test(value)) throw Error("API_HEADERS");
        if (!value.includes("="))
          throw Error(tx("请使用 name=value 格式的 Cookie，不支持导入 Cookie 文件。"));
        if (cookie) cookie.value += "; " + value;
        else {
          cookie = field("Cookie", value);
          draft.headers.push(cookie);
        }
        break;
      }
      case "--url":
        if (draft.url) throw Error("API_IMPORT");
        draft.url = arg();
        break;
      case "-d":
      case "--data":
      case "--data-raw":
      case "--data-binary":
      case "--json": {
        const text = arg();
        if (flag !== "--data-raw" && text.startsWith("@"))
          throw Error(tx("请在请求体中手动选择项目内的文件。"));
        if (flag === "--json") draft.headers.push(field("Content-Type", "application/json"));
        data.push(text);
        break;
      }
      case "-F":
      case "--form":
      case "--form-string": {
        const part = arg();
        const split = part.indexOf("=");
        if (split <= 0) throw Error("API_FIELD");
        const key = part.slice(0, split),
          value = part.slice(split + 1);
        draft.kind = "multipart";
        draft.fields.push(
          flag !== "--form-string" && (value.startsWith("@") || value.startsWith("<"))
            ? { ...field(key), file: true }
            : field(key, value),
        );
        break;
      }
      case "--globoff":
      case "--compressed":
      case "-s":
      case "--silent":
        break;
      default:
        if (flag.startsWith("-") || draft.url)
          throw Error(tx("仅支持单条 cURL 请求及常用方法、请求头和请求体参数。"));
        draft.url = flag;
    }
  }
  if (!draft.url || (data.length && draft.fields.length)) throw Error("API_IMPORT");
  if (!explicit && (data.length || draft.fields.length)) draft.method = "POST";
  if (data.length && !draft.headers.some((h) => /^content-type$/i.test(h.key)))
    draft.headers.push(field("Content-Type", "application/x-www-form-urlencoded"));
  withText(draft, data.join("&"));
  return imported(draft, draft.url);
}

export function importHttp(text: string): ImportedRequest[] {
  const items: ImportedRequest[] = [];
  let variables: Field[] = [];
  const blocks = text.split(/(?=^###)/m);
  for (const [position, raw] of blocks.entries()) {
    // Strip the two request separators only. Body spaces and multipart CRLF belong to the payload.
    // 只移除分隔请求的两个换行，保留正文空白及 multipart 中的 CRLF。
    const block = position + 1 < blocks.length ? raw.replace(/(?:\r\n\r\n|\n\n|\r\r)$/, "") : raw;
    const lines = block.match(/[^\r\n]*(?:\r\n|[\r\n]|$)/g) ?? [];
    let name = "",
      index = 0;
    for (; index < lines.length; index++) {
      const line = lines[index].trim();
      if (line.startsWith("###")) name = line.slice(3).trim();
      else if (line.startsWith("@")) {
        const spec = /^@([\w.-]+)\s*=\s*(.*)$/.exec(line);
        if (!spec) throw Error("API_IMPORT");
        variables = variables.filter((v) => v.key !== spec[1]).concat(field(spec[1], spec[2]));
        if (variables.length > 100) throw Error("API_SIZE");
      } else if (line && !line.startsWith("#") && !line.startsWith("//")) break;
    }
    if (index === lines.length) continue;
    const first = /^([A-Za-z]+)\s+(\S+)(?:\s+HTTP\/[\d.]+)?$/.exec(lines[index++].trim());
    if (!first) throw Error("API_IMPORT");
    const draft = blankRequest(first[2]);
    draft.method = method(first[1]);
    while (index < lines.length && lines[index].trim()) {
      draft.headers.push(header(lines[index++]));
    }
    let body = lines.slice(index + 1).join("");
    const multipart = draft.headers.some(
      (h) => /^content-type$/i.test(h.key) && /^multipart\/form-data\b/i.test(h.value),
    );
    if (multipart && !body.includes("\r") && body.startsWith("--")) {
      // Browser text areas normalize pasted multipart templates to LF.
      // 浏览器文本框会把粘贴的 multipart 模板换行统一为 LF。
      body = body.replaceAll("\n", "\r\n");
    }
    if (/^\s*(?:< |< \{%|> \{%)/m.test(body)) throw Error("API_IMPORT");
    withText(draft, body);
    items.push(imported(draft, name || draft.url, variables));
    if (items.length > 500) throw Error("API_SIZE");
  }
  return items;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : Object.create(null);
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
const pathTemplate = (path: string) => path.replace(/\{([\w.-]+)(?::[^}]+)?\}/g, "{{$1}}");
const joinUrl = (base: string, path: string) =>
  base.replace(/\/$/, "") + "/" + path.replace(/^\//, "");
export function importOpenApi(source: string): ImportedRequest[] {
  let spec;
  try {
    if (typeof source !== "string") throw Error("API_SPEC");
    spec = object(parse(source));
  } catch {
    throw Error("API_SPEC");
  }
  if (!String(spec.openapi).startsWith("3.") && spec.swagger !== "2.0") throw Error("API_SPEC");
  const server = object(list(spec.servers)[0]).url;
  const prefix =
    typeof server === "string"
      ? server
      : spec.host
        ? String(list(spec.schemes)[0] || "https") +
          "://" +
          String(spec.host) +
          String(spec.basePath ?? "")
        : String(spec.basePath ?? "");
  const base = /^https?:\/\//i.test(prefix)
    ? pathTemplate(prefix)
    : "{{baseUrl}}" + pathTemplate(prefix);
  if (base.length > 16384) throw Error("API_SIZE");
  const requests: ImportedRequest[] = [];
  for (const [path, entry] of Object.entries(object(spec.paths))) {
    const config = object(entry);
    if (!path.startsWith("/")) continue;
    for (const m of methods) {
      const operation = config[m.toLowerCase()];
      if (!operation) continue;
      const op = object(operation);
      const draft = blankRequest(joinUrl(base, pathTemplate(path)));
      draft.method = m;
      if (list(config.parameters).length + list(op.parameters).length > 300)
        throw Error("API_SIZE");
      for (const v of [...list(config.parameters), ...list(op.parameters)]) {
        const param = object(v);
        if (typeof param.name !== "string" || !["header", "query"].includes(String(param.in)))
          continue;
        const fields = param.in === "header" ? draft.headers : draft.params;
        const schema = object(param.schema);
        const value =
          param.example ??
          schema.example ??
          param.default ??
          schema.default ??
          "{{" + param.name + "}}";
        const item = field(param.name, String(value), param.required === true);
        const duplicate = fields.findIndex((v) => v.key === param.name);
        if (duplicate >= 0) fields[duplicate] = item;
        else fields.push(item);
      }
      const content = object(object(op.requestBody).content);
      if (content["application/json"] || list(op.parameters).some((p) => object(p).in === "body")) {
        const json = object(content["application/json"]);
        draft.kind = "json";
        draft.text = formatResponse(
          stringify(json.example ?? object(json.schema).example ?? {}) ?? "{}",
        );
      }
      requests.push(imported(draft, typeof op.summary === "string" ? op.summary : path));
      if (requests.length > 500) throw Error("API_SIZE");
    }
  }
  return requests;
}

export function importSpring(source: string): ImportedRequest[] {
  const text = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  const root = text.search(/\b(?:class|interface|record)\s+\w+/);
  if (root < 0) return [];
  const path = (args: string) =>
    /(?:^|(?:value|path)\s*=)\s*(?:\{\s*)?"([^"]*)"/.exec(args)?.[1] ?? "";
  const base = path(/@RequestMapping\s*\(([^)]*)\)/.exec(text.slice(0, root))?.[1] ?? "");
  const items: ImportedRequest[] = [];
  for (const match of text
    .slice(root)
    .matchAll(/@(Get|Post|Put|Patch|Delete|Request)Mapping\b(?:\s*\(([^)]*)\))?/g)) {
    const args = match[2] ?? "";
    const route = path(args);
    const verb =
      match[1] === "Request" ? (/RequestMethod\.(\w+)/.exec(args)?.[1] ?? "GET") : match[1];
    const relative = route ? joinUrl(base, route) : base;
    const draft = blankRequest(joinUrl("{{baseUrl}}", pathTemplate(relative)));
    draft.method = method(verb);
    const start = match.index + match[0].length;
    const signature = match.input.slice(start, start + 2048).split(/[;{]/, 1)[0];
    for (const param of signature.matchAll(
      /@RequestParam\b(?:\s*\(([^)]*)\))?\s+[\w.<>[\]]+\s+(\w+)/g,
    )) {
      const key = path((param[1] ?? "").replace(/\bname\s*=/, "value=")) || param[2];
      draft.params.push(
        field(key, "{{" + key + "}}", !/required\s*=\s*false/.test(param[1] ?? "")),
      );
    }
    if (/@RequestBody\b/.test(signature)) {
      draft.kind = "json";
      draft.text = "{}";
    }
    items.push(imported(draft, relative || "/"));
    if (items.length > 500) throw Error("API_SIZE");
  }
  return items;
}
