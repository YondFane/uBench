import { useState } from "react";
import { tx } from "../lib/i18n";
import type { GitMutationGuard } from "../lib/git-references";
import { deferPanel } from "./DeferredPanels";
import { ToolbarIcon } from "./SidebarIcon";

const ConflictDialog = deferPanel(
  () => import("./GitConflictDialog").then((m) => m.GitConflictDialog),
  "GitConflictDialog",
);

export type GitConflictProps = {
  directory: string;
  disabled: boolean;
  beforeMutation: GitMutationGuard;
  onBusyChange?: (busy: boolean) => void;
  onChanged?: () => void;
};
export function GitConflictLauncher({
  visible,
  count,
  ...props
}: GitConflictProps & { visible: boolean; count?: number }) {
  const [open, setOpen] = useState(false);
  if (!visible && !open) return null;
  return (
    <div className="git-conflict-launcher">
      <button
        disabled={props.disabled}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <ToolbarIcon name="git" />
        {count ? tx("解决冲突（{p0}）", { p0: count }) : tx("处理合并")}
      </button>
      {open && <ConflictDialog key={props.directory} {...props} close={() => setOpen(false)} />}
    </div>
  );
}
