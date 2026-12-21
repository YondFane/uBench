import { isRemoteDirectory } from "../lib/file-target";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { openFileLocation, openFilePath, isDirty, type OpenFile } from "../lib/file-document";
import { setFileClipboard } from "../lib/file-clipboard";
import type { SessionConfig } from "../lib/workspace";
import { SessionIcon, ToolbarIcon } from "./SidebarIcon";
import { Icon as WorkbenchIcon } from "./workbench/Icons";
import { FileTypeIcon } from "./FileTypeIcon";
import { TransientError } from "./TransientError";

export function WorkspaceTabs({
  sessions,
  showSessions = false,
  chatOpen = false,
  openChat,
  newTerminal,
  documents,
  activeFile,
  activeSession,
  detectedAgents,
  disabled,
  selectSession,
  selectFile,
  closeFile,
  closeFiles,
  diff,
  selectDiff,
  closeDiff,
}: {
  diff?: { path: string; active: boolean; label?: string };
  selectDiff?: () => void;
  closeDiff?: () => void;
  sessions: SessionConfig[];
  showSessions?: boolean;
  chatOpen?: boolean;
  openChat?: () => void;
  newTerminal?: () => void;
  documents: OpenFile[];
  activeFile: number | null;
  activeSession: string | null;
  detectedAgents: Record<string, string>;
  disabled: boolean;
  selectSession: (id: string) => void;
  selectFile: (file: OpenFile) => void;
  closeFile: (id: number) => void;
  closeFiles: (ids: number[], keepId?: number) => void;
}) {
  const language = useUiLanguage();
  const list = useRef<HTMLDivElement>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ file: OpenFile; x: number; y: number } | null>(null);
  const [error, setError] = useState("");
  const openMenu = (file: OpenFile, x: number, y: number) => {
    if (disabled) return;
    setError("");
    setMenu({ file, x, y });
  };
  useLayoutEffect(() => {
    const popup = menuElement.current;
    if (!menu || !popup) return;
    const bounds = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - bounds.width - 8))}px`;
    popup.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - bounds.height - 8))}px`;
  });
  useEffect(() => {
    setMenu(null);
  }, [activeFile, activeSession, diff?.active, disabled]);
  useEffect(() => {
    if (
      menu &&
      !documents.some(
        (file) =>
          file.id === menu.file.id &&
          file.directory === menu.file.directory &&
          file.path === menu.file.path,
      )
    )
      setMenu(null);
  }, [documents, menu]);
  useEffect(() => {
    if (!menu) return;
    menuElement.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const dismiss = () => setMenu(null);
    const outside = (event: Event) => {
      if (!menuElement.current?.contains(event.target as Node)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      dismiss();
      document.getElementById(`workspace-file-${menu.file.id}`)?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("contextmenu", outside);
    document.addEventListener("scroll", outside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("contextmenu", outside);
      document.removeEventListener("scroll", outside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [menu]);
  async function copyText(file: OpenFile, path: boolean) {
    setMenu(null);
    try {
      await navigator.clipboard.writeText(
        path ? openFilePath(file) : file.path.split(/[\\/]/).at(-1)!,
      );
    } catch (reason) {
      setError(tx("复制失败：{p0}", { p0: String(reason) }));
    }
  }
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const reveal = () =>
      element
        .querySelector<HTMLElement>('[aria-selected="true"]')
        ?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
    reveal();
    let width = element.clientWidth;
    let height = element.clientHeight;
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (width === element.clientWidth && height === element.clientHeight) return;
            width = element.clientWidth;
            height = element.clientHeight;
            reveal();
          });
    observer?.observe(element);
    if (!observer) window.addEventListener("resize", reveal);
    return () => {
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", reveal);
    };
  }, [
    activeFile,
    activeSession,
    diff?.active,
    diff?.path,
    documents.length,
    sessions.length,
    chatOpen,
    showSessions,
    language,
  ]);
  const visibleSessions = showSessions
    ? sessions
    : sessions.filter((session) => session.id === activeSession);
  const menuFiles = menu ? documents.filter((file) => file.directory === menu.file.directory) : [];
  const menuIndex = menuFiles.findIndex((file) => file.id === menu?.file.id);
  if (!chatOpen && !documents.length && !diff && (!showSessions || !visibleSessions.length))
    return null;
  const diffActive = !chatOpen && !!diff?.active;
  const diffFilename = diff?.path.replace(/\/$/, "").split("/").at(-1) ?? "";
  const hasActiveTab =
    chatOpen ||
    diffActive ||
    documents.some((file) => file.id === activeFile) ||
    (activeFile === null && visibleSessions.some((session) => session.id === activeSession));
  return (
    <>
      <div
        ref={list}
        className="workspace-tabs"
        role="tablist"
        aria-label={tx("工作区标签")}
        onKeyDown={(event) => {
          if (disabled || !(event.target instanceof HTMLElement) || event.target.role !== "tab")
            return;
          const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
          const index = tabs.indexOf(event.target as HTMLButtonElement);
          const next =
            event.key === "ArrowRight"
              ? (index + 1) % tabs.length
              : event.key === "ArrowLeft"
                ? (index + tabs.length - 1) % tabs.length
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : -1;
          if (next < 0) return;
          event.preventDefault();
          event.stopPropagation();
          tabs[next]?.focus();
          tabs[next]?.click();
        }}
      >
        {visibleSessions.map((session, index) => {
          const active =
            !chatOpen && !diff?.active && activeFile === null && activeSession === session.id;
          return (
            <div className="workspace-tab" data-active={active || undefined} key={session.id}>
              <button
                role="tab"
                id={`workspace-session-${session.id}`}
                aria-controls="workspace-content"
                aria-selected={active}
                tabIndex={active || (!hasActiveTab && index === 0) ? 0 : -1}
                title={session.name}
                disabled={disabled}
                onClick={() => selectSession(session.id)}
              >
                <SessionIcon agent={session.agent ?? detectedAgents[session.id]} />
                <span>{session.name}</span>
              </button>
            </div>
          );
        })}
        {diff && (
          <div
            className="workspace-tab"
            data-active={diffActive || undefined}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              if (!disabled) closeDiff?.();
            }}
          >
            <button
              role="tab"
              id="workspace-git-diff"
              aria-controls="workspace-content"
              aria-selected={diffActive}
              tabIndex={diffActive || (!hasActiveTab && !visibleSessions.length) ? 0 : -1}
              title={diff.path}
              disabled={disabled}
              onClick={selectDiff}
            >
              {diff.label ? (
                <ToolbarIcon name="git" />
              ) : (
                <FileTypeIcon filename={diffFilename} directory={diff.path.endsWith("/")} />
              )}
              <span>{diff.label ?? tx("Git 差异 · {p0}", { p0: diffFilename })}</span>
            </button>
            <button
              className="workspace-tab-close"
              title={tx("关闭差异")}
              aria-label={tx("关闭差异")}
              disabled={disabled}
              onClick={closeDiff}
            >
              <ToolbarIcon name="close" />
            </button>
          </div>
        )}
        {documents.map((file, index) => {
          const active = !chatOpen && !diff?.active && activeFile === file.id;
          const filename = file.external
            ? openFileLocation(file).path
            : (file.path.split("/").at(-1) ?? file.path);
          return (
            <div
              className="workspace-tab"
              data-active={active || undefined}
              key={file.id}
              onMouseDown={(event) => {
                if (event.button === 1) event.preventDefault();
              }}
              onAuxClick={(event) => {
                if (event.button !== 1) return;
                event.preventDefault();
                if (!disabled) closeFile(file.id);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openMenu(file, event.clientX, event.clientY);
              }}
            >
              <button
                role="tab"
                id={`workspace-file-${file.id}`}
                aria-controls="workspace-content"
                aria-selected={active}
                tabIndex={
                  active || (!hasActiveTab && !visibleSessions.length && !diff && index === 0)
                    ? 0
                    : -1
                }
                title={openFilePath(file)}
                aria-haspopup="menu"
                disabled={disabled}
                onClick={() => selectFile(file)}
                onKeyDown={(event) => {
                  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  const bounds = event.currentTarget.getBoundingClientRect();
                  openMenu(file, bounds.left, bounds.bottom);
                }}
              >
                <FileTypeIcon filename={filename} />
                <span>{filename}</span>
                {isDirty(file) && (
                  <span className="workspace-tab-dirty" aria-label={tx("未保存")}>
                    ●
                  </span>
                )}
              </button>
              <button
                className="workspace-tab-close"
                title={tx("关闭文件 {p0}", { p0: file.path })}
                aria-label={tx("关闭文件 {p0}", { p0: file.path })}
                disabled={disabled}
                onClick={() => closeFile(file.id)}
              >
                <ToolbarIcon name="close" />
              </button>
            </div>
          );
        })}
        {openChat && (showSessions || chatOpen) && (
          <div className="workspace-tab workspace-chat-tab" data-active={chatOpen || undefined}>
            <button
              role="tab"
              id="workspace-chat"
              aria-controls="workspace-content"
              aria-selected={chatOpen}
              tabIndex={chatOpen ? 0 : -1}
              title={tx("Agent 对话")}
              disabled={disabled}
              onClick={openChat}
            >
              <WorkbenchIcon name="sessions" size={15} />
              <span>{tx("Agent 对话")}</span>
            </button>
          </div>
        )}
        {showSessions && newTerminal && (
          <button
            type="button"
            className="workspace-plus"
            disabled={disabled}
            aria-label={tx("新建终端")}
            title={tx("新建终端")}
            onClick={newTerminal}
          >
            <ToolbarIcon name="plus" />
          </button>
        )}
      </div>
      {error && <TransientError key={error} message={error} />}
      {menu &&
        createPortal(
          <div
            ref={menuElement}
            className="context-menu workspace-file-menu"
            role="menu"
            aria-label={tx("文件操作")}
            style={{
              left: menu.x,
              top: menu.y,
              maxWidth: "calc(100vw - 16px)",
              maxHeight: "calc(100vh - 16px)",
            }}
            onKeyDown={(event) => {
              const buttons = [
                ...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
              ];
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              const next =
                event.key === "ArrowDown"
                  ? (index + 1) % buttons.length
                  : event.key === "ArrowUp"
                    ? (index + buttons.length - 1) % buttons.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? buttons.length - 1
                        : -1;
              if (next >= 0) {
                event.preventDefault();
                event.stopPropagation();
                buttons[next]?.focus();
              }
              if (event.key === "Tab") setMenu(null);
            }}
          >
            <button
              role="menuitem"
              disabled={isRemoteDirectory(menu.file.directory)}
              onClick={() => {
                setFileClipboard(openFileLocation(menu.file));
                setMenu(null);
              }}
            >
              {tx("复制")}
            </button>
            <button role="menuitem" onClick={() => void copyText(menu.file, false)}>
              {tx("复制文件名")}
            </button>
            <button role="menuitem" onClick={() => void copyText(menu.file, true)}>
              {tx("复制文件路径")}
            </button>
            <button
              role="menuitem"
              disabled={isRemoteDirectory(menu.file.directory)}
              onClick={() => {
                const { directory, path } = openFileLocation(menu.file);
                setMenu(null);
                void invoke("file_reveal", { directory, path }).catch((reason) =>
                  setError(String(reason)),
                );
              }}
            >
              {tx("在文件管理器中打开")}
            </button>
            <hr />
            {[
              { label: tx("全部关闭"), files: menuFiles, keepId: undefined },
              {
                label: tx("关闭其他标签"),
                files: menuFiles.filter((file) => file.id !== menu.file.id),
                keepId: menu.file.id,
              },
              {
                label: tx("关闭右侧标签"),
                files: menuFiles.slice(menuIndex + 1),
                keepId: menu.file.id,
              },
              {
                label: tx("关闭左侧标签"),
                files: menuFiles.slice(0, menuIndex),
                keepId: menu.file.id,
              },
            ].map(({ label, files, keepId }) => (
              <button
                key={label}
                role="menuitem"
                disabled={disabled || menuIndex < 0 || files.length === 0}
                onClick={() => {
                  setMenu(null);
                  closeFiles(
                    files.map((file) => file.id),
                    keepId,
                  );
                  if (keepId !== undefined)
                    document.getElementById(`workspace-file-${keepId}`)?.focus();
                }}
              >
                {label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
