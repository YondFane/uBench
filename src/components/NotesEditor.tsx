import { invoke } from "@tauri-apps/api/core";
import { isolateHistory } from "@codemirror/commands";
import { markdown as markdownLanguage } from "@codemirror/lang-markdown";
import { foldedRanges, unfoldEffect } from "@codemirror/language";
import { openSearchPanel } from "@codemirror/search";
import type { EditorState, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { createPortal } from "react-dom";
import { localizeMessage, tx } from "../lib/i18n";
import { readMarkdownOutline, renderMarkdownPreview } from "../lib/markdown-preview";
import { markdownBlock, markdownCommands, markdownCommandTitle } from "../lib/markdown-commands";
import { checkNoteBlockSize, noteBlockChange } from "../lib/note-blocks";
import type { NoteBlock } from "../lib/note-blocks";
import { darkLogHighlighting, noteCodeLanguage } from "../lib/note-code-language";
import { noteSelectionChange } from "../lib/note-selection";
import type { NoteSelectionAction } from "../lib/note-selection";
import type { Notes } from "../lib/useNotes";
import { useUiLanguage } from "../lib/useUiLanguage";
import { useSettings } from "../lib/SettingsContext";
import {
  interfaceFonts,
  markdownBinding,
  markdownShortcutCommand,
  shortcutLabel,
  terminalFonts,
} from "../lib/settings";
import type { Settings } from "../lib/settings";
import { isLightInterfaceTheme } from "../lib/interface-themes";
import { CodeEditor } from "./FileEditor";
import { NoteBlockDialog } from "./NoteBlockDialog";
import type { NoteBlockDialogKind, NoteBlockRequest } from "./NoteBlockDialog";
import { NoteOutline } from "./NoteOutline";
import { SidebarIcon, ToolbarIcon } from "./SidebarIcon";

type Mode = "edit" | "split" | "preview";
type EditorTarget = { view: EditorView; state: EditorState };
type SelectionMenu = EditorTarget & { x: number; y: number };
import { useOptionalDesk, useResource } from "./workbench/Bridge";
const noteFonts = [...terminalFonts, ...interfaceFonts];
const splitWidth = 720;
const outlineWidth = 208;

function lastAtOrBefore<T>(
  items: readonly T[],
  cutoff: number,
  position: (item: T) => number,
): T | undefined {
  let first = 0;
  let end = items.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (position(items[middle]) <= cutoff) first = middle + 1;
    else end = middle;
  }
  return items[first - 1];
}

