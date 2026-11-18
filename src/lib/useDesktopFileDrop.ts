import { useEffect, useRef, useState } from "react";
import { listen, TauriEvent } from "@tauri-apps/api/event";

type FileDropTarget = "open" | "import";
type Position = { x: number; y: number };
type FileDrop = { paths: string[]; position: Position };

export function useDesktopFileDrop(
  platform: string | undefined,
  handleDrop: (target: FileDropTarget, paths: string[]) => void,
  reportError: (message: string) => void,
) {
  const [target, setTarget] = useState<FileDropTarget | null>(null);
  const callbacks = useRef({ handleDrop, reportError });
  callbacks.current = { handleDrop, reportError };
  useEffect(() => {
    if (!platform) return;
    let disposed = false;
    const stops: (() => void)[] = [];
    let draggingFiles = false;
    function preventNavigation(event: DragEvent) {
      if (event.dataTransfer?.types.some((type) => type === "Files" || type === "text/uri-list"))
        event.preventDefault();
    }
    window.addEventListener("dragover", preventNavigation, true);
    window.addEventListener("drop", preventNavigation, true);
    function zoneAt(position: Position): FileDropTarget | null {
      if (document.querySelector("dialog[open]")) return null;
      // WebView2 supplies physical pixels. WKWebView and GTK supply logical points.
      // WebView2 提供物理像素。WKWebView 和 GTK 提供逻辑坐标。
      const scale = platform === "windows" ? window.devicePixelRatio : 1;
      const zone = document
        .elementFromPoint(position.x / scale, position.y / scale)
        ?.closest("[data-file-drop-target]")
        ?.getAttribute("data-file-drop-target");
      return zone === "open" || zone === "import" ? zone : null;
    }
    function subscribe<T>(event: TauriEvent, receive: (payload: T) => void) {
      void listen<T>(event, ({ payload }) => {
        if (!disposed) receive(payload);
      })
        .then((stop) => {
          if (disposed) stop();
          else stops.push(stop);
        })
        .catch((reason) => {
          if (!disposed) callbacks.current.reportError(String(reason));
        });
    }
    function clear() {
      draggingFiles = false;
      setTarget(null);
    }
    subscribe<FileDrop>(TauriEvent.DRAG_ENTER, ({ paths, position }) => {
      draggingFiles = paths.length > 0;
      setTarget(draggingFiles ? zoneAt(position) : null);
    });
    subscribe<{ position: Position }>(TauriEvent.DRAG_OVER, ({ position }) => {
      if (draggingFiles) setTarget(zoneAt(position));
    });
    subscribe(TauriEvent.DRAG_LEAVE, clear);
    subscribe<FileDrop>(TauriEvent.DRAG_DROP, ({ paths, position }) => {
      clear();
      const zone = zoneAt(position);
      if (zone && paths.length) callbacks.current.handleDrop(zone, paths);
    });
    return () => {
      disposed = true;
      for (const stop of stops) stop();
      window.removeEventListener("dragover", preventNavigation, true);
      window.removeEventListener("drop", preventNavigation, true);
    };
  }, [platform]);
  return target;
}
