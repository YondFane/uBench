import { FileToolbar } from "./FileToolbar";
import { FileChanges, useFileRepository } from "./FileChanges";
import { Icon } from "./workbench/Icons";
import { contextCopyTooltip, selectedLines, selectionContext } from "../lib/file-selection";
import { EditorActions } from "./EditorActions";
import { useOptionalDesk, useResource } from "./workbench/Bridge";
import { sensitivePath } from "../lib/workbench/context";
import type { DocumentEdit } from "../lib/editor-drafts";
import { localizeMessage } from "../lib/i18n";
import { editorPhrases } from "../lib/editor-i18n";
import { fileSearch } from "../lib/file-search";
import { useUiLanguage } from "../lib/useUiLanguage";
import { tx } from "../lib/i18n";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSettings } from "../lib/SettingsContext";
import { defaultMonospaceFont } from "../lib/settings";
import type { CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { basicSetup } from "codemirror";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { openSearchPanel, searchPanelOpen, search } from "@codemirror/search";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { oneDark } from "@codemirror/theme-one-dark";
import { isLightInterfaceTheme } from "../lib/interface-themes";
import { isDesktop } from "../lib/desktop";
import { isRemoteDirectory } from "../lib/file-target";
import { lineLabel, useGitLineBlame, useGitLinePlacement } from "../lib/git-line-blame";
import type { LineBlame } from "../lib/git-line-blame";
import {
  fileCodeAppearance,
  fileSyntaxSupport,
  fileHighlightLimit,
  fileFoldMarkers,
  fileIndentGuides,
  fileLanguage,
  isCodeFile,
} from "../lib/file-code";
import { htmlPreview } from "../lib/html-preview";
import { readMarkdownImage, renderMarkdownPreview } from "../lib/markdown-preview";
import { isDirty, editorText, documentText, openFilePath } from "../lib/file-document";
import type { OpenFile } from "../lib/file-document";
import type { useFileDocument } from "../lib/useFileDocument";

import {
  codeOffset,
  codePosition,
  type CodeNavigation,
  type NavigationQuery,
} from "../lib/code-navigation";
import {
  NavigationDialogs,
  NavigationNotice,
  NavigationMenu,
  NavigationToolbar,
  type NavigationAnchor,
} from "./CodeNavigation";

const PdfReader = lazy(() =>
  import("./PdfReader").then((module) => ({ default: module.PdfReader })),
);
export function CodeEditor({
  document,
  blocked,
  change,
  editLarge,
  save,
  close,
  controls,
  syntax,
  autoFocus = true,
  lineWrapping = true,
  fontSize,
  fontFamily,
  lightTheme,
  searchAtTop = false,
  filePresentation = false,
  copyContext,
  showFontControls,
  gitBlame = null,
  gitBlameError = "",
  navigation,
  onCaretChange,
}: {
  document: Pick<
    OpenFile,
    | "id"
    | "diskRevision"
    | "text"
    | "path"
    | "readonly"
    | "line_ending"
    | "bom"
    | "line"
    | "range"
    | "jump"
  >;
  blocked: boolean;
  change: (text: string) => void;
  editLarge?: (edit: DocumentEdit) => void;
  save: () => void;
  close?: () => void;
  controls: React.RefObject<EditorView | null>;
  syntax?: Extension;
  autoFocus?: boolean;
  lineWrapping?: boolean;
  fontSize?: number;
  fontFamily?: string;
  lightTheme?: boolean;
  searchAtTop?: boolean;
  filePresentation?: boolean;
  copyContext?: (view: EditorView) => void;
  showFontControls?: () => void;
  gitBlame?: LineBlame | null;
  gitBlameError?: string;
  navigation?: {
    query: (query: NavigationQuery, view: EditorView, offset?: number) => boolean;
    menu: (view: EditorView, event?: MouseEvent) => boolean;
  };
  onCaretChange?: (documentId: number, offset: number) => void;
}) {
  const uiLanguage = useUiLanguage();

  const { light, settings } = useSettings();
  const editorLight =
    lightTheme ??
    (filePresentation ? isLightInterfaceTheme(settings.interfaceTheme, light) : light);
  const editorAppearance = useMemo(
    () => (filePresentation ? fileCodeAppearance(editorLight) : editorLight ? [] : oneDark),
    [filePresentation, editorLight],
  );
  const mode = useMemo(
    () =>
      filePresentation
        ? fileLanguage(document.path)
        : LanguageDescription.matchFilename(languages, document.path),
    [document.path, filePresentation],
  );
  const appearance = useRef(new Compartment());
  const wrapping = useRef(new Compartment());
  const locale = useRef(new Compartment());
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef({ change, editLarge, save, close, navigation, onCaretChange, copyContext });
  latest.current = { change, editLarge, save, close, navigation, onCaretChange, copyContext };
  const editable = useRef(new Compartment());
  const language = useRef(new Compartment());
  const [selection, setSelection] = useState({
    documentId: document.id,
    line: 1,
    column: 1,
    selected: false,
  });
  const position =
    selection.documentId === document.id ? selection : { line: 1, column: 1, selected: false };
  const attribution = useMemo(
    () => lineLabel(gitBlame, position.line, uiLanguage),
    [gitBlame, position.line, uiLanguage],
  );
  const [details, setDetails] = useState(false);
  useEffect(() => setDetails(false), [attribution, document.id]);
  const [languageError, setLanguageError] = useState("");
  const largeFile = document.text.length >= fileHighlightLimit;
  const previousView = useRef<{
    id: number;
    anchor: number;
    head: number;
    top: number;
    left: number;
    focused: boolean;
  }>(undefined);
  const [languageState, setLanguageState] = useState<"plain" | "loading" | "large" | "ready">(
    "plain",
  );
  useEffect(() => {
    if (!host.current) return;
    const text = editorText(document.text);
    const previous = previousView.current?.id === document.id ? previousView.current : null;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text,
        selection: previous
          ? {
              anchor: Math.min(previous.anchor, text.length),
              head: Math.min(previous.head, text.length),
            }
          : undefined,
        extensions: [
          basicSetup,
          filePresentation ? fileFoldMarkers : [],
          filePresentation && copyContext
            ? contextCopyTooltip((view) => latest.current.copyContext?.(view))
            : [],
          appearance.current.of(editorAppearance),
          wrapping.current.of(lineWrapping ? EditorView.lineWrapping : []),
          filePresentation ? fileSearch : searchAtTop ? search({ top: true }) : [],
          language.current.of(syntax ?? []),
          editable.current.of([
            EditorState.readOnly.of(document.readonly || blocked),
            EditorView.editable.of(!document.readonly && !blocked),
          ]),
          locale.current.of([
            EditorView.contentAttributes.of({
              "aria-label": tx("编辑 {p0}", { p0: document.path }),
              spellcheck: "false",
            }),
            EditorState.phrases.of(editorPhrases()),
          ]),
          EditorView.domEventHandlers({
            mousedown(event, view) {
              if (event.button === 2) return latest.current.navigation?.menu(view, event) ?? false;
              const target = event.target;
              const modifier = navigator.platform.startsWith("Mac") ? event.metaKey : event.ctrlKey;
              if (
                event.button !== 0 ||
                !modifier ||
                event.shiftKey ||
                event.altKey ||
                !(target instanceof Element) ||
                !target.closest(".cm-content")
              )
                return false;
              const offset = view.posAtCoords({ x: event.clientX, y: event.clientY });
              return (
                offset !== null &&
                (latest.current.navigation?.query("definition", view, offset) ?? false)
              );
            },
            contextmenu(event, view) {
              return latest.current.navigation?.menu(view, event) ?? false;
            },
          }),
          keymap.of([
            {
              key: "F12",
              run: (view) => latest.current.navigation?.query("definition", view) ?? false,
            },
            {
              key: "Mod-F12",
              run: (view) => latest.current.navigation?.query("implementation", view) ?? false,
            },
            {
              key: "Shift-F12",
              run: (view) => latest.current.navigation?.query("references", view) ?? false,
            },
            { key: "Shift-F10", run: (view) => latest.current.navigation?.menu(view) ?? false },
            {
              key: "Mod-s",
              run: () => {
                latest.current.save();
                return true;
              },
            },
            ...(!filePresentation ? [{ key: "Mod-h", run: openSearchPanel }] : []),
            {
              key: "Escape",
              run: (view) => {
                if (searchPanelOpen(view.state) || !latest.current.close) return false;
                latest.current.close();
                return true;
              },
            },
            indentWithTab,
          ]),
          EditorView.updateListener.of((update) => {
            if (
              update.docChanged &&
              latest.current.editLarge &&
              update.state.doc.length >= 256 * 1024
            ) {
              latest.current.editLarge({
                before: update.startState.doc,
                doc: update.state.doc,
                changes: update.changes,
                separator: document.line_ending,
              });
            } else if (update.docChanged)
              latest.current.change(
                documentText(update.state.doc.toString(), document.line_ending),
              );
            if (update.selectionSet || update.docChanged) {
              latest.current.onCaretChange?.(document.id, update.state.selection.main.head);
              const line = update.state.doc.lineAt(update.state.selection.main.head);
              setSelection({
                documentId: document.id,
                line: line.number,
                column: update.state.selection.main.head - line.from + 1,
                selected: !update.state.selection.main.empty,
              });
            }
            if (update.geometryChanged || update.viewportChanged || update.docChanged) {
              measureGitLine.current?.();
            }
          }),
          EditorView.theme({
            "&": {
              height: "100%",
              backgroundColor: filePresentation ? "var(--code-canvas)" : "transparent",
              fontSize: "var(--code-editor-font-size, var(--file-font-size, 14px))",
            },
            ".cm-scroller": {
              overflow: "auto",
              fontFamily: filePresentation
                ? "var(--code-editor-font-family,var(--code-font))"
                : `var(--code-editor-font-family, ${defaultMonospaceFont})`,
            },
            ".cm-gutters": {
              backgroundColor: filePresentation ? "var(--code-canvas)" : "transparent",
              borderRight: filePresentation ? "none" : "1px solid #8884",
            },
            ".cm-content": { padding: filePresentation ? "8px 0" : "12px 0" },
            ".cm-line": { padding: "0 12px" },
          }),
        ],
      }),
    });
    controls.current = view;
    if (previous ? previous.focused : autoFocus) view.focus();
    const selection = view.state.selection.main;
    const line = view.state.doc.lineAt(selection.head);
    setSelection({
      documentId: document.id,
      line: line.number,
      column: selection.head - line.from + 1,
      selected: !selection.empty,
    });
    if (previous) {
      view.requestMeasure({
        read: () => previous,
        write: ({ top, left }) => {
          view.scrollDOM.scrollTop = top;
          view.scrollDOM.scrollLeft = left;
        },
      });
    }
    return () => {
      const { anchor, head } = view.state.selection.main;
      previousView.current = {
        id: document.id,
        anchor,
        head,
        top: view.scrollDOM.scrollTop,
        left: view.scrollDOM.scrollLeft,
        focused: view.hasFocus,
      };
      controls.current = null;
      view.destroy();
    };
  }, [document.id, document.diskRevision]);
  useEffect(() => {
    const view = controls.current;
    if (!view) return;
    let disposed = false;
    setLanguageError("");
    view.dispatch({ effects: language.current.reconfigure(syntax ?? []) });
    if (syntax || !mode) {
      setLanguageState(syntax ? "ready" : "plain");
      return;
    }
    if (largeFile) {
      setLanguageState("large");
      return;
    }
    setLanguageState("loading");
    void mode.load().then(
      (support) => {
        if (disposed) return;
        view.dispatch({
          effects: language.current.reconfigure([
            filePresentation ? fileSyntaxSupport(mode, support) : support,
            filePresentation && isCodeFile(document.path) ? fileIndentGuides : [],
          ]),
        });
        setLanguageState("ready");
      },
      (reason) => {
        if (disposed) return;
        setLanguageState("plain");
        setLanguageError(tx("语法高亮未加载：{p0}", { p0: String(reason) }));
      },
    );
    return () => {
      disposed = true;
    };
  }, [
    syntax,
    document.id,
    document.diskRevision,
    document.path,
    mode,
    filePresentation,
    largeFile,
  ]);
  useEffect(() => {
    controls.current?.dispatch({
      effects: locale.current.reconfigure([
        EditorState.phrases.of(editorPhrases()),
        EditorView.contentAttributes.of({
          "aria-label": tx("编辑 {p0}", { p0: document.path }),
          spellcheck: "false",
        }),
      ]),
    });
  }, [uiLanguage, document.path]);
  useEffect(() => {
    controls.current?.dispatch({
      effects: appearance.current.reconfigure(editorAppearance),
    });
  }, [editorAppearance]);
  useEffect(() => {
    controls.current?.dispatch({
      effects: wrapping.current.reconfigure(lineWrapping ? EditorView.lineWrapping : []),
    });
  }, [lineWrapping, document.id]);
  useEffect(() => {
    controls.current?.requestMeasure();
  }, [settings.fileFontSize, fontSize, fontFamily, document.id]);
  useEffect(() => {
    const view = controls.current;
    if (view) onCaretChange?.(document.id, view.state.selection.main.head);
  }, [onCaretChange, document.id, document.diskRevision]);
  useEffect(() => {
    controls.current?.dispatch({
      effects: editable.current.reconfigure([
        EditorState.readOnly.of(document.readonly || blocked),
        EditorView.editable.of(!document.readonly && !blocked),
      ]),
    });
  }, [blocked, document.readonly]);
  useEffect(() => {
    const view = controls.current;
    if (!view || !document.line) return;
    const line = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, document.line)));
    const anchor = document.range ? codeOffset(view, document.range.start) : line.from;
    const head = document.range ? codeOffset(view, document.range.end) : line.to;
    view.dispatch({
      selection: { anchor, head },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
    view.focus();
  }, [document.id, document.line, document.range, document.jump]);
  const { placement: gitLinePlacement, measure: measureGitLine } = useGitLinePlacement(
    controls,
    host,
    position.line,
    settings.gitLineBlameMode === "inline" && !position.selected && attribution
      ? JSON.stringify([document.id, document.diskRevision, position.line, attribution.title])
      : null,
  );
  return (
    <>
      <div
        className="code-editor-host"
        ref={host}
        style={
          {
            "--code-editor-font-size": fontSize === undefined ? undefined : `${fontSize}px`,
            "--code-editor-font-family": fontFamily,
          } as CSSProperties
        }
      >
        {attribution && gitLinePlacement && (
          <button
            type="button"
            className="editor-git-line editor-git-line-inline"
            onClick={(event) => {
              event.currentTarget.focus();
              setDetails(!details);
            }}
            onBlur={() => setDetails(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setDetails(false);
            }}
            aria-expanded={details}
            style={{
              left: gitLinePlacement.left,
              top: gitLinePlacement.center,
              maxWidth: gitLinePlacement.width,
            }}
            title={attribution.title}
          >
            {attribution.inline}
          </button>
        )}
      </div>
      {languageError && <p role="alert">{localizeMessage(languageError)}</p>}
      <footer className="editor-status">
        <span>{tx("行 {p0}，列 {p1}", { p0: position.line, p1: position.column })}</span>
        {attribution && !gitLinePlacement && (
          <button
            type="button"
            className="editor-git-line editor-git-line-status"
            title={attribution.title}
            onClick={(event) => {
              event.currentTarget.focus();
              setDetails(!details);
            }}
            onBlur={() => setDetails(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setDetails(false);
            }}
            aria-expanded={details}
          >
            <Icon name="git" size={12} /> <span>{attribution.text}</span>
          </button>
        )}
        {attribution && details && (
          <span
            className="editor-commit-details"
            role="status"
            onMouseDown={(event) => event.preventDefault()}
          >
            {attribution.title}
          </span>
        )}
        {filePresentation && (
          <span className="editor-language" role="status" aria-label={tx("文件语言")}>
            {languageState === "loading"
              ? tx("正在加载语法高亮…")
              : languageState === "large"
                ? tx("纯文本（大文件，已关闭语法高亮）")
                : languageState === "ready"
                  ? mode?.name === "Properties files"
                    ? "Properties"
                    : (mode?.name ?? tx("纯文本"))
                  : tx("纯文本")}
          </span>
        )}
        {gitBlameError && (
          <span
            className="editor-git-line editor-git-line-status"
            title={localizeMessage(gitBlameError)}
          >
            {tx("无法读取 Git 行提交信息")}
          </span>
        )}
        <span className="editor-encoding">
          {document.line_ending === "\r\n" ? "CRLF" : document.line_ending === "\r" ? "CR" : "LF"} ·
          UTF-8{document.bom ? " BOM" : ""}
          {document.readonly ? tx(" · 只读") : ""}
        </span>
        {showFontControls && (
          <button
            className="editor-font-trigger"
            title={tx("文件查看字号")}
            onClick={showFontControls}
          >
            {tx("{p0} px", { p0: settings.fileFontSize })}
          </button>
        )}
      </footer>
    </>
  );
}
function StaticHtmlPreview({ file }: { file: OpenFile }) {
  const { directory, path, text, external } = file;
  const [state, setState] = useState<
    { text: string; result: Awaited<ReturnType<typeof htmlPreview>> | null } | undefined
  >();
  useEffect(() => {
    const controller = new AbortController();
    void htmlPreview(text, external ? undefined : { directory, path }, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setState({ text, result });
      },
      () => {
        if (!controller.signal.aborted) setState({ text, result: null });
      },
    );
    return () => controller.abort();
  }, [directory, path, text, external]);

  if (state?.text !== text)
    return (
      <p className="editor-notice" role="status">
        {tx("正在加载 HTML 预览…")}
      </p>
    );
  if (!state.result)
    return (
      <p className="editor-error" role="alert">
        {tx("无法加载 HTML 预览，可切换到编辑查看源码。")}
      </p>
    );
  return (
    <>
      {state.result.scripts && (
        <p className="editor-notice" role="status">
          {tx("此页面包含 JavaScript。脚本生成的内容可通过浏览器或项目开发服务器查看。")}
        </p>
      )}
      {state.result.limited && (
        <p className="editor-notice" role="status">
          {tx("部分样式或图片无法加载，请检查资源是否可在当前项目根目录内读取。")}
        </p>
      )}
      <iframe
        className="html-preview"
        title={tx("HTML 预览 {p0}", { p0: path })}
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={state.result.html}
      />
    </>
  );
}

