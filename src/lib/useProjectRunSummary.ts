import type { JavaTask } from "./java-build";
import { tx } from "./i18n.ts";
import { displayLocalPath } from "./file-target.ts";
import type { Project, Workspace, Worktree } from "./workspace";

export function projectRunRootKey(path: string) {
  const display = displayLocalPath(path);
  const value = display.replace(/[\\/]+$/, "");
  return /^[a-z]:[\\/]|^\\\\/i.test(display) ? value.toLowerCase() : value;
}

export function relativeRunDirectory(base: string, path: string) {
  const root = projectRunRootKey(base);
  const target = projectRunRootKey(path);
  if (target === root) return ".";
  const windows = /^[a-z]:|^\\\\/.test(root);
  if (!target.startsWith(root + (windows ? "\\" : "/"))) return null;
  const relative = displayLocalPath(path).slice(root.length + 1);
  return windows ? relative.replaceAll("\\", "/") : relative;
}

export function runTaskDirectory(workspace: Workspace | null | undefined, task: JavaTask) {
  const path = task.task.root;
  if (!workspace || !task.task.action.startsWith("frontend:")) return path;
  let closest: string | undefined;
  for (const project of workspace.projects) {
    for (const root of [project.directory, ...(project.worktrees ?? []).map((w) => w.path)]) {
      if (relativeRunDirectory(root, path) === null) continue;
      if (!closest || projectRunRootKey(root).length > projectRunRootKey(closest).length)
        closest = root;
    }
  }
  return closest ?? path;
}

export function findRunProject(workspace: Workspace, directory: string) {
  const target = projectRunRootKey(directory);
  let fallback: { project: Project; worktree: Worktree | null } | null = null;
  for (const project of workspace.projects) {
    const root = projectRunRootKey(project.directory) === target;
    const worktree = root
      ? null
      : project.worktrees?.find((item) => projectRunRootKey(item.path) === target);
    if (!root && !worktree) continue;
    const match = { project, worktree: worktree ?? null };
    if (project.workspaceId === workspace.selectedWorkspace) return match;
    fallback ??= match;
  }
  return fallback;
}

export interface ProjectRunSummary {
  java: number;
  python: number;
  java_roots?: string[];
  python_roots?: string[];
}

export interface ProjectRunStatus {
  summary: ProjectRunSummary | null;
  stale: boolean;
}

export function runningProjectRoots(summary: ProjectRunSummary | null | undefined) {
  const roots = new Map<string, "java" | "python">();
  for (const language of ["java", "python"] as const)
    for (const directory of summary?.[`${language}_roots`] ?? [])
      roots.set(projectRunRootKey(directory), language);
  return roots;
}

export function projectRunTitle(language: "java" | "python", status: ProjectRunStatus) {
  const label = language === "java" ? tx("Java 构建与运行") : tx("Python 运行");
  const count = status.summary?.[language];
  if (status.stale)
    return `${label} · ${tx("运行状态暂不可用")}${count === undefined ? "" : ` · ${tx("上次确认：{count} 个项目运行中", { count })}`}`;
  if (count === undefined) return `${label} · ${tx("正在读取运行状态…")}`;
  return `${label} · ${count ? tx("运行中：{count} 个项目", { count }) : tx("暂无运行项目")}`;
}
