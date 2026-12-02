import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { NavigationDestination, UsageResults } from "../lib/code-navigation";
import { editorText, type FileData } from "../lib/file-document";
import { tx } from "../lib/i18n";
import { FileTypeIcon } from "./FileTypeIcon";
import { ToolbarIcon } from "./SidebarIcon";

type Scope = "all" | "project" | "dependencies";
type UsageFile = {
  key: string;
  path: string;
  locations: NavigationDestination[];
};
type Snippet = { text: string; offset: number };
const usageScopes = ["all", "project", "dependencies"] as const;

function groupFiles(locations: NavigationDestination[]) {
  const files = new Map<string, UsageFile>();
  for (const location of locations) {
    const key = location.source ?? location.path;
    const existing = files.get(key);
    if (existing) existing.locations.push(location);
    else files.set(key, { key, path: location.path, locations: [location] });
  }
  const project: UsageFile[] = [];
  const dependencies: UsageFile[] = [];
  for (const file of files.values()) {
    (file.locations[0].source ? dependencies : project).push(file);
  }
  return { project, dependencies };
}

function sourceSnippet(line: string, character: number): Snippet {
  const trimOffset = line.length - line.trimStart().length;
  let offset = character - trimOffset > 220 ? character - 60 : trimOffset;
  if (offset > 0 && /[\udc00-\udfff]/.test(line[offset] ?? "")) offset--;
  return { text: line.slice(offset, offset + 280).trimEnd(), offset };
}

function HighlightedSnippet({
  snippet,
  location,
  symbol,
}: {
  snippet: Snippet;
  location: NavigationDestination;
  symbol: string;
}) {
  const start = location.range.start.character - snippet.offset;
  const rangeEnd =
    location.range.end.line === location.range.start.line
      ? location.range.end.character - snippet.offset
      : start + symbol.length;
  const end =
    rangeEnd === start && snippet.text.startsWith(symbol, start) ? start + symbol.length : rangeEnd;
  return (
    <code title={snippet.text}>
      {start >= 0 && start < snippet.text.length && end > start ? (
        <>
          {snippet.text.slice(0, start)}
          <mark>{snippet.text.slice(start, end)}</mark>
          {snippet.text.slice(end)}
        </>
      ) : (
        snippet.text
      )}
    </code>
  );
}

function UsageFileRows({
  file,
  symbol,
  visible,
  selected,
  disabled,
  pick,
}: {
  file: UsageFile;
  symbol: string;
  visible: boolean;
  selected?: string;
  disabled: boolean;
  pick: (key: string, location: NavigationDestination) => void;
}) {
  const { source, session } = file.locations[0];
  const [open, setOpen] = useState(!source);
  const [snippets, setSnippets] = useState<Snippet[] | null>();
  const loading = useRef<Promise<Snippet[] | null> | undefined>(undefined);
  const sourceNeeded = !!(source && session && file.locations.some((item) => !item.preview));
  useEffect(() => {
    if (!visible || !open || !sourceNeeded || snippets !== undefined) return;
    let active = true;
    loading.current ??= invoke<FileData>("navigation_source", { session, source }).then(
      (fileData) => {
        const lines = editorText(fileData.text).split("\n");
        return file.locations.map(({ range }) =>
          sourceSnippet(lines[range.start.line] ?? "", range.start.character),
        );
      },
      () => null,
    );
    void loading.current.then((result) => {
      if (active) setSnippets(result);
    });
    return () => {
      active = false;
    };
  }, [visible, open, sourceNeeded, snippets, session, source, file]);
  const parts = file.path.split(/[\\/]/).filter(Boolean);
  const name = parts.pop() ?? file.path;
  const folder = parts.join("/");
  return (
    <div className="usage-file-group" hidden={!visible}>
      <button
        type="button"
        className="usage-file-heading"
        title={file.path}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="usage-chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <FileTypeIcon filename={name} />
        <strong>{name}</strong>
        <span className="usage-count">{file.locations.length}</span>
        {folder && <span className="usage-path">{folder}</span>}
      </button>
      {open &&
        file.locations.map((location, index) => {
          const { line, character } = location.range.start;
          const key = JSON.stringify([file.key, line, character]);
          const snippet = location.preview
            ? { text: location.preview, offset: location.preview_offset ?? 0 }
            : snippets?.[index];
          return (
            <button
              key={key}
              type="button"
              className="usage-row"
              data-usage-row=""
              title={`${file.path}:${line + 1}:${character + 1}`}
              aria-pressed={selected === key}
              disabled={disabled}
              onClick={() => pick(key, location)}
            >
              <span className="usage-position">
                {line + 1}:{character + 1}
              </span>
              <span className="usage-code">
                {snippet?.text ? (
                  <HighlightedSnippet snippet={snippet} location={location} symbol={symbol} />
                ) : (
                  <span className="usage-unavailable">
                    {sourceNeeded && snippets === undefined
                      ? tx("正在读取源码…")
                      : source
                        ? tx("源码不可用")
                        : tx("代码片段不可用")}
                  </span>
                )}
              </span>
            </button>
          );
        })}
    </div>
  );
}

