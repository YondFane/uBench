import { invoke } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import { runDefaults } from "./runtime-defaults.ts";
import { tx } from "./i18n.ts";
import type { JavaTask, JavaConfiguration } from "./java-build.ts";
import type { PythonConfiguration } from "./python-run.ts";
import type { RunCapabilities } from "./useRunCapabilities.ts";
import {
  newService,
  linkService,
  serviceBookPrefix,
  readServiceBook,
  type Selection,
  type Service,
  type ServiceBook,
  type Probe,
} from "./service-groups.ts";
import { runLanguages, runLabel } from "./run-tabs.ts";

export function useServiceLibrary(scope: string) {
  const key = serviceBookPrefix + scope;
  const [initial] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      return { book: readServiceBook(raw), raw, error: false };
    } catch {
      return { book: readServiceBook(null), raw: null, error: true };
    }
  });
  const previous = useRef(initial.raw);
  const book = useRef(initial.book);
  const [snapshot, setSnapshot] = useState(initial.book);
  function store(next: ServiceBook) {
    if (initial.error) throw Error(tx("服务组配置无法读取，原数据已保留。"));
    const text = JSON.stringify(next);
    try {
      if (localStorage.getItem(key) !== previous.current) throw Error();
      readServiceBook(text);
      localStorage.setItem(key, text);
    } catch {
      throw Error(
        tx("保存服务组失败。请检查存储空间或其他窗口的修改，运行中的进程可在运行面板里停止。"),
      );
    }
    previous.current = text;
    book.current = next;
    setSnapshot(next);
    window.dispatchEvent(new window.Event("ubench-services-changed"));
  }
  function link(s: Service, t: JavaTask) {
    const next = linkService(book.current, s, t);
    try {
      store(next);
    } catch (e) {
      book.current = next;
      setSnapshot(next);
      throw e;
    }
  }
  return { store, snapshot, link, error: initial.error };
}
export type ServiceLibrary = ReturnType<typeof useServiceLibrary>;

export type FrontendInfo = { managers: string[]; manager: string; scripts: Record<string, string> };
export async function frontendInfo(s: Service, node = runDefaults(s.directory).node) {
  return invoke<FrontendInfo>("frontend_project", {
    node: node || null,
    directory: s.directory,
    workingDirectory: s.folder,
  });
}

export async function initialService(root: Selection) {
  const scan = await invoke<RunCapabilities>("project_run_capabilities", {
    directory: root.directory,
  });
  const language = runLanguages.find((v) => scan[v]);
  if (!language) throw Error(tx("项目中未识别到可运行的 Java、Python 或前端服务。"));
  const s = newService(root, language);
  if (language === "frontend") {
    const prefs = runDefaults(s.directory);
    s.folder = prefs.folder || scan.frontend_packages?.directories[0] || ".";
    if (prefs.manager) s.manager = prefs.manager;
  }
  return s;
}
export function serviceProbe(s: Service, available: boolean, budgetMs?: number) {
  return invoke<Probe>("service_probe", { port: s.port, path: s.path, available, budgetMs });
}
export async function savedLaunch(s: Service) {
  const directory = s.directory;
  if (s.language === "frontend") {
    const node = runDefaults(directory).node;
    const info = await frontendInfo(s, node);
    if (!info.managers.includes(s.manager) || !Object.hasOwn(info.scripts, s.script))
      throw Error("FRONTEND_SCRIPT_INVALID");
    return {
      detail: info.scripts[s.script],
      command: "frontend_start",
      params: {
        directory,
        node: node || null,
        workingDirectory: s.folder,
        manager: s.manager,
        script: s.script,
        arguments: [],
      },
    };
  }
  const message = () =>
    Error(tx("请先在 {p0} 运行面板中保存启动配置。", { p0: runLabel(s.language) }));
  if (s.language === "python") {
    const value = await invoke<PythonConfiguration>("python_configuration", { directory });
    if (!value.configured) throw message();
    const config = value.project;
    return {
      detail: config.mode + " · " + config.target,
      command: "python_start",
      params: { directory, config },
    };
  }
  const value = await invoke<JavaConfiguration>("java_configuration", { directory });
  if (!value.configured) throw message();
  const config = value.project;
  return {
    detail:
      (config.module || ".") +
      " · " +
      (config.mode === "jar" ? config.jar || "JAR" : config.main_class || "Spring Boot"),
    command: "java_start",
    params: { directory, config, action: "run" },
  };
}
export async function prepareService(
  s: Service,
  environment: Record<string, string>,
  restarting: boolean,
) {
  const { command, params } = await savedLaunch(s);
  const launch = { ...params, environment };
  if (restarting) await invoke<void>(s.language + "_check_launch", launch);
  return () => invoke<JavaTask>(command, launch);
}
