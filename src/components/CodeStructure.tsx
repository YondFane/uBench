import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  currentStructureSymbol,
  readCodeStructure,
  structureLanguage,
  structureRange,
  type StructureKind,
  type StructureSymbol,
} from "../lib/code-structure";
import { fileHighlightLimit } from "../lib/file-code";
import { openFilePath, type CodeRange, type OpenFile } from "../lib/file-document";
import { tx } from "../lib/i18n";
import { FileTypeIcon } from "./FileTypeIcon";
import { SidebarIcon, ToolbarIcon } from "./SidebarIcon";

const glyphs: Record<StructureKind, string> = {
  class: "C",
  interface: "I",
  enum: "E",
  type: "T",
  function: "ƒ",
  method: "m",
  field: "v",
};

function visibleSymbols(
  symbols: StructureSymbol[],
  query: string,
  alphabetical: boolean,
): StructureSymbol[] {
  const matching: StructureSymbol[] = [];
  for (const symbol of symbols) {
    const matches = symbol.name.toLowerCase().includes(query);
    const children = visibleSymbols(symbol.children, matches ? "" : query, alphabetical);
    if (matches || children.length) {
      matching.push({ ...symbol, children });
    }
  }
  if (alphabetical) matching.sort((a, b) => a.name.localeCompare(b.name) || a.from - b.from);
  return matching;
}

