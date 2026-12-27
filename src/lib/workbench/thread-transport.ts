import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type { CheckedResult, Reply, ThreadIO, Turn } from "./threads.ts";
import { transport } from "./transport.ts";
import type { Frame, Snapshot } from "./types.ts";
import { tx } from "../i18n.ts";

const key = (directory: string) => "ubench-threads:" + directory;
export const threadIO: ThreadIO = {
  async read(directory, knownRevision) {
    if (isTauri()) return invoke<Snapshot>("workbench_threads_read", { directory, knownRevision });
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
    ? async (directoryPath, keys, query, signal) => {
        if (signal?.aborted) return [];
        const searchId = crypto.randomUUID();
        const stop = () => {
          // Cancellation may race with a completed lookup. Its result is discarded in either case.
          // 取消可能与检索完成同时发生，两种情况下都丢弃原检索的结果。
          void invoke("workbench_thread_page", { directoryPath, keys: [], cancel: searchId }).catch(
            () => {},
          );
        };
        signal?.addEventListener("abort", stop, { once: true });
        try {
          const hits = await invoke<string[]>("workbench_thread_page", {
            directoryPath,
            keys,
            query,
            searchId,
          });
          return signal?.aborted ? [] : hits;
        } finally {
          signal?.removeEventListener("abort", stop);
        }
      }
    : undefined,
  cancel: transport.cancel,
};
