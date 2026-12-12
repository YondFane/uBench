import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { JavaTask } from "./java-build";
import { isProjectLaunch, taskLanguage, type RunLanguage } from "./run-tabs";
import type { ProjectRunStatus } from "./useProjectRunSummary";

const emptyTasks: JavaTask[] = [];

function summarize(tasks: JavaTask[]) {
  const roots = { java: new Set<string>(), python: new Set<string>() };
  for (const task of tasks) {
    if (!task.running || !isProjectLaunch(task)) continue;
    const language = taskLanguage(task);
    if (language !== "frontend") roots[language].add(task.task.root);
  }
  return {
    java: roots.java.size,
    python: roots.python.size,
    java_roots: [...roots.java].sort(),
    python_roots: [...roots.python].sort(),
  };
}

export function useRunTasks(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<JavaTask[]>();
  const [error, setError] = useState("");
  const requestRefresh = useRef<() => void>(undefined);
  const refresh = useCallback(() => requestRefresh.current?.(), []);
  const summary = useMemo(() => (snapshot ? summarize(snapshot) : null), [snapshot]);
  const latestRunTasks = useMemo(() => {
    const latest: Partial<Record<RunLanguage, JavaTask>> = {};
    for (const task of snapshot ?? emptyTasks) {
      if (!task.running || !isProjectLaunch(task)) continue;
      const language = taskLanguage(task);
      const previous = latest[language];
      if (!previous || task.task.created > previous.task.created) latest[language] = task;
    }
    return latest;
  }, [snapshot]);
  const stale = !!error;
  const status = useMemo<ProjectRunStatus>(() => ({ summary, stale }), [summary, stale]);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let pending = false;
    let again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function refresh(initial = false) {
      if (disposed || (document.hidden && !initial)) return;
      if (pending) {
        again = true;
        return;
      }
      clearTimeout(timer);
      pending = true;
      try {
        const next = await invoke<JavaTask[]>("project_task_list");
        if (!Array.isArray(next)) throw new Error("Invalid project task snapshot");
        if (!disposed) {
          setSnapshot((previous) =>
            JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
          );
          setError("");
        }
      } catch (reason) {
        if (!disposed) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        pending = false;
        if (!disposed && !document.hidden) {
          if (again) {
            again = false;
            void refresh();
          } else timer = setTimeout(refresh, 1500);
        }
      }
    }

    const visibility = () => {
      if (document.hidden) {
        clearTimeout(timer);
        again = false;
      } else void refresh();
    };
    window.addEventListener("focus", visibility);
    document.addEventListener("visibilitychange", visibility);
    requestRefresh.current = () => void refresh(true);
    void refresh(true);
    return () => {
      disposed = true;
      requestRefresh.current = undefined;
      clearTimeout(timer);
      window.removeEventListener("focus", visibility);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [enabled]);
  return {
    latestRunTasks,
    tasks: snapshot ?? emptyTasks,
    ready: snapshot !== undefined && !error,
    error,
    status,
    refresh,
  };
}
