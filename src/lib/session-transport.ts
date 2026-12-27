import { tx } from "./i18n.ts";
import { Channel, invoke } from "@tauri-apps/api/core";
import { closeAttachedSession, type SessionAttachment } from "./session-lifecycle.ts";
import type { SessionConfig } from "./workspace.ts";

type OpenOptions = {
  session: SessionConfig;
  directory: string;
  rows: number;
  cols: number;
  allowSshCreate: boolean;
  existingOnly: boolean;
  takeCodexFork?: () => { thread: string; run: string } | undefined;
};

export function openAttachment(
  current: SessionAttachment,
  options: OpenOptions,
  onFrame: (frame: ArrayBuffer) => void,
) {
  const { session, directory, rows, cols, allowSshCreate, existingOnly, takeCodexFork } = options;
  const events = new Channel<ArrayBuffer>(onFrame);
  const resume = current.generation;
  current.ready = invoke<string>("start_session", {
    request: {
      id: session.id,
      attachment: current.id,
      resume_generation: resume,
      directory,
      shell: session.shell,
      agent: session.agent ?? null,
      ...(!resume && takeCodexFork && { codex_fork: { source: takeCodexFork() ?? null } }),
      ssh: session.ssh ?? null,
      create: !resume && allowSshCreate,
      existing_only: existingOnly,
      rows,
      cols,
    },
    events,
  }).then((generation) => {
    current.generation = generation;
  });
  return current.ready;
}

export function attachmentAction(
  id: string,
  action: "detach" | "ack" | "write" | "resize" | "suspend" | "resume",
  values: { sequence?: number; data?: number[]; rows?: number; cols?: number } = {},
) {
  return invoke<void>("session_action", { id, action, ...values });
}

export const detach = (id: string) => attachmentAction(id, "detach");

export function closeProcess(current: SessionAttachment, id: string) {
  return closeAttachedSession(current, () => {
    const generation = current.generation;
    if (!generation) throw Error(tx("原会话已不存在或已被替换，请关闭标签并检查后台会话。"));
    return invoke<void>("close_session_process", {
      attachment: current.id,
      target: { id, generation },
    });
  });
}
