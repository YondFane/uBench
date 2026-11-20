import { useId, useState } from "react";
import { localizeMessage, tx } from "../lib/i18n";
import { markdownCommands, markdownCommandTitle } from "../lib/markdown-commands";
import { binding, chord, commands, markdownBinding, shortcutLabel } from "../lib/settings";
import type { Settings } from "../lib/settings";

const tabs = ["general", "markdown"] as const;

export function ShortcutSettings({
  settings,
  mac,
  save,
}: {
  settings: Settings;
  mac: boolean;
  save: (settings: Settings, mac: boolean) => void;
}) {
  const id = useId();
  const [tab, setTab] = useState<(typeof tabs)[number]>("general");
  const [recording, setRecording] = useState<string | null>(null);
  const [error, setError] = useState("");
  const rows =
    tab === "general"
      ? commands.map(([command, title]) => ({
          command,
          label: tx(title),
          key: binding(settings, command, mac),
          change: (key: string): Partial<Settings> => {
            const conflict =
              key &&
              markdownCommands.find(([other]) => markdownBinding(settings, other, mac) === key);
            if (conflict)
              throw new Error(
                tx("{p0} 与 {p1} 的快捷键重复。", {
                  p0: tx(title),
                  p1: markdownCommandTitle(conflict[1]),
                }),
              );
            return { shortcuts: { ...settings.shortcuts, [command]: key } };
          },
        }))
      : markdownCommands.map(([command, title]) => ({
          command,
          label: markdownCommandTitle(title),
          key: markdownBinding(settings, command, mac),
          change: (key: string): Partial<Settings> => ({
            markdownShortcuts: { ...settings.markdownShortcuts, [command]: key },
          }),
        }));

  function select(next: (typeof tabs)[number]) {
    setTab(next);
    setRecording(null);
    setError("");
  }

  function apply(patch: () => Partial<Settings>) {
    try {
      save({ ...settings, ...patch() }, mac);
      setError("");
    } catch (reason) {
      setError(localizeMessage(reason));
    }
    setRecording(null);
  }

  return (
    <>
      <div
        className="inspector-tabs settings-shortcut-tabs"
        role="tablist"
        aria-label={tx("快捷键")}
      >
        {tabs.map((group, index) => (
          <button
            key={group}
            id={`${id}-${group}`}
            role="tab"
            type="button"
            aria-controls={`${id}-panel`}
            aria-selected={tab === group}
            tabIndex={tab === group ? 0 : -1}
            onClick={() => select(group)}
            onKeyDown={(event) => {
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : event.key === "ArrowLeft" || event.key === "ArrowRight"
                      ? 1 - index
                      : -1;
              if (next < 0) return;
              event.preventDefault();
              select(tabs[next]);
              event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
            }}
          >
            {group === "general" ? tx("通用") : tx("Markdown")}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`}>
        <p className="muted">{tx("点击快捷键后按下新组合。Escape 取消，Backspace 清除。")}</p>
        {tab === "markdown" && (
          <p className="muted">{tx("仅在记事本的可编辑 Markdown 正文中生效。")}</p>
        )}
        {error && (
          <p className="settings-error" role="alert">
            {error}
          </p>
        )}
        <div className="shortcut-list">
          {rows.map(({ command, label, key, change }) => (
            <label key={command}>
              <span>{label}</span>
              <button
                type="button"
                className={recording === command ? "recording" : ""}
                onClick={() => {
                  setRecording(command);
                  setError("");
                }}
                onBlur={() => setRecording((current) => (current === command ? null : current))}
                onKeyDown={(event) => {
                  if (recording !== command) return;
                  if (event.key === "Tab") return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.getModifierState("AltGraph") ||
                    event.repeat
                  )
                    return;
                  if (event.key === "Escape") {
                    setRecording(null);
                    return;
                  }
                  if (event.key === "Backspace") apply(() => change(""));
                  else {
                    const key = chord(event.nativeEvent, mac);
                    if (key) apply(() => change(key));
                  }
                }}
              >
                {recording === command
                  ? tx("按下快捷键…")
                  : shortcutLabel(key, mac) || tx("未设置")}
              </button>
            </label>
          ))}
        </div>
        <button
          type="button"
          onClick={() =>
            apply(() => (tab === "general" ? { shortcuts: {} } : { markdownShortcuts: {} }))
          }
        >
          {tx("恢复默认快捷键")}
        </button>
      </div>
    </>
  );
}
