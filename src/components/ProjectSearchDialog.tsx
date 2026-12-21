import { Channel, invoke } from "@tauri-apps/api/core";
import type { Language, LanguageDescription } from "@codemirror/language";
import { highlightCode } from "@lezer/highlight";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { fileCodeHighlightStyle, fileLanguage } from "../lib/file-code";
import { displayLocalPath } from "../lib/file-target";
import { localizeMessage, tx } from "../lib/i18n";
import { useSettings } from "../lib/SettingsContext";
import type { ProjectSearchScope } from "../lib/settings";
import { useDialogBackdrop } from "../lib/useDialogBackdrop";
import { useUiLanguage } from "../lib/useUiLanguage";
import { FileTypeIcon } from "./FileTypeIcon";
import { ToolbarIcon } from "./SidebarIcon";

type Mode = "content" | "name";
type DragKind = "move" | "resize" | "split";
type DialogBounds = Pick<DOMRect, "left" | "top" | "width" | "height">;
const dialogMargin = 12;
const arrowDelta: Record<string, readonly [number, number]> = {
  ArrowLeft: [-24, 0],
  ArrowRight: [24, 0],
  ArrowUp: [0, -24],
  ArrowDown: [0, 24],
};

function fitDialog(bounds: DialogBounds, resizing = false): DialogBounds {
  const right = Math.max(dialogMargin, window.innerWidth - dialogMargin);
  const bottom = Math.max(dialogMargin, window.innerHeight - dialogMargin);
  const left = resizing ? Math.min(right, Math.max(dialogMargin, bounds.left)) : dialogMargin;
  const top = resizing ? Math.min(bottom, Math.max(dialogMargin, bounds.top)) : dialogMargin;
  const width = Math.min(right - left, resizing ? Math.max(480, bounds.width) : bounds.width);
  const height = Math.min(bottom - top, resizing ? Math.max(360, bounds.height) : bounds.height);
  return {
    width,
    height,
    left: Math.max(dialogMargin, Math.min(bounds.left, right - width)),
    top: Math.max(dialogMargin, Math.min(bounds.top, bottom - height)),
  };
}

import { Assist } from "./workbench/Bridge";
import { sensitivePath } from "../lib/workbench/context";
type Snippet = { text: string; range: [number, number] | null };
type Hit = Snippet & { path: string; line: number };
type PreviewLine = Snippet & { line: number };
type Preview = { lines: PreviewLine[]; changed: boolean };
type SearchOptions = {
  query: string;
  content: boolean;
  sensitive: boolean;
  hidden: boolean;
  wholeWord: boolean;
  regex: boolean;
  mask: string;
  scope: ProjectSearchScope;
};
type Summary = { partial: boolean; skipped: number };
type SearchEvent =
  | { kind: "results"; matches: Hit[] }
  | { kind: "finished"; summary: Summary }
  | { kind: "failed"; error: string };
type SearchResult = {
  options: SearchOptions;
  revision: number;
  matches: Hit[];
  summary?: Summary;
  error?: string;
};

const styles = { light: fileCodeHighlightStyle(true), dark: fileCodeHighlightStyle(false) };
type CodeStyle = typeof styles.light;
type Parser = Language["parser"];
type Token = { text: string; classes: string; offset: number };
const emptyMatches: Hit[] = [];
let requestSequence = 0;

