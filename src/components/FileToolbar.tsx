import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { EditorView } from "@codemirror/view";
import { gotoLine, openSearchPanel } from "@codemirror/search";
import { tx } from "../lib/i18n";
import { isDirty, openFilePath, type OpenFile } from "../lib/file-document";
import type { useFileDocument } from "../lib/useFileDocument";
import { useSettings } from "../lib/SettingsContext";
import { Icon } from "./workbench/Icons";

export function FileToolbar({
  file,
  editor,
  view,
  more,
  preview,
  togglePreview,
  changes,
  toggleChanges,
  copyPath,
  openActions,
  resizeFont,
  options,
}: {
  file: OpenFile;
  editor: ReturnType<typeof useFileDocument>;
  view: RefObject<EditorView | null>;
  more: RefObject<HTMLButtonElement | null>;
  preview: boolean;
  togglePreview?: () => void;
  changes: boolean;
  toggleChanges?: (show: boolean) => void;
  copyPath: () => void;
  openActions?: () => void;
  resizeFont: (delta: number) => void;
  options: ReactNode;
}) {
  const { settings } = useSettings();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !more.current?.contains(event.target)
      )
        setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      more.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, more]);
  const text = file.kind === "text";
  const path = openFilePath(file);
  const relative = file.external ? path : file.path;
  const base = relative.split(/[\\/]/).at(-1) ?? relative;
  const dirty = isDirty(file);
  const hiddenEditor = preview || changes;
  const state = editor.saving
    ? tx("正在保存…")
    : dirty
      ? tx("未保存")
      : file.dependency
        ? file.path.toLowerCase().endsWith(".pyi")
          ? tx("类型存根，只读")
          : tx("依赖源码，只读")
        : file.readonly
          ? tx("只读")
          : tx("已保存");
  return (
    <header className="editor-header">
      <button
        className="editor-path"
        title={path}
        aria-label={file.external ? tx("复制文件路径") : tx("复制相对路径")}
        onClick={copyPath}
      >
        <span dir="rtl">
          <bdi dir="ltr">{relative.slice(0, relative.length - base.length)}</bdi>
        </span>
        <strong>{base}</strong>
      </button>
      <span
        role="status"
        className="editor-save-state"
        data-quiet={(!editor.saving && !file.readonly && !file.dependency) || undefined}
      >
        {state}
      </span>
      {text && dirty && !file.readonly && (
        <button
          className="editor-save"
          disabled={editor.saving || editor.transitioning || editor.pending}
          onClick={() => void editor.save()}
        >
          {tx("保存")}
        </button>
      )}
      {togglePreview && !changes && (
        <button aria-pressed={preview} onClick={togglePreview}>
          {preview ? tx("编辑") : tx("预览")}
        </button>
      )}
      {text && !hiddenEditor && (
        <button
          className="editor-icon"
          title={tx("查找/替换")}
          aria-label={tx("查找/替换")}
          onClick={() => {
            if (view.current) openSearchPanel(view.current);
          }}
        >
          <Icon name="search" size={15} />
        </button>
      )}
      {toggleChanges && (
        <div className="editor-view-mode">
          <button
            className="editor-icon"
            title={tx("源码")}
            aria-label={tx("源码")}
            aria-pressed={!changes}
            onClick={() => toggleChanges(false)}
          >
            <Icon name="file" size={14} />
          </button>
          <button
            className="editor-icon"
            title={tx("查看变更")}
            aria-label={tx("查看变更")}
            aria-pressed={changes}
            onClick={() => toggleChanges(true)}
          >
            <Icon name="git" size={14} />
          </button>
        </div>
      )}
      <button
        className="editor-icon"
        aria-label={tx("更多操作")}
        title={tx("更多操作")}
        aria-expanded={open}
        ref={more}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="more" size={16} />
      </button>
      <div
        ref={panel}
        className="editor-more-options"
        role="group"
        aria-label={tx("更多操作")}
        hidden={!open}
        onClick={(event) => {
          const target = (event.target as Element).closest("button");
          if (target && !target.closest(".editor-font-controls,.editor-preferences"))
            setOpen(false);
        }}
      >
        {text && !(preview && /\.html?$/i.test(file.path)) && !changes && (
          <div className="editor-font-controls" role="group" aria-label={tx("文件查看字号")}>
            <span>{tx("文件查看字号")}</span>
            <button
              type="button"
              aria-label={tx("减小文件字号")}
              title={tx("减小文件字号")}
              disabled={settings.fileFontSize <= 10}
              onClick={() => resizeFont(-1)}
            >
              {tx("A−")}
            </button>
            <output aria-live="polite">{tx("{p0} px", { p0: settings.fileFontSize })}</output>
            <button
              type="button"
              aria-label={tx("增大文件字号")}
              title={tx("增大文件字号")}
              disabled={settings.fileFontSize >= 32}
              onClick={() => resizeFont(1)}
            >
              {tx("A+")}
            </button>
          </div>
        )}
        {options}
        {text && !hiddenEditor && (
          <button
            onClick={() => {
              if (view.current) gotoLine(view.current);
            }}
          >
            {tx("跳转行")}
          </button>
        )}
        {!file.dependency && (
          <button disabled={editor.transitioning} onClick={() => void editor.reload()}>
            {tx("重新读取")}
          </button>
        )}
        {openActions && (
          <button
            disabled={editor.transitioning || editor.pending || editor.saving}
            onClick={openActions}
          >
            {tx("文件操作")}
          </button>
        )}
      </div>
    </header>
  );
}