export function CodeStructure({
  file,
  caret,
  blocked,
  onJump,
  onClose,
}: {
  file: OpenFile | null;
  caret?: number;
  blocked: boolean;
  onJump: (file: OpenFile, range: CodeRange) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [alphabetical, setAlphabetical] = useState(false);
  const [folded, setFolded] = useState<{ id: number; keys: Set<string> }>();
  const [parsed, setParsed] = useState<{
    id: number;
    text: string;
    result?: Awaited<ReturnType<typeof readCodeStructure>>;
  }>();
  const filterField = useRef<HTMLInputElement>(null);
  const tree = useRef<HTMLUListElement>(null);
  const id = file?.id;
  const text = file?.text;
  const path = file?.path;
  const supported = file?.kind === "text" && structureLanguage(file.path);
  const tooLarge = supported && (text?.length ?? 0) > fileHighlightLimit;
  const labels: Record<StructureKind, string> = {
    class: tx("类"),
    interface: tx("接口"),
    enum: tx("枚举"),
    type: tx("类型"),
    function: tx("函数"),
    method: tx("方法"),
    field: tx("成员字段"),
  };

  useEffect(() => {
    filterField.current?.focus();
  }, []);

  useEffect(() => {
    if (!supported || tooLarge || id === undefined || text === undefined || !path) return;
    let disposed = false;
    const timer = window.setTimeout(() => {
      void readCodeStructure(path, text).then(
        (result) => {
          if (!disposed) setParsed({ id, text, result });
        },
        () => {
          if (!disposed) setParsed({ id, text });
        },
      );
    }, 100);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [id, path, text, supported, tooLarge]);

  const query = filter.trim().toLowerCase();
  const snapshot = parsed?.id === id ? parsed : undefined;
  const fresh = snapshot?.text === text;
  const children = useMemo(
    () =>
      supported && !tooLarge && snapshot?.result
        ? visibleSymbols(snapshot.result.symbols, query, alphabetical)
        : [],
    [supported, tooLarge, snapshot, query, alphabetical],
  );
  const active = fresh && caret !== undefined ? currentStructureSymbol(children, caret) : undefined;
  const activePosition = active?.nameFrom;

  useEffect(() => {
    tree.current
      ?.querySelector('[aria-current="location"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [id, activePosition]);

  function treeKeys(event: KeyboardEvent<HTMLUListElement>) {
    if (!(event.target instanceof HTMLButtonElement) || !event.target.matches(".structure-symbol"))
      return;
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const buttons = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(".structure-symbol:enabled"),
    ];
    const index = buttons.indexOf(event.target);
    const direction = event.key === "ArrowUp" ? -1 : 1;
    const next =
      event.key === "Home"
        ? buttons[0]
        : event.key === "End"
          ? buttons.at(-1)
          : buttons[index + direction];
    event.preventDefault();
    next?.focus();
  }

  function branch(items: StructureSymbol[], parent = ""): ReactNode {
    return items.map((item, index) => {
      const key = `${parent}/${JSON.stringify([item.kind, item.name, item.signature])}`;
      const hasChildren = item.children.length > 0;
      const expanded = !!query || folded?.id !== id || !folded?.keys.has(key);
      const selected =
        active === item ||
        (!expanded && active && item.from <= active.from && active.to <= item.to);
      const description = item.name + item.signature;
      return (
        <li key={`${key}:${index}`}>
          <div className="structure-row" data-current={selected || undefined}>
            {hasChildren ? (
              <button
                type="button"
                className="structure-disclosure"
                aria-label={
                  expanded ? tx("收起 {p0}", { p0: item.name }) : tx("展开 {p0}", { p0: item.name })
                }
                aria-expanded={expanded}
                disabled={!!query}
                onClick={() => {
                  if (id === undefined) return;
                  setFolded((previous) => {
                    const keys = new Set(previous?.id === id ? previous.keys : []);
                    if (!keys.delete(key)) keys.add(key);
                    return { id, keys };
                  });
                }}
              >
                <SidebarIcon name="chevron" />
              </button>
            ) : (
              <span className="structure-disclosure" aria-hidden="true" />
            )}
            <button
              type="button"
              className="structure-symbol"
              title={`${labels[item.kind]} · ${description}`}
              aria-current={selected ? "location" : undefined}
              disabled={blocked || !fresh}
              onClick={() => {
                if (fresh && file && snapshot?.result)
                  onJump(file, structureRange(snapshot.result.source, item));
              }}
            >
              <span className="structure-kind" data-kind={item.kind} aria-hidden="true">
                {glyphs[item.kind]}
              </span>
              <span className="structure-name">
                {item.name}
                <span>{item.signature}</span>
              </span>
            </button>
          </div>
          {hasChildren && expanded && <ul>{branch(item.children, key)}</ul>}
        </li>
      );
    });
  }

  let message = "";
  if (!file) message = tx("打开代码文件以查看结构。");
  else if (!supported) message = tx("此文件类型暂不支持结构视图。");
  else if (tooLarge) message = tx("此文件超过结构视图的大小上限（256 KB）。");
  else if (!snapshot) message = tx("正在读取文件结构…");
  else if (!snapshot.result) message = tx("无法读取文件结构。");
  else if (!children.length)
    message = query ? tx("没有匹配的声明。") : tx("此文件没有可显示的声明。");

  const name = path?.split(/[\\/]/).at(-1);
  return (
    <section id="code-structure" className="code-structure" aria-labelledby="code-structure-title">
      <header>
        <h2 id="code-structure-title">{tx("文件结构")}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={tx("关闭文件结构")}
          title={tx("关闭文件结构")}
          onClick={onClose}
        >
          <ToolbarIcon name="close" />
        </button>
      </header>
      {file && name && (
        <div className="structure-filename" title={openFilePath(file)}>
          <FileTypeIcon filename={name} />
          <span>{name}</span>
        </div>
      )}
      {supported && !tooLarge && (
        <div className="structure-controls">
          <input
            ref={filterField}
            type="search"
            aria-label={tx("筛选声明")}
            placeholder={tx("筛选声明")}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          <button
            type="button"
            aria-label={tx("按名称排序")}
            title={tx("按名称排序")}
            aria-pressed={alphabetical}
            onClick={() => setAlphabetical(!alphabetical)}
          >
            {tx("A–Z")}
          </button>
        </div>
      )}
      {message ? (
        <p role="status">{message}</p>
      ) : (
        <ul ref={tree} className="structure-tree" onKeyDown={treeKeys}>
          {branch(children)}
        </ul>
      )}
    </section>
  );
}