function basename(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

function rank(path: string, query: string, sensitive: boolean) {
  const name = sensitive ? basename(path) : basename(path).toLowerCase();
  const needle = sensitive ? query : query.toLowerCase();
  if (name === needle) return 0;
  if (name.startsWith(needle)) return 1;
  if (name.includes(needle)) return 2;
  return 3;
}

function hitKey(hit: Hit) {
  return hit.path + ":" + hit.line;
}

function marked(text: string, range: Snippet["range"], tokens?: Token[]) {
  function slice(from: number, to: number) {
    if (!tokens?.length) return text.slice(from, to);
    return tokens.map(({ text, classes, offset }) => {
      const start = Math.max(0, from - offset);
      const end = Math.min(text.length, to - offset);
      if (start >= end) return null;
      const part = text.slice(start, end);
      return classes ? (
        <span className={classes} key={offset}>
          {part}
        </span>
      ) : (
        part
      );
    });
  }

  if (!range) return slice(0, text.length);
  const [start, end] = range;
  return (
    <>
      {slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {slice(end, text.length)}
    </>
  );
}

function highlightSnippets(lines: Snippet[], parser: Parser | undefined, style: CodeStyle) {
  if (!parser) return null;
  const source = lines.map((row) => row.text).join("\n");
  const tokens: Token[][] = lines.map(() => []);
  let line = 0;
  let offset = 0;
  try {
    highlightCode(
      source,
      parser.parse(source),
      style,
      (text, classes) => {
        tokens[line].push({ text, classes, offset });
        offset += text.length;
      },
      () => {
        line++;
        offset = 0;
      },
    );
    return tokens;
  } catch {
    // Keep the snippet readable when the parser cannot handle the excerpt.
    // 语法分析器无法处理截取片段时，继续显示纯文本。
    return null;
  }
}

function useSearchParsers(languages: ReadonlySet<LanguageDescription | undefined>) {
  const [parsers, setParsers] = useState(() => new Map<LanguageDescription, Parser>());
  const requested = useRef(new Set<LanguageDescription>());
  useEffect(() => {
    for (const language of languages) {
      if (!language || requested.current.has(language)) continue;
      requested.current.add(language);
      void language.load().then(
        (support) =>
          setParsers((current) => new Map(current).set(language, support.language.parser)),
        () => requested.current.delete(language),
      );
    }
  }, [languages]);
  return parsers;
}

const ResultCode = memo(function ResultCode({
  hit,
  parser,
  style,
}: {
  hit: Hit;
  parser?: Parser;
  style: CodeStyle;
}) {
  const tokens = highlightSnippets([hit], parser, style)?.[0];
  return <code>{marked(hit.text, hit.range, tokens)}</code>;
});

function PreviewCode({
  lines,
  selectedLine,
  parser,
  style,
}: {
  lines: PreviewLine[];
  selectedLine: number;
  parser?: Parser;
  style: CodeStyle;
}) {
  const tokens = useMemo(() => highlightSnippets(lines, parser, style), [lines, parser, style]);
  return (
    <div className="project-search-code">
      {lines.map((row, index) => (
        <div key={row.line} data-current={row.line === selectedLine || undefined}>
          <span aria-hidden="true">{row.line}</span>
          <code>{marked(row.text || " ", row.range, tokens?.[index])}</code>
        </div>
      ))}
    </div>
  );
}

export function ProjectSearchDialog({
  directory,
  label,
  light,
  mac,
  close,
  open,
  fallbackFocus,
}: {
  directory: string;
  label: string;
  light: boolean;
  mac: boolean;
  close: () => void;
  open: (path: string, line?: number) => void;
  fallbackFocus: () => HTMLElement | null;
}) {
  useUiLanguage();
  const { settings, save } = useSettings();
  const scope = settings.projectSearchScope;
  const [scopeError, setScopeError] = useState("");
  const title = useId();
  const resultId = useId();
  const resultsPaneId = useId();
  const previewPaneId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const panes = useRef<HTMLDivElement>(null);
  const resultsPane = useRef<HTMLElement>(null);
  const divider = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState<number>();
  const drag = useRef<{
    kind: DragKind;
    pointer: number;
    x: number;
    y: number;
    bounds: DialogBounds;
    resultsHeight: number;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const maskInput = useRef<HTMLInputElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);
  const activation = useRef<AbortController | null>(null);
  const backdrop = useDialogBackdrop(close);
  const [mode, setMode] = useState<Mode>("content");
  const [queries, setQueries] = useState({ content: "", name: "" });
  const [composing, setComposing] = useState(false);
  const [sensitive, setSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [mask, setMask] = useState("");
  const [showMask, setShowMask] = useState(false);
  const [result, setResult] = useState<SearchResult>();
  const [revision, setRevision] = useState(0);
  const [selectedKey, setSelectedKey] = useState("");
  const [preview, setPreview] = useState<{
    hit: Hit;
    revision: number;
    data?: Preview;
    error?: string;
  }>();
  const previewQueue = useRef(Promise.resolve());
  const query = queries[mode];
  const content = mode === "content";
  const options = useMemo<SearchOptions>(
    () => ({
      query: content ? query : query.trim(),
      content,
      sensitive,
      hidden: false,
      wholeWord: content && wholeWord,
      regex: content && regex,
      mask,
      scope,
    }),
    [query, content, sensitive, wholeWord, regex, mask, scope],
  );
  const current =
    !composing && result?.options === options && result.revision === revision ? result : null;
  const pending = !!options.query && !composing && !current?.summary && !current?.error;
  const hits = useMemo(() => {
    const matches = current?.matches ?? emptyMatches;
    if (content) return matches;
    return [...matches].sort(
      (a, b) =>
        rank(a.path, options.query, sensitive) - rank(b.path, options.query, sensitive) ||
        a.path.length - b.path.length ||
        a.path.localeCompare(b.path),
    );
  }, [current?.matches, content, options.query, sensitive]);
  const namePattern = useMemo(() => {
    if (content || !options.query) return null;
    const words = options.query
      .split(/\s+/)
      .map((word) => word.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"));
    return new RegExp(words.join("|"), sensitive ? "u" : "iu");
  }, [content, options.query, sensitive]);
  const selected = hits.find((hit) => hitKey(hit) === selectedKey) ?? hits[0];
  const selection = selected ? hits.indexOf(selected) : -1;
  const style = light ? styles.light : styles.dark;
  const resultLanguages = useMemo(() => {
    const languages = new Map<string, LanguageDescription | undefined>();
    if (content) {
      for (const hit of hits) {
        if (!languages.has(hit.path)) languages.set(hit.path, fileLanguage(hit.path) ?? undefined);
      }
    }
    return languages;
  }, [content, hits]);
  const previewLanguage = selected
    ? content
      ? resultLanguages.get(selected.path)
      : (fileLanguage(selected.path) ?? undefined)
    : undefined;
  const languages = useMemo(
    () => new Set([...resultLanguages.values(), previewLanguage]),
    [resultLanguages, previewLanguage],
  );
  const parsers = useSearchParsers(languages);
  const parserFor = (language?: LanguageDescription) =>
    language ? parsers.get(language) : undefined;
  const currentPreview =
    preview?.hit === selected && preview?.revision === revision ? preview : undefined;
  const queuePreview = useCallback(
    (hit: Hit, isCurrent: () => boolean) => {
      const request = previewQueue.current.then(() =>
        isCurrent()
          ? invoke<Preview>("project_search_preview", {
              directory,
              path: hit.path,
              line: hit.line,
              expected: hit.text,
              options,
            })
          : null,
      );
      previewQueue.current = request.then(
        () => {},
        () => {},
      );
      return request;
    },
    [directory, options],
  );
  const fileCount = useMemo(() => new Set(hits.map((hit) => hit.path)).size, [hits]);

  function positionDialog(bounds: DialogBounds, resizing = false) {
    const node = dialog.current;
    if (!node) return;
    const { width, height, left, top } = fitDialog(bounds, resizing);
    node.dataset.positioned = "";
    Object.assign(node.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
  }

  function adjustLayout(
    kind: DragKind,
    bounds: DialogBounds,
    resultsHeight: number,
    x: number,
    y: number,
  ) {
    const { left, top, width, height } = bounds;
    if (kind === "split") {
      const available = (panes.current?.clientHeight ?? 0) - (divider.current?.offsetHeight ?? 0);
      if (available <= 0) return;
      const minimum = Math.min(32, available / 2);
      const size = Math.max(minimum, Math.min(available - minimum, resultsHeight + y));
      setSplit(size / available);
    } else if (kind === "move") {
      positionDialog({ width, height, left: left + x, top: top + y });
    } else {
      positionDialog({ left, top, width: width + x, height: height + y }, true);
    }
  }

  function dragHandle(kind: DragKind) {
    function move(event: PointerEvent<HTMLElement>) {
      const start = drag.current;
      if (start?.kind === kind && start.pointer === event.pointerId) {
        adjustLayout(
          kind,
          start.bounds,
          start.resultsHeight,
          event.clientX - start.x,
          event.clientY - start.y,
        );
      }
    }
    function finish(event: PointerEvent<HTMLElement>) {
      if (drag.current?.kind === kind && drag.current.pointer === event.pointerId)
        drag.current = null;
    }
    return {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        const bounds = dialog.current?.getBoundingClientRect();
        if (event.button !== 0 || drag.current || !bounds) return;
        if (kind === "move" && (event.target as Element).closest("label, button")) return;
        event.preventDefault();
        if (kind !== "move") event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          kind,
          pointer: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          bounds,
          resultsHeight: resultsPane.current?.getBoundingClientRect().height ?? 0,
        };
      },
      onPointerMove: move,
      onPointerUp(event: PointerEvent<HTMLElement>) {
        const start = drag.current;
        if (start && (start.x !== event.clientX || start.y !== event.clientY)) move(event);
        finish(event);
      },
      onPointerCancel: finish,
      onLostPointerCapture: finish,
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.target !== event.currentTarget || drag.current) return;
        const delta = arrowDelta[event.key];
        const bounds = dialog.current?.getBoundingClientRect();
        if (!delta || !bounds || (kind === "split" && delta[1] === 0)) return;
        event.preventDefault();
        adjustLayout(
          kind,
          bounds,
          resultsPane.current?.getBoundingClientRect().height ?? 0,
          ...delta,
        );
      },
    };
  }

  useEffect(() => {
    function fitWindow() {
      const node = dialog.current;
      if (node?.hasAttribute("data-positioned")) positionDialog(node.getBoundingClientRect());
    }
    window.addEventListener("resize", fitWindow);
    return () => window.removeEventListener("resize", fitWindow);
  }, []);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const previous = document.activeElement;
    node.showModal();
    input.current?.focus();
    return () => {
      node.close();
      if (!opening.current) {
        if (previous instanceof HTMLElement && previous !== document.body && previous.isConnected) {
          previous.focus({ preventScroll: true });
        } else {
          fallbackFocus()?.focus({ preventScroll: true });
        }
      }
    };
  }, [fallbackFocus]);

  useEffect(() => {
    if (!options.query || composing) return;
    let disposed = false;
    let finished = false;
    let started: Promise<void> | undefined;
    const id = String(++requestSequence);
    const timer = window.setTimeout(() => {
      const events = new Channel<SearchEvent>();
      events.onmessage = (event) => {
        if (disposed) return;
        if (event.kind !== "results") finished = true;
        setResult((previous) => {
          const matches =
            previous?.options === options && previous.revision === revision ? previous.matches : [];
          if (event.kind === "results") {
            return { options, revision, matches: [...matches, ...event.matches] };
          }
          return event.kind === "finished"
            ? { options, revision, matches, summary: event.summary }
            : { options, revision, matches, error: event.error };
        });
      };
      started = invoke<void>("project_search_start", { id, directory, options, events });
      void started.catch((error) => {
        if (!disposed) setResult({ options, revision, matches: [], error: String(error) });
      });
    }, 250);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      if (started && !finished) {
        void started.then(() => invoke("project_search_cancel", { id })).catch(() => {});
      }
    };
  }, [directory, options, revision, composing]);

  useEffect(() => {
    selectedRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [selection, selected]);

  useLayoutEffect(
    () => () => {
      activation.current?.abort();
      activation.current = null;
    },
    [selected, queuePreview],
  );

  useEffect(() => {
    if (!selected) return;
    let disposed = false;
    const timer = window.setTimeout(() => {
      void queuePreview(selected, () => !disposed).then(
        (data) => {
          if (data && !disposed) setPreview({ hit: selected, revision, data });
        },
        (reason) => {
          if (!disposed) setPreview({ hit: selected, revision, error: String(reason) });
        },
      );
    }, 75);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [queuePreview, revision, selected]);

  async function activate() {
    if (!selected || currentPreview?.data?.changed || opening.current || activation.current) return;
    if (selected.line) {
      const controller = new AbortController();
      activation.current = controller;
      try {
        const data = await queuePreview(selected, () => !controller.signal.aborted);
        if (!data || controller.signal.aborted) return;
        if (data.changed) {
          setPreview({ hit: selected, revision, data });
          return;
        }
      } catch (reason) {
        if (!controller.signal.aborted)
          setPreview({ hit: selected, revision, error: String(reason) });
        return;
      } finally {
        if (activation.current === controller) activation.current = null;
      }
    }
    opening.current = true;
    close();
    open(selected.path, selected.line || undefined);
  }

  function changeMode(next: Mode) {
    setMode(next);
    setSelectedKey("");
    input.current?.focus();
  }

  function markedName(text: string) {
    const hit = namePattern?.exec(text);
    return marked(text, hit ? [hit.index, hit.index + hit[0].length] : null);
  }

  function resultRow(hit: Hit, index: number) {
    const active = selected === hit;
    return (
      <button
        type="button"
        id={resultId + "-" + index}
        role="option"
        tabIndex={-1}
        aria-selected={active}
        className={content ? "project-search-match" : "project-search-file"}
        ref={active ? selectedRow : undefined}
        key={hitKey(hit)}
        title={hit.path + (hit.line ? ":" + hit.line : "")}
        onClick={() => {
          setSelectedKey(hitKey(hit));
          input.current?.focus({ preventScroll: true });
        }}
        onDoubleClick={activate}
      >
        {content ? (
          <>
            <ResultCode hit={hit} parser={parserFor(resultLanguages.get(hit.path))} style={style} />
            <span className="project-search-result-location">
              <FileTypeIcon filename={basename(hit.path)} />
              <span>{basename(hit.path)}</span>
              <span className="project-search-result-line">{hit.line}</span>
            </span>
          </>
        ) : (
          <>
            <FileTypeIcon filename={basename(hit.path)} />
            <strong>{markedName(basename(hit.path))}</strong>
            <span>
              {markedName(
                hit.path.includes("/") ? hit.path.slice(0, hit.path.lastIndexOf("/")) : "",
              )}
            </span>
          </>
        )}
      </button>
    );
  }

  return (
    <dialog
      {...backdrop}
      ref={dialog}
      className="name-dialog project-search-dialog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!composing) close();
      }}
    >
      {parsers.size > 0 && <style>{style.module?.getRules()}</style>}
      <header
        className="project-search-header"
        tabIndex={0}
        aria-label={tx("移动项目搜索窗口")}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
        {...dragHandle("move")}
      >
        <h2 id={title}>{tx("项目搜索")}</h2>
        <span title={displayLocalPath(directory)}>{label}</span>
        <Assist
          title={tx("AI 分析结果")}
          disabled={!hits.length}
          request={() => ({
            title: tx("分析搜索结果"),
            instruction: tx("根据搜索命中梳理调用关系、影响范围和进一步需要核查的文件。"),
            source: {
              page: "search",
              title: query,
              text: hits
                .filter((h) => !sensitivePath(h.path))
                .slice(0, 100)
                .map((h) => h.path + ":" + h.line + "  " + h.text)
                .join("\n"),
            },
          })}
        />
        <label className="project-search-scope">
          {tx("搜索范围")}
          <select
            value={scope}
            onChange={(event) => {
              const next = event.currentTarget.value as ProjectSearchScope;
              try {
                save({ ...settings, projectSearchScope: next }, mac);
                setSelectedKey("");
                setScopeError("");
              } catch (reason) {
                setScopeError(String(reason));
              }
            }}
          >
            <option value="quick">{tx("快速")}</option>
            <option value="standard">{tx("标准")}</option>
            <option value="deep">{tx("深度")}</option>
          </select>
        </label>
        <button type="button" className="dialog-close" aria-label={tx("关闭搜索")} onClick={close}>
          <ToolbarIcon name="close" plain />
        </button>
      </header>
      <div className="project-search-controls">
        <label className="project-search-query">
          <ToolbarIcon name="search" />
          <input
            ref={input}
            value={query}
            maxLength={500}
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-label={content ? tx("搜索项目内容") : tx("搜索文件路径")}
            aria-autocomplete="none"
            aria-expanded={hits.length > 0}
            aria-controls={resultId}
            aria-activedescendant={selection >= 0 ? resultId + "-" + selection : undefined}
            placeholder={content ? tx("输入要查找的文本") : tx("输入文件名或路径")}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onChange={(event) => {
              const value = event.target.value;
              setQueries((previous) => ({ ...previous, [mode]: value }));
              setSelectedKey("");
            }}
            onKeyDown={(event) => {
              if (composing || event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const next =
                  hits[
                    Math.max(
                      0,
                      Math.min(hits.length - 1, selection + (event.key === "ArrowDown" ? 1 : -1)),
                    )
                  ];
                if (next) setSelectedKey(hitKey(next));
              } else if (event.key === "Enter") {
                event.preventDefault();
                activate();
              }
            }}
          />
        </label>
        <div className="project-search-options">
          <button
            type="button"
            aria-label={tx("区分大小写")}
            aria-pressed={sensitive}
            title={tx("区分大小写")}
            onClick={() => {
              setSelectedKey("");
              setSensitive((value) => !value);
            }}
          >
            Aa
          </button>
          {content && (
            <>
              <button
                type="button"
                aria-label={tx("全词匹配")}
                aria-pressed={wholeWord}
                title={tx("全词匹配")}
                onClick={() => {
                  setSelectedKey("");
                  setWholeWord((value) => !value);
                }}
              >
                {tx("全词")}
              </button>
              <button
                type="button"
                aria-label={tx("正则表达式")}
                aria-pressed={regex}
                title={tx("正则表达式")}
                onClick={() => {
                  setSelectedKey("");
                  setRegex((value) => !value);
                }}
              >
                .*
              </button>
            </>
          )}
          <button
            type="button"
            aria-expanded={showMask}
            title={mask || undefined}
            onClick={() => {
              setShowMask((value) => !value);
              if (!showMask) requestAnimationFrame(() => maskInput.current?.focus());
            }}
          >
            {mask ? tx("文件筛选") : tx("全部文件")} <span aria-hidden="true">▾</span>
          </button>
        </div>
        {showMask && (
          <input
            className="project-search-mask"
            ref={maskInput}
            aria-label={tx("文件筛选")}
            placeholder={tx("例如 *.py,*.md")}
            value={mask}
            maxLength={500}
            onChange={(event) => {
              setSelectedKey("");
              setMask(event.target.value);
            }}
          />
        )}
      </div>
      <div className="project-search-modes" role="group" aria-label={tx("搜索方式")}>
        <button type="button" aria-pressed={content} onClick={() => changeMode("content")}>
          {tx("内容")}
        </button>
        <button type="button" aria-pressed={!content} onClick={() => changeMode("name")}>
          {tx("文件名")}
        </button>
      </div>
      <div
        ref={panes}
        className="project-search-panes"
        style={
          split === undefined
            ? undefined
            : { gridTemplateRows: `minmax(32px, ${split}fr) 8px minmax(32px, ${1 - split}fr)` }
        }
      >
        <section ref={resultsPane} id={resultsPaneId} aria-label={tx("结果")}>
          <div className="project-search-pane-title">
            <strong>{tx("结果")}</strong>
            <span role="status">
              {pending && tx("正在搜索…")}
              {!pending && current?.summary?.partial && tx("部分结果")}
              {hits.length > 0 && (pending || current?.summary?.partial) && " · "}
              {hits.length > 0 &&
                (content
                  ? tx("{p0} 个匹配行 · {p1} 个文件", { p0: hits.length, p1: fileCount })
                  : tx("{p0} 个文件", { p0: hits.length }))}
            </span>
          </div>
          <div
            className="project-search-results"
            id={resultId}
            role="listbox"
            aria-label={tx("结果")}
            aria-busy={pending}
          >
            {hits.map(resultRow)}
          </div>
          {!hits.length && !pending && !current?.error && (
            <p className="project-search-message">
              {current?.summary?.partial
                ? tx("已达到搜索上限，请缩小搜索范围。")
                : current?.summary
                  ? tx("没有匹配的文件。")
                  : content
                    ? tx("输入文本以搜索项目。")
                    : tx("输入文件名或路径")}
            </p>
          )}
          {current?.error && (
            <p role="alert" className="project-search-message">
              {localizeMessage(current.error)}
            </p>
          )}
          {scopeError && (
            <p role="alert" className="project-search-message">
              {tx("无法保存搜索范围：{p0}", { p0: localizeMessage(scopeError) })}
            </p>
          )}
          {!!current?.summary?.skipped && (
            <p className="project-search-message">
              {tx("已跳过 {p0} 个过大或无法读取的文件。", { p0: current.summary.skipped })}
            </p>
          )}
        </section>
        <div
          ref={divider}
          className="project-search-divider"
          role="separator"
          tabIndex={0}
          aria-label={tx("调整结果和预览区域大小")}
          title={tx("调整结果和预览区域大小")}
          aria-orientation="horizontal"
          aria-controls={`${resultsPaneId} ${previewPaneId}`}
          aria-valuenow={split === undefined ? undefined : Math.round(split * 100)}
          {...dragHandle("split")}
        />
        <section id={previewPaneId} aria-label={tx("预览")} className="project-search-preview">
          <div className="project-search-pane-title">
            <div className="project-search-preview-title">
              <strong>{selected ? basename(selected.path) : tx("预览")}</strong>
              {selected && (
                <span className="project-search-location" title={selected.path}>
                  {selected.path}
                  {selected.line > 0 && ":" + selected.line}
                </span>
              )}
            </div>
            <span>{tx("只读预览")}</span>
          </div>
          {selected && (
            <>
              {currentPreview?.data?.changed ? (
                <p className="project-search-message" role="status">
                  {tx("文件内容已变化，请重新搜索。")}{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKey("");
                      setRevision((value) => value + 1);
                    }}
                  >
                    {tx("重新搜索")}
                  </button>
                </p>
              ) : currentPreview?.data ? (
                <PreviewCode
                  lines={currentPreview.data.lines}
                  selectedLine={selected.line}
                  parser={parserFor(previewLanguage)}
                  style={style}
                />
              ) : (
                <p className="project-search-message" role="status">
                  {currentPreview?.error
                    ? localizeMessage(currentPreview.error)
                    : tx("正在读取预览…")}
                </p>
              )}
            </>
          )}
        </section>
      </div>
      <footer className="project-search-footer">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> {tx("选择结果")}
        </span>
        <span>
          <kbd>{tx("回车")}</kbd> {tx("打开")}
        </span>
        <span>
          <kbd>{tx("退出键")}</kbd> {tx("关闭")}
        </span>
        <button
          type="button"
          className="primary"
          disabled={!selected || !!currentPreview?.data?.changed}
          onClick={activate}
        >
          {tx("在编辑器中打开")}
        </button>
      </footer>
      <button
        type="button"
        className="project-search-resize"
        aria-label={tx("调整项目搜索窗口大小")}
        title={tx("调整项目搜索窗口大小")}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
        {...dragHandle("resize")}
      />
    </dialog>
  );
}
