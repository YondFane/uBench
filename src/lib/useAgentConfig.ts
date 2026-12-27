import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { tx } from "./i18n";

export type Area =
  | "claudeSkill"
  | "claudeDisabledSkill"
  | "claudeSyncedSkill"
  | "claudeMemory"
  | "claudeRule"
  | "codexSkill"
  | "codexDisabledSkill"
  | "codexLegacySkill"
  | "codexInstructions"
  | "codexOverride";
export type ResourceKey = { area: Area; name: string };
export type Resource = { key: ResourceKey; path: string; readOnly: string | null };
export type Location = { area: Area; path: string };
export type ConfigError = { code: string; detail?: string };
type Inventory = { resources: Resource[]; warnings: ConfigError[]; locations: Location[] };
type FileInfo = { path: string; size: number; editable: boolean; fingerprint: string };
export type Document = {
  fingerprint: string;
  files: FileInfo[];
  selectedFile: string;
  content: string | null;
};
export type HistoryRecord = {
  id: string;
  key: ResourceKey;
  path: string;
  action: "create" | "save" | "delete" | "restore";
  timestamp: string;
  before: string | null;
  after: string | null;
};
export type Review = { before: Document | null; after: Document | null };
type Mutation =
  | { action: "create"; content: string }
  | { action: "save"; expected: string; edits: Record<string, string> }
  | { action: "setEnabled"; expected: string; enabled: boolean }
  | { action: "delete"; expected: string }
  | { action: "restore"; expected: string | null; record: string };
export type ConfigNotice = "enabled" | "disabled" | "saved" | "created" | "deleted" | "restored";
type MutationResult = { resource: Resource; document: Document | null };
type Edit = { original: string; text: string };
type Draft = {
  resource: Resource;
  document: Document;
  edits: Map<string, Edit>;
  revision: number;
};
export const resourceId = ({ area, name }: ResourceKey) => `${area}/${name}`;
const toggledAreas: Partial<Record<Area, Area>> = {
  claudeSkill: "claudeDisabledSkill",
  claudeDisabledSkill: "claudeSkill",
  codexSkill: "codexDisabledSkill",
  codexDisabledSkill: "codexSkill",
};
export function skillDestination({ area, name }: ResourceKey) {
  const next = toggledAreas[area];
  return next ? { area: next, name } : undefined;
}
export const isSkill = (area: Area) =>
  !!toggledAreas[area] || area === "claudeSyncedSkill" || area === "codexLegacySkill";
export const toolFor = (area: Area) => (area.startsWith("claude") ? "claude" : "codex");

function configError(reason: unknown): ConfigError {
  if (reason && typeof reason === "object" && "code" in reason && typeof reason.code === "string") {
    return reason as ConfigError;
  }
  return { code: "io", detail: String(reason) };
}

export function configMessage({ code, detail }: ConfigError) {
  const messages: Record<string, string> = {
    environment: tx("无法识别有效的全局配置环境。"),
    linked: tx("此资源或其路径含有符号链接，仅显示位置。"),
    readonly: tx("此资源为只读。"),
    skillOccupied: tx("启用或停用目录中已有同名资源。请先检查并处理冲突。"),
    pendingEdits: tx("请先保存或放弃此技能的草稿。"),
    synced: tx("此技能由 Claude 同步，仅供查看。"),
    legacy: tx("此技能位于 Codex 旧目录，仅供查看。"),
    path: tx("资源路径或文件名无效。"),
    text: tx("此文件不是可编辑的 UTF-8 文本。"),
    limit: tx("资源超过全局配置的读取或编辑上限。"),
    manifest: tx("技能需要有效的 YAML，并包含与目录同名的 name 以及非空 description。"),
    conflict: tx("磁盘上的资源已更改，草稿已保留。请查看差异。"),
    missing: tx("此资源已不在磁盘上。"),
    exists: tx("此资源已存在，可以打开现有资源。"),
    history: tx("无法读取或验证本地备份。"),
    recovery: tx("有未完成的写入，副本已保留。请检查备份位置。"),
    io: tx("无法访问全局配置。"),
  };
  const message = messages[code] ?? messages.io;
  return detail ? `${message} ${detail}` : message;
}

