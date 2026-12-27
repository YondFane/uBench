import type { GitChange } from "./git-snapshot";
import type { GitFileState } from "./git-file-status";

export type GitChangesView = "list" | "tree" | "extension";
export const gitChangesViewKey = "uterm.desktop.gitChangesView.v1";
export interface ChangeDirectory {
  path: string;
  name: string;
  count: number;
  directories: ChangeDirectory[];
  files: GitChange[];
}

export function isUntrackedChange(change: GitChange): boolean {
  return change.index === "?" || change.working === "?";
}

export function changeStatus(
  change: GitChange,
  mode: string,
): { letter: string; state: GitFileState } {
  if (isUntrackedChange(change)) return { letter: "U", state: "untracked" };
  if (
    [change.index, change.working].includes("U") ||
    ["AA", "DD"].includes(change.index + change.working)
  )
    return { letter: "!", state: "conflict" };
  const value = mode === "working" ? change.working.trim() || change.index : change.index;
  if (value === "A" || value === "C") return { letter: "A", state: "added" };
  if (value === "D") return { letter: "D", state: "deleted" };
  if (value === "R") return { letter: "R", state: "renamed" };
  return { letter: "M", state: "modified" };
}

export function groupChanges(changes: GitChange[], mode: "staged" | "working"): GitChange[] {
  return changes.filter((change) =>
    mode === "staged" ? change.index !== " " && change.index !== "?" : change.working !== " ",
  );
}

export function changeFileName(path: string): string {
  return path.replace(/\/$/, "").split("/").at(-1) ?? path;
}

export function changeExtension(path: string): string {
  if (path.endsWith("/")) return "/";
  const name = changeFileName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : "";
}

export function changeLayout(files: GitChange[], view: GitChangesView) {
  const tree = view === "tree" ? changesTree(files) : null;
  if (view !== "extension")
    return { tree, groups: null, ordered: tree ? treeChanges(tree) : files };

  const byExtension = new Map<string, GitChange[]>();
  for (const file of files) {
    const extension = changeExtension(file.path);
    const group = byExtension.get(extension);
    if (group) group.push(file);
    else byExtension.set(extension, [file]);
  }
  const groups = [...byExtension].sort(([a], [b]) => (a || "~").localeCompare(b || "~", "en"));
  return { tree, groups, ordered: groups.flatMap(([, changes]) => changes) };
}

export function changeParents(path: string): string[] {
  const parts = path.replace(/\/$/, "").split("/");
  parts.pop();
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

export function changesTree(changes: GitChange[]): ChangeDirectory {
  const root: ChangeDirectory = { path: "", name: "", count: 0, directories: [], files: [] };
  const paths = new Map([["", root]]);
  for (const change of changes) {
    let node = root;
    node.count++;
    for (const path of changeParents(change.path)) {
      let child = paths.get(path);
      if (!child) {
        child = { path, name: path.split("/").at(-1)!, count: 0, directories: [], files: [] };
        paths.set(path, child);
        node.directories.push(child);
      }
      child.count++;
      node = child;
    }
    node.files.push(change);
  }
  for (const node of paths.values()) {
    node.directories.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    node.files.sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
  }
  return root;
}

export function treeChanges(root: ChangeDirectory): GitChange[] {
  const result: GitChange[] = [];
  function visit(node: ChangeDirectory) {
    for (const child of node.directories) visit(child);
    result.push(...node.files);
  }
  visit(root);
  return result;
}

export function readChangesView(
  initial: GitChangesView = "list",
  key = gitChangesViewKey,
): GitChangesView {
  try {
    const view = localStorage.getItem(key);
    if (view === null) return initial;
    return view === "tree" || view === "extension" ? view : "list";
  } catch {
    return "list";
  }
}
