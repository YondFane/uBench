import { useMemo } from "react";
import { isProjectLaunch, taskLanguage, type RunLanguage } from "./run-tabs";
import {
  projectRunRootKey,
  runningProjectRoots,
  runTaskDirectory,
  type ProjectRunStatus,
} from "./useProjectRunSummary";
import type { Workspace } from "./workspace";
import type { JavaTask } from "./java-build";
export function useSidebarProjects(
  workspace: Workspace | null,
  runTasks: JavaTask[],
  summary?: ProjectRunStatus["summary"],
) {
  const { runningTasksByRoot, launchedRoots } = useMemo(() => {
    const roots = new Map<string, JavaTask[]>();
    const launchedRoots = new Set<string>();
    for (const task of runTasks) {
      if (!task.running) continue;
      const root = projectRunRootKey(runTaskDirectory(workspace, task));
      if (isProjectLaunch(task)) {
        launchedRoots.add(root);
        continue;
      }
      const tasks = roots.get(root);
      if (tasks) tasks.push(task);
      else roots.set(root, [task]);
    }
    return { runningTasksByRoot: roots, launchedRoots };
  }, [runTasks, workspace]);
  const activeProjectIds = useMemo(() => {
    const ids = new Set<string>();
    for (const project of workspace?.projects ?? []) {
      if (
        project.sessions.length ||
        runningTasksByRoot.has(projectRunRootKey(project.directory)) ||
        project.worktrees?.some((worktree) =>
          runningTasksByRoot.has(projectRunRootKey(worktree.path)),
        )
      )
        ids.add(project.id);
    }
    return ids;
  }, [workspace?.projects, runningTasksByRoot]);
  const runningProjectIds = useMemo(() => {
    const ids = new Set<string>();
    for (const project of workspace?.projects ?? []) {
      if (
        launchedRoots.has(projectRunRootKey(project.directory)) ||
        project.worktrees?.some((worktree) => launchedRoots.has(projectRunRootKey(worktree.path)))
      )
        ids.add(project.id);
    }
    return ids;
  }, [workspace?.projects, launchedRoots]);
  const runRoots = useMemo(() => {
    const roots = new Map<string, RunLanguage>(runningProjectRoots(summary));
    for (const task of runTasks)
      if (task.running && taskLanguage(task) === "frontend")
        roots.set(projectRunRootKey(runTaskDirectory(workspace, task)), "frontend");
    return roots;
  }, [summary, runTasks, workspace]);

  return { runningTasksByRoot, activeProjectIds, runningProjectIds, runRoots };
}
