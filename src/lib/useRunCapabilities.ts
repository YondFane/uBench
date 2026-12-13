import { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "./i18n";
import type { RunLanguage } from "./run-tabs";
export interface FrontendPackages {
  directories: string[];
  truncated: boolean;
}
export interface RunCapabilities {
  frontend_packages?: FrontendPackages;
  java: boolean;
  python: boolean;
  frontend: boolean;
  truncated: boolean;
}
export function useRunCapabilities(directory: string | null, enabled: boolean, revision = 0) {
  const [cache, setCache] = useState(new Map<string, RunCapabilities | null>());
  const [scanning, setScanning] = useState(false);
  const reload = useRef<() => void>(undefined);
  useEffect(() => {
    if (!directory || !enabled) return;
    let disposed = false,
      pending = false,
      again = false;
    let timer: ReturnType<typeof setTimeout>;
    function remember(value: RunCapabilities | null) {
      if (disposed || !directory) return;
      const key = directory;
      setCache((previous) => {
        const old = previous.get(key);
        if (
          old === value ||
          (old &&
            value &&
            old.java === value.java &&
            old.python === value.python &&
            old.frontend === value.frontend &&
            old.truncated === value.truncated &&
            JSON.stringify(old.frontend_packages) === JSON.stringify(value.frontend_packages))
        )
          return previous;
        const next = new Map(previous);
        next.delete(key);
        next.set(key, value);
        if (next.size > 32) next.delete(next.keys().next().value!);
        return next;
      });
    }
    const refresh = async (initial = false) => {
      if (disposed || (document.hidden && !initial)) return;
      if (pending) {
        again = true;
        return;
      }
      clearTimeout(timer);
      pending = true;
      try {
        const value = await invoke<RunCapabilities>("project_run_capabilities", { directory });
        if (
          !value ||
          ["java", "python", "frontend", "truncated"].some(
            (key) => typeof value[key as keyof RunCapabilities] !== "boolean",
          )
        )
          throw new Error("Invalid run capabilities");
        remember(value);
      } catch {
        remember(null);
      } finally {
        pending = false;
        if (!disposed && !document.hidden) {
          if (again) {
            again = false;
            void refresh();
          } else {
            setScanning(false);
            timer = setTimeout(refresh, 30000);
          }
        }
      }
    };
    const focus = () => void refresh();
    reload.current = () => void refresh(true);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    void refresh(true);
    return () => {
      disposed = true;
      setScanning(false);
      clearTimeout(timer);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
      reload.current = undefined;
    };
  }, [directory, enabled, revision]);
  const value = enabled && directory ? cache.get(directory) : undefined;
  return {
    refresh: () => reload.current?.(),
    rescan: () => {
      if (!reload.current) return;
      setScanning(true);
      reload.current();
    },
    scanning,
    packagesFor: (root: string) => {
      const result = cache.get(root);
      return result === null ? null : result?.frontend_packages;
    },
    available: (language: RunLanguage) => !!value?.[language],
    reason: (language: RunLanguage) => {
      if (!directory) return tx("请选择本地项目。");
      if (value === null) return tx("无法识别项目类型，返回窗口后重试。");
      if (!value) return tx("正在识别项目类型…");
      if (value[language]) return "";
      if (language === "java") return tx("当前目录未找到 pom.xml，Java 入口不可用。");
      if (language === "frontend") return tx("未找到 package.json，请在配置中选择工作目录。");
      return value.truncated
        ? tx("项目扫描达到上限，请选择 Python 子项目目录。")
        : tx("未识别到 Python 源码或项目配置。");
    },
  };
}
