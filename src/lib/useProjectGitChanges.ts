import { useEffect, useMemo, useRef, useState } from "react";
import { gitReadError } from "./git-snapshot";
import { readGitFileStatus } from "./useGitFileStatus";
import type { Project } from "./workspace";

const refreshDelay = 15000;

export function useProjectGitChanges(
  projects: readonly Project[],
  enabled: boolean,
  revision: number,
  activeDirectory?: string,
) {
  const key = useMemo(() => {
    if (!enabled) return "[]";
    const directories = new Set<string>();
    for (const project of projects) {
      directories.add(project.directory);
      for (const worktree of project.worktrees ?? [])
        if (!worktree.missing) directories.add(worktree.path);
    }
    return JSON.stringify([...directories].sort());
  }, [enabled, projects]);
  const [result, setResult] = useState({
    key: "[]",
    paths: new Set<string>(),
    failures: 0,
  });
  const pending = useRef<Promise<void>>(Promise.resolve());
  const preferred = useRef(activeDirectory);
  preferred.current = activeDirectory;

  useEffect(() => {
    const directories = JSON.parse(key) as string[];
    if (!directories.length) return;
    let disposed = false;
    let busy = false;
    let timer: ReturnType<typeof setTimeout>;

    async function refresh() {
      if (disposed || busy || document.hidden) return;
      clearTimeout(timer);
      busy = true;
      // IPC reads cannot be canceled. Wait for the previous scan before reading another directory.
      // IPC 读取无法取消，读取下一目录前等待上一轮扫描退出。
      const scan = pending.current.then(async () => {
        const paths = new Set<string>();
        let failures = 0;
        const active = preferred.current;
        const scanOrder =
          active && directories.includes(active)
            ? [active, ...directories.filter((directory) => directory !== active)]
            : directories;
        for (const directory of scanOrder) {
          if (disposed || document.hidden) return;
          try {
            const status = await readGitFileStatus(directory);
            if (status?.changes.length) paths.add(directory);
          } catch (reason) {
            if (gitReadError(reason)) failures++;
          }
        }
        if (!disposed)
          setResult((previous) =>
            previous.key === key &&
            previous.failures === failures &&
            previous.paths.size === paths.size &&
            [...paths].every((path) => previous.paths.has(path))
              ? previous
              : { key, paths, failures },
          );
      });
      pending.current = scan;
      await scan;
      busy = false;
      if (!disposed) timer = setTimeout(() => void refresh(), refreshDelay);
    }

    void refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [key, revision]);

  return result.key === key ? result : null;
}
