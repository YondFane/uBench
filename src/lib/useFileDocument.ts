import { useDraftBuffer, recoverText, removeRecovery, type DocumentEdit } from "./editor-drafts";
import { localizeMessage, tx } from "./i18n.ts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { fileInvoke, isRemoteDirectory } from "./file-target";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  fileBytes,
  isDirty,
  savedVersion,
  draftKey,
  readDraft,
  DocumentSaveQueue,
} from "./file-document";
import type { CodeRange, FileData, OpenFile } from "./file-document";

function readDropped(directory: string, source: string) {
  return invoke<{ path: string; external: boolean; data: FileData }>("file_open_dropped", {
    directory,
    source,
  });
}

function isLocalProjectFile(file: OpenFile) {
  return !file.external && !file.dependency && !isRemoteDirectory(file.directory);
}

function readFile({ directory, path }: Pick<OpenFile, "directory" | "path">) {
  return fileInvoke<FileData>("file_read", { directory, path });
}

function withDiskContents(file: OpenFile, data: FileData): OpenFile {
  if (
    file.version === data.version &&
    file.kind === data.kind &&
    file.readonly === data.readonly &&
    file.notice === data.notice
  )
    return file;
  return { ...file, ...data, saved: data.text, diskRevision: (file.diskRevision ?? 0) + 1 };
}

function needsEditorGuard(file: FileData | null) {
  return file?.kind === "text" && !file.readonly;
}