export default function NotesEditor({
  notes,
  toolbarHost,
}: {
  notes: Notes;
  toolbarHost: HTMLDivElement | null;
}) {
  useUiLanguage();
  const { light, settings, save, resizeFont } = useSettings();
  const mac = navigator.platform.startsWith("Mac");
  const [preferencesError, setPreferencesError] = useState("");
  const { note } = notes;
  const region = useRef<HTMLElement>(null);
  const body = useRef<EditorView>(null);
  const title = useRef<HTMLInputElement>(null);
  const outlineToggle = useRef<HTMLButtonElement>(null);
  const outlineNavigation = useRef<HTMLElement>(null);
  const previewPane = useRef<HTMLElement>(null);
  const visiblePreviewHeadings = useRef<HTMLElement[]>([]);
  const previewJumpTop = useRef<number | null>(null);
  const [focusAfterRename, setFocusAfterRename] = useState(false);
  const [mode, setMode] = useState<Mode>("edit");
  const [highlightRevision, setHighlightRevision] = useState(0);
  const [regionWidth, setRegionWidth] = useState(0);
  const [dockedOutlineOpen, setDockedOutlineOpen] = useState(true);
  const [overlayOutlineOpen, setOverlayOutlineOpen] = useState(false);
  const [cursorLine, setCursorLine] = useState(1);
  const [previewLine, setPreviewLine] = useState<number>();
  const [renaming, setRenaming] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [selectionMenu, setSelectionMenu] = useState<SelectionMenu | null>(null);
  const [blockDialog, setBlockDialog] = useState<{
    kind: NoteBlockDialogKind;
    target: EditorTarget;
  } | null>(null);
  const [selectionError, setSelectionError] = useState("");
  const selectionPopup = useRef<HTMLDivElement>(null);
  const source = note?.content.replace(/^\uFEFF/, "") ?? "";
  const deferredContent = useDeferredValue(source);
  const desk = useOptionalDesk();
  const attachment = () => ({
    title: note?.title ?? tx("记事本"),
    page: "notes" as const,
    text: source.slice(0, 20000),
  });
  useResource("notes", !!note && !notes.trashed, { attachment });
  const markdown = note?.format === "md";
  const lineEnding = note?.saved.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const bom = note?.content.startsWith("\uFEFF") ?? false;
  const splitAvailable = regionWidth >= splitWidth;
  const dockedOutline = regionWidth >= splitWidth + outlineWidth;
  const outlineOverlay = markdown && !dockedOutline && overlayOutlineOpen;
  const showOutline = markdown && (dockedOutline ? dockedOutlineOpen : overlayOutlineOpen);
  const preview = markdown && mode !== "edit" && (mode !== "split" || splitAvailable);
  const noteMarkdown = useMemo(
    () => [
      markdownLanguage({ codeLanguages: noteCodeLanguage }),
      darkLogHighlighting,
      EditorView.updateListener.of(({ state, selectionSet, docChanged }) => {
        if (selectionSet || docChanged)
          setCursorLine(state.doc.lineAt(state.selection.main.head).number);
      }),
    ],
    [],
  );
  const editingTitle = !!note && !notes.trashed && (renaming || notes.renameId === note.id);
  const rendered = useMemo(
    () =>
      preview
        ? renderMarkdownPreview(deferredContent, {
            tasks: true,
            highlightFences: true,
            noteBlocks: true,
            outline: true,
          })
        : null,
    [preview, deferredContent, highlightRevision],
  );
  const outline = useMemo(
    () => rendered?.outline ?? (showOutline ? readMarkdownOutline(deferredContent) : []),
    [deferredContent, rendered, showOutline],
  );
  const activeOutlineLine =
    mode === "preview"
      ? previewLine
      : lastAtOrBefore(outline, cursorLine, ({ line }) => line)?.line;

  function updatePreviewLine() {
    const pane = previewPane.current;
    if (!pane) return;
    if (previewJumpTop.current !== null && Math.abs(pane.scrollTop - previewJumpTop.current) < 1)
      return;
    previewJumpTop.current = null;
    const headings = visiblePreviewHeadings.current;
    const maxScroll = pane.scrollHeight - pane.clientHeight;
    const cutoff = pane.getBoundingClientRect().top + 44;
    const heading =
      maxScroll > 1 && maxScroll - pane.scrollTop < 1
        ? headings.at(-1)
        : lastAtOrBefore(headings, cutoff, (item) => item.getBoundingClientRect().top);
    setPreviewLine(heading ? Number(heading.dataset.noteHeadingLine) : undefined);
  }

  function indexPreviewHeadings() {
    visiblePreviewHeadings.current = Array.from(
      previewPane.current?.querySelectorAll<HTMLElement>("[data-note-heading-line]") ?? [],
    ).filter((heading) => heading.getClientRects().length > 0);
    updatePreviewLine();
  }

  useLayoutEffect(() => {
    const pane = previewPane.current;
    if (mode !== "preview" || !showOutline || !pane) return;
    previewJumpTop.current = null;
    indexPreviewHeadings();
    pane.addEventListener("toggle", indexPreviewHeadings, true);
    return () => {
      pane.removeEventListener("toggle", indexPreviewHeadings, true);
      visiblePreviewHeadings.current = [];
    };
  }, [mode, rendered, showOutline, regionWidth, settings.noteFontSize]);

  useLayoutEffect(() => {
    if (outlineOverlay) outlineNavigation.current?.focus();
  }, [outlineOverlay]);

  function jumpToHeading(line: number) {
    if (notes.busy || source !== deferredContent) return;
    const view = body.current;
    if (mode !== "preview" && view && line <= view.state.doc.lines) {
      const { from: anchor } = view.state.doc.line(line);
      const effects: StateEffect<unknown>[] = [EditorView.scrollIntoView(anchor, { y: "center" })];
      foldedRanges(view.state).between(anchor, anchor, (from, to) => {
        if (from <= anchor && anchor < to) effects.push(unfoldEffect.of({ from, to }));
      });
      view.dispatch({ selection: { anchor }, effects });
      view.focus();
    }

    const pane = previewPane.current;
    const heading = pane?.querySelector<HTMLElement>(`[data-note-heading-line="${line}"]`);
    if (pane && heading) {
      for (
        let details = heading.closest("details");
        details && pane.contains(details);
        details = details.parentElement?.closest("details") ?? null
      ) {
        details.open = true;
      }
      pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top - 20;
      if (mode === "preview") {
        previewJumpTop.current = pane.scrollTop;
        setPreviewLine(line);
        pane.focus({ preventScroll: true });
      }
    }
    if (outlineOverlay) setOverlayOutlineOpen(false);
  }

  useEffect(() => {
    if (!rendered?.pendingLanguages.length) return;
    let active = true;
    void Promise.allSettled(rendered.pendingLanguages.map((language) => language.load())).then(
      (results) => {
        if (active && results.some((result) => result.status === "fulfilled")) {
          setHighlightRevision((revision) => revision + 1);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [rendered]);

  useEffect(() => {
    setMode("edit");
    setCursorLine(1);
    setOverlayOutlineOpen(false);
    setRenaming(false);
    setLinkError("");
    setSelectionError("");
  }, [note?.generation]);

  useEffect(() => {
    setSelectionMenu(null);
  }, [mode, note?.generation, notes.busy, notes.trashed]);

  useLayoutEffect(() => {
    const popup = selectionPopup.current;
    if (!selectionMenu || !popup) return;
    const bounds = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(selectionMenu.x, window.innerWidth - bounds.width - 8))}px`;
    popup.style.top = `${Math.max(8, Math.min(selectionMenu.y, window.innerHeight - bounds.height - 8))}px`;
    const frame = requestAnimationFrame(() =>
      popup.querySelector("button")?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [selectionMenu]);

  useEffect(() => {
    if (!selectionMenu) return;
    const dismiss = () => setSelectionMenu(null);
    const outside = (event: Event) => {
      if (!selectionPopup.current?.contains(event.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [selectionMenu]);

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
      const width = entry.contentRect.width;
      setRegionWidth(width);
      if (width >= splitWidth + outlineWidth) setOverlayOutlineOpen(false);
      if (width < splitWidth) setMode((value) => (value === "split" ? "edit" : value));
    });
    resize.observe(region.current);
    return () => resize.disconnect();
  }, []);

  function menuView(target: EventTarget, markdownArea: boolean) {
    const view = body.current;
    if (
      !view ||
      notes.busy ||
      view.state.readOnly ||
      !(target instanceof Element) ||
      !(markdownArea ? view.scrollDOM : view.contentDOM).contains(target) ||
      (markdownArea && target.closest(".cm-gutters")) ||
      (!markdown && view.state.selection.ranges.every((range) => range.empty))
    ) {
      setSelectionMenu(null);
      return null;
    }
    return view;
  }

  function showSelectionMenu(view: EditorView, x?: number, y?: number) {
    const point = view.coordsAtPos(view.state.selection.main.head);
    setSelectionError("");
    setSelectionMenu({
      view,
      state: view.state,
      x: x ?? point?.left ?? 0,
      y: y ?? point?.bottom ?? 0,
    });
  }

  function openSelectionMenu(event: MouseEvent) {
    const view = menuView(event.target, markdown);
    if (!view) return;
    event.preventDefault();
    if (markdown && view.state.selection.ranges.every((range) => range.empty)) {
      const anchor = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
      view.dispatch({ selection: { anchor } });
    }
    showSelectionMenu(view, event.clientX, event.clientY);
  }

  function hasMenuTarget(target: EditorTarget) {
    return (
      body.current === target.view &&
      target.view.state.doc === target.state.doc &&
      target.view.state.selection.eq(target.state.selection)
    );
  }

  function blockEdit(target: EditorTarget, block: NoteBlock) {
    const result = noteBlockChange(target.view.state, block);
    checkNoteBlockSize(target.view.state, result.changes, lineEnding, bom);
    return { ...result, annotations: isolateHistory.of("full"), scrollIntoView: true };
  }

  function blockError(reason: unknown) {
    return reason instanceof RangeError ? tx("笔记大小不能超过 2 MB。") : localizeMessage(reason);
  }

  function applyBlock(block: NoteBlock, target: EditorTarget | null = selectionMenu) {
    setSelectionMenu(null);
    if (!target || !hasMenuTarget(target) || notes.busy || target.view.state.readOnly) return;
    try {
      target.view.dispatch(blockEdit(target, block));
    } catch (reason) {
      setSelectionError(blockError(reason));
    }
    target.view.focus();
  }

  function promptForBlock(kind: NoteBlockDialogKind, target: EditorTarget | null = selectionMenu) {
    if (target && hasMenuTarget(target) && !notes.busy) setBlockDialog({ kind, target });
    setSelectionMenu(null);
  }

  async function submitBlock(request: NoteBlockRequest, target: EditorTarget) {
    if (!note || !hasMenuTarget(target) || notes.busy || target.view.state.readOnly)
      return tx("笔记已切换，请重新打开菜单。");
    try {
      if (request.kind !== "page") {
        target.view.dispatch(blockEdit(target, request));
        return null;
      }
      blockEdit(target, {
        kind: "link",
        label: request.title,
        href: "ubench-note:00000000-0000-4000-8000-000000000000",
      });
      const page = await notes.createLinkedPage(note.generation, request.title);
      if (!page) return tx("无法创建关联笔记。");
      try {
        if (hasMenuTarget(target)) {
          target.view.dispatch(
            blockEdit(target, { kind: "link", label: page.title, href: "ubench-note:" + page.id }),
          );
          return null;
        }
      } catch (reason) {
        setSelectionError(tx("页面已创建，链接未插入：{p0}", { p0: blockError(reason) }));
        return null;
      }
      if (body.current) {
        setSelectionError(tx("页面已创建，链接未插入。"));
      }
      return null;
    } catch (reason) {
      return blockError(reason);
    }
  }

  function transformSelection(action: NoteSelectionAction) {
    setSelectionMenu(null);
    const view = body.current;
    if (
      !view ||
      !selectionMenu ||
      !hasMenuTarget(selectionMenu) ||
      view.state.readOnly ||
      notes.busy
    )
      return;
    try {
      const result = noteSelectionChange(view.state, action);
      if (!result.changes.empty) {
        view.dispatch({ ...result, annotations: isolateHistory.of("full") });
      }
      setSelectionError("");
    } catch (error) {
      if (error instanceof SyntaxError) setSelectionError(tx("选中的内容不是有效的 JSON。"));
      else if (error instanceof RangeError) setSelectionError(tx("笔记大小不能超过 2 MB。"));
      else setSelectionError(localizeMessage(error));
    }
    view.focus();
  }

  function savePreferences(
    preferences: Partial<Pick<Settings, "noteFontFamily" | "noteLineWrapping">>,
  ) {
    try {
      save({ ...settings, ...preferences }, mac);
      setPreferencesError("");
    } catch (reason) {
      setPreferencesError(tx("无法保存笔记编辑器设置：{p0}", { p0: localizeMessage(reason) }));
    }
  }

  function resizeNoteFont(delta: number) {
    try {
      resizeFont("noteFontSize", delta, mac);
      setPreferencesError("");
    } catch (reason) {
      setPreferencesError(tx("无法保存字号：{p0}", { p0: localizeMessage(reason) }));
    }
  }

  function findInNote() {
    const view = body.current;
    if (!view || notes.busy) return;
    if (preview && mode === "preview") {
      setMode("edit");
      requestAnimationFrame(() => {
        if (body.current === view) openSearchPanel(view);
      });
    } else {
      openSearchPanel(view);
    }
  }

  function endRename() {
    setFocusAfterRename(true);
    setRenaming(false);
    notes.cancelRename();
  }

  return (
    <section
      ref={region}
      className="notes-workbench"
      aria-label={tx("笔记编辑器")}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !outlineOverlay) return;
        event.preventDefault();
        event.stopPropagation();
        setOverlayOutlineOpen(false);
        outlineToggle.current?.focus();
      }}
    >
      {toolbarHost &&
        createPortal(
          <div className="notes-toolbar" role="group" aria-label={tx("笔记编辑工具")}>
            <button
              type="button"
              aria-pressed={settings.noteLineWrapping}
              onClick={() => savePreferences({ noteLineWrapping: !settings.noteLineWrapping })}
            >
              {tx("自动换行")}
            </button>
            <div className="editor-font-controls" role="group" aria-label={tx("笔记字号")}>
              <button
                type="button"
                aria-label={tx("减小笔记字号")}
                title={tx("减小笔记字号")}
                disabled={settings.noteFontSize <= 10}
                onClick={() => resizeNoteFont(-1)}
              >
                {tx("A−")}
              </button>
              <output aria-live="polite">{tx("{p0} px", { p0: settings.noteFontSize })}</output>
              <button
                type="button"
                aria-label={tx("增大笔记字号")}
                title={tx("增大笔记字号")}
                disabled={settings.noteFontSize >= 32}
                onClick={() => resizeNoteFont(1)}
              >
                {tx("A+")}
              </button>
            </div>
            <select
              value={settings.noteFontFamily}
              aria-label={tx("笔记字体")}
              title={tx("笔记字体")}
              onChange={(event) => savePreferences({ noteFontFamily: event.currentTarget.value })}
            >
              {!noteFonts.some(([, font]) => font === settings.noteFontFamily) && (
                <option value={settings.noteFontFamily}>
                  {tx("当前自定义字体：{p0}", { p0: settings.noteFontFamily })}
                </option>
              )}
              {noteFonts.map(([label, font]) => (
                <option key={font} value={font}>
                  {/\p{Script=Han}/u.test(label) ? tx(label) : label}
                </option>
              ))}
            </select>
            <button type="button" disabled={!note || notes.busy} onClick={findInNote}>
              {notes.trashed ? tx("查找") : tx("查找/替换")}
            </button>
          </div>,
          toolbarHost,
        )}
      {preferencesError && (
        <p className="editor-error" role="alert">
          {preferencesError}
        </p>
      )}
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
            {desk && !notes.trashed && (
              <button
                type="button"
                className="wb-assist"
                disabled={!source.trim()}
                onClick={() => desk.remember(attachment())}
              >
                {tx("提取为项目记忆")}
              </button>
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
              <button
                type="button"
                ref={outlineToggle}
                className="notes-outline-toggle"
                aria-expanded={showOutline}
                aria-controls={showOutline ? "notes-outline" : undefined}
                aria-label={showOutline ? tx("隐藏目录") : tx("显示目录")}
                title={showOutline ? tx("隐藏目录") : tx("显示目录")}
                onClick={() => {
                  if (dockedOutline) setDockedOutlineOpen((open) => !open);
                  else setOverlayOutlineOpen((open) => !open);
                }}
              >
                <ToolbarIcon name="outline" />
              </button>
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
          {selectionError && (
            <div className="editor-error notes-save-error" role="alert">
              <span>{selectionError}</span>
              <button onClick={() => setSelectionError("")}>{tx("关闭")}</button>
            </div>
          )}
          <div
            className="notes-edit-area"
            style={{ "--note-outline-width": `${outlineWidth}px` } as CSSProperties}
          >
            <div
              className={`editor-code${preview && mode === "preview" ? " concealed" : ""}`}
              inert={preview && mode === "preview"}
              onContextMenu={openSelectionMenu}
              onKeyDownCapture={(event) => {
                if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
                  const view = menuView(event.target, false);
                  if (!view) return;
                  event.preventDefault();
                  event.stopPropagation();
                  showSelectionMenu(view);
                  return;
                }
                const view = body.current;
                if (
                  event.defaultPrevented ||
                  !markdown ||
                  editingTitle ||
                  notes.busy ||
                  notes.trashed ||
                  selectionMenu ||
                  blockDialog ||
                  !view ||
                  view.state.readOnly ||
                  view.composing ||
                  !view.hasFocus ||
                  !view.contentDOM.contains(event.target as Node)
                )
                  return;
                const command = markdownShortcutCommand(settings, event.nativeEvent, mac);
                if (!command) return;
                event.preventDefault();
                event.stopPropagation();
                const target = { view, state: view.state };
                if (command === "code") promptForBlock(command, target);
                else applyBlock(markdownBlock(command), target);
              }}
            >
              <CodeEditor
                document={{
                  id: note.generation,
                  jump: 0,
                  path: `${note.title}.${note.format}`,
                  text: source,
                  line_ending: lineEnding,
                  bom,
                  readonly: notes.trashed,
                }}
                autoFocus={!editingTitle && !notes.trashed}
                syntax={markdown ? noteMarkdown : undefined}
                lineWrapping={settings.noteLineWrapping}
                fontSize={settings.noteFontSize}
                fontFamily={settings.noteFontFamily}
                lightTheme={isLightInterfaceTheme(settings.interfaceTheme, light)}
                searchAtTop
                blocked={notes.busy}
                editLarge={(edit) => {
                  setSelectionError("");
                  notes.editLarge({ ...edit, prefix: bom ? "\uFEFF" : "" });
                }}
                change={(text) => {
                  setSelectionError("");
                  notes.change(bom ? `\uFEFF${text}` : text);
                }}
                save={() => void notes.save()}
                controls={body}
              />
            </div>
            {rendered && (
              <article
                ref={previewPane}
                className="markdown-preview notes-markdown-preview"
                style={{ fontSize: `${settings.noteFontSize}px` }}
                aria-label={tx("Markdown 预览")}
                tabIndex={0}
                onScroll={mode === "preview" && showOutline ? updatePreviewLine : undefined}
                onClick={(event) => {
                  const anchor = (event.target as HTMLElement).closest("a");
                  const href = anchor?.getAttribute("href");
                  if (!href) return;
                  event.preventDefault();
                  setLinkError("");
                  const id = anchor?.dataset.noteId;
                  if (id) {
                    if (!notes.busy) void notes.openLinkedNote(id);
                  } else if (/^https?:\/\//i.test(href))
                    void invoke("open_external", { url: href }).catch((reason) =>
                      setLinkError(String(reason)),
                    );
                }}
                onAuxClick={(event) => event.preventDefault()}
                dangerouslySetInnerHTML={rendered.markup}
              />
            )}
            {showOutline && (
              <NoteOutline
                headings={outline}
                activeLine={activeOutlineLine}
                disabled={notes.busy || source !== deferredContent}
                overlay={!!outlineOverlay}
                navigation={outlineNavigation}
                onJump={jumpToHeading}
              />
            )}
          </div>
        </>
      )}
      {selectionMenu &&
        createPortal(
          <div
            ref={selectionPopup}
            className={"context-menu notes-menu" + (markdown ? " notes-block-menu" : "")}
            role="menu"
            aria-label={markdown ? tx("Markdown 区块") : tx("选区操作")}
            onKeyDown={(event) => {
              if (event.key === "Escape" || event.key === "Tab") {
                event.preventDefault();
                event.stopPropagation();
                setSelectionMenu(null);
                body.current?.focus();
                return;
              }
              const buttons = [...event.currentTarget.querySelectorAll("button")];
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : event.key === "ArrowDown"
                      ? (index + 1) % buttons.length
                      : event.key === "ArrowUp"
                        ? (index + buttons.length - 1) % buttons.length
                        : -1;
              if (next >= 0) {
                event.preventDefault();
                event.stopPropagation();
                buttons[next]?.focus();
              }
            }}
          >
            {selectionMenu.state.selection.ranges.some((range) => !range.empty) && (
              <div role="group" aria-label={tx("选区操作")}>
                {markdown && <p aria-hidden="true">{tx("选区操作")}</p>}
                <button type="button" role="menuitem" onClick={() => transformSelection("json")}>
                  {tx("格式化 JSON")}
                </button>
                <button type="button" role="menuitem" onClick={() => transformSelection("upper")}>
                  {tx("转为大写")}
                </button>
                <button type="button" role="menuitem" onClick={() => transformSelection("lower")}>
                  {tx("转为小写")}
                </button>
              </div>
            )}
            {markdown && (
              <>
                <div role="group" aria-label={tx("基础区块")}>
                  <p aria-hidden="true">{tx("基础区块")}</p>
                  {markdownCommands.map(([command, title]) => {
                    const key = markdownBinding(settings, command, mac);
                    return (
                      <button
                        type="button"
                        key={command}
                        role="menuitem"
                        aria-haspopup={command === "code" ? "dialog" : undefined}
                        onClick={() =>
                          command === "code"
                            ? promptForBlock(command)
                            : applyBlock(markdownBlock(command))
                        }
                      >
                        <span>{markdownCommandTitle(title)}</span>
                        {key && <kbd>{shortcutLabel(key, mac)}</kbd>}
                      </button>
                    );
                  })}
                </div>
                <div role="group" aria-label={tx("页面与链接")}>
                  <p aria-hidden="true">{tx("页面与链接")}</p>
                  {(
                    [
                      ["page", tx("页面")],
                      ["video", tx("视频")],
                      ["audio", tx("音频")],
                      ["file", tx("文件链接")],
                    ] as const
                  ).map(([kind, label]) => (
                    <button
                      type="button"
                      key={kind}
                      role="menuitem"
                      aria-haspopup="dialog"
                      onClick={() => promptForBlock(kind)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>,
          document.body,
        )}
      {blockDialog && (
        <NoteBlockDialog
          kind={blockDialog.kind}
          failure={localizeMessage(notes.actionError || notes.saveError)}
          onSubmit={(request) => submitBlock(request, blockDialog.target)}
          onClose={() => {
            setBlockDialog(null);
            requestAnimationFrame(() => body.current?.focus());
          }}
        />
      )}
    </section>
  );
}
