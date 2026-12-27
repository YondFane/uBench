import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { tx } from "./i18n";
import {
  localPathKey,
  reconcileDirectoryProjects,
  type DirectoryProject,
  type Project,
  type Workspace,
  type WorkspaceGroup,
} from "./workspace";

export interface DirectoryScan {
  root: string;
  projects: DirectoryProject[];
}

export type DirectoryStatus = { scanning?: boolean; error?: string };

export function ownsProtectedPath(project: Project, paths: ReadonlySet<string>) {
  return (
    paths.has(localPathKey(project.directory)) ||
    project.worktrees?.some((tree) => paths.has(localPathKey(tree.path)))
  );
}

export function useDirectoryWorkspaces(
  enabled: boolean,
  activeId: string | undefined,
  current: RefObject<Workspace | null>,
  update: (change: (state: Workspace) => Workspace) => boolean,
  protectedPaths: ReadonlySet<string>,
  taskSnapshotReady: boolean,
) {
  const [statuses, setStatuses] = useState<Record<string, DirectoryStatus>>({});
  const latest = useRef({ enabled, update, protectedPaths, taskSnapshotReady });
  useLayoutEffect(() => {
    latest.current = { enabled, update, protectedPaths, taskSnapshotReady };
  }, [enabled, update, protectedPaths, taskSnapshotReady]);
  const pending = useRef(new Map<string, Promise<boolean>>());

  const refresh = useCallback(
    (id: string): Promise<boolean> => {
      const existing = pending.current.get(id);
      if (existing) return existing;
      const root = current.current?.groups?.find((group) => group.id === id)?.directoryRoot;
      if (!root || !latest.current.enabled) return Promise.resolve(false);
      const stillRegistered = () =>
        current.current?.groups?.some((group) => group.id === id && group.directoryRoot === root);
      setStatuses((previous) => ({ ...previous, [id]: { scanning: true } }));
      const operation = invoke<DirectoryScan>("directory_workspace_scan", { root })
        .then((scan) => {
          const previous = current.current;
          if (!previous || !stillRegistered()) return false;
          if (localPathKey(scan.root) !== localPathKey(root))
            throw new Error(tx("工作区根目录已更改。"));
          const protectedIds = new Set(
            previous.projects
              .filter(
                (project) =>
                  project.workspaceId === id &&
                  (!latest.current.taskSnapshotReady ||
                    ownsProtectedPath(project, latest.current.protectedPaths)),
              )
              .map(({ id }) => id),
          );
          const next = reconcileDirectoryProjects(previous, id, scan.projects, protectedIds);
          if (next !== previous && !latest.current.update(() => next))
            throw new Error(tx("目录已扫描，工作区无法保存。"));
          setStatuses((state) => ({ ...state, [id]: {} }));
          return true;
        })
        .catch((error: unknown) => {
          if (stillRegistered())
            setStatuses((previous) => ({ ...previous, [id]: { error: String(error) } }));
          return false;
        })
        .finally(() => pending.current.delete(id));
      pending.current.set(id, operation);
      return operation;
    },
    [current],
  );

  useEffect(() => {
    if (!enabled || !activeId) return;
    void refresh(activeId);
    const focus = () => {
      if (document.visibilityState !== "hidden") void refresh(activeId);
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [activeId, enabled, refresh, taskSnapshotReady]);

  async function refreshAfterWrite(id: string) {
    await pending.current.get(id);
    return refresh(id);
  }

  async function registerClone(group: WorkspaceGroup, project: DirectoryProject) {
    const registered = () =>
      current.current?.groups?.some(
        (entry) => entry.id === group.id && entry.directoryRoot === group.directoryRoot,
      );
    const matches = (entry: Project) =>
      (entry.workspaceId ?? "local") === group.id &&
      localPathKey(entry.directory) === localPathKey(project.directory);
    if (!registered()) return;
    if (group.directoryRoot) {
      // A scan started before Git finished may have missed the new folder.
      // Git 完成前启动的扫描可能没有包含新目录。
      if (!(await refreshAfterWrite(group.id)) || !registered()) return;
    } else {
      const saved = latest.current.update((state) => {
        if (state.projects.some(matches)) return state;
        const entry = { ...project, workspaceId: group.id, id: crypto.randomUUID(), sessions: [] };
        return { ...state, projects: [...state.projects, entry] };
      });
      if (!saved) return;
    }
    return current.current?.projects.find((entry) => matches(entry) && !entry.directoryMissing)?.id;
  }

  return { statuses, refresh, refreshAfterWrite, registerClone };
}
