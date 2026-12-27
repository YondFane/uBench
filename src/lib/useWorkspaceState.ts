import { useState, useRef } from "react";
import { isDesktop } from "./desktop";
import { tx } from "./i18n";
import {
  emptyWorkspace,
  readWorkspace,
  selectedRoster,
  workspaceKey,
  type Workspace,
} from "./workspace";

export function useWorkspaceState(
  setError: (error: string) => void,
  selectSsh: () => void,
  clearConnectionSelection: () => void,
) {
  const persisted = useRef<string | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const currentWorkspace = useRef<Workspace | null>(null);
  const firstWorkspace = useRef<Workspace | null>(null);
  const localSelections = useRef(
    new Map<
      string | undefined,
      Pick<Workspace, "selectedProject" | "selectedWorktree" | "selectedSession">
    >(),
  );
  async function load(cancelled: () => boolean = () => false) {
    setError("");
    if (!isDesktop()) {
      currentWorkspace.current = emptyWorkspace();
      setWorkspace(currentWorkspace.current);
      return;
    }
    try {
      const serialized = localStorage.getItem(workspaceKey);
      const saved = readWorkspace(serialized);
      const savedVersion = serialized ? JSON.parse(serialized).version : saved.version;
      if (cancelled()) return;
      persisted.current = serialized;
      firstWorkspace.current = serialized === null ? saved : null;
      currentWorkspace.current = saved;
      setWorkspace(saved);
      if (selectedRoster(saved)?.connection) selectSsh();
      if (serialized && savedVersion !== saved.version) {
        try {
          const backup = `${workspaceKey}.v${savedVersion}-backup`;
          if (!localStorage.getItem(backup)) localStorage.setItem(backup, serialized);
          localStorage.setItem(workspaceKey, JSON.stringify(saved));
        } catch (reason) {
          setError(tx("无法保存工作区：{p0}", { p0: String(reason) }));
        }
      }
    } catch (reason) {
      if (!cancelled()) setError(tx("无法读取工作区：{p0}", { p0: String(reason) }));
    }
  }
  function update(change: (workspace: Workspace) => Workspace) {
    const previous = currentWorkspace.current;
    if (!previous) return false;
    try {
      const next = change(previous);
      if (next === previous) return true;
      // Synchronous persistence prevents an older asynchronous save from winning.
      // 同步保存可防止较早的异步写入覆盖当前工作区。
      const serialized = JSON.stringify(next);
      if (serialized !== persisted.current || localStorage.getItem(workspaceKey) !== serialized) {
        localStorage.setItem(workspaceKey, serialized);
        persisted.current = serialized;
      }
      if (
        next.selectedWorkspace !== previous.selectedWorkspace ||
        next.selectedProject !== previous.selectedProject ||
        next.selectedWorktree !== previous.selectedWorktree ||
        next.selectedSession !== previous.selectedSession
      ) {
        if (
          (previous.selectedProject || previous.selectedSession) &&
          !selectedRoster(previous)?.connection
        )
          localSelections.current.set(previous.selectedWorkspace, {
            selectedProject: previous.selectedProject,
            selectedWorktree: previous.selectedWorktree,
            selectedSession: previous.selectedSession,
          });
        clearConnectionSelection();
      }
      currentWorkspace.current = next;
      setWorkspace(next);
      setError("");
      return true;
    } catch (reason) {
      setError(tx("无法保存工作区：{p0}", { p0: String(reason) }));
      return false;
    }
  }

  return { workspace, currentWorkspace, firstWorkspace, localSelections, update, load };
}
