import { tx } from "./i18n.ts";
import type { JavaTask } from "./java-build";
import { projectRunRootKey } from "./useProjectRunSummary.ts";
export const runLanguages = ["java", "python", "frontend"] as const;
export type RunLanguage = (typeof runLanguages)[number];
export interface RunTab {
  key: string;
  language: RunLanguage;
  directory: string;
  open: boolean;
  taskId?: string;
  restartRequest?: number;
}
export const runTabKey = (language: RunLanguage, directory: string) =>
  JSON.stringify([language, projectRunRootKey(directory)]);
export function taskLanguage(task: JavaTask): RunLanguage {
  return task.task.action.startsWith("frontend:")
    ? "frontend"
    : task.task.action.startsWith("python:")
      ? "python"
      : "java";
}
export function isProjectLaunch(task: JavaTask) {
  const { action } = task.task;
  return action === "run" || /^(?:python|frontend):run(?:\||$)/.test(action);
}
export const runLabel = (language: RunLanguage) =>
  language === "java" ? "Java" : language === "python" ? "Python" : tx("前端");
