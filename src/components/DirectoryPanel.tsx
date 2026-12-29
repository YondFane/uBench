import { localizeMessage, tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { clipboardPath } from "../lib/file-document";
import { SidebarIcon, ToolbarIcon } from "./SidebarIcon";
import { displayDirectory } from "../lib/file-target";

export function DirectoryPanel({
  directory,
  platform,
  resizeHandle,
  headerActions,
}: {
  directory: string;
  platform: string;
  resizeHandle: ReactNode;
  headerActions: ReactNode;
}) {
  useUiLanguage();

  const [tools, setTools] = useState<{ id: string; name: string }[]>([]);
  const [remote, setRemote] = useState<{ url: string } | { error: string } | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<"path" | "git" | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    // Resolve before the click so WebKit can write immediately and failed lookups leave the clipboard intact.
    // 提前读取地址，让 WebKit 在点击时直接写入，查询失败时保留剪贴板原有内容。
    let revision = 0;
    function refresh() {
      const request = ++revision;
      setRemote(null);
      void invoke<string>("git_remote_url", { directory }).then(
        (url) => {
          if (revision === request) setRemote({ url });
        },
        (reason) => {
          if (revision === request) setRemote({ error: String(reason) });
        },
      );
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      revision++;
      window.removeEventListener("focus", refresh);
    };
  }, [directory]);
  useEffect(() => {
    let disposed = false;
    void invoke<typeof tools>("directory_tools")
      .then((value) => {
        if (!disposed) setTools(value);
      })
      .catch((reason) => {
        if (!disposed) setError(String(reason));
      });
    return () => {
      disposed = true;
    };
  }, []);
  async function copy(target: "path" | "git") {
    const source = target === "path" ? { url: clipboardPath(directory) } : remote;
    if (!source) return;
    setCopied(null);
    if ("error" in source) {
      setError(source.error);
      return;
    }
    setError("");
    setBusy(true);
    try {
      await navigator.clipboard.writeText(source.url);
      setCopied(target);
    } catch {
      setError(tx("无法写入剪贴板，请检查剪贴板权限。"));
    } finally {
      setBusy(false);
    }
  }
  async function open(target: string) {
    setError("");
    setBusy(true);
    try {
      await invoke("directory_open", { directory, target });
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <aside className="file-panel" aria-label={tx("工作目录面板")}>
      {resizeHandle}
      <header className="inspector-header">{headerActions}</header>
      <div className="directory-actions">
        <h3>{tx("工作目录")}</h3>
        <button disabled={busy} onClick={() => void copy("path")}>
          <ToolbarIcon name="files" />
          {copied === "path" ? tx("已拷贝路径") : tx("拷贝路径")}
        </button>
        <button disabled={busy || !remote} onClick={() => void copy("git")}>
          <ToolbarIcon name="link" />
          {copied === "git" ? tx("已拷贝 Git 地址") : tx("拷贝 Git 地址")}
        </button>
        <button disabled={busy} onClick={() => void open("reveal")}>
          <SidebarIcon name="folder" />
          {platform === "macos"
            ? tx("在“访达”中显示")
            : platform === "windows"
              ? tx("在文件资源管理器中显示")
              : tx("在文件管理器中显示")}
        </button>
        <button disabled={busy} onClick={() => void open("github")}>
          <ToolbarIcon name="github" />
          {tx("在 GitHub 上查看")}
        </button>
        <button disabled={busy} onClick={() => void open("gitlab")}>
          <ToolbarIcon name="gitlab" />
          {tx("在 GitLab 上查看")}
        </button>
        {tools.map((tool) => (
          <button key={tool.id} disabled={busy} onClick={() => void open(tool.id)}>
            <ToolbarIcon name="command" />
            {tx("在 {p0} 中打开", { p0: tool.name })}
          </button>
        ))}
        {error && (
          <p role="alert" className="inspector-message">
            {localizeMessage(error)}
          </p>
        )}
      </div>
      <footer className="file-panel-footer" title={displayDirectory(directory)}>
        {displayDirectory(directory)}
      </footer>
    </aside>
  );
}
