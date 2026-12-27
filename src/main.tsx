import { isTauri, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Transfer } from "./components/workbench/ThreadFileTabs";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SettingsProvider } from "./lib/SettingsContext";

import { activeLanguage, setUiLanguage } from "./lib/i18n";
import { defaults, readSettings, settingsKey } from "./lib/settings";
import { suppressBrowserContextMenu } from "./lib/context-menu";

suppressBrowserContextMenu(window);

try {
  setUiLanguage(activeLanguage(readSettings(localStorage.getItem(settingsKey)).language));
} catch {
  setUiLanguage(activeLanguage(defaults.language));
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

const app = createRoot(root);
const reader = isTauri() && /^reader-(\d+)$/.exec(getCurrentWindow().label);
if (reader) {
  void import("./reader-window")
    .then(async ({ DetachedReader }) => {
      const data = await invoke<Transfer | null>("file_window_take", { id: Number(reader[1]) });
      if (!data) return getCurrentWindow().close();
      app.render(
        <SettingsProvider reader>
          <DetachedReader
            directory={data.directory}
            page={{ ...data.page, receipt: Number(reader[1]) }}
          />
        </SettingsProvider>,
      );
    })
    .catch((e) => {
      root.textContent = String(e);
    });
} else {
  void import("./main-window")
    .then(({ App }) =>
      app.render(
        <StrictMode>
          <SettingsProvider>
            <App />
          </SettingsProvider>
        </StrictMode>,
      ),
    )
    .catch((e) => {
      root.textContent = String(e);
    });
}
