import { tx } from "./i18n.ts";
import { displayLocalPath } from "./file-target.ts";
import type { PythonRunConfig } from "./python-run.ts";

export const managers = ["npm", "pnpm", "yarn", "bun"] as const;
export const blankTools = { node: "", manager: "", folder: "", python: "", pythonFolder: "" };
export type ToolDefaults = typeof blankTools;
export type ToolRecord = { value: ToolDefaults; raw: string | null };
export const toolsChanged = "ubench-tool-defaults";

function key(directory: string) {
  const path = displayLocalPath(directory).replace(/[\\/]+$/, "");
  const windows = /^(?:[a-z]:|\\\\)/i.test(path);
  return (
    "ubench-tool-defaults-v1:" +
    (directory ? "project:" + (windows ? path.toLowerCase() : path) : "global")
  );
}
export function parseTools(data: unknown): ToolDefaults {
  const value = { ...blankTools };
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).some((k) => !Object.hasOwn(blankTools, k))
  )
    throw Error(tx("开发工具设置无效。"));
  for (const field of Object.keys(value) as (keyof ToolDefaults)[]) {
    if (!Object.hasOwn(data, field)) continue;
    const item = (data as Record<string, unknown>)[field];
    if (typeof item !== "string" || item.length > 4096 || /[\x00-\x1F\x7f]/.test(item))
      throw Error(tx("开发工具设置无效。"));
    const text = item.trim();
    if (!text) continue;
    const absolute = /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(text);
    if (field === "manager") {
      if (!managers.some((m) => m === text)) throw Error(tx("开发工具设置无效。"));
    } else if (field === "node" || field === "python") {
      if (!absolute) throw Error(tx("请填写本机工具的绝对路径。"));
    } else if (absolute || /^(?:[\w]:|[\\~])/.test(text) || text.split(/[\\/]/).includes("..")) {
      throw Error(tx("工作目录应为项目内的相对路径。"));
    }
    value[field] = text;
  }
  return value;
}
export function toolRecord(directory = ""): ToolRecord {
  try {
    const raw = window.localStorage.getItem(key(directory));
    return { value: raw === null ? { ...blankTools } : parseTools(JSON.parse(raw)), raw };
  } catch {
    throw Error(tx("无法读取开发工具配置，原数据已保留。"));
  }
}
export function saveTools(
  directory: string,
  previous: string | null,
  settings: ToolDefaults,
): ToolRecord {
  const value = parseTools(settings);
  const raw = JSON.stringify(value);
  try {
    if (window.localStorage.getItem(key(directory)) !== previous) throw Error();
    window.localStorage.setItem(key(directory), raw);
  } catch {
    throw Error(tx("保存开发工具配置失败，请检查可用空间或重新打开设置。"));
  }
  window.dispatchEvent(new window.CustomEvent(toolsChanged, { detail: directory }));
  return { value, raw };
}

export function inheritTools(local: ToolDefaults, global: ToolDefaults) {
  const output = { ...global };
  for (const field of Object.keys(blankTools) as (keyof ToolDefaults)[])
    if (local[field]) output[field] = local[field];
  return output;
}
export function runDefaults(directory: string) {
  return inheritTools(toolRecord(directory).value, toolRecord().value);
}
export function applyPythonTools(
  draft: PythonRunConfig,
  settings: ToolDefaults,
  configured: boolean,
) {
  if (configured) return draft;
  return {
    ...draft,
    interpreter: settings.python || draft.interpreter,
    working_directory: settings.pythonFolder || draft.working_directory,
  };
}
