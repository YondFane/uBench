import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef } from "react";
import { reconcileWorktrees, type Project, type Workspace } from "./workspace";

type Target = Pick<Project, "id" | "directory" | "worktrees"> & { revision: number };
type Discovery = { path: string; branch: string; missing: boolean }[];

export function useWorktreeDiscovery(
  workspace: Workspace | null,
  revisions: Map<string, number>,
  update: (change: (state: Workspace) => Workspace) => boolean,
) {
  const directoryGroupIds = useMemo(
    () =>
      new Set(workspace?.groups?.filter((group) => group.directoryRoot).map((group) => group.id)),
    [workspace?.groups],
  );
  const queue = useRef(new Map<string, Target>());
  const wanted = useRef(new Map<string, Target>());
  const active = useRef(0);
  const completed = useRef(new Map<Target, Discovery>());
  const apply = useRef(update);
  apply.current = update;
  useEffect(
    () => () => {
      queue.current.clear();
      wanted.current.clear();
      completed.current.clear();
    },
    [],
  );
  useEffect(() => {
    const targets = new Map<string, Target>();
    for (const project of workspace?.projects ?? []) {
      if (
        directoryGroupIds.has(project.workspaceId ?? "local") &&
        (project.id !== workspace?.selectedProject || project.directoryMissing)
      )
        continue;
      const { id, directory } = project;
      const revision =
        (revisions.get(directory) ?? 0) +
        (project.worktrees?.reduce((total, tree) => total + (revisions.get(tree.path) ?? 0), 0) ??
          0);
      const prior = wanted.current.get(id);
      if (prior?.directory === directory && prior.revision === revision) targets.set(id, prior);
      else {
        const target = { id, directory, revision, worktrees: project.worktrees };
        targets.set(id, target);
        queue.current.set(id, target);
      }
    }
    wanted.current = targets;
    for (const id of queue.current.keys()) if (!targets.has(id)) queue.current.delete(id);

    // A replaced target invalidates only that project's outstanding discovery.
    // 替换目标时仅使该项目尚未完成的发现请求失效。
    function schedule() {
      while (queue.current.size && active.current < 4) {
        const target = queue.current.values().next().value!;
        queue.current.delete(target.id);
        active.current++;
        void invoke<Discovery>("project_worktrees", { directory: target.directory })
          .then((found) => {
            if (wanted.current.get(target.id) !== target) return;
            completed.current.set(target, found);
            if (completed.current.size !== 1) return;
            queueMicrotask(() => {
              const results = completed.current;
              completed.current = new Map();
              if (!results.size) return;
              apply.current((state) => {
                let next = state;
                for (const [target, found] of results) {
                  if (
                    wanted.current.get(target.id) === target &&
                    next.projects.some(
                      // Explicit creation or deletion can replace the list before React rerenders.
                      // 显式增删可能在 React 重新渲染前替换列表，旧扫描不能覆盖它。
                      (p) =>
                        p.id === target.id &&
                        p.directory === target.directory &&
                        p.worktrees === target.worktrees,
                    )
                  )
                    next = reconcileWorktrees(next, target.id, found);
                }
                return next;
              });
            });
          })
          .catch((reason) => console.warn(`Worktree discovery for ${target.directory}:`, reason))
          .finally(() => {
            active.current--;
            schedule();
          });
      }
    }
    schedule();
  }, [workspace?.projects, workspace?.selectedProject, directoryGroupIds, revisions]);
  return directoryGroupIds;
}
