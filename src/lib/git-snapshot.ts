export interface GitChange {
  stats?: [number, number] | null;
  path: string;
  original: string | null;
  index: string;
  working: string;
}

export interface GitSelectionChange extends GitChange {
  before: string | null;
  after: string | null;
}

export interface GitSnapshot {
  merge_in_progress?: boolean;
  hidden_ignored?: number;
  stats?: Record<"working" | "staged", Record<string, [number, number]>>;
  root: string;
  branch: string;
  head?: string | null;
  references: string[];
  changes: GitChange[];
  truncated: boolean;
  page?: { index: number; count: number; total: number; conflicts: number };
}

export function gitFilePath(directory: string, root: string, path: string): string | null {
  const normalize = (value: string) => {
    const windows = /^[a-z]:[\\/]|^\\\\|^\/\//i.test(value);
    const normalized = value.replace(/^\\\\\?\\UNC\\/i, "//").replace(/^\\\\\?\\/, "");
    return (windows ? normalized.replace(/\\/g, "/") : normalized).replace(/\/+$/, "");
  };
  const prefix = `${normalize(directory)}/`;
  const target = `${normalize(root)}/${path}`;
  const windows = /^[a-z]:\//i.test(target) || target.startsWith("//");
  if (
    !(windows ? target.toLowerCase().startsWith(prefix.toLowerCase()) : target.startsWith(prefix))
  )
    return null;
  const relative = target.slice(prefix.length);
  return relative && relative.split("/").every((part) => part && part !== "." && part !== "..")
    ? relative
    : null;
}

export function sameGitSnapshot(previous: GitSnapshot | null, next: GitSnapshot): boolean {
  if (
    !previous ||
    previous.root !== next.root ||
    previous.branch !== next.branch ||
    previous.head !== next.head ||
    previous.merge_in_progress !== next.merge_in_progress ||
    previous.truncated !== next.truncated ||
    previous.hidden_ignored !== next.hidden_ignored ||
    previous.page?.index !== next.page?.index ||
    previous.page?.total !== next.page?.total ||
    previous.page?.count !== next.page?.count ||
    previous.page?.conflicts !== next.page?.conflicts ||
    JSON.stringify(previous.stats) !== JSON.stringify(next.stats) ||
    previous.references.length !== next.references.length
  ) {
    return false;
  }
  for (let index = 0; index < next.references.length; index++) {
    if (previous.references[index] !== next.references[index]) return false;
  }
  return sameGitChanges(previous.changes, next.changes);
}

export function sameGitChanges(previous: GitChange[], next: GitChange[]): boolean {
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index++) {
    const before = previous[index];
    const after = next[index];
    if (
      before.path !== after.path ||
      before.original !== after.original ||
      before.index !== after.index ||
      before.working !== after.working
    ) {
      return false;
    }
  }
  return true;
}

export function gitReadError(reason: unknown): string {
  const message = String(reason);
  // A plain directory is an expected empty state, while other read failures remain visible.
  // 普通目录属于预期的空状态，其他读取失败仍需显示。
  return /(?:^|\n)(?:Error: )?fatal:\s*not a git repository(?:\s|\(|:|$)/i.test(message)
    ? ""
    : message;
}

type SnapshotRequest = {
  directory: string;
  selectedOnly?: boolean;
  filterIgnored?: boolean;
  page?: number;
};
const pendingSnapshots = new Map<string, Promise<GitSnapshot>>();

export function requestSnapshot(
  request: SnapshotRequest,
  read: (args: SnapshotRequest) => Promise<GitSnapshot>,
) {
  const key = JSON.stringify([
    request.directory,
    !!request.selectedOnly,
    !!request.filterIgnored,
    request.page ?? 0,
  ]);
  const pending = pendingSnapshots.get(key);
  if (pending) return pending;
  const current = read(request).finally(() => pendingSnapshots.delete(key));
  pendingSnapshots.set(key, current);
  return current;
}
