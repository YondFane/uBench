import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { GitChange } from "../lib/git-snapshot";
import type { GitChangesView } from "../lib/git-changes";
import { tx } from "../lib/i18n";
import { FileTypeIcon } from "./FileTypeIcon";
import { ToolbarIcon } from "./SidebarIcon";

export function GitFileViewPicker({
  view,
  onChange,
}: {
  view: GitChangesView;
  onChange: (view: GitChangesView) => void;
}) {
  const labels = { list: tx("列表"), tree: tx("目录树"), extension: tx("按扩展名") };
  return (
    <label className="tw-view-picker">
      <ToolbarIcon
        name={view === "tree" ? "tree" : view === "extension" ? "groupFiles" : "files"}
      />
      <span aria-hidden="true">{labels[view]}</span>
      <select
        aria-label={tx("文件视图")}
        value={view}
        onChange={(e) => onChange(e.target.value as GitChangesView)}
      >
        {Object.entries(labels).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function GitFileViewButtons({
  view,
  onChange,
  dock,
  compact,
}: {
  view: GitChangesView;
  onChange: (view: GitChangesView) => void;
  dock?: boolean;
  compact?: boolean;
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
        {compact ? <ToolbarIcon name="groupFiles" /> : tx("扩展名")}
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

type ChangeRowsProps = {
  files: GitChange[];
  selectedPath?: string;
  renderFile: (file: GitChange) => ReactNode;
};

function DeferredRows({ files, renderFile, selectedPath }: ChangeRowsProps) {
  const [loaded, setLoaded] = useState(false);
  const placeholder = useRef<HTMLDivElement>(null);
  const selected = !!selectedPath && files.some((file) => file.path === selectedPath);
  useLayoutEffect(() => {
    const node = placeholder.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setLoaded(true);
      },
      { root: node.closest(".git-list-area"), rootMargin: "640px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loaded, selected]);
  // Navigation must find the selected row synchronously, even in a collapsed group.
  // 即使分组折叠，导航也需要立即找到选中行。
  if (loaded || selected) return files.map(renderFile);
  return <div ref={placeholder} aria-hidden="true" style={{ height: files.length * 28 }} />;
}

export function GitChangeRows({
  files,
  renderFile,
  selectedPath,
  paged,
}: ChangeRowsProps & { paged?: boolean }) {
  const batchSize = 50;
  if (!paged || files.length <= batchSize * 3 || typeof IntersectionObserver === "undefined")
    return files.map(renderFile);
  // Keep both ends available for keyboard entry and retain mounted rows for focus and menus.
  // 两端始终保留键盘入口，加载过的行不再卸载，以保持焦点和菜单。
  const rows: ReactNode[] = [];
  for (let start = 0; start < files.length; start += batchSize) {
    const batch = files.slice(start, start + batchSize);
    rows.push(
      start === 0 || start + batchSize >= files.length ? (
        <Fragment key={start}>{batch.map(renderFile)}</Fragment>
      ) : (
        <DeferredRows
          key={start}
          files={batch}
          renderFile={renderFile}
          selectedPath={selectedPath}
        />
      ),
    );
  }
  return rows;
}

export function GitExtensionGroups({
  groups,
  selectedPath,
  renderFile,
  paged,
}: {
  groups: [string, GitChange[]][];
  selectedPath?: string;
  renderFile: (file: GitChange) => ReactNode;
  paged?: boolean;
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
          <GitChangeRows
            files={files}
            selectedPath={selectedPath}
            renderFile={renderFile}
            paged={paged}
          />
        </details>
      ))}
    </div>
  );
}
