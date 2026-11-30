import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { clipboardPath } from "../lib/file-document";
import { tx } from "../lib/i18n";
import { projectColorLabel, projectColors, type ProjectColor } from "../lib/project-colors";
import { useUiLanguage } from "../lib/useUiLanguage";

export function ProjectMenuActions({
  directory,
  workspaces,
  creatingWorktree,
  createWorktree,
  move,
  copy,
  close,
  onError,
}: {
  directory: string;
  workspaces?: { id: string; name: string }[];
  creatingWorktree: boolean;
  createWorktree: () => void;
  move: (target: string) => void;
  copy?: () => void;
  close: () => void;
  onError: (error: string) => void;
}) {
  useUiLanguage();
  return (
    <>
      <button
        role="menuitem"
        onClick={() => {
          void navigator.clipboard
            .writeText(clipboardPath(directory))
            .catch((reason) => onError(String(reason)));
          close();
        }}
      >
        {tx("复制项目地址")}
      </button>
      <button
        role="menuitem"
        disabled={creatingWorktree}
        onClick={() => {
          close();
          createWorktree();
        }}
      >
        {creatingWorktree ? tx("正在创建 Worktree") : tx("新建 Worktree")}
      </button>
      {workspaces && (
        <ProjectSubmenu
          label={tx("移动到工作空间")}
          itemCount={workspaces.length}
          disabledTitle={tx("没有其他工作空间")}
        >
          {workspaces.map((workspace) => (
            <button
              key={workspace.id}
              role="menuitem"
              onClick={() => {
                move(workspace.id);
                close();
              }}
            >
              {workspace.name}
            </button>
          ))}
        </ProjectSubmenu>
      )}
      {copy && (
        <button
          role="menuitem"
          onClick={() => {
            close();
            copy();
          }}
        >
          {tx("复制到目录工作区…")}
        </button>
      )}
    </>
  );
}

export function ProjectColorMenu({
  color,
  select,
}: {
  color?: ProjectColor;
  select: (color?: ProjectColor) => void;
}) {
  return (
    <ProjectSubmenu label={tx("临时颜色组")} itemCount={projectColors.length + 1}>
      {projectColors.map((option) => (
        <button
          key={option}
          role="menuitemradio"
          className="project-color-choice"
          aria-checked={option === color}
          onClick={() => select(option)}
        >
          <span className="project-color-dot" data-color={option} aria-hidden="true" />
          <span>{projectColorLabel(option)}</span>
          {option === color && <span aria-hidden="true">✓</span>}
        </button>
      ))}
      <button role="menuitem" disabled={!color} onClick={() => select()}>
        {tx("清除颜色")}
      </button>
    </ProjectSubmenu>
  );
}

function ProjectSubmenu({
  label,
  itemCount,
  disabledTitle,
  children,
}: {
  label: string;
  itemCount: number;
  disabledTitle?: string;
  children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const keyboardOpen = useRef(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  function open(keyboard = false) {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect || !itemCount) return;
    const width = Math.min(220, window.innerWidth - 16);
    keyboardOpen.current = keyboard;
    setPosition({
      left: Math.max(
        8,
        rect.right + width <= window.innerWidth - 8 ? rect.right - 1 : rect.left - width + 1,
      ),
      top: Math.max(
        8,
        Math.min(rect.top, window.innerHeight - Math.min(300, itemCount * 40 + 12) - 8),
      ),
    });
  }
  useLayoutEffect(() => {
    if (position && keyboardOpen.current) {
      const current = submenu.current?.querySelector<HTMLButtonElement>(
        'button[aria-checked="true"]',
      );
      (
        current ?? submenu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      )?.focus();
    }
  }, [position]);
  return (
    <div
      onPointerEnter={() => open()}
      onPointerLeave={() => setPosition(null)}
      onBlur={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget as Node | null) &&
          !submenu.current?.contains(event.relatedTarget as Node | null)
        )
          setPosition(null);
      }}
    >
      <button
        ref={trigger}
        role="menuitem"
        className="workspace-submenu-trigger"
        aria-haspopup="menu"
        aria-expanded={!!position}
        disabled={!itemCount}
        title={!itemCount ? disabledTitle : undefined}
        onClick={() => open(true)}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            open(true);
          }
        }}
      >
        {label}
        <span aria-hidden="true">›</span>
      </button>
      {position &&
        createPortal(
          <div
            ref={submenu}
            role="menu"
            aria-label={label}
            className="context-menu workspace-submenu"
            style={position}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (["Escape", "ArrowLeft"].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
                setPosition(null);
                trigger.current?.focus();
              } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
                const buttons = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
                );
                const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
                buttons[
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? buttons.length - 1
                      : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                        buttons.length
                ]?.focus();
              }
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </div>
  );
}