export function useFileDocument(fileTabLimit = 10, beforeExit?: () => Promise<boolean>) {
  const [document, render] = useState<OpenFile | null>(null);
  const current = useRef<OpenFile | null>(null);
  const [documents, renderDocuments] = useState<OpenFile[]>([]);
  const retained = useRef<OpenFile[]>([]);
  function setDocuments(values: OpenFile[]) {
    retained.current = values;
    renderDocuments(values);
  }
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [draftError, setDraftError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingAction = useRef<(() => Promise<void>) | null>(null);
  const transition = useRef(false);
  const writing = useRef(new DocumentSaveQueue());
  const sequence = useRef(0);
  const operation = useRef(0);
  const checkingDisk = useRef(false);
  const buffer = useDraftBuffer();
  function setDocument(value: OpenFile | null, edit?: DocumentEdit, checkpoint = true) {
    current.current = value;
    render(value);
    if (value) {
      const index = retained.current.findIndex(
        (item) =>
          item.directory === value.directory &&
          item.path === value.path &&
          !!item.dependency === !!value.dependency,
      );
      setDocuments(
        index < 0
          ? [...retained.current, value]
          : retained.current.map((item, position) => (position === index ? value : item)),
      );
    }
    try {
      if (!isDirty(value)) buffer.checkpoint(draftKey, null);
      else if (checkpoint) buffer.checkpoint(draftKey, value, edit?.doc);
      setDraftError("");
    } catch (reason) {
      setDraftError(tx("无法保存恢复草稿，请手动保存文件：{p0}", { p0: String(reason) }));
    }
  }
  async function save(force = false): Promise<boolean> {
    return writing.current.run(async () => {
      buffer.flush();
      const snapshot = current.current;
      if (!snapshot || !isDirty(snapshot) || snapshot.readonly) return true;
      setSaving(true);
      try {
        const version = await fileInvoke<string>("file_save", {
          directory: snapshot.directory,
          path: snapshot.path,
          text: fileBytes(snapshot),
          expected: snapshot.version,
          force,
        });
        if (current.current?.id === snapshot.id) {
          buffer.flush();
          setDocument({ ...savedVersion(current.current, snapshot, version), notice: null });
          setRecovered(false);
          setError("");
          setRefreshError("");
          setConflict(false);
        }
        return true;
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : String(reason);
        setError(message.replace(/^CONFLICT:/, ""));
        setConflict(message.startsWith("CONFLICT:"));
        return false;
      } finally {
        setSaving(false);
      }
    });
  }

  async function flush(): Promise<boolean> {
    if (!(await save())) return false;
    if (isDirty(current.current) && !(await save())) return false;
    return !isDirty(current.current);
  }
  async function request(action: () => Promise<void>) {
    if (transition.current || pendingAction.current) return;
    operation.current++;
    transition.current = true;
    setTransitioning(true);
    try {
      if (!(await flush())) {
        pendingAction.current = action;
        setPending(true);
        return;
      }
      await action();
    } catch (reason) {
      setError(String(reason));
    } finally {
      transition.current = false;
      setTransitioning(false);
    }
  }
  async function trimTabs() {
    const excess = new Set<number>();
    const counts = new Map<string, number>();
    for (const file of [...retained.current].reverse()) {
      const count = (counts.get(file.directory) ?? 0) + 1;
      counts.set(file.directory, count);
      if (count > fileTabLimit) excess.add(file.id);
    }
    if (!excess.size) return;
    if (current.current && excess.has(current.current.id)) {
      await invoke("editor_guard", { active: false });
      setDocument(null);
    }
    setDocuments(retained.current.filter((file) => !excess.has(file.id)));
  }
  useEffect(() => {
    if (transitioning || pending) return;
    const counts = new Map<string, number>();
    if (
      documents.some((file) => {
        const count = (counts.get(file.directory) ?? 0) + 1;
        counts.set(file.directory, count);
        return count > fileTabLimit;
      })
    )
      void request(trimTabs);
  }, [fileTabLimit, documents, transitioning, pending]);
  function open(directory: string, path: string, line?: number, external = false) {
    return openDocument(directory, path, { line, external });
  }
  function revealRange(snapshot: Pick<OpenFile, "id" | "text">, range: CodeRange) {
    buffer.flush();
    const file = current.current;
    if (
      file?.id !== snapshot.id ||
      file.text !== snapshot.text ||
      transition.current ||
      pendingAction.current
    )
      return;
    setDocument({ ...file, line: range.start.line + 1, range, jump: file.jump + 1 });
  }
  function openSymbol(
    directory: string,
    path: string,
    range: CodeRange,
    options: {
      source?: () => Promise<FileData>;
      valid: () => boolean;
      onOpened: () => void;
    },
  ) {
    return openDocument(directory, path, {
      ...options,
      line: range.start.line + 1,
      range,
      external: !!options.source,
    });
  }
  async function openDocument(
    directory: string,
    path: string,
    {
      line,
      range,
      external,
      source,
      valid,
      onOpened,
    }: {
      line?: number;
      range?: CodeRange;
      external?: boolean;
      source?: () => Promise<FileData>;
      valid?: () => boolean;
      onOpened?: () => void;
    },
  ) {
    if (transition.current || pendingAction.current || (valid && !valid())) return;
    buffer.flush();
    const existing = current.current;
    const matches = (file: OpenFile | null) =>
      file?.directory === directory &&
      file.path === path &&
      (source ? file.dependency : !!file.external === !!external);
    if (existing && matches(existing) && (!isLocalProjectFile(existing) || isDirty(existing))) {
      setDocument({ ...existing, line, range, jump: existing.jump + 1 });
      onOpened?.();
      return;
    }
    await request(async () => {
      if (valid && !valid()) return;
      const cached = retained.current.find(matches);
      if (cached) {
        const next =
          isLocalProjectFile(cached) && !isDirty(cached)
            ? withDiskContents(cached, await readFile(cached))
            : cached;
        if (valid && !valid()) return;
        await activateDocument({ ...next, line, range, jump: cached.jump + 1 });
        onOpened?.();
        return;
      }
      const data = source
        ? await source()
        : external
          ? (await readDropped(directory, path)).data
          : await readFile({ directory, path });
      if (valid && !valid()) return;
      await activateDocument({
        ...data,
        ...(external ? { external, readonly: true } : {}),
        ...(source ? { dependency: true } : {}),
        id: ++sequence.current,
        directory,
        path,
        saved: data.text,
        line,
        range,
        jump: 0,
      });
      await trimTabs();
      onOpened?.();
    });
  }
  async function openDropped(
    directory: string,
    sources: string[],
    show: () => void,
    reportError: (message: string) => void,
  ) {
    await request(async () => {
      const failures: string[] = [];
      let opened = false;
      for (const source of sources) {
        try {
          const { path, external, data } = await readDropped(directory, source);
          const cached = retained.current.find(
            (item) => item.directory === directory && item.path === path,
          );
          await activateDocument(
            cached
              ? isLocalProjectFile(cached) && !isDirty(cached) && !external
                ? withDiskContents(cached, data)
                : cached
              : {
                  ...data,
                  id: ++sequence.current,
                  directory,
                  path,
                  external,
                  saved: data.text,
                  jump: 0,
                },
          );
          await trimTabs();
          opened = true;
        } catch (reason) {
          failures.push(`${source.split(/[\\/]/).at(-1)}: ${localizeMessage(String(reason))}`);
        }
      }
      if (opened) show();
      if (failures.length)
        reportError(tx("未能打开部分拖入的文件：{p0}", { p0: failures.join("\n") }));
    });
  }
  async function activateDocument(value: OpenFile | null) {
    await invoke("editor_guard", { active: needsEditorGuard(value) });
    setDocument(value);
    setRecovered(false);
    setError("");
    setRefreshError("");
    setConflict(false);
  }
  async function hide(after?: () => void | Promise<void>) {
    await request(async () => {
      await activateDocument(null);
      await after?.();
    });
  }
  async function closeFiles(ids: number[], keepId?: number) {
    if (!ids.length || transition.current || pendingAction.current) return;
    const closing = new Set(ids);
    const remove = () => setDocuments(retained.current.filter(({ id }) => !closing.has(id)));
    if (!current.current || !closing.has(current.current.id)) {
      remove();
      return;
    }
    await request(async () => {
      const next = retained.current.find(({ id }) => id === keepId && !closing.has(id));
      let replacement = next;
      let readError = "";
      if (next && isLocalProjectFile(next) && !isDirty(next)) {
        try {
          replacement = withDiskContents(next, await readFile(next));
        } catch (reason) {
          replacement = undefined;
          readError = String(reason);
        }
      }
      await activateDocument(replacement ?? null);
      remove();
      if (readError) setError(readError);
    });
  }
  async function close(after?: () => void | Promise<void>, id = current.current?.id) {
    if (transition.current || pendingAction.current) return;
    if (id === undefined) {
      await hide(after);
      return;
    }
    if (id !== current.current?.id) {
      setDocuments(retained.current.filter((item) => item.id !== id));
      return;
    }
    await hide(async () => {
      setDocuments(retained.current.filter((item) => item.id !== id));
      await after?.();
    });
  }
  async function closeDirectory(directory: string, after?: () => void | Promise<void>) {
    await hide(async () => {
      setDocuments(retained.current.filter((item) => item.directory !== directory));
      await after?.();
    });
  }
  async function guardMutation(action: () => void | Promise<void>) {
    await request(async () => {
      await action();
    });
  }
  async function invalidateCleanFiles(matches: (file: OpenFile) => boolean) {
    buffer.flush();
    const invalidate = (file: OpenFile) => !isDirty(file) && matches(file);
    const file = current.current;
    setDocuments(retained.current.filter((item) => !invalidate(item)));
    if (!file || !invalidate(file)) return;
    setDocument(null);
    setRecovered(false);
    setRefreshError("");
    setConflict(false);
    try {
      await invoke("editor_guard", { active: false });
    } catch (reason) {
      setError(String(reason));
    }
  }
  async function checkCurrentFile(valid: () => boolean) {
    if (checkingDisk.current || transition.current || pendingAction.current || saving || conflict)
      return;
    buffer.flush();
    const snapshot = current.current;
    if (!snapshot || !isLocalProjectFile(snapshot) || isDirty(snapshot)) return;
    const started = operation.current;
    const isCurrent = () =>
      valid() &&
      current.current === snapshot &&
      operation.current === started &&
      !pendingAction.current;
    checkingDisk.current = true;
    let applying = false;
    try {
      const data = await readFile(snapshot);
      // Materialize batched edits before deciding whether this snapshot can still be replaced.
      // 判断能否替换快照前，先同步批量缓冲区中的编辑。
      buffer.flush();
      if (!isCurrent() || transition.current) return;
      const next = withDiskContents(snapshot, data);
      if (next !== snapshot) {
        if (needsEditorGuard(next) !== needsEditorGuard(snapshot)) {
          transition.current = applying = true;
          setTransitioning(true);
          await invoke("editor_guard", { active: needsEditorGuard(next) });
          if (current.current !== snapshot || operation.current !== started) return;
        }
        setDocument(next);
      }
      setRefreshError("");
    } catch (reason) {
      if (isCurrent() && (!transition.current || applying)) {
        setRefreshError(tx("无法刷新文件：{p0}", { p0: localizeMessage(String(reason)) }));
      }
    } finally {
      if (applying) {
        transition.current = false;
        setTransitioning(false);
      }
      checkingDisk.current = false;
    }
  }

  async function reload() {
    buffer.flush();
    const snapshot = current.current;
    if (!snapshot) return;
    const action = async () => {
      if (snapshot.dependency) return;
      const data = snapshot.external
        ? { ...(await readDropped(snapshot.directory, snapshot.path)).data, readonly: true }
        : await readFile(snapshot);
      await invoke("editor_guard", { active: data.kind === "text" && !data.readonly });
      setDocument({ ...snapshot, ...data, id: ++sequence.current, saved: data.text });
      setRecovered(false);
      setError("");
      setRefreshError("");
      setConflict(false);
    };
    if (isDirty(snapshot)) {
      pendingAction.current = action;
      setPending(true);
    } else await request(action);
  }
  async function discard() {
    const action = pendingAction.current;
    pendingAction.current = null;
    setPending(false);
    if (!action || transition.current) return;
    operation.current++;
    transition.current = true;
    setTransitioning(true);
    try {
      const value = current.current;
      await action();
      if (value && isDirty(value)) {
        if (current.current?.id === value.id) {
          setDocument({ ...current.current, text: current.current.saved });
          setRecovered(false);
          setError("");
          setConflict(false);
        }
        setDocuments(
          retained.current.map((item) =>
            item.id === value.id ? { ...item, text: item.saved } : item,
          ),
        );
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      transition.current = false;
      setTransitioning(false);
    }
  }
  function cancel() {
    pendingAction.current = null;
    setPending(false);
  }
  function change(text: string) {
    buffer.cancel();
    if (current.current && !transition.current) setDocument({ ...current.current, text });
  }
  function editLarge(edit: DocumentEdit) {
    const file = current.current;
    if (!file || transition.current || file.readonly) return;
    buffer.push(edit, (text, checkpoint) => {
      if (current.current?.id === file.id)
        setDocument({ ...current.current, text }, edit, checkpoint);
    });
  }
  async function exit() {
    if (beforeExit && !(await beforeExit())) return;
    const draft = localStorage.getItem(draftKey);
    const changes = localStorage.getItem(draftKey + ".changes");
    removeRecovery(draftKey);
    try {
      await invoke("editor_exit");
    } catch (reason) {
      if (draft) localStorage.setItem(draftKey, draft);
      if (changes) localStorage.setItem(draftKey + ".changes", changes);
      throw reason;
    }
  }
  const latest = useRef({ request, exit });
  latest.current = { request, exit };
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("editor-close-request", () => void latest.current.request(latest.current.exit))
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((reason) => setError(String(reason)));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    transition.current = true;
    setTransitioning(true);
    void (async () => {
      try {
        const raw = localStorage.getItem(draftKey);
        if (!raw) return;
        let restored: OpenFile;
        try {
          restored = readDraft(raw, (text, anchor) => recoverText(draftKey, text, anchor));
        } catch {
          localStorage.setItem(`${draftKey}.invalid`, raw);
          const delta = localStorage.getItem(draftKey + ".changes");
          if (delta) localStorage.setItem(draftKey + ".invalid.changes", delta);
          throw new Error(tx("无法读取编辑器草稿，原数据已保留。"));
        }
        if (!isDirty(restored)) {
          removeRecovery(draftKey);
          return;
        }
        await invoke("editor_guard", { active: true });
        if (!disposed) {
          restored.id = ++sequence.current;
          setDocument(restored);
          setRecovered(true);
        }
      } catch (reason) {
        if (!disposed) setError(String(reason));
      } finally {
        if (!disposed) {
          transition.current = false;
          setTransitioning(false);
        }
      }
    })();
    return () => {
      disposed = true;
    };
  }, []);
  useEffect(() => {
    // Recovered drafts require an explicit save before autosave can overwrite the disk.
    // 恢复的草稿必须先显式保存，才允许自动保存覆盖磁盘文件。
    if (!isDirty(document) || error || draftError || recovered || pending || transitioning) return;
    const timer = setTimeout(() => void save(), 750);
    return () => clearTimeout(timer);
  }, [document?.text, document?.saved, error, draftError, recovered, pending, transitioning]);
  async function prepareUpdate() {
    buffer.flush();
    if (isDirty(current.current)) throw new Error(tx("请先保存或放弃文件修改，再安装更新。"));
    await invoke("editor_guard", { active: false });
  }
  async function restoreUpdateGuard() {
    const value = current.current;
    await invoke("editor_guard", { active: !!value && value.kind === "text" && !value.readonly });
  }
  return {
    prepareUpdate,
    restoreUpdateGuard,
    document,
    documents,
    error: error && draftError ? `${error}\n${draftError}` : error || draftError,
    refreshError,
    checkCurrentFile,
    conflict,
    saving,
    transitioning,
    pending,
    open,
    openSymbol,
    revealRange,
    openDropped,
    close,
    closeFiles,
    hide,
    closeDirectory,
    guardMutation,
    invalidateCleanFiles,
    save,
    reload,
    discard,
    cancel,
    change,
    editLarge,
    flushEdits: () => {
      buffer.flush();
      return { document: current.current, documents: retained.current };
    },
    dismissError: () => {
      setError("");
      setDraftError("");
    },
  };
}

export function useVisibleFileRefresh(
  editor: ReturnType<typeof useFileDocument>,
  visible: boolean,
) {
  const file = editor.document;
  const id = visible && file?.kind === "text" && isLocalProjectFile(file) ? file.id : undefined;
  const check = useEffectEvent((valid: () => boolean) => editor.checkCurrentFile(valid));
  useEffect(() => {
    if (!isTauri() || id === undefined) return;
    let disposed = false;
    const valid = () => !disposed && !document.hidden;
    const refresh = () => {
      if (valid()) void check(valid);
    };
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [id]);
}
