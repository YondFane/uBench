import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { openFilePath } from "../lib/file-document";
import { gitFilePath } from "../lib/git-snapshot";
import { tx } from "../lib/i18n";

export type GitFileMenuAnchor = { button: HTMLButtonElement; x: number; y: number };

export function gitCheckoutFilePath(root: string | undefined, path: string): string | null {
  if (!root) return null;
  const relative = gitFilePath(root, root, path);
  return relative !== null ? openFilePath({ directory: root, path: relative }) : null;
}

export function gitFileMenuTrigger(open: (anchor: GitFileMenuAnchor) => void) {
  return {
    "aria-haspopup": "menu" as const,
    onContextMenu(event: MouseEvent<HTMLButtonElement>) {
      event.preventDefault();
      open({ button: event.currentTarget, x: event.clientX, y: event.clientY });
    },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      open({ button: event.currentTarget, x: rect.left, y: rect.bottom });
    },
  };
}

export function GitFileMenu({
  anchor,
  close,
  open,
  name,
  path,
  disabled,
  onCopyError,
  children,
}: {
  anchor: GitFileMenuAnchor;
  close: () => void;
  open?: () => void;
  name?: string;
  path: string | null;
  disabled: boolean;
  onCopyError: (message: string) => void;
  children?: ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useLayoutEffect(() => {
    const element = popup.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(anchor.x, window.innerWidth - bounds.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(anchor.y, window.innerHeight - bounds.height - 8))}px`;
    element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [anchor]);
  useEffect(() => {
    const dismiss = () => closeRef.current();
    const outside = (event: PointerEvent) => {
      if (!popup.current?.contains(event.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, []);
  async function copy(text: string) {
    close();
    anchor.button.focus();
    onCopyError("");
    try {
      await navigator.clipboard.writeText(text);
    } catch (reason) {
      onCopyError(tx("复制失败：{p0}", { p0: String(reason) }));
    }
  }
  return createPortal(
    <div
      ref={popup}
      className="context-menu git-file-menu"
      role="menu"
      aria-label={tx("Git 文件操作")}
      style={{ left: anchor.x, top: anchor.y }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" || event.key === "Tab") {
          close();
          if (event.key === "Escape") {
            event.preventDefault();
            anchor.button.focus();
          }
        } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
          );
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          buttons[
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length
          ]?.focus();
        }
      }}
    >
      <button
        type="button"
        role="menuitem"
        disabled={disabled || !open}
        onClick={() => {
          close();
          open?.();
        }}
      >
        {tx("打开文件")}
      </button>
      {name !== undefined && (
        <button type="button" role="menuitem" disabled={disabled} onClick={() => void copy(name)}>
          {tx("复制文件名")}
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        disabled={disabled || path === null}
        onClick={() => {
          if (path !== null) void copy(path);
        }}
      >
        {tx("复制文件路径")}
      </button>
      {children}
    </div>,
    document.body,
  );
}
