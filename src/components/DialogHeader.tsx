import type { ReactNode } from "react";
import { tx } from "../lib/i18n";
import { ToolbarIcon } from "./SidebarIcon";

export function DialogHeader({
  id,
  children,
  close,
  disabled,
}: {
  id: string;
  children: ReactNode;
  close: () => void;
  disabled?: boolean;
}) {
  return (
    <header>
      <h2 id={id}>{children}</h2>
      <button
        type="button"
        className="dialog-close"
        aria-label={tx("关闭")}
        disabled={disabled}
        onClick={close}
      >
        <ToolbarIcon name="close" plain />
      </button>
    </header>
  );
}