export function CodeUsageDock({
  results,
  visible,
  collapsed,
  disabled,
  onToggle,
  onClose,
  onOpen,
}: {
  results: UsageResults;
  visible: boolean;
  collapsed: boolean;
  disabled: boolean;
  onToggle: () => void;
  onClose: () => void;
  onOpen: (target: NavigationDestination) => void;
}) {
  const groups = useMemo(() => groupFiles(results.locations), [results.locations]);
  const [scope, setScope] = useState<Scope>("all");
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [dependenciesOpen, setDependenciesOpen] = useState(groups.project.length === 0);
  const [selected, setSelected] = useState<string>();
  const panel = useRef<HTMLElement>(null);
  const counts = {
    all: results.locations.length,
    project: groups.project.reduce((count, file) => count + file.locations.length, 0),
    dependencies: groups.dependencies.reduce((count, file) => count + file.locations.length, 0),
  };
  const labels = { all: tx("全部"), project: tx("项目内"), dependencies: tx("依赖") };
  const collapsedLabel = collapsed ? tx("展开用法面板") : tx("收起用法面板");

  useEffect(() => {
    if (!visible || !panel.current) return;
    const candidates = [
      ...panel.current.querySelectorAll<HTMLButtonElement>(
        ".usage-row:not(:disabled), .usage-file-heading",
      ),
    ].filter((button) => !button.closest("[hidden]"));
    const target =
      candidates.find((button) => button.getAttribute("aria-pressed") === "true") ??
      candidates.find((button) => button.hasAttribute("data-usage-row")) ??
      candidates[0] ??
      panel.current.querySelector<HTMLButtonElement>(".usage-dock-filters button");
    target?.focus();
  }, [visible]);

  function resultsKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !(event.target instanceof HTMLButtonElement) ||
      !event.target.hasAttribute("data-usage-row")
    )
      return;
    const rows = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-usage-row]"),
    ].filter((row) => !row.disabled && !row.closest("[hidden]"));
    const index = rows.indexOf(event.target);
    const next =
      event.key === "ArrowDown"
        ? rows[index + 1]
        : event.key === "ArrowUp"
          ? rows[index - 1]
          : event.key === "Home"
            ? rows[0]
            : event.key === "End"
              ? rows.at(-1)
              : undefined;
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <section ref={panel} className="code-usage-dock" hidden={!visible} aria-label={tx("查找用法")}>
      <header className="usage-dock-header">
        <strong>{tx("查找用法")}</strong>
        {results.symbol && <code title={results.symbol}>{results.symbol}</code>}
        <span className="usage-count" role="status">
          {tx("{p0} 处用法 · {p1} 个文件", {
            p0: counts.all,
            p1: groups.project.length + groups.dependencies.length,
          })}
        </span>
        {!collapsed && (
          <div className="usage-dock-filters" role="group" aria-label={tx("用法范围")}>
            {usageScopes.map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={scope === value}
                onClick={() => {
                  setScope(value);
                  if (value === "project") setProjectsOpen(true);
                  if (value === "dependencies") setDependenciesOpen(true);
                }}
              >
                {labels[value]}
              </button>
            ))}
          </div>
        )}
        <div className="usage-dock-actions">
          <button
            type="button"
            className="icon-button"
            aria-label={collapsedLabel}
            title={collapsedLabel}
            aria-expanded={!collapsed}
            onClick={onToggle}
          >
            <span className="usage-chevron" aria-hidden="true">
              {collapsed ? "▴" : "▾"}
            </span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={tx("关闭用法面板")}
            title={tx("关闭用法面板")}
            onClick={onClose}
          >
            <ToolbarIcon name="close" />
          </button>
        </div>
      </header>
      <div className="usage-dock-results" hidden={collapsed} onKeyDown={resultsKeys}>
        <div className="usage-columns" aria-hidden="true">
          <span>{tx("文件")}</span>
          <span>{tx("位置")}</span>
          <span>{tx("代码")}</span>
        </div>
        {results.truncated && <p role="status">{tx("结果较多，已显示前 1,500 处。")}</p>}
        {counts[scope] === 0 && <p>{tx("此范围内没有找到用法。")}</p>}
        {(["project", "dependencies"] as const).map((kind) => {
          const inScope = scope === "all" || scope === kind;
          const open = kind === "project" ? projectsOpen : dependenciesOpen;
          const setOpen = kind === "project" ? setProjectsOpen : setDependenciesOpen;
          if (!groups[kind].length) return null;
          return (
            <section key={kind} hidden={!inScope} aria-label={labels[kind]}>
              <button
                type="button"
                className="usage-scope-heading"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                <span className="usage-chevron" aria-hidden="true">
                  {open ? "▾" : "▸"}
                </span>
                <strong>{labels[kind]}</strong>
                <span className="usage-count">{counts[kind]}</span>
              </button>
              {groups[kind].map((file) => (
                <UsageFileRows
                  key={file.key}
                  file={file}
                  symbol={results.symbol}
                  visible={visible && !collapsed && inScope && open}
                  selected={selected}
                  disabled={disabled}
                  pick={(key, target) => {
                    setSelected(key);
                    onOpen(target);
                  }}
                />
              ))}
            </section>
          );
        })}
      </div>
    </section>
  );
}
