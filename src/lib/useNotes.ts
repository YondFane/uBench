import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { DocumentSaveQueue } from "./file-document";
import { localizeMessage, tx } from "./i18n";

export type NoteFormat = "txt" | "md";

export type NoteSummary = {
  id: string;
  title: string;
  format: NoteFormat;
  pinned: boolean;
  notebookId?: string;
  updatedAt: number;
  excerpt: string;
};

export type Notebook = { id: string; title: string };
type Listing = { notes: NoteSummary[]; notebooks: Notebook[]; skipped: number };
type Note = NoteSummary & { content: string; revision: string };
type NoteDocument = Note & { saved: string; generation: number };
type NoteChange =
  | { kind: "rename"; title: string }
  | { kind: "pin"; pinned: boolean }
  | { kind: "move"; notebookId: string | null }
  | { kind: "trash" | "restore" | "purge" };

const lastNoteKey = "uterm.desktop.notes.last.v1";
const notebookScopeKey = "uterm.desktop.notes.notebookScope.v1";
const draftKey = (id: string) => `uterm.desktop.notes.draft.v1.${id}`;
const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));
const dirty = (note: NoteDocument | null) => !!note && note.content !== note.saved;

function inNotebook(note: NoteSummary, scope: string) {
  return scope === "all" || (note.notebookId ?? "unfiled") === scope;
}

