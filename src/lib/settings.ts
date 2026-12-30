import { tx } from "./i18n.ts";
import { themes, validTheme } from "./themes.ts";
import type { Theme } from "./themes.ts";
import type { LanguagePreference } from "./i18n.ts";
import { interfaceThemes } from "./interface-themes.ts";
import type { InterfaceThemeId } from "./interface-themes.ts";
import { markdownCommands, markdownCommandTitle } from "./markdown-commands.ts";
import type { MarkdownCommandId } from "./markdown-commands.ts";
export const settingsKey = "uterm.desktop.settings.v1";
export const commands = [
  ["palette", "命令面板", "Mod+Shift+KeyP"],
  ["settings", "设置", "Mod+Comma"],
  ["project", "添加项目", "Mod+KeyO"],
  ["terminal", "新建终端", "Mod+KeyT"],
  ["chat", "新建聊天", "Mod+KeyN"],
  ["quick", "快速打开文件", "Mod+KeyP"],
  ["search", "搜索项目", "Mod+Shift+KeyF"],
  ["files", "显示或隐藏文件", ""],
  ["toggleSidebar", "显示或隐藏左侧栏", "Mod+KeyB"],
  ["toggleInspector", "显示或隐藏工具面板", "Mod+Alt+KeyB"],
  ["git", "显示或隐藏 Git", ""],
  ["github", "显示或隐藏 GitHub", ""],
  ["agents", "Agent", ""],
  ["splitRight", "向右分屏", "Mod+KeyD"],
  ["splitDown", "向下分屏", "Mod+Shift+KeyD"],
  ["zoom", "放大或还原窗格", "Mod+Shift+Enter"],
  ["ungroup", "取消分组", ""],
  ["left", "聚焦左侧窗格", "Mod+Alt+ArrowLeft"],
  ["right", "聚焦右侧窗格", "Mod+Alt+ArrowRight"],
  ["up", "聚焦上方窗格", "Mod+Alt+ArrowUp"],
  ["down", "聚焦下方窗格", "Mod+Alt+ArrowDown"],
  ["next", "下一个会话", "Mod+Shift+BracketRight"],
  ["previous", "上一个会话", "Mod+Shift+BracketLeft"],
  ["nextWorkspace", "下一个工作区", "Mod+Alt+BracketRight"],
  ["previousWorkspace", "上一个工作区", "Mod+Alt+BracketLeft"],
  ["close", "关闭会话", "Mod+KeyW"],
  ["link", "复制会话链接", ""],
  ["terminalSearch", "搜索终端输出", "Mod+KeyF"],
  ["fontDecrease", "减小内容字号", "Mod+Minus"],
  ["fontIncrease", "增大内容字号", "Mod+Equal"],
] as const;
export type CommandId = (typeof commands)[number][0];
export type FontSizeSetting = "fontSize" | "fileFontSize" | "gitDiffFontSize" | "noteFontSize";
export type ProjectSearchScope = "quick" | "standard" | "deep";
export const defaultMonospaceFont = '"Cascadia Code", "SFMono-Regular", Consolas, monospace';
export type ReminderType = "done" | "waiting";
export type ReminderMessages = Record<ReminderType, string>;
export interface Settings {
  automaticUpdates: boolean;
  fileTabLimit: number;
  breakReminder: boolean;
  breakInterval: number;
  interfaceTheme: InterfaceThemeId;
  activeIconColor: string;
  sidebarStyle: "navigation";
  toolbarStyle: "icons" | "labels";
  darkTheme: string;
  lightTheme: string;
  customThemes: Theme[];
  interfaceFont: string;
  interfaceSize: number;
  rowPadding: number;
  windowPadding: number;
  opacity: number;
  blur: boolean;
  language: LanguagePreference;
  version: 1;
  appearance: "system" | "dark" | "light";
  fontFamily: string;
  fontThicken: boolean;
  fontSize: number;
  aiChatFontSize: number;
  fileFontSize: number;
  codeLineWrapping: boolean;
  navigationAutoStart: boolean;
  navigationTrustedOnly: boolean;
  gitLineBlameMode: "inline" | "status" | "off";
  gitDiffFontSize: number;
  noteFontSize: number;
  noteFontFamily: string;
  noteLineWrapping: boolean;
  lineHeight: number;
  cursorStyle: "block" | "bar" | "underline";
  cursorBlink: boolean;
  scrollback: number;
  copyOnSelect: boolean;
  defaultShell: "default" | "cmd";
  defaultAgent: string;
  enabledAgents: string[];
  terminalAgents: string[];
  agentReminders: ReminderMessages;
  projectOrder: "manual" | "name";
  projectSearchScope: ProjectSearchScope;
  showSessionTabs: boolean;
  showSshConnections: boolean;
  showRedisConnections: boolean;
  showDatabaseConnections: boolean;
  usageRemote: boolean;
  usageRefreshInterval: number;
  shortcuts: Partial<Record<CommandId, string>>;
  markdownShortcuts: Partial<Record<MarkdownCommandId, string>>;
}
export const defaults: Settings = {
  automaticUpdates: false,
  fileTabLimit: 10,
  breakReminder: false,
  breakInterval: 60,
  interfaceTheme: "workbench",
  activeIconColor: "",
  sidebarStyle: "navigation",
  toolbarStyle: "labels",
  darkTheme: "workbench-dark",
  lightTheme: "workbench-light",
  customThemes: [],
  interfaceFont: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  interfaceSize: 13,
  rowPadding: 1,
  windowPadding: 10,
  opacity: 1,
  blur: false,
  language: "system",
  version: 1,
  appearance: "dark",
  fontFamily: defaultMonospaceFont,
  fontThicken: false,
  fontSize: 14,
  aiChatFontSize: 14,
  fileFontSize: 14,
  codeLineWrapping: false,
  navigationAutoStart: true,
  navigationTrustedOnly: true,
  gitLineBlameMode: "inline",
  gitDiffFontSize: 14,
  noteFontSize: 14,
  noteFontFamily: defaultMonospaceFont,
  noteLineWrapping: true,
  lineHeight: 1,
  cursorStyle: "block",
  cursorBlink: true,
  scrollback: 3000,
  copyOnSelect: false,
  defaultShell: "default",
  defaultAgent: "codex",
  enabledAgents: [],
  terminalAgents: [],
  agentReminders: { done: "", waiting: "" },
  projectOrder: "manual",
  projectSearchScope: "standard",
  showSessionTabs: true,
  showSshConnections: true,
  showRedisConnections: true,
  showDatabaseConnections: true,
  usageRemote: true,
  usageRefreshInterval: 60,
  shortcuts: {},
  markdownShortcuts: {},
};
export const interfaceFonts = [
  ["系统默认", defaults.interfaceFont],
  ["Arial", "Arial, sans-serif"],
  ["Helvetica Neue", '"Helvetica Neue", Arial, sans-serif'],
  ["Segoe UI", '"Segoe UI", sans-serif'],
  ["苹方", '"PingFang SC", sans-serif'],
  ["微软雅黑", '"Microsoft YaHei", sans-serif'],
  ["思源黑体", '"Source Han Sans SC", "Noto Sans CJK SC", sans-serif'],
] as const;
export const terminalFonts = [
  ["系统默认等宽字体", defaults.fontFamily],
  ...[
    "Cascadia Code",
    "Cascadia Mono",
    "SFMono-Regular",
    "Menlo",
    "Monaco",
    "Consolas",
    "JetBrains Mono",
    "Fira Code",
    "Source Code Pro",
  ].map((name) => [name, `"${name}", monospace`] as const),
] as const;
export function binding(settings: Settings, id: CommandId, mac: boolean): string {
  const value = settings.shortcuts[id];
  if (value !== undefined) return value;
  if (!mac && id === "terminalSearch") return "Mod+Shift+KeyF";
  if (!mac && id === "search") return "Mod+Alt+KeyF";
  const fallback = commands.find((item) => item[0] === id)?.[2] ?? "";
  if (
    ["fontDecrease", "fontIncrease", "nextWorkspace", "previousWorkspace"].includes(id) &&
    Object.entries(settings.shortcuts).some(([other, key]) => other !== id && key === fallback)
  )
    return "";
  return fallback;
}
const shortcutCode =
  /^(Key[A-Z]|Digit[0-9]|Arrow(Left|Right|Up|Down)|Comma|Period|Slash|BracketLeft|BracketRight|Enter|Backslash|Minus|Equal)$/;