export function useAgentConfig(beforeHide: () => Promise<boolean>) {
  const [active, setActive] = useState(false);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [selected, setSelected] = useState<Resource | null>(null);
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  const current = useRef(drafts);
  const working = useRef(false);
  const nextRevision = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ConfigError | null>(null);
  const [notice, setNotice] = useState<ConfigNotice | null>(null);
  const [exitPrompt, setExitPrompt] = useState(false);
  const pendingExit = useRef<((allowed: boolean) => void) | null>(null);
  const updateLocked = useRef(false);

  const draft = selected ? drafts.get(resourceId(selected.key)) : undefined;
  const dirtyCount = [...drafts.values()].filter((item) => item.edits.size).length;
  useEffect(() => {
    if (!isTauri() || updateLocked.current) return;
    void invoke("agent_config_guard", { active: busy || dirtyCount > 0 }).catch((reason) =>
      setError(configError(reason)),
    );
  }, [busy, dirtyCount]);

  function store(resource: Resource, next: Draft | null) {
    const id = resourceId(resource.key);
    const map = new Map(current.current);
    if (next) map.set(id, next);
    else map.delete(id);
    current.current = map;
    setDrafts(map);
  }

  async function run(operation: () => Promise<void>) {
    if (working.current || updateLocked.current) return false;
    working.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await operation();
      return true;
    } catch (reason) {
      setError(configError(reason));
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function loadList() {
    setInventory(await invoke<Inventory>("agent_config_list"));
  }

  async function refreshAfterWrite() {
    try {
      await loadList();
    } catch (reason) {
      setError(configError(reason));
    }
  }

  async function load(resource: Resource, file?: string, discard = false) {
    const saved = discard ? undefined : current.current.get(resourceId(resource.key));
    if (saved && saved.document.selectedFile === file && saved.edits.size) return;
    const result = await invoke<Document>("agent_config_read", { key: resource.key, file });
    if (saved?.edits.size && saved.document.fingerprint !== result.fingerprint) {
      const edit = file && saved.edits.get(file);
      if (file && edit) {
        store(resource, {
          ...saved,
          document: { ...saved.document, selectedFile: file, content: edit.original },
        });
      }
      throw { code: "conflict" };
    }
    store(resource, {
      resource,
      document: result,
      edits: saved?.edits ?? new Map(),
      revision: ++nextRevision.current,
    });
  }

  async function setVisible(visible: boolean) {
    setActive(visible);
    if (visible) await run(loadList);
  }

  function open(resource: Resource) {
    if (working.current) return Promise.resolve(false);
    setSelected(resource);
    if (resource.readOnly === "linked") {
      setError(null);
      return Promise.resolve(true);
    }
    return run(async () => {
      const saved = current.current.get(resourceId(resource.key));
      if (saved?.edits.size) return;
      await load(resource, saved?.document.selectedFile);
    });
  }

  function edit(text: string) {
    if (!selected || working.current || updateLocked.current || selected.readOnly) return;
    const saved = current.current.get(resourceId(selected.key));
    if (!saved || saved.document.content === null) return;
    const file = saved.document.selectedFile;
    const edits = new Map(saved.edits);
    if (text === saved.document.content) edits.delete(file);
    else edits.set(file, { original: saved.document.content, text });
    store(selected, { ...saved, edits });
  }

  async function apply(key: ResourceKey, mutation: Mutation, file?: string) {
    const id = resourceId(key);
    const snapshot = current.current.get(id);
    if (mutation.action === "create" && snapshot?.edits.size) throw { code: "exists" };
    const value = await invoke<MutationResult>("agent_config_mutate", { key, mutation, file });
    const target = resourceId(value.resource.key);
    if (
      current.current.get(id) !== snapshot ||
      (id !== target && current.current.get(target)?.edits.size)
    )
      throw { code: "conflict" };
    store(
      value.resource,
      value.document
        ? {
            resource: value.resource,
            document: value.document,
            edits: new Map(),
            revision: ++nextRevision.current,
          }
        : null,
    );
    return value;
  }

  async function saveDraft(item: Draft) {
    await apply(
      item.resource.key,
      {
        action: "save",
        expected: item.document.fingerprint,
        edits: Object.fromEntries([...item.edits].map(([file, edit]) => [file, edit.text])),
      },
      item.document.selectedFile,
    );
    setNotice("saved");
  }

  function beforeExit() {
    if (working.current || updateLocked.current || pendingExit.current)
      return Promise.resolve(false);
    if (![...current.current.values()].some((item) => item.edits.size))
      return Promise.resolve(true);
    setExitPrompt(true);
    return new Promise<boolean>((resolve) => {
      pendingExit.current = resolve;
    });
  }

  async function finishExit(choice: "save" | "discard" | "cancel") {
    if (!pendingExit.current || working.current) return;
    let allowed = choice !== "cancel";
    if (choice === "save") {
      allowed = await run(async () => {
        for (const item of current.current.values()) {
          if (item.edits.size) {
            setSelected(item.resource);
            try {
              await saveDraft(item);
            } catch (reason) {
              setActive(true);
              throw reason;
            }
          }
        }
      });
    }
    if (choice === "discard") {
      const clean = new Map([...current.current].filter(([, item]) => !item.edits.size));
      current.current = clean;
      setDrafts(clean);
    }
    if (allowed) {
      try {
        await invoke("agent_config_guard", { active: false });
      } catch (reason) {
        setError(configError(reason));
        allowed = false;
      }
    }
    setExitPrompt(false);
    pendingExit.current?.(allowed);
    pendingExit.current = null;
  }

  const windowClose = useEffectEvent(async () => {
    if ((await beforeHide()) && (await beforeExit())) {
      try {
        await invoke("notes_hide_window");
      } catch (reason) {
        setError(configError(reason));
      }
    }
  });
  useEffect(() => {
    if (!isTauri()) return;
    const subscription = listen("agent-config-window-close-request", () => void windowClose());
    void subscription.catch((reason) => setError(configError(reason)));
    return () =>
      void subscription.then(
        (unlisten) => unlisten(),
        () => {},
      );
  }, []);

  return {
    active,
    setVisible,
    inventory,
    selected,
    draft,
    dirtyCount,
    dirty: (key: ResourceKey) => !!drafts.get(resourceId(key))?.edits.size,
    busy,
    error,
    notice,
    edit,
    open,
    refresh: () => run(loadList),
    openFile: (file: string) => selected && run(() => load(selected, file)),
    reload: () => selected && run(() => load(selected, draft?.document.selectedFile, true)),
    save: () =>
      draft?.edits.size &&
      run(async () => {
        await saveDraft(draft);
        await refreshAfterWrite();
      }),
    create: (key: ResourceKey, content: string) =>
      run(async () => {
        const value = await apply(key, { action: "create", content });
        setSelected(value.resource);
        await refreshAfterWrite();
        setNotice("created");
      }),
    setSkillEnabled: (key: ResourceKey, expected: string, enabled: boolean) =>
      run(async () => {
        const next = skillDestination(key);
        const saved = current.current.get(resourceId(key));
        if (!next || !saved || saved.resource.readOnly || saved.document.fingerprint !== expected)
          throw { code: "conflict" };
        if (saved.edits.size || current.current.get(resourceId(next))?.edits.size)
          throw { code: "pendingEdits" };
        const value = await apply(
          key,
          { action: "setEnabled", expected, enabled },
          saved.document.selectedFile,
        );
        store(saved.resource, null);
        setSelected(value.resource);
        await refreshAfterWrite();
        setNotice(enabled ? "enabled" : "disabled");
      }),
    openExisting: (key: ResourceKey) =>
      run(async () => {
        const saved = current.current.get(resourceId(key));
        if (saved?.edits.size) {
          setSelected(saved.resource);
          return;
        }
        const listing = await invoke<Inventory>("agent_config_list");
        setInventory(listing);
        const resource = listing.resources.find((item) => resourceId(item.key) === resourceId(key));
        if (!resource) throw { code: "missing" };
        setSelected(resource);
        if (resource.readOnly !== "linked") await load(resource);
      }),
    history: (accept: (rows: HistoryRecord[]) => void) =>
      run(async () => accept(await invoke<HistoryRecord[]>("agent_config_history"))),
    review: (
      key: ResourceKey,
      file: string | undefined,
      record: string | undefined,
      accept: (review: Review) => void,
    ) =>
      run(async () => accept(await invoke<Review>("agent_config_review", { key, file, record }))),
    delete: (key: ResourceKey, expected: string) =>
      run(async () => {
        await apply(key, { action: "delete", expected });
        setSelected(null);
        await refreshAfterWrite();
        setNotice("deleted");
      }),
    restore: (record: HistoryRecord, expected: string | null) =>
      run(async () => {
        const value = await apply(record.key, { action: "restore", expected, record: record.id });
        setSelected(value.document ? value.resource : null);
        await refreshAfterWrite();
        setNotice("restored");
      }),
    exitPrompt,
    finishExit,
    beforeExit,
    prepareUpdate: async () => {
      if (!(await beforeExit())) throw new Error(tx("请先处理全局配置草稿。"));
      updateLocked.current = true;
      setBusy(true);
    },
    restoreUpdate: async () => {
      if (!updateLocked.current) return;
      updateLocked.current = false;
      setBusy(false);
    },
  };
}

export type AgentConfig = ReturnType<typeof useAgentConfig>;
