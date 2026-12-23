import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type { CheckedResult, Reply, ThreadIO, Turn } from "./threads.ts";
import { transport } from "./transport.ts";
import type { Frame, Snapshot } from "./types.ts";
import { tx } from "../i18n.ts";

const key = (directory: string) => "ubench-threads:" + directory;
export const threadIO: ThreadIO = {
  async read(directory) {
    if (isTauri()) return invoke<Snapshot>("workbench_threads_read", { directory });
    const raw = localStorage.getItem(key(directory));
    return raw ? JSON.parse(raw) : { revision: "", data: null };
  },
  async save(directory, revision, data, pages) {
    if (isTauri())
      return invoke<string>("workbench_threads_save", { directory, revision, data, pages });
    const current = await this.read(directory);
    if (current.revision !== revision)
      throw Error(tx("工作台数据已在其他窗口更改，未覆盖。请导出草稿再重新载入。"));
    const next = crypto.randomUUID();
    localStorage.setItem(key(directory), JSON.stringify({ revision: next, data }));
    return next;
  },
  async run(job, report) {
    const output = new Channel<Frame>(report);
    return invoke<Reply>("workbench_thread_run", { job, output });
  },
  check: isTauri()
    ? (thread, run, directory) =>
        invoke<CheckedResult | null>("workbench_thread_check", { thread, run, directory })
    : undefined,
  control: (id, action) => invoke("workbench_thread_control", { id, action }),
  page: isTauri()
    ? (directoryPath, keys) => invoke<Turn[]>("workbench_thread_page", { directoryPath, keys })
    : undefined,
  search: isTauri()
    ? (directoryPath, keys, query) =>
        invoke<string[]>("workbench_thread_page", { directoryPath, keys, query })
    : undefined,
  cancel: transport.cancel,
};