const shortcutShape =
  /^Mod\+(Alt\+)?(Shift\+)?(Key[A-Z]|Digit[0-9]|Arrow(Left|Right|Up|Down)|Comma|Period|Slash|BracketLeft|BracketRight|Enter|Backslash|Minus|Equal)$/;

export function chord(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "code">,
  mac: boolean,
): string {
  if (mac ? event.ctrlKey || !event.metaKey : event.metaKey || !event.ctrlKey) return "";
  if (!shortcutCode.test(event.code)) return "";
  return [
    "Mod",
    ...(event.altKey ? ["Alt"] : []),
    ...(event.shiftKey ? ["Shift"] : []),
    event.code,
  ].join("+");
}
export function shortcutLabel(value: string, mac: boolean): string {
  return value
    .replace("Mod", mac ? "⌘" : "Ctrl")
    .replace("Alt", mac ? "⌥" : "Alt")
    .replace("Shift", mac ? "⇧" : "Shift")
    .replace(/Key|Digit/g, "")
    .replace("Comma", ",")
    .replace("Period", ".")
    .replace("Slash", "/")
    .replace("Backslash", "\\")
    .replace("BracketLeft", "[")
    .replace("BracketRight", "]")
    .replace("Minus", "-")
    .replace("Equal", "+")
    .replace("Arrow", "");
}
export function workspaceNumberBinding(settings: Settings, index: number, mac: boolean): string {
  if (index < 0 || index >= 9) return "";
  const key = `Mod+Digit${index + 1}`;
  return commands.some(([id]) => binding(settings, id, mac) === key) ? "" : key;
}
export function shortcutCommand(
  settings: Settings,
  event: Parameters<typeof chord>[0],
  mac: boolean,
): CommandId | undefined {
  const key = chord(event, mac);
  if (!key) return;
  return generalCommandForKey(settings, key, mac);
}
function generalCommandForKey(
  settings: Settings,
  key: string,
  mac: boolean,
): CommandId | undefined {
  const exact = commands.find(([id]) => binding(settings, id, mac) === key);
  if (exact) return exact[0];
  if (key === "Mod+Shift+Equal" && binding(settings, "fontIncrease", mac) === "Mod+Equal")
    return "fontIncrease";
}
export function markdownBinding(settings: Settings, id: MarkdownCommandId, mac: boolean): string {
  const custom = settings.markdownShortcuts[id];
  if (custom !== undefined) return custom;
  const fallback = markdownCommands.find(([command]) => command === id)?.[2] ?? "";
  // A new default must never take a key already assigned in an older configuration.
  // 新增默认键位不能占用旧设置中已分配的快捷键。
  return generalCommandForKey(settings, fallback, mac) ? "" : fallback;
}
export function markdownShortcutCommand(
  settings: Settings,
  event: Pick<
    KeyboardEvent,
    | "code"
    | "metaKey"
    | "ctrlKey"
    | "altKey"
    | "shiftKey"
    | "isComposing"
    | "repeat"
    | "getModifierState"
  >,
  mac: boolean,
): MarkdownCommandId | undefined {
  if (event.isComposing || event.repeat || event.getModifierState("AltGraph")) return;
  const key = chord(event, mac);
  if (key && !generalCommandForKey(settings, key, mac))
    return markdownCommands.find(([id]) => markdownBinding(settings, id, mac) === key)?.[0];
}
export function readSettings(raw: string | null): Settings {
  if (raw === null) return { ...defaults, shortcuts: {}, markdownShortcuts: {} };
  const parsed = JSON.parse(raw);
  if (parsed?.agentReminders && typeof parsed.agentReminders === "object")
    delete parsed.agentReminders.review;
  const v = parsed?.version === 1 && {
    ...parsed,
    markdownShortcuts: parsed.markdownShortcuts === undefined ? {} : parsed.markdownShortcuts,
    aiChatFontSize:
      parsed.aiChatFontSize === undefined ? defaults.aiChatFontSize : parsed.aiChatFontSize,
    fileFontSize: parsed.fileFontSize === undefined ? defaults.fileFontSize : parsed.fileFontSize,
    codeLineWrapping:
      parsed.codeLineWrapping === undefined ? defaults.codeLineWrapping : parsed.codeLineWrapping,
    navigationAutoStart:
      parsed.navigationAutoStart === undefined
        ? defaults.navigationAutoStart
        : parsed.navigationAutoStart,
    navigationTrustedOnly:
      parsed.navigationTrustedOnly === undefined
        ? defaults.navigationTrustedOnly
        : parsed.navigationTrustedOnly,
    // Older saves wrote the status-bar default even for unrelated edits. Keep an explicit opt-out.
    // 旧版保存其他设置时也会写入默认的状态栏位置，迁移时保留已关闭的选择。
    gitLineBlameMode:
      parsed.gitLineBlameMode !== undefined
        ? parsed.gitLineBlameMode
        : parsed.gitLineBlame === false
          ? "off"
          : defaults.gitLineBlameMode,
    gitDiffFontSize:
      parsed.gitDiffFontSize === undefined ? defaults.gitDiffFontSize : parsed.gitDiffFontSize,
    noteFontSize:
      parsed.noteFontSize === undefined
        ? (parsed.fileFontSize ?? defaults.noteFontSize)
        : parsed.noteFontSize,
    noteFontFamily:
      parsed.noteFontFamily === undefined ? defaults.noteFontFamily : parsed.noteFontFamily,
    noteLineWrapping:
      parsed.noteLineWrapping === undefined ? defaults.noteLineWrapping : parsed.noteLineWrapping,
    automaticUpdates: parsed.automaticUpdates === undefined ? false : parsed.automaticUpdates,
    fileTabLimit: parsed.fileTabLimit === undefined ? defaults.fileTabLimit : parsed.fileTabLimit,
    projectSearchScope:
      parsed.projectSearchScope === undefined
        ? defaults.projectSearchScope
        : parsed.projectSearchScope,
    terminalAgents: parsed.terminalAgents === undefined ? [] : parsed.terminalAgents,
    agentReminders:
      parsed.agentReminders === undefined ? defaults.agentReminders : parsed.agentReminders,
    enabledAgents: parsed.enabledAgents === undefined ? [] : parsed.enabledAgents,
    showSessionTabs: parsed.showSessionTabs === undefined ? false : parsed.showSessionTabs,
    showSshConnections:
      parsed.showSshConnections === undefined
        ? defaults.showSshConnections
        : parsed.showSshConnections,
    showDatabaseConnections:
      parsed.showDatabaseConnections === undefined
        ? defaults.showDatabaseConnections
        : parsed.showDatabaseConnections,
    showRedisConnections:
      parsed.showRedisConnections === undefined
        ? defaults.showRedisConnections
        : parsed.showRedisConnections,
    breakReminder:
      parsed.breakReminder === undefined ? defaults.breakReminder : parsed.breakReminder,
    breakInterval:
      parsed.breakInterval === undefined ? defaults.breakInterval : parsed.breakInterval,
    interfaceTheme: parsed.interfaceTheme === undefined ? "black" : parsed.interfaceTheme,
    activeIconColor:
      parsed.activeIconColor === undefined ? defaults.activeIconColor : parsed.activeIconColor,
    toolbarStyle: parsed.toolbarStyle === undefined ? defaults.toolbarStyle : parsed.toolbarStyle,
    sidebarStyle:
      parsed.sidebarStyle === undefined || parsed.sidebarStyle === "classic"
        ? defaults.sidebarStyle
        : parsed.sidebarStyle,
    usageRefreshInterval:
      parsed.usageRefreshInterval === undefined
        ? defaults.usageRefreshInterval
        : parsed.usageRefreshInterval,
  };
  const finite = (n: unknown, min: number, max: number) =>
    typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
  if (
    !v ||
    v.version !== 1 ||
    typeof v.automaticUpdates !== "boolean" ||
    typeof v.showSessionTabs !== "boolean" ||
    typeof v.showSshConnections !== "boolean" ||
    typeof v.showRedisConnections !== "boolean" ||
    typeof v.showDatabaseConnections !== "boolean" ||
    !Number.isSafeInteger(v.fileTabLimit) ||
    v.fileTabLimit < 1 ||
    typeof v.breakReminder !== "boolean" ||
    !Number.isInteger(v.breakInterval) ||
    !finite(v.breakInterval, 1, 1440) ||
    !interfaceThemes.some((theme) => theme.id === v.interfaceTheme) ||
    !["dark", "light", "system"].includes(v.appearance) ||
    typeof v.fontFamily !== "string" ||
    !v.fontFamily.trim() ||
    v.fontFamily.length > 300 ||
    typeof v.fontThicken !== "boolean" ||
    !finite(v.fontSize, 10, 32) ||
    !finite(v.aiChatFontSize, 10, 32) ||
    !Number.isInteger(v.aiChatFontSize) ||
    !finite(v.fileFontSize, 10, 32) ||
    !Number.isInteger(v.fileFontSize) ||
    typeof v.codeLineWrapping !== "boolean" ||
    typeof v.navigationAutoStart !== "boolean" ||
    typeof v.navigationTrustedOnly !== "boolean" ||
    !["inline", "status", "off"].includes(v.gitLineBlameMode) ||
    (v.gitLineBlame !== undefined && typeof v.gitLineBlame !== "boolean") ||
    (v.gitLineBlameInline !== undefined && typeof v.gitLineBlameInline !== "boolean") ||
    !finite(v.gitDiffFontSize, 10, 32) ||
    !Number.isInteger(v.gitDiffFontSize) ||
    !finite(v.noteFontSize, 10, 32) ||
    !Number.isInteger(v.noteFontSize) ||
    typeof v.noteFontFamily !== "string" ||
    !v.noteFontFamily.trim() ||
    v.noteFontFamily.length > 300 ||
    typeof v.noteLineWrapping !== "boolean" ||
    !finite(v.lineHeight, 1, 2) ||
    !["block", "bar", "underline"].includes(v.cursorStyle) ||
    typeof v.cursorBlink !== "boolean" ||
    !finite(v.scrollback, 100, 100000) ||
    !Number.isInteger(v.scrollback) ||
    typeof v.copyOnSelect !== "boolean" ||
    !["default", "cmd"].includes(v.defaultShell) ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(v.defaultAgent) ||
    !Array.isArray(v.terminalAgents) ||
    !v.terminalAgents.every(
      (id: unknown) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(id),
    ) ||
    new Set(v.terminalAgents).size !== v.terminalAgents.length ||
    !v.agentReminders ||
    Object.keys(v.agentReminders).length !== 2 ||
    !["done", "waiting"].every((kind) => {
      const text = v.agentReminders[kind];
      return typeof text === "string" && text.length <= 120 && !/[\u0000-\u001f\u007f]/.test(text);
    }) ||
    !Array.isArray(v.enabledAgents) ||
    !v.enabledAgents.every(
      (id: unknown) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(id),
    ) ||
    new Set(v.enabledAgents).size !== v.enabledAgents.length ||
    !["manual", "name"].includes(v.projectOrder) ||
    !["quick", "standard", "deep"].includes(v.projectSearchScope) ||
    typeof v.usageRemote !== "boolean" ||
    !Number.isInteger(v.usageRefreshInterval) ||
    !finite(v.usageRefreshInterval, 10, 3600) ||
    !v.shortcuts ||
    typeof v.shortcuts !== "object" ||
    Array.isArray(v.shortcuts) ||
    !v.markdownShortcuts ||
    typeof v.markdownShortcuts !== "object" ||
    Array.isArray(v.markdownShortcuts)
  )
    throw new Error(tx("设置文件无效，原数据已保留。请恢复默认设置后重试。"));
  if (
    !Array.isArray(v.customThemes) ||
    typeof v.activeIconColor !== "string" ||
    v.sidebarStyle !== "navigation" ||
    (v.toolbarStyle !== "icons" && v.toolbarStyle !== "labels") ||
    (v.activeIconColor !== "" && !/^#[0-9a-f]{6}$/i.test(v.activeIconColor)) ||
    v.customThemes.length > 30 ||
    !v.customThemes.every(validTheme) ||
    ![...themes, ...v.customThemes].some((theme) => theme.id === v.darkTheme) ||
    ![...themes, ...v.customThemes].some((theme) => theme.id === v.lightTheme) ||
    typeof v.interfaceFont !== "string" ||
    !v.interfaceFont.trim() ||
    v.interfaceFont.length > 300 ||
    !finite(v.interfaceSize, 10, 20) ||
    !finite(v.rowPadding, 0, 8) ||
    !finite(v.windowPadding, 0, 40) ||
    !finite(v.opacity, 0.3, 1) ||
    typeof v.blur !== "boolean" ||
    !["system", "zh-Hans", "en"].includes(v.language)
  )
    throw new Error(tx("外观设置无效，原数据已保留。"));
  const shortcuts = { ...v.shortcuts };
  delete shortcuts.swapPanes;
  for (const [bindings, group] of [
    [shortcuts, commands],
    [v.markdownShortcuts, markdownCommands],
  ] as const) {
    for (const [key, value] of Object.entries(bindings)) {
      if (
        !group.some((item) => item[0] === key) ||
        typeof value !== "string" ||
        (value && !shortcutShape.test(value))
      )
        throw new Error(tx("快捷键配置无效，原数据已保留。"));
    }
  }
  return {
    ...(Object.fromEntries(Object.keys(defaults).map((key) => [key, v[key]])) as Settings),
    shortcuts,
    markdownShortcuts: { ...v.markdownShortcuts },
  };
}
export function validateShortcuts(settings: Settings, mac: boolean): void {
  const used = new Map<string, string>();
  function register(key: string, title: string) {
    if (!key) return;
    if (
      [
        "Mod+KeyC",
        "Mod+KeyV",
        "Mod+KeyX",
        "Mod+KeyA",
        "Mod+KeyZ",
        "Mod+Shift+KeyZ",
        "Mod+KeyS",
        "Mod+KeyQ",
        "Mod+KeyH",
      ].includes(key)
    )
      throw new Error(tx("{p0}：此快捷键由系统或编辑器使用。", { p0: title }));
    if (used.has(key))
      throw new Error(tx("{p0} 与 {p1} 的快捷键重复。", { p0: title, p1: used.get(key)! }));
    used.set(key, title);
  }
  for (const [id, title] of commands) register(binding(settings, id, mac), tx(title));
  if (generalCommandForKey(settings, "Mod+Shift+Equal", mac) === "fontIncrease")
    used.set("Mod+Shift+Equal", tx("增大内容字号"));
  for (let index = 0; index < 9; index += 1) {
    const key = workspaceNumberBinding(settings, index, mac);
    if (key) used.set(key, tx("切换工作区"));
  }
  for (const [id, label] of markdownCommands) {
    const key = markdownBinding(settings, id, mac);
    const title = markdownCommandTitle(label);
    if (["Mod+KeyF", "Mod+KeyY"].includes(key) && !used.has(key))
      throw new Error(tx("{p0}：此快捷键由系统或编辑器使用。", { p0: title }));
    register(key, title);
  }
}
export function sessionLink(id: string): string {
  return `ubench://session/${encodeURIComponent(id)}`;
}
export function sessionFromLink(value: string): string {
  const url = new URL(value);
  if (
    !["ubench:", "uterm:"].includes(url.protocol) ||
    url.hostname !== "session" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    url.port ||
    !/^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url.pathname)
  )
    throw new Error(tx("会话链接无效。"));
  return url.pathname.slice(1);
}

export function availableAgents(settings: Settings, detected: readonly string[]): string[] {
  return detected.filter((id) => settings.enabledAgents.includes(id));
}