export function useNotes() {
  const [active, setActive] = useState(false);
  const [trashed, setTrashed] = useState(false);
  const [query, setQuery] = useState("");
  const [listing, setListing] = useState<Listing | null>(null);
  const [notebookScope, setNotebookScope] = useState(() => {
    try {
      return localStorage.getItem(notebookScopeKey) ?? "all";
    } catch {
      return "all";
    }
  });
  const notebookId = notebookScope === "all" || notebookScope === "unfiled" ? null : notebookScope;
  const [listError, setListError] = useState("");
  const [listRevision, setListRevision] = useState(0);
  const [note, setNote] = useState<NoteDocument | null>(null);
  const [renameId, setRenameId] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [actionError, setActionError] = useState("");
  const [draftError, setDraftError] = useState("");
  const [recovered, setRecovered] = useState(false);
  const [conflict, setConflict] = useState(false);

  const current = useRef<NoteDocument | null>(null);
  const inTransition = useRef(false);
  const updating = useRef(false);
  const writer = useRef(new DocumentSaveQueue());
  const generation = useRef(0);
  const restoreSelection = useRef(true);
  const refresh = () => setListRevision((revision) => revision + 1);

  function setDocument(value: NoteDocument | null) {
    current.current = value;
    setNote(value);
  }

  function keepDraft(value: NoteDocument) {
    try {
      if (dirty(value))
        localStorage.setItem(
          draftKey(value.id),
          JSON.stringify({ content: value.content, revision: value.revision }),
        );
      else localStorage.removeItem(draftKey(value.id));
      setDraftError("");
    } catch (reason) {
      setDraftError(message(reason));
    }
  }

  function selectDocument(value: Note | null, useDraft = true, fromTrash = trashed) {
    setRenameId("");
    setSaveError("");
    setDraftError("");
    setConflict(false);
    setRecovered(false);
    if (!value) {
      setDocument(null);
      return;
    }
    const next = { ...value, saved: value.content, generation: ++generation.current };
    if (!fromTrash) {
      try {
        const raw = localStorage.getItem(draftKey(value.id));
        if (raw && useDraft) {
          const draft = JSON.parse(raw);
          if (typeof draft?.content !== "string" || !/^[a-f0-9]{64}$/.test(draft.revision))
            throw new Error(tx("无法读取笔记恢复草稿。"));
          if (draft.content !== value.content) {
            next.content = draft.content;
            setRecovered(true);
            if (draft.revision !== value.revision) {
              next.revision = draft.revision;
              setConflict(true);
              setSaveError(tx("笔记已在其他位置修改。"));
            }
          } else localStorage.removeItem(draftKey(value.id));
        } else if (!useDraft) localStorage.removeItem(draftKey(value.id));
        localStorage.setItem(lastNoteKey, value.id);
      } catch (reason) {
        setDraftError(message(reason));
      }
    }
    setDocument(next);
  }

  function change(content: string) {
    const value = current.current;
    if (!value || trashed || inTransition.current || updating.current || value.content === content)
      return;
    const next = { ...value, content };
    setDocument(next);
    keepDraft(next);
    if (!conflict) setSaveError("");
  }

  function save() {
    return writer.current.run(async () => {
      const snapshot = current.current;
      if (!snapshot || !dirty(snapshot) || trashed) return true;
      setSaving(true);
      try {
        const result = await invoke<Note>("note_save", {
          id: snapshot.id,
          content: snapshot.content,
          expected: snapshot.revision,
        });
        const value = current.current;
        if (value?.generation === snapshot.generation) {
          const next = { ...value, revision: result.revision, saved: snapshot.content };
          setDocument(next);
          keepDraft(next);
          setRecovered(false);
          setSaveError("");
          setConflict(false);
        }
        refresh();
        return true;
      } catch (reason) {
        const error = message(reason);
        setConflict(error.startsWith("CONFLICT:"));
        setSaveError(error.replace(/^CONFLICT:/, ""));
        return false;
      } finally {
        setSaving(false);
      }
    });
  }

  async function flush() {
    while (dirty(current.current)) {
      if (!(await save())) return false;
    }
    return true;
  }

  async function run(action: () => Promise<void>, saveFirst = true) {
    if (inTransition.current || updating.current) return false;
    inTransition.current = true;
    setBusy(true);
    setActionError("");
    try {
      if (saveFirst && !(await flush())) return false;
      await action();
      return true;
    } catch (reason) {
      setActionError(message(reason));
      return false;
    } finally {
      inTransition.current = false;
      setBusy(false);
    }
  }

  function setVisible(visible: boolean) {
    if (visible === active) return Promise.resolve(true);
    return run(async () => {
      await invoke("notes_guard", { active: visible });
      setActive(visible);
    });
  }

  function read(id: string) {
    return invoke<Note>("note_read", { id, trashed });
  }

  function open(id: string, rename = false) {
    return run(async () => {
      if (current.current?.id !== id) selectDocument(await read(id));
      if (rename) setRenameId(id);
    });
  }

  function create(format: NoteFormat) {
    return run(async () => {
      const value = await invoke<Note>("note_create", {
        title: tx("无标题笔记"),
        format,
        content: "",
        notebookId,
      });
      selectDocument(value);
      setRenameId(value.id);
      setQuery("");
      refresh();
    });
  }

  async function createLinkedPage(sourceGeneration: number, title: string): Promise<Note | null> {
    let page: Note | null = null;
    await run(async () => {
      const source = current.current;
      if (trashed || source?.generation !== sourceGeneration || source.format !== "md")
        throw new Error(tx("笔记已切换，请重新打开菜单。"));
      page = await invoke<Note>("note_create", {
        title,
        format: "md",
        content: "",
        notebookId: source.notebookId ?? null,
      });
      refresh();
    });
    return page;
  }

  function openLinkedNote(id: string) {
    return run(async () => {
      if (!trashed && current.current?.id === id) return;
      const target = await invoke<Note>("note_read", { id, trashed: false }).catch((reason) => {
        throw new Error(tx("无法打开关联笔记：{p0}", { p0: localizeMessage(reason) }));
      });
      if (trashed) {
        restoreSelection.current = false;
        setListing(null);
        setTrashed(false);
      }
      if (!inNotebook(target, notebookScope)) selectNotebook(target.notebookId ?? "unfiled");
      setQuery("");
      selectDocument(target, true, false);
    });
  }

  function importNote() {
    return run(async () => {
      const value = await invoke<Note | null>("note_import", {
        title: tx("导入笔记"),
        notebookId,
      });
      if (!value) return;
      selectDocument(value);
      setQuery("");
      refresh();
    });
  }

  function exportNote(id: string) {
    return run(async () => {
      await invoke("note_export", { id, title: tx("导出笔记") });
    });
  }

  function revealNote(id: string) {
    return run(async () => {
      await invoke("note_reveal", { id });
    });
  }

  async function applyChange(id: string, change: NoteChange) {
    await invoke("note_update", { id, change });
    const value = current.current;
    if (value?.id === id) {
      if (change.kind === "rename") setDocument({ ...value, title: change.title.trim() });
      else if (change.kind === "pin") setDocument({ ...value, pinned: change.pinned });
      else if (change.kind === "move") {
        const moved = { ...value, notebookId: change.notebookId ?? undefined };
        if (inNotebook(moved, notebookScope)) setDocument(moved);
        else selectDocument(null);
      } else selectDocument(null);
    }
    refresh();
  }

  function update(id: string, change: NoteChange) {
    return run(() => applyChange(id, change));
  }

  function selectNotebook(scope: string) {
    setNotebookScope(scope);
    try {
      localStorage.setItem(notebookScopeKey, scope);
    } catch {
      // The current notebook remains usable when view preferences cannot be saved.
      // 无法保存视图偏好时，仍可使用当前笔记本。
    }
    if (current.current && !inNotebook(current.current, scope)) selectDocument(null);
  }

  function openNotebook(scope: string) {
    return run(async () => {
      selectNotebook(scope);
      setQuery("");
    });
  }

  async function persistNotebook(title: string, id: string | null) {
    const book = await invoke<Notebook>("notebook_save", { title, id });
    setListing((value) =>
      value
        ? {
            ...value,
            notebooks: [...value.notebooks.filter((item) => item.id !== book.id), book],
          }
        : value,
    );
    return book;
  }

  function saveNotebook(title: string, id: string | null) {
    return run(async () => {
      const book = await persistNotebook(title, id);
      if (!id) {
        selectNotebook(book.id);
        setQuery("");
      }
      refresh();
    });
  }

  function moveToNewNotebook(id: string, title: string, selectDestination: (id: string) => void) {
    return run(async () => {
      const book = await persistNotebook(title, null);
      // Keep the created destination selected if the move fails so it can be retried.
      // 移动失败时保留已创建的目标选中状态，以便重试。
      selectDestination(book.id);
      try {
        await applyChange(id, { kind: "move", notebookId: book.id });
      } catch (reason) {
        refresh();
        throw reason;
      }
    });
  }

  function removeNotebook(id: string) {
    return run(async () => {
      await invoke("notebook_remove", { id });
      setListing(
        (value) =>
          value && {
            ...value,
            notebooks: value.notebooks.filter((item) => item.id !== id),
            notes: value.notes.map((item) =>
              item.notebookId === id ? { ...item, notebookId: undefined } : item,
            ),
          },
      );
      if (current.current?.notebookId === id)
        setDocument({ ...current.current, notebookId: undefined });
      if (notebookScope === id) {
        selectNotebook("unfiled");
        setQuery("");
      }
      refresh();
    });
  }

  function showTrash(value: boolean) {
    return run(async () => {
      setDocument(null);
      setRenameId("");
      restoreSelection.current = !value;
      setListing(null);
      setQuery("");
      setTrashed(value);
    });
  }

  function reloadNote() {
    return run(async () => {
      const value = current.current;
      if (value) selectDocument(await read(value.id), false);
    }, false);
  }

  function keepCopy() {
    return run(async () => {
      const value = current.current;
      if (!value) return;
      const copy = await invoke<Note>("note_create", {
        title: tx("{p0}（副本）", { p0: Array.from(value.title).slice(0, 145).join("") }),
        format: value.format,
        content: value.content,
        notebookId: value.notebookId ?? null,
      });
      selectDocument(copy);
      setQuery("");
      refresh();
      try {
        localStorage.removeItem(draftKey(value.id));
      } catch (reason) {
        setDraftError(message(reason));
      }
    }, false);
  }

  const acceptList = useEffectEvent((value: Listing) => {
    setListing(value);
    const scope =
      notebookId && !value.notebooks.some((book) => book.id === notebookId) ? "all" : notebookScope;
    if (scope !== notebookScope) selectNotebook(scope);
    if (!restoreSelection.current || trashed || query) return;
    restoreSelection.current = false;
    if (!current.current) {
      try {
        const id = localStorage.getItem(lastNoteKey);
        if (id && value.notes.some((item) => item.id === id && inNotebook(item, scope)))
          void open(id);
      } catch (reason) {
        setActionError(message(reason));
      }
    }
  });

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setListError("");
    const timer = setTimeout(
      () => {
        void invoke<Listing>("notes_list", { trashed, query })
          .then((value) => {
            if (!cancelled) acceptList(value);
          })
          .catch((reason) => {
            if (!cancelled) setListError(message(reason));
          });
      },
      query ? 200 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, query, trashed, listRevision]);

  useEffect(() => {
    if (!dirty(note) || saveError || busy || trashed) return;
    const timer = setTimeout(() => void save(), 750);
    return () => clearTimeout(timer);
  }, [note?.content, note?.saved, saveError, busy, trashed]);

  const hideWindow = useEffectEvent(() =>
    run(async () => {
      await invoke("notes_hide_window");
    }),
  );
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("notes-window-close-request", () => void hideWindow())
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((reason) => setActionError(message(reason)));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  async function prepareUpdate() {
    if (!active) return;
    const prepared = await run(async () => {
      await invoke("notes_guard", { active: false });
      updating.current = true;
    });
    if (!prepared) throw new Error(tx("请先保存笔记，再安装更新。"));
    setBusy(true);
  }

  async function restoreUpdateGuard() {
    if (!updating.current) return;
    try {
      await invoke("notes_guard", { active });
    } finally {
      updating.current = false;
      setBusy(false);
    }
  }

  return {
    active,
    setVisible,
    trashed,
    showTrash,
    query,
    setQuery,
    listing: listing && {
      ...listing,
      notes: trashed
        ? listing.notes
        : listing.notes.filter((item) => inNotebook(item, notebookScope)),
    },
    notebookScope,
    openNotebook,
    saveNotebook,
    moveToNewNotebook,
    removeNotebook,
    listError,
    refresh,
    note,
    renameId,
    cancelRename: () => setRenameId(""),
    busy,
    saving: saving || dirty(note),
    saveError,
    actionError,
    draftError,
    recovered,
    conflict,
    open,
    create,
    createLinkedPage,
    openLinkedNote,
    importNote,
    exportNote,
    revealNote,
    update,
    change,
    save,
    reloadNote,
    keepCopy,
    beforeExit: () => run(async () => {}),
    prepareUpdate,
    restoreUpdateGuard,
  };
}

export type Notes = ReturnType<typeof useNotes>;
