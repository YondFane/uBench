import { invoke } from "@tauri-apps/api/core";
import { tx } from "./i18n.ts";
import type { JavaTask } from "./java-build.ts";
import type { RunLanguage } from "./run-tabs.ts";

type Launch = { directory: string } & Record<string, unknown>;
export type TaskIdentity = { id: string; generation: string };

export function taskIdentity(task: JavaTask): TaskIdentity {
  return { id: task.spec.id, generation: task.generation };
}

export function matchesTask(task: JavaTask, target: TaskIdentity) {
  return task.spec.id === target.id && task.generation === target.generation;
}

export function stopTaskProcess(language: RunLanguage, target: TaskIdentity, force: boolean) {
  return invoke<void>(language === "java" ? "java_stop" : "python_stop", { ...target, force });
}

export async function prepareTaskLaunch(
  language: RunLanguage,
  launch: Launch,
  restarting: boolean,
) {
  // The service orchestrator checks the entire group before stopping any member.
  // 服务组编排会先预检全组，再停止其中的任何一个服务。
  if (restarting) await invoke<void>(language + "_check_launch", launch);
  return () => invoke<JavaTask>(language + "_start", launch);
}

export async function launchPanelTask(
  language: RunLanguage,
  launch: Launch,
  target: JavaTask | undefined,
  controls: {
    active: () => boolean;
    stopping?: () => void;
    stopped: (target: TaskIdentity) => void;
  },
) {
  const previous = target && taskIdentity(target);
  const start = await prepareTaskLaunch(language, launch, !!previous);
  if (!controls.active()) return;
  if (previous) {
    controls.stopping?.();
    await stopTaskProcess(language, previous, language === "frontend");
    const deadline = Date.now() + (language === "frontend" ? 10000 : 8000);
    while (controls.active()) {
      if (Date.now() >= deadline) throw Error(tx("任务尚未退出，请先强制停止后再运行。"));
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (!controls.active()) return;
      const tasks =
        language === "frontend"
          ? await invoke<JavaTask[]>("project_task_list")
          : await invoke<JavaTask[]>(language + "_tasks", { directory: launch.directory });
      if (!controls.active()) return;
      const task = tasks.find((item) => item.spec.id === previous.id);
      if (task && !matchesTask(task, previous)) throw Error(tx("运行任务已被替换，请刷新后重试。"));
      if (!task?.running) {
        // Expose the stopped state even if a later launch fails after a successful preflight.
        // 即使预检成功后启动失败，也要显示原任务已停止，允许再次启动。
        controls.stopped(previous);
        break;
      }
    }
  }
  if (controls.active()) return start();
}
