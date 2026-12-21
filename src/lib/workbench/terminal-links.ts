import { logUrl } from "../log-center.ts";
import { extractTrace, redact } from "./context.ts";

export function terminalAddress(raw: string) {
  const value = raw.trim();
  if (!/^https?:\/\//i.test(value) || value.length > 4096 || /[\s\\{}]/.test(value)) return "";
  try {
    const url = new URL(value);
    if (url.username || url.password) return "";
    // Do not carry credentials from terminal query parameters into a new request.
    // 避免将终端查询参数中的凭据带入新的请求。
    url.search = "";
    url.hash = "";
    const address = url.href;
    if (redact(address) !== address || address.includes("%E2%80%A6")) return "";
    return address;
  } catch {
    return "";
  }
}

export function terminalLinks(body: string) {
  let trace = "",
    url = "";
  for (const line of body.split("\n").reverse()) {
    trace ||= extractTrace(line);
    url ||= terminalAddress(logUrl(line) ?? "");
    if (trace && url) break;
  }
  if (!trace && /^[\da-z_.:-]{4,128}$/i.test(body.trim())) trace = body.trim();
  return { trace, url };
}
