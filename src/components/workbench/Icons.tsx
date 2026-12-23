import { tx } from "../../lib/i18n";
import type { Page } from "../../lib/workbench/types";

const icons = {
  compose:
    "M19 13v5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h5m6.8-1.8a2.1 2.1 0 0 1 3 3l-9.2 9.2-4.2 1.2 1.2-4.2z",
  latest: "M12 4v16m-7-7 7 7 7-7",
  bolt: "M13 2 4 14h7l-1 8 10-13h-8z",
  panelLeft: "M3 4h18v16H3zM10 4v16",
  more: "M5 12h.1m6.9 0h.1m6.9 0h.1M5 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2",
  fork: "M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4m12 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4M6 8v2q0 3 3 3h6q3 0 3-3V8m-6 5v4m0 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  cpu: "M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  ram: "M2 6h20v11h-9v-2h-2v2H2z M6 10v2m4-2v2m4-2v2m4-2v2 M5 17v2m3-2v2m8-2v2m3-2v2",
  disk: "M2 13l4-9h12l4 9v6H2z M2 13h20M6 16h.1m3.9 0h.1",
  terminal: "M4 4h16v16H4z M7 9l3 3-3 3m6 0h4",
  sessions: "M4 4h16v13h-9l-5 4v-4H4z M8 10h.1m3.9 0h.1m3.9 0h.1",
  files: "M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM4 10h16",
  search: "M17 17l4 4M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0",
  git: "M6 8v8m0-8a2.5 2.5 0 1 0-.01 0M6 21a2.5 2.5 0 1 0-.01 0M9 6c9 0 9 3 9 9m0 5a2.5 2.5 0 1 0-.01 0",
  branches: "M6 3v13m2-2q10 0 10-6m0 0a2.5 2.5 0 1 0-.01 0M6 21a2.5 2.5 0 1 0-.01 0",
  conflicts: "M6 4v4l6 5v8M18 4v4l-3 3M3 6l3-3 3 3m6 0 3-3 3 3",
  hosting: "M8 21v-3l-4-3V6l8-3 8 3v9l-4 3v3m-7-6-2-3 2-3m6 0 2 3-2 3",
  ssh: "M3 4h18v13H3zM9 21h6m-3-4v4M7 8l3 2-3 2m6 0h4",
  database: "M4 6a8 3 0 1 0 16 0A8 3 0 1 0 4 6m0 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  redis: "m3 7 9-4 9 4-9 4-9-4m0 5 9 4 9-4M3 17l9 4 9-4",
  api: "M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M3 12h18m-9-9q-8 9 0 18 8-9 0-18",
  run: "M5 5h14v14H5zM10 9l5 3-5 3z",
  services: "M3 4h18v6H3zM3 14h18v6H3zM7 7h.1M7 17h.1",
  logs: "M3 6h3m3 0h12M3 12h3m3 0h12M3 18h3m3 0h9",
  notes: "M6 3h14v18H6zM3 7h5m-5 5h5m-5 5h5M11 8h5m-5 5h4",
  config: "M3 7h4m4 0h10M7 5h4v4H7zM3 17h10m4 0h4m-8-2h4v4h-4z",
  agents: "M12 3v3M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2M8 12v3m8-3v3",
  settings:
    "M10 3h4l1 2 3 1 2 4-1 2 1 3-2 3-3 1-1 2h-4l-1-2-3-1-2-3 1-3-1-2 2-4 3-1zM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  workspace: "M3 4h8v7H3zM14 4h7v7h-7zM3 14h8v6H3zM14 14h7v6h-7z",
  tasks: "M3 5h18v15H3zM3 10h18M9 10v10M6 5V3m12 2V3",
  parallel: "M8 6h4q4 0 4 4m-8 8h4q4 0 4-4M3 4h5v5H3zM3 15h5v5H3zM15 10h6v5h-6z",
  checks: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5M8 12l3 3 5-6",
  diagnosis:
    "M8 7q4-5 8 0M7 9h10v6a5 5 0 0 1-10 0zM12 9v10m-9-6h4m10 0h4M4 6l3 4m10 0 3-4M4 20l3-4m10 0 3 4M9 5 8 3m7 2 1-2",
  tools: "M9 4h6v6h6v5h-6v6H9v-6H3v-5h6z",
  memory:
    "M12 5c-3-4-7-1-6 2-4 0-4 7-1 8-1 5 5 7 7 3 2 4 8 2 7-2 4-1 4-8 0-9 0-4-5-6-7-2v13M6 7q4 1 2 4m-3 4q2-2 4 0m10-8q-3 1-3 3m3 6q0-3-3-3",
  review: "M6 6h6m-6 6h4m-4 6h5m-8-12h.1m0 6h.1m0 6h.1M20 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0m-1 3 3 3",
  delivery: "M8 14C9 9 15 3 21 3c0 6-6 12-11 13zM9 10H5l-2 4h5m6 1v4l-4 2v-5m-3 1-4 4M17 8h.1",
  sparkle: "m11 4 2.3 6.7L20 13l-6.7 2.3L11 22l-2.3-6.7L2 13l6.7-2.3ZM19 2v6m-3-3h6",
  history: "M4 6v5h5m-5 0a8.5 8.5 0 1 1 1 6m7-10v5l4 2",
  bell: "M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3ZM10 20a3 3 0 0 0 4 0",
  plus: "M5 12h14M12 5v14",
  close: "m6 6 12 12M6 18 18 6",
  down: "m6 9 6 6 6-6",
  next: "m9 6 6 6-6 6",
  back: "m10 5-7 7 7 7M3 12h18",
  arrow: "M3 12h17m-6-7 7 7-7 7",
  up: "M12 20V4m-7 7 7-7 7 7",
  check: "m4 12 5 5L20 6",
  pause: "M8 5v14m8-14v14",
  play: "M6 4v16l14-8z",
  stop: "M6 6h12v12H6z",
  dot: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  refresh: "M4 12a8 8 0 0 1 14-5l2 3m0-6v6h-6m6 2a8 8 0 0 1-14 5l-2-3m0 6v-6h6",
  copy: "M9 8h12v13H9zM6 16H3V3h12v2",
  edit: "M4 20l4-1L21 6l-3-3L5 16zM14 7l3 3",
  download: "M12 3v12m-5-5 5 5 5-5M4 14v6h16v-6",
  upload: "M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6",
  shield: "M12 3 4 6v7q0 5 8 8 8-3 8-8V6zM8 12l3 3 5-6",
  link: "M10 14l4-4M8 11l-3 3a4 4 0 0 0 6 6l3-3m-4-9 3-3a4 4 0 0 1 6 6l-3 3",
  sort: "M3 6h11M3 12h8M3 18h5M18 5v14m-4-4 4 4 4-4",
  expand: "M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6",
  open: "M13 4h7v7m0-7-9 9m8 1v6H4V5h6",
  file: "M5 3h9l5 5v13H5zM13 3v6h6M8 13h8m-8 4h5",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  warning: "m12 3 10 17H2zM12 9v4m0 3h.1",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-9 4v7m4-7v7",
} as const;
export type SymbolName = keyof typeof icons;
export function Icon({ name, size = 16 }: { name: SymbolName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      className="wb-icon"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
export function pageName(page: Page) {
  const pages: Record<Page, string> = {
    terminal: tx("本地终端"),
    sessions: tx("Agent 会话"),
    files: tx("项目文件"),
    search: tx("项目搜索"),
    git: tx("Git 变更"),
    branches: tx("分支与历史"),
    conflicts: tx("解决冲突"),
    hosting: tx("GitHub 与远程仓库"),
    ssh: tx("SSH 主机"),
    redis: "Redis",
    database: tx("数据库"),
    api: tx("API 调试"),
    run: tx("项目运行"),
    services: tx("服务组"),
    logs: tx("聚合日志"),
    notes: tx("记事本"),
    config: tx("全局配置"),
    agents: tx("Agent 管理"),
    settings: tx("设置"),
    workspace: tx("项目与会话"),
    tasks: tx("任务中心"),
    parallel: tx("并行开发"),
    checks: tx("自动验收"),
    diagnosis: tx("一键排障"),
    tools: tx("MCP 工具中心"),
    memory: tx("项目记忆"),
    review: tx("变更审查"),
    delivery: tx("发布中心"),
  };
  return pages[page];
}
