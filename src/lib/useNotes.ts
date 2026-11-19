import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { DocumentSaveQueue } from "./file-document";
import { tx } from "./i18n";

export type NoteFormat = "txt" | "md";

export type NoteSummary = {
  id: string;
  title: string;
  format: NoteFormat;
  pinned: boolean;
  updatedAt: number;
  excerpt: string;
};

type Note = NoteSummary & { content: string; revision: string };
type NoteDocument = Note & { saved: string; generation: number };
type NoteChange =
  | { kind: "rename"; title: string }
  | { kind: "pin"; pinned: boolean }
  | { kind: "trash" | "restore" | "purge" };

const lastNoteKey = "uterm.desktop.notes.last.v1";
const draftKey = (id: string) => `uterm.desktop.notes.draft.v1.${id}`;
const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));
const dirty = (note: NoteDocument | null) => !!note && note.content !== note.saved;

export function useNotes() {
  const [active, setActive] = useState(false);
  const [trashed, setTrashed] = useState(false);
  const [query, setQuery] = useState("");
  const [listing, setListing] = useState<{ notes: NoteSummary[]; skipped: number } | null>(null);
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

  function selectDocument(value: Note | null, useDraft = true) {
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
    if (!trashed) {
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
      });
      selectDocument(value);
      setRenameId(value.id);
      setQuery("");
      refresh();
    });
  }

  function importNote() {
    return run(async () => {
      const value = await invoke<Note | null>("note_import", { title: tx("导入笔记") });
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

  function update(id: string, change: NoteChange) {
    return run(async () => {
      await invoke("note_update", { id, change });
      if (current.current?.id === id) {
        if (change.kind === "rename" || change.kind === "pin") {
          const value = current.current;
          setDocument(
            change.kind === "rename"
              ? { ...value, title: change.title.trim() }
              : { ...value, pinned: change.pinned },
          );
        } else {
          setRenameId("");
          setDocument(null);
        }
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

  const acceptList = useEffectEvent((value: NonNullable<typeof listing>) => {
    setListing(value);
    if (!restoreSelection.current || trashed || query) return;
    restoreSelection.current = false;
    if (!current.current) {
      try {
        const id = localStorage.getItem(lastNoteKey);
        if (id && value.notes.some((item) => item.id === id)) void open(id);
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
        void invoke<NonNullable<typeof listing>>("notes_list", { trashed, query })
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
    listing,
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
    importNote,
    exportNote,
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
