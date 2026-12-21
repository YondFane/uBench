import type { Project, WorkspaceGroup } from "../workspace.ts";

export function projectPickerGroups(
  groups: Pick<WorkspaceGroup, "id" | "name">[],
  projects: Project[],
  current: string,
  keyword: string,
) {
  const byId = new Map(groups.map(({ id, name }) => [id, { id, name, projects: [] as Project[] }]));
  const match = (value: string) => value.toLowerCase().includes(keyword);
  const whole = new Set(groups.filter((g) => !keyword || match(g.name)).map((g) => g.id));
  for (const project of projects) {
    const group = byId.get(project.workspaceId ?? "local");
    if (!group) continue;
    if (whole.has(group.id) || match(project.name) || match(project.directory)) {
      group.projects.push(project);
      continue;
    }
    const worktrees = project.worktrees?.filter(
      (tree) => match(tree.name) || match(tree.path) || match(tree.branch),
    );
    // Keep a matching worktree under its project even when it lives outside the project root.
    // 即使工作目录位于项目根目录之外，也将匹配项保留在所属项目下。
    if (worktrees?.length) group.projects.push({ ...project, worktrees });
  }
  const result = [...byId.values()].filter((group) => group.projects.length);
  const index = result.findIndex((group) => group.id === current);
  if (index > 0) result.unshift(...result.splice(index, 1));
  return result;
}
