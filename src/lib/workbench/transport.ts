import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { tx } from "../i18n.ts";
import type { Frame, Transport, Outcome, Snapshot, GitReview, CheckoutProgress } from "./types.ts";

const storageKey = (dir: string) => "ubench-v2-dev:" + dir;
function browserRead(dir: string): Snapshot {
  const raw = localStorage.getItem(storageKey(dir));
  return raw ? JSON.parse(raw) : { revision: "", data: null };
}
export const transport: Transport = {
  async read(directory) {
    return isTauri() ? invoke<Snapshot>("workbench_read", { directory }) : browserRead(directory);
  },
  async save(directory, revision, data, cleanup) {
    if (cleanup !== undefined && isTauri()) {
      return invoke<string>("workbench_remove_with_cleanup", {
        directory,
        revision,
        data,
        cleanup,
      });
    }
    if (cleanup?.length) throw Error(tx("请在桌面应用中清理任务分支和工作目录。"));
    if (isTauri()) return invoke<string>("workbench_save", { directory, revision, data });
    const current = browserRead(directory);
    if (current.revision !== revision)
      throw Error(tx("工作台数据已在其他窗口更改，未覆盖。请导出草稿再重新载入。"));
    const next = crypto.randomUUID();
    localStorage.setItem(storageKey(directory), JSON.stringify({ revision: next, data }));
    return next;
  },
  async git(directory, operation, update) {
    const progress = update ? new Channel<CheckoutProgress>(update) : null;
    return invoke<GitReview>("workbench_git", { directory, operation, progress });
  },
  async run(job, report) {
    const output = new Channel<Frame>();
    output.onmessage = report;
    return invoke<Outcome>("workbench_run", { job, output });
  },
  codexModels: (id, task) => invoke("workbench_codex_models", { id, task }),
  probe: (task, run) =>
    isTauri()
      ? invoke("workbench_task_probe", { task, run: run ?? null })
      : Promise.resolve({ state: "idle" as const, run: null, resumable: false }),
  interrupt: (task, run) => invoke("workbench_interrupt", { task, run }),
  taskActive: (task, run) =>
    isTauri()
      ? invoke<boolean>("workbench_task_active", { task, run: run ?? null })
      : Promise.resolve(false),
  async cancel(id) {
    await invoke("workbench_cancel", { id });
  },
};
