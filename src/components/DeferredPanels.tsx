import { useEffect, useState, type ComponentType } from "react";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";

export function deferPanel<P extends object>(load: () => Promise<ComponentType<P>>, name?: string) {
  let retries = 0;
  function request(): Promise<ComponentType<P>> {
    if (retries && name) {
      const path = document.head.querySelector<HTMLMetaElement>(
        `meta[name="ubench-module-${name}"]`,
      )?.content;
      if (path?.startsWith("assets/" + name + "-") && /^assets\/[a-zA-Z0-9_-]+\.js$/.test(path)) {
        return import(/* @vite-ignore */ `/${path}?retry=${retries}`).then(
          (module) => module[name],
        );
      }
    }
    return load();
  }
  let loaded: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  return function DeferredPanel(props: P) {
    useUiLanguage();
    const [Panel, setPanel] = useState(() => loaded);
    const [attempt, retry] = useState(0);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Panel) return;
      let disposed = false;
      setFailed(false);
      pending ??= request().then(
        (component) => (loaded = component),
        (error) => {
          retries++;
          pending = undefined;
          throw error;
        },
      );
      void pending.then(
        (component) => {
          if (!disposed) setPanel(() => component);
        },
        () => {
          if (!disposed) setFailed(true);
        },
      );
      return () => {
        disposed = true;
      };
    }, [Panel, attempt]);
    if (Panel) return <Panel {...props} />;
    if ("active" in props && !props.active) return null;
    const close = "close" in props && typeof props.close === "function" ? props.close : undefined;
    return (
      <div
        className={`deferred-panel${"resizeHandle" in props ? " git-panel" : ""}`}
        data-panel={name}
        role={failed ? "alert" : "status"}
      >
        {failed ? (
          <>
            {retries > 1
              ? tx("面板仍无法加载。请重试，或先保存工作再重启 uBench。")
              : tx("面板加载失败。")}
            <button onClick={() => retry(attempt + 1)}>{tx("重试读取")}</button>
          </>
        ) : (
          tx("正在加载面板…")
        )}
        {close && <button onClick={() => close()}>{tx("关闭")}</button>}
      </div>
    );
  };
}

export const DeveloperTools = deferPanel(
  () => import("./DeveloperTools").then((m) => m.DeveloperTools),
  "DeveloperTools",
);
export const DatabaseWorkspace = deferPanel(
  () => import("./DatabaseWorkspace").then((m) => m.DatabaseWorkspace),
  "DatabaseWorkspace",
);
export const RedisWorkspace = deferPanel(
  () => import("./RedisWorkspace").then((m) => m.RedisWorkspace),
  "RedisWorkspace",
);
export const GitPanel = deferPanel(() => import("./GitPanel").then((m) => m.GitPanel), "GitPanel");
export const GitHistoryDock = deferPanel(
  () => import("./GitHistoryDock").then((m) => m.GitHistoryDock),
  "GitHistoryDock",
);
export const GitHubPanel = deferPanel(
  () => import("./GitHubPanel").then((m) => m.GitHubPanel),
  "GitHubPanel",
);
export const SettingsPanel = deferPanel(
  () => import("./SettingsPanel").then((m) => m.SettingsPanel),
  "SettingsPanel",
);
