import { tx } from "../lib/i18n";
import { changeFileName, type changeStatus } from "../lib/git-changes";
import type { GitChange } from "../lib/git-snapshot";
import { FileTypeIcon } from "./FileTypeIcon";

export function GitChangeLabel({
  change,
  status,
  showDirectory,
  stats = change.stats,
}: {
  change: GitChange;
  status: ReturnType<typeof changeStatus>;
  showDirectory: boolean;
  stats?: [number, number] | null;
}) {
  const name = changeFileName(change.path);
  const parent = change.path.slice(0, Math.max(0, change.path.lastIndexOf("/")));
  const description = {
    modified: tx("已修改"),
    added: tx("已新增"),
    untracked: tx("未跟踪"),
    deleted: tx("已删除"),
    conflict: tx("冲突"),
    renamed: tx("已重命名"),
  }[status.state];
  return (
    <>
      <span
        className={`git-status status-${status.letter}`}
        title={description}
        aria-label={description}
      >
        {status.letter}
      </span>
      <FileTypeIcon filename={name} directory={change.path.endsWith("/")} />
      <span className="git-file-label">
        <span className="git-file-name">{name}</span>
        {(change.original || (showDirectory && parent)) && (
          <span className="git-file-directory">
            {change.original ? `${change.original} → ${change.path}` : parent}
          </span>
        )}
      </span>
      {stats && (
        <span className="git-line-stats">
          <span>+{stats[0]}</span>
          <span>−{stats[1]}</span>
        </span>
      )}
    </>
  );
}
