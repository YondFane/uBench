import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";

export function WindowsWindowControls({ onError }: { onError: (message: string) => void }) {
  useUiLanguage();
  const [maximized, setMaximized] = useState(false);
  const request = useRef(0);
  const report = useCallback(
    (reason: unknown) => onError(tx("窗口操作失败：{p0}", { p0: String(reason) })),
    [onError],
  );
  const refresh = useCallback(() => {
    const id = ++request.current;
    void invoke<boolean>("plugin:window|is_maximized").then(
      (value) => {
        if (id === request.current) setMaximized(value);
      },
      (reason) => {
        if (id === request.current) report(reason);
      },
    );
  }, [report]);

  useEffect(() => {
    function openSystemMenu(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.code !== "Space" ||
        !event.altKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.metaKey
      )
        return;
      event.preventDefault();
      void invoke("windows_system_menu").catch(report);
    }
    refresh();
    window.addEventListener("resize", refresh);
    window.addEventListener("keydown", openSystemMenu, true);
    return () => {
      request.current++;
      window.removeEventListener("resize", refresh);
      window.removeEventListener("keydown", openSystemMenu, true);
    };
  }, [refresh, report]);

  const controls = [
    {
      id: "minimize",
      label: tx("最小化"),
      path: "M3 8h10",
      action: () => invoke("plugin:window|minimize"),
    },
    {
      id: "maximize",
      label: maximized ? tx("还原窗口") : tx("最大化"),
      path: maximized ? "M3.5 5.5h7v7h-7zM6 5.5v-2h6.5v6.5h-2" : "M3.5 3.5h9v9h-9z",
      action: () => invoke("plugin:window|toggle_maximize").then(refresh),
    },
    {
      id: "close",
      label: tx("关闭窗口"),
      path: "m4 4 8 8m0-8-8 8",
      action: () => invoke("plugin:window|close"),
    },
  ];

  return (
    <div className="windows-window-controls" role="group" aria-label={tx("窗口控件")}>
      {controls.map(({ id, label, path, action }) => (
        <button
          key={id}
          data-action={id}
          type="button"
          aria-label={label}
          title={label}
          onClick={() => void action().catch(report)}
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d={path} />
          </svg>
        </button>
      ))}
    </div>
  );
}
