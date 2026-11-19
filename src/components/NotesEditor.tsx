import { invoke } from "@tauri-apps/api/core";
import type { EditorView } from "@codemirror/view";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { localizeMessage, tx } from "../lib/i18n";
import { renderMarkdownPreview } from "../lib/markdown-preview";
import type { Notes } from "../lib/useNotes";
import { useUiLanguage } from "../lib/useUiLanguage";
import { CodeEditor } from "./FileEditor";
import { SidebarIcon } from "./SidebarIcon";

type Mode = "edit" | "split" | "preview";

export default function NotesEditor({ notes }: { notes: Notes }) {
  useUiLanguage();
  const { note } = notes;
  const region = useRef<HTMLElement>(null);
  const body = useRef<EditorView>(null);
  const title = useRef<HTMLInputElement>(null);
  const [focusAfterRename, setFocusAfterRename] = useState(false);
  const [mode, setMode] = useState<Mode>("edit");
  const [splitAvailable, setSplitAvailable] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [linkError, setLinkError] = useState("");
  const deferredContent = useDeferredValue(note?.content ?? "");
  const markdown = note?.format === "md";
  const preview = markdown && mode !== "edit" && (mode !== "split" || splitAvailable);
  const editingTitle = !!note && !notes.trashed && (renaming || notes.renameId === note.id);
  const rendered = useMemo(
    () => (preview ? renderMarkdownPreview(deferredContent, { tasks: true }) : null),
    [preview, deferredContent],
  );

  useEffect(() => {
    setMode("edit");
    setRenaming(false);
    setLinkError("");
  }, [note?.generation]);

  useEffect(() => {
    if (!editingTitle || notes.busy || !title.current) return;
    title.current.focus();
    title.current.select();
  }, [editingTitle, notes.busy, note?.generation]);

  useEffect(() => {
    if (editingTitle || notes.busy || !focusAfterRename) return;
    const frame = requestAnimationFrame(() => {
      setFocusAfterRename(false);
      if (mode === "preview") region.current?.querySelector("article")?.focus();
      else body.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [editingTitle, focusAfterRename, mode, notes.busy]);

  useEffect(() => {
    if (!region.current) return;
    const resize = new ResizeObserver(([entry]) => {
      const available = entry.contentRect.width >= 720;
      setSplitAvailable(available);
      if (!available) setMode((value) => (value === "split" ? "edit" : value));
    });
    resize.observe(region.current);
    return () => resize.disconnect();
  }, []);

  function endRename() {
    setFocusAfterRename(true);
    setRenaming(false);
    notes.cancelRename();
  }

  return (
    <section ref={region} className="notes-workbench" aria-label={tx("笔记编辑器")}>
      {notes.actionError && (
        <p className="editor-error" role="alert">
          {localizeMessage(notes.actionError)}
        </p>
      )}
      {notes.draftError && (
        <p className="editor-error" role="alert">
          {tx("无法使用笔记恢复草稿：{p0}", { p0: localizeMessage(notes.draftError) })}
        </p>
      )}
      {!note ? (
        <div className="notes-empty">
          <SidebarIcon name="notebook" />
          <p>
            {notes.trashed ? tx("选择一篇笔记查看内容。") : tx("新建笔记，或从列表打开已有笔记。")}
          </p>
          {!notes.trashed && (
            <div className="notes-empty-actions">
              <button disabled={notes.busy} onClick={() => void notes.create("txt")}>
                {tx("新建纯文本")}
              </button>
              <button disabled={notes.busy} onClick={() => void notes.create("md")}>
                {tx("新建 Markdown")}
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <header className="notes-editor-header">
            <span className="notes-type">{note.format.toUpperCase()}</span>
            {editingTitle ? (
              <form
                className="notes-title-form"
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (!title.current) return;
                  if (await notes.update(note.id, { kind: "rename", title: title.current.value }))
                    endRename();
                }}
              >
                <input
                  key={note.id}
                  ref={title}
                  defaultValue={note.title}
                  aria-label={tx("笔记标题")}
                  maxLength={320}
                  required
                  disabled={notes.busy}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                      event.stopPropagation();
                      endRename();
                    }
                  }}
                />
                <button type="submit" disabled={notes.busy}>
                  {tx("保存")}
                </button>
              </form>
            ) : (
              <h2>
                {notes.trashed ? (
                  <span title={note.title}>{note.title}</span>
                ) : (
                  <button
                    title={tx("重命名")}
                    disabled={notes.busy}
                    onClick={() => setRenaming(true)}
                  >
                    {note.title}
                  </button>
                )}
              </h2>
            )}
            <span
              className="notes-save-state"
              data-error={!!notes.saveError || undefined}
              role="status"
            >
              {notes.trashed
                ? tx("回收站")
                : notes.saveError
                  ? tx("保存失败")
                  : notes.saving
                    ? tx("保存中…")
                    : tx("已保存")}
            </span>
          </header>
          {markdown && (
            <div className="notes-modes" role="group" aria-label={tx("Markdown 显示方式")}>
              {(
                [
                  ["edit", tx("编辑")],
                  ["split", tx("并排")],
                  ["preview", tx("预览")],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={mode === value}
                  disabled={value === "split" && !splitAvailable}
                  title={
                    value === "split" && !splitAvailable
                      ? tx("扩大中栏以启用并排预览。")
                      : undefined
                  }
                  onClick={() => {
                    setMode(value);
                    if (value !== "preview") requestAnimationFrame(() => body.current?.focus());
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {notes.recovered && (
            <p className="editor-notice" role="status">
              {tx("已恢复未保存的笔记。")}
            </p>
          )}
          {notes.saveError && (
            <div className="editor-error notes-save-error" role="alert">
              <span>{localizeMessage(notes.saveError)}</span>
              {!notes.conflict && (
                <button disabled={notes.busy} onClick={() => void notes.save()}>
                  {tx("重试保存")}
                </button>
              )}
              <button disabled={notes.busy} onClick={() => void notes.keepCopy()}>
                {tx("保留为副本")}
              </button>
              {notes.conflict && (
                <button
                  disabled={notes.busy}
                  onClick={() => {
                    if (window.confirm(tx("重新读取会放弃本次笔记修改。继续吗？")))
                      void notes.reloadNote();
                  }}
                >
                  {tx("重新读取")}
                </button>
              )}
            </div>
          )}
          {linkError && (
            <p className="editor-error" role="alert">
              {localizeMessage(linkError)}
            </p>
          )}
          <div className="notes-edit-area">
            <div
              className={`editor-code${preview && mode === "preview" ? " concealed" : ""}`}
              inert={preview && mode === "preview"}
            >
              <CodeEditor
                document={{
                  id: note.generation,
                  jump: 0,
                  path: `${note.title}.${note.format}`,
                  text: note.content.replace(/^\uFEFF/, ""),
                  line_ending: note.saved.match(/\r\n|\r|\n/)?.[0] ?? "\n",
                  bom: note.content.startsWith("\uFEFF"),
                  readonly: notes.trashed,
                }}
                autoFocus={!editingTitle && !notes.trashed}
                blocked={notes.busy}
                change={(text) =>
                  notes.change(note.content.startsWith("\uFEFF") ? `\uFEFF${text}` : text)
                }
                save={() => void notes.save()}
                controls={body}
              />
            </div>
            {rendered && (
              <article
                className="markdown-preview"
                aria-label={tx("Markdown 预览")}
                tabIndex={0}
                onClick={(event) => {
                  const href = (event.target as HTMLElement).closest("a")?.getAttribute("href");
                  if (!href) return;
                  event.preventDefault();
                  if (/^https?:\/\//i.test(href))
                    void invoke("open_external", { url: href }).catch((reason) =>
                      setLinkError(String(reason)),
                    );
                }}
                onAuxClick={(event) => event.preventDefault()}
                dangerouslySetInnerHTML={rendered.markup}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}
