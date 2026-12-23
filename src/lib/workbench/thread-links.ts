import { tx } from "../i18n.ts";

export type FileTarget = { path: string; line?: number; anchor?: string };
export type ThreadTarget = FileTarget | { url: string };
export const markdownFile = /\.(?:md|markdown|mdown)$/i;
export const systemDocument =
  /\.(?:md|mdown|markdown|txt|log|pdf|json|jpg|jpeg|png|webp|gif|csv|docx|xlsx|pptx)$/i;

function invalid(): never {
  throw Error(tx("无法解析此文件链接。"));
}
function outside(): never {
  throw Error(tx("链接不在会话工作目录内。"));
}
function decode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return invalid();
  }
}
function slashes(value: string) {
  return value.replaceAll("\\", "/").replace(/^\/\/\?\/(?=[a-z]:\/)/i, "");
}

// Keep the root pinned to the conversation even after a project or worktree switch.
// 即使切换了项目或工作目录，路径仍以原会话目录为准。
export function fileTarget(directory: string, raw: string, from = "", line?: number): FileTarget {
  const root = slashes(directory).replace(/\/+$/, "");
  let path = slashes(raw);
  if (!directory || !path || path.length > 8192 || /[\x00-\x1f\x7f]/.test(path)) return invalid();
  if (path.startsWith("//")) return outside();
  const absolute = /^(?:\/|[a-z]:\/)/i.test(path);
  if (absolute) {
    const prefix = root + "/";
    const match = /^[a-z]:/i.test(root)
      ? path.toLowerCase().startsWith(prefix.toLowerCase())
      : path.startsWith(prefix);
    if (!match) return outside();
    path = path.slice(prefix.length);
  }
  if (path.includes(":") || /^~(?:\/|$)/.test(path)) return invalid();
  const parts = absolute ? [] : from.split("/").slice(0, -1);
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!parts.length) return outside();
      parts.pop();
    } else parts.push(segment);
  }
  if (!parts.length) return invalid();
  return { path: parts.join("/"), ...(line ? { line } : {}) };
}

export function threadLink(directory: string, href: string, from = ""): ThreadTarget {
  let raw = href.trim();
  if (!raw || /[\x00-\x1f\x7f]/.test(raw)) return invalid();
  if (/^https?:\/\//i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return invalid();
    }
    if (!url.hostname || url.username || url.password) return invalid();
    return { url: url.href };
  }
  const hash = raw.indexOf("#");
  const fragment = hash < 0 ? "" : decode(raw.slice(hash + 1));
  raw = raw.split(/[?#]/, 1)[0];
  if (/^file:/i.test(raw)) {
    raw = raw.slice(5);
    if (raw.startsWith("//")) {
      if (!/^\/\/(?:localhost)?\//i.test(raw)) return outside();
      raw = raw.replace(/^\/\/(?:localhost)?/i, "");
    }
    if (!raw.startsWith("/")) return invalid();
  } else if (/^sandbox:\//i.test(raw)) raw = raw.slice(8);
  let path = decode(raw).replace(/^\/(?=[a-z]:[\\/])/i, "");
  const location = /:(\d{1,8})(?::\d+)?$/.exec(path);
  if (location) path = path.slice(0, location.index);
  const lineno = /^(?:L|line-?)([1-9]\d{0,7})(?:C\d+)?(?:-L?\d+)?$/i.exec(fragment);
  const line = Number(lineno?.[1] ?? location?.[1]) || undefined;
  const target =
    !path && from && fragment ? { path: from, line } : fileTarget(directory, path, from, line);
  if (fragment && !lineno) return { ...target, anchor: fragment };
  return target;
}

// Only recognize isolated paths, never evaluate a command or an arbitrary URL as a file.
// 只识别独立的路径，不把命令或任意网址当作文件。
export function looksLikeFile(text: string) {
  return (
    text.length <= 1024 &&
    !/[\n\r<>"|*?]/.test(text) &&
    !/^(?:cat|less|type|head|tail|cd|node|python3?|sh|bash|git|open)\s/i.test(text) &&
    /^(?:[a-z]:[\\/]|\.{0,2}[\\/])?[\p{L}\p{M}\p{N} %_.@/\\()+-]+\.(?:md|markdown|mdown|txt|pdf|csv|log|[cm]?[jt]sx?|json|toml|ya?ml|py|java|kt|go|rs|[ch]pp|[ch]|cs|vue|html?|css|scss|xml|sql|sh|rb|php|swift|png|jpe?g|webp|gif)(?:#L\d+(?:C\d+)?(?:-L?\d+)?|:\d+(?::\d+)?)?$/iu.test(
      text.replace(/^(?:file:\/\/(?:localhost)?|sandbox:)\/?/i, ""),
    )
  );
}
