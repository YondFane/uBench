import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { JavaTask } from "./java-build";
const emptyTasks: JavaTask[] = [];

export function useRunTasks(enabled: boolean) {
  const [tasks, setTasks] = useState<JavaTask[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const next = await invoke<JavaTask[]>("project_task_list");
        if (!Array.isArray(next)) throw new Error("Invalid project task snapshot");
        if (!disposed) {
          setTasks(next);
          setError("");
        }
      } catch (reason) {
        if (!disposed) setError(String(reason));
      } finally {
        if (!disposed) timer = setTimeout(refresh, 1500);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [enabled]);
  return { tasks: tasks ?? emptyTasks, ready: tasks !== undefined && !error, error };
}
