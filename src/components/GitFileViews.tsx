import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { GitChange } from "../lib/git-snapshot";
import type { GitChangesView } from "../lib/git-changes";
import { tx } from "../lib/i18n";
import { FileTypeIcon } from "./FileTypeIcon";
import { ToolbarIcon } from "./SidebarIcon";

export function GitFileViewButtons({
  view,
  onChange,
  dock,
}: {
  view: GitChangesView;
  onChange: (view: GitChangesView) => void;
  dock?: boolean;
}) {
  const tree = view === "tree";
  const grouped = view === "extension";
  const title = tree ? tx("切换到列表视图") : tx("切换到目录树视图");
  return (
    <>
      <button
        type="button"
        className="git-extension-view"
        title={tx("按扩展名分组")}
        aria-label={tx("按扩展名分组")}
        aria-pressed={grouped}
        onClick={() => onChange(grouped ? "list" : "extension")}
      >
        {tx("扩展名")}
      </button>
      <button
        type="button"
        className={dock ? "toolbar-icon-button git-dock-file-view" : "git-changes-view"}
        title={title}
        aria-label={title}
        aria-pressed={tree}
        onClick={() => onChange(tree ? "list" : "tree")}
      >
        <ToolbarIcon name={tree ? "files" : "tree"} />
      </button>
    </>
  );
}

export function GitExtensionGroups({
  groups,
  selectedPath,
  renderFile,
}: {
  groups: [string, GitChange[]][];
  selectedPath?: string;
  renderFile: (file: GitChange) => ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!selectedPath) return;
    const row = list.current?.querySelector<HTMLElement>(".git-file.selected");
    const group = row?.closest("details");
    if (group) group.open = true;
    row?.scrollIntoView?.({ block: "nearest" });
  }, [selectedPath]);

  return (
    <div className="git-extension-groups" ref={list}>
      {groups.map(([extension, files]) => (
        <details open key={extension}>
          <summary>
            <span className="git-change-chevron" aria-hidden="true">
              ▸
            </span>
            <FileTypeIcon filename={`file${extension}`} directory={extension === "/"} />
            <span className="git-directory-name">
              {extension === "/" ? tx("文件夹") : extension || tx("无扩展名")}
            </span>
            <span className="git-change-count">{files.length}</span>
          </summary>
          {files.map(renderFile)}
        </details>
      ))}
    </div>
  );
}
