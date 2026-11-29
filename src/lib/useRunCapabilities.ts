import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "./i18n";
import type { RunLanguage } from "./run-tabs";
export interface RunCapabilities {
  java: boolean;
  python: boolean;
  frontend: boolean;
  truncated: boolean;
}
export function useRunCapabilities(directory: string | null, enabled: boolean) {
  const [state, setState] = useState<{
    directory: string;
    value: RunCapabilities | null;
    failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!directory || !enabled) return;
    let disposed = false,
      pending = false,
      again = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (disposed) return;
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
        if (!disposed) setState({ directory, value, failed: false });
      } catch {
        if (!disposed) setState({ directory, value: null, failed: true });
      } finally {
        pending = false;
        if (!disposed) {
          if (again) {
            again = false;
            void refresh();
          } else timer = setTimeout(refresh, 5000);
        }
      }
    };
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("focus", focus);
    };
  }, [directory, enabled]);
  const current = enabled && state?.directory === directory ? state : null;
  return {
    available: (language: RunLanguage) => !!current?.value?.[language],
    reason: (language: RunLanguage) => {
      if (!directory) return tx("请选择本地项目。");
      if (current?.failed) return tx("无法识别项目类型，返回窗口后重试。");
      if (!current?.value) return tx("正在识别项目类型…");
      if (current.value[language]) return "";
      if (language === "java") return tx("当前目录未找到 pom.xml，Java 入口不可用。");
      if (language === "frontend") return tx("当前目录未找到 package.json，前端入口不可用。");
      return current.value.truncated
        ? tx("项目扫描达到上限，请选择 Python 子项目目录。")
        : tx("未识别到 Python 源码或项目配置。");
    },
  };
}