export function FileEditor({
  editor,
  projectDirectory = null,
  repositoryRevision = 0,
  codeNavigation,
  onCaretChange,
  copied,
}: {
  editor: ReturnType<typeof useFileDocument>;
  copied?: () => void;
  projectDirectory?: string | null;
  repositoryRevision?: number;
  codeNavigation?: CodeNavigation;
  onCaretChange?: (documentId: number, offset: number) => void;
}) {
  const uiLanguage = useUiLanguage();
  const { settings, light, resizeFont: adjustFontSize, save: saveSettings } = useSettings();
  const [actions, setActions] = useState<number>();
  useEffect(() => setActions(undefined), [editor.document?.id]);
  const [fontError, setFontError] = useState("");
  const [filePreferenceError, setFilePreferenceError] = useState("");

  function resizeFont(delta: number) {
    try {
      adjustFontSize("fileFontSize", delta, navigator.platform.startsWith("Mac"));
      setFontError("");
    } catch (reason) {
      setFontError(tx("无法保存字号：{p0}", { p0: String(reason) }));
    }
  }

  const { document } = editor;
  const view = useRef<EditorView | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [changesFor, setChangesFor] = useState<number>();
  const [feedback, setFeedback] = useState<{ id: number; message: string; failed: boolean }>();
  const copyRequest = useRef(0);
  useEffect(() => {
    if (!feedback || feedback.failed) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  useEffect(() => {
    setChangesFor(undefined);
    setFeedback(undefined);
    copyRequest.current++;
  }, [document?.id]);
  const [navigationAnchor, setNavigationAnchor] = useState<NavigationAnchor>();
  useEffect(
    () => setNavigationAnchor(undefined),
    [document?.id, document?.diskRevision, projectDirectory],
  );

  const [preview, setPreview] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const markdownArticle = useRef<HTMLElement | null>(null);
  const previewSource = document?.text ?? "";
  const isMarkdown = !!document && /\.(md|markdown|mdown)$/i.test(document.path);
  const isHtml = !!document && /\.html?$/i.test(document.path);
  const codeFile = !!document && isCodeFile(document.path);
  const canShowBlame =
    document?.kind === "text" &&
    !document.external &&
    !document.dependency &&
    document.directory === projectDirectory &&
    !isRemoteDirectory(document.directory) &&
    isDesktop();
  const repository = useFileRepository(canShowBlame ? projectDirectory : null, repositoryRevision);
  const changes = repository && !!document && changesFor === document.id;
  const { blame, error: gitBlameError } = useGitLineBlame(
    document,
    canShowBlame &&
      settings.gitLineBlameMode !== "off" &&
      !preview &&
      !changes &&
      !editor.pending &&
      !editor.transitioning,
    repositoryRevision,
  );
  useEffect(() => {
    setPreview((isMarkdown || isHtml) && !document?.line);
    setPreviewError("");
  }, [document?.id]);
  useEffect(() => {
    if (document?.line) {
      setPreview(false);
      setChangesFor(undefined);
    }
  }, [document?.jump]);
  const markdownPreview = useMemo(
    () => (preview && isMarkdown && !changes ? renderMarkdownPreview(previewSource) : null),
    [preview, changes, isMarkdown, previewSource, uiLanguage, document?.id],
  );
  useEffect(() => {
    const article = markdownArticle.current;
    if (!article || !document || document.external || !markdownPreview?.images.length) return;
    const { directory, path } = document;
    const { images } = markdownPreview;
    const labels = article.querySelectorAll<HTMLElement>("[data-preview-image]");
    const sources = new Map<string, string | null>();
    let disposed = false;
    async function loadImages() {
      for (const label of labels) {
        if (disposed) break;
        const reference = images[Number(label.dataset.previewImage)];
        if (!reference) continue;
        if (!sources.has(reference.source))
          sources.set(reference.source, await readMarkdownImage(directory, path, reference.source));
        const source = sources.get(reference.source);
        if (!source || disposed) continue;
        const image = label.ownerDocument.createElement("img");
        image.alt = reference.alt;
        if (reference.title) image.title = reference.title;
        image.decoding = "async";
        image.onload = () => {
          if (!disposed) label.replaceWith(image);
        };
        image.src = source;
      }
    }
    void loadImages();
    return () => {
      disposed = true;
    };
  }, [document?.directory, document?.path, document?.external, markdownPreview]);
  const desk = useOptionalDesk();
  const attachable =
    !changes &&
    !!document &&
    document.kind === "text" &&
    !document.external &&
    !document.dependency &&
    !!desk?.host.directory &&
    desk.host.directory === document.directory &&
    !sensitivePath(document.path);
  const attachment = () => {
    if (!attachable || !document) return null;
    const current = view.current?.state;
    const selection = current?.selection.main;
    const selected = !!selection && !selection.empty && !!current && !preview;
    const text = selected
      ? current.sliceDoc(selection.from, Math.min(selection.to, selection.from + 32000))
      : (editor.flushEdits().document?.text ?? document.text).slice(0, 32000);
    const line = selected ? current.doc.lineAt(selection.from).number : 1;
    return {
      page: "files" as const,
      title:
        document.path +
        (selected ? " · L" + line + "–L" + current.doc.lineAt(selection.to - 1).number : ""),
      path: document.path,
      line,
      text,
    };
  };
  useResource("files", attachable, { attachment });
  if (!document) return null;
  const filePath = document.external ? openFilePath(document) : document.path;
  const copy = async (text: string) => {
    const current = ++copyRequest.current;
    try {
      await navigator.clipboard.writeText(text);
      if (current === copyRequest.current)
        setFeedback({ id: document.id, message: tx("已复制"), failed: false });
    } catch (reason) {
      if (current === copyRequest.current)
        setFeedback({
          id: document.id,
          message: tx("复制失败：{p0}", { p0: String(reason) }),
          failed: true,
        });
    }
  };
  const copyContext = (editorView: EditorView) => {
    const label = document.external ? filePath.split(/[\\/]/).at(-1) || filePath : filePath;
    const text = selectionContext(editorView.state, label);
    if (text) void copy(text);
  };
  const explain =
    attachable && desk
      ? () => {
          const source = attachment();
          if (source)
            desk.ask({
              title: tx("解释代码"),
              instruction: tx("解释当前选区或文件的职责、调用关系和风险，引用具体行。"),
              source,
            });
        }
      : undefined;
  const savePreference = (mode: "wrap" | "status" | "inline" | "off") => {
    try {
      saveSettings(
        mode === "wrap"
          ? { ...settings, codeLineWrapping: !settings.codeLineWrapping }
          : { ...settings, gitLineBlameMode: mode },
        navigator.platform.startsWith("Mac"),
      );
      setFilePreferenceError("");
    } catch (reason) {
      setFilePreferenceError(
        mode === "wrap"
          ? tx("无法保存代码换行设置：{p0}", { p0: String(reason) })
          : tx("无法保存 Git 行提交设置：{p0}", { p0: String(reason) }),
      );
    }
  };
  const selected = view.current && selectedLines(view.current.state);
  return (
    <section className="file-editor" aria-label={tx("文件编辑器 {p0}", { p0: document.path })}>
      <FileToolbar
        key={document.id}
        file={document}
        editor={editor}
        view={view}
        more={more}
        preview={preview}
        togglePreview={
          isMarkdown || isHtml
            ? () => {
                editor.flushEdits?.();
                setPreview(!preview);
              }
            : undefined
        }
        changes={changes}
        toggleChanges={
          repository
            ? (show) => {
                setChangesFor(show ? document.id : undefined);
                setPreview(false);
                setNavigationAnchor(undefined);
              }
            : undefined
        }
        copyPath={() => void copy(filePath)}
        resizeFont={resizeFont}
        openActions={
          !document.external && !document.dependency && !isRemoteDirectory(document.directory)
            ? () => {
                editor.flushEdits();
                setActions(document.id);
              }
            : undefined
        }
        options={
          <>
            {codeFile && (
              <div className="editor-preferences">
                <button
                  aria-pressed={settings.codeLineWrapping}
                  disabled={preview}
                  onClick={() => savePreference("wrap")}
                >
                  {tx("自动换行")}
                  {settings.codeLineWrapping && <Icon name="check" size={14} />}
                </button>
              </div>
            )}
            {canShowBlame && !preview && !changes && (
              <div className="editor-preferences">
                <span>{tx("Git 行提交")}</span>
                <div role="group" aria-label={tx("Git 行提交")}>
                  <button
                    aria-pressed={settings.gitLineBlameMode === "inline"}
                    onClick={() => savePreference("inline")}
                  >
                    {tx("行尾")}
                  </button>
                  <button
                    aria-pressed={settings.gitLineBlameMode === "status"}
                    onClick={() => savePreference("status")}
                  >
                    {tx("状态栏")}
                  </button>
                  <button
                    aria-pressed={settings.gitLineBlameMode === "off"}
                    onClick={() => savePreference("off")}
                  >
                    {tx("关闭")}
                  </button>
                </div>
              </div>
            )}
            {explain && !changes && (
              <button disabled={editor.transitioning || editor.pending} onClick={explain}>
                {tx("解释代码")}
              </button>
            )}
            {codeNavigation && !changes && <NavigationToolbar navigation={codeNavigation} />}
          </>
        }
      />
      {feedback?.id === document.id && (
        <div
          className={feedback.failed ? "editor-error" : "editor-copy-feedback"}
          role={feedback.failed ? "alert" : "status"}
        >
          {feedback.message}
          {feedback.failed && <button onClick={() => setFeedback(undefined)}>{tx("关闭")}</button>}
        </div>
      )}
      {actions === document.id && (
        <EditorActions
          file={document}
          editor={editor}
          close={() => setActions(undefined)}
          copied={copied}
        />
      )}
      {fontError && (
        <p className="editor-error" role="alert">
          {localizeMessage(fontError)}
        </p>
      )}
      {filePreferenceError && (
        <p className="editor-error" role="alert">
          {localizeMessage(filePreferenceError)}
        </p>
      )}
      {document.notice && <p className="editor-notice">{localizeMessage(document.notice)}</p>}
      {editor.error && (
        <div className="editor-error" role="alert">
          {localizeMessage(editor.error)}
          {editor.conflict && (
            <button disabled={editor.saving} onClick={() => void editor.save(true)}>
              {tx("覆盖磁盘版本")}
            </button>
          )}
        </div>
      )}
      {editor.refreshError && !editor.error && (
        <p className="editor-error" role="alert">
          {editor.refreshError}
        </p>
      )}
      {previewError && (
        <p className="editor-error" role="alert">
          {localizeMessage(previewError)}
        </p>
      )}
      {document.kind === "image" ? (
        <div className="image-preview">
          <img src={document.text} alt={document.path} />
        </div>
      ) : document.kind === "pdf" ? (
        <Suspense fallback={<p>{tx("正在加载 PDF 阅读器…")}</p>}>
          <PdfReader key={document.id} document={document} />
        </Suspense>
      ) : (
        <>
          <div
            className={`editor-code${preview || changes ? " concealed" : ""}`}
            inert={preview || changes}
          >
            <CodeEditor
              document={document}
              blocked={editor.transitioning || editor.pending}
              change={editor.change}
              editLarge={editor.editLarge}
              save={() => void editor.save()}
              close={() => void editor.close()}
              controls={view}
              filePresentation
              copyContext={copyContext}
              showFontControls={() => {
                more.current?.focus();
                more.current?.click();
              }}
              lineWrapping={codeFile ? settings.codeLineWrapping : true}
              gitBlame={blame}
              gitBlameError={gitBlameError}
              onCaretChange={onCaretChange}
              navigation={
                !changes && !preview && !editor.transitioning && !editor.pending
                  ? {
                      query(query, view, offset = view.state.selection.main.head) {
                        if (
                          !codeNavigation?.language ||
                          (query === "implementation" && codeNavigation.language !== "java")
                        )
                          return false;
                        codeNavigation.runQuery(query, codePosition(view, offset));
                        return true;
                      },
                      menu(view, event) {
                        if (
                          event &&
                          (!(event.target instanceof Element) ||
                            !event.target.closest(".cm-content"))
                        )
                          return false;
                        if (!codeNavigation?.language && !selectedLines(view.state)) return false;
                        const offset = event
                          ? view.posAtCoords({ x: event.clientX, y: event.clientY })
                          : view.state.selection.main.head;
                        if (offset === null) return false;
                        const point = event
                          ? { x: event.clientX, y: event.clientY }
                          : view.coordsAtPos(offset);
                        const x = point && "x" in point ? point.x : (point?.left ?? 0);
                        const y = point && "y" in point ? point.y : (point?.bottom ?? 0);
                        setNavigationAnchor({ x, y, position: codePosition(view, offset) });
                        return true;
                      },
                    }
                  : undefined
              }
            />
          </div>
          {changes && (
            <FileChanges
              key={document.id}
              directory={document.directory}
              path={document.path}
              version={document.version}
              repositoryRevision={repositoryRevision}
              dirty={isDirty(document)}
              wrap={settings.codeLineWrapping}
              light={isLightInterfaceTheme(settings.interfaceTheme, light)}
            />
          )}
          {preview && !changes && isHtml && <StaticHtmlPreview key={document.id} file={document} />}
          {markdownPreview && (
            <article
              key={document.id}
              ref={markdownArticle}
              className="markdown-preview"
              onClick={(event) => {
                const link = (event.target as HTMLElement).closest("a");
                if (!link) return;
                event.preventDefault();
                const href = link.getAttribute("href") ?? "";
                if (/^https?:\/\//i.test(href))
                  void invoke("open_external", { url: href }).catch((reason) =>
                    setPreviewError(String(reason)),
                  );
                else if (!href.startsWith("#") && !document.external) {
                  try {
                    const parts = document.path.split("/").slice(0, -1);
                    for (const part of decodeURIComponent(href.split("#")[0]).split("/")) {
                      if (part === "..") {
                        if (!parts.length) throw new Error(tx("链接不在项目目录内。"));
                        parts.pop();
                      } else if (part && part !== ".") parts.push(part);
                    }
                    if (href.startsWith("/") || /^[a-z]+:/i.test(href))
                      throw new Error(tx("此链接无法在编辑器中打开。"));
                    void editor.open(document.directory, parts.join("/"));
                  } catch (reason) {
                    setPreviewError(String(reason));
                  }
                }
              }}
              dangerouslySetInnerHTML={markdownPreview.markup}
            />
          )}
        </>
      )}
      {codeNavigation && !changes && <NavigationNotice navigation={codeNavigation} />}
      {codeNavigation?.error && (
        <p className="editor-error" role="alert">
          {codeNavigation.error}
          {codeNavigation.status === "off" && codeNavigation.language && (
            <button type="button" onClick={codeNavigation.start}>
              {tx("重试")}
            </button>
          )}
        </p>
      )}
      {navigationAnchor && (
        <NavigationMenu
          anchor={navigationAnchor}
          copySelection={
            selected
              ? () => {
                  if (view.current)
                    void copy(view.current.state.sliceDoc(selected.from, selected.to));
                }
              : undefined
          }
          copyContext={
            selected
              ? () => {
                  if (view.current) copyContext(view.current);
                }
              : undefined
          }
          explain={selected ? explain : undefined}
          navigation={codeNavigation}
          close={() => {
            setNavigationAnchor(undefined);
            view.current?.focus();
          }}
        />
      )}
      {codeNavigation && <NavigationDialogs navigation={codeNavigation} />}
    </section>
  );
}
export function UnsavedDialog({ editor }: { editor: ReturnType<typeof useFileDocument> }) {
  useUiLanguage();

  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (editor.pending) dialog.current?.showModal();
    else dialog.current?.close();
  }, [editor.pending]);
  return (
    <dialog
      ref={dialog}
      className="name-dialog"
      aria-labelledby="unsaved-title"
      onCancel={(event) => {
        event.preventDefault();
        editor.cancel();
      }}
    >
      <h2 id="unsaved-title">{tx("保留未保存的修改？")}</h2>
      <p>{tx("继续操作会放弃当前文件的未保存修改。")}</p>
      <div className="unsaved-actions">
        <button onClick={editor.cancel} autoFocus>
          {tx("保留编辑")}
        </button>
        <button className="danger" onClick={() => void editor.discard()}>
          {tx("放弃修改并继续")}
        </button>
      </div>
    </dialog>
  );
}
