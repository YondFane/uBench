import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { createPortal } from "react-dom";
import {
  CommitGraphLayout,
  type GraphRow,
  type HistoryMode,
  type HistoryState,
} from "../lib/git-history";
import { tx } from "../lib/i18n";
import type { GitCommit } from "./GitHistoryDock";
import { ToolbarIcon } from "./SidebarIcon";

type Display = { mode: HistoryMode; expanded: boolean };
let display: Display = { mode: "topo", expanded: false };
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useHistoryDisplay() {
  return useSyncExternalStore(
    subscribe,
    () => display,
    () => display,
  );
}

function Popup({
  anchor,
  close,
  tooltip = false,
  children,
}: {
  anchor: HTMLElement;
  close: () => void;
  tooltip?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const rect = anchor.getBoundingClientRect();
    el.style.left =
      Math.max(6, Math.min(rect.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 6)) +
      "px";
    el.style.top =
      (rect.bottom + el.offsetHeight + 6 > window.innerHeight
        ? Math.max(6, rect.top - el.offsetHeight - 4)
        : rect.bottom + 4) + "px";
    if (!tooltip)
      (
        el.querySelector<HTMLElement>('[aria-checked="true"]') ?? el.querySelector("button")
      )?.focus();
  }, [anchor, tooltip, tooltip ? children : null]);
  useEffect(() => {
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
    };
    // A delayed list scroll after a jump must not dismiss a stationary toolbar menu.
    // 跨页跳转后延迟到达的列表滚动事件不应关闭位置未变的工具栏菜单。
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(anchor)) close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [anchor, close]);
  return createPortal(
    <div
      ref={ref}
      className={tooltip ? "context-menu git-graph-tooltip" : "context-menu git-graph-options"}
      role={tooltip ? "tooltip" : "group"}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          const options = Array.from(e.currentTarget.querySelectorAll("button"));
          if (!options.length) return;
          e.preventDefault();
          e.stopPropagation();
          const current = options.indexOf(document.activeElement as HTMLButtonElement);
          options[
            (current + (e.key === "ArrowUp" ? -1 : 1) + options.length) % options.length
          ].focus();
        }
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
          anchor.focus();
        }
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function HistoryDisplayButton() {
  const settings = useHistoryDisplay();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const modes: [HistoryMode, string][] = [
    ["topo", tx("拓扑顺序")],
    ["linear", tx("线性化合并")],
    ["first", tx("仅第一父提交")],
  ];
  function update(next: Display) {
    display = next;
    listeners.forEach((notify) => notify());
    anchor?.focus();
    setAnchor(null);
  }
  return (
    <>
      <button
        className="git-graph-settings toolbar-icon-button"
        type="button"
        aria-expanded={!!anchor}
        data-active={settings.mode !== "topo" || settings.expanded || undefined}
        aria-label={tx("提交图设置")}
        title={tx("提交图设置") + " · " + modes.find(([m]) => m === settings.mode)![1]}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <ToolbarIcon name="settings" />
      </button>
      {anchor && (
        <Popup anchor={anchor} close={() => setAnchor(null)}>
          <div role="radiogroup" aria-label={tx("历史显示方式")}>
            {modes.map(([mode, label]) => (
              <button
                type="button"
                key={mode}
                role="radio"
                aria-checked={mode === settings.mode}
                onClick={() => update({ ...settings, mode })}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            role="checkbox"
            aria-checked={settings.expanded}
            onClick={() => update({ ...settings, expanded: !settings.expanded })}
          >
            {tx("显示长连线")}
          </button>
        </Popup>
      )}
    </>
  );
}

const colors = ["#78b85b", "#d6a04a", "#728ee5", "#b778cf", "#54b7af", "#d87878"];
const color = (i: number) => colors[i % colors.length];
const x = (lane: number) => lane * 16 + 12;
function laneSvg(row: GraphRow, height: number, width: number, merge: boolean) {
  const mid = height / 2;
  return (
    <svg className="commit-graph" width={width} height={height} aria-hidden="true">
      {row.continuations.map((edge) => (
        <path
          key={edge.from}
          d={`M ${x(edge.from)} 0 V ${mid} L ${x(edge.to)} ${height}`}
          fill="none"
          stroke={color(edge.color)}
        />
      ))}
      {row.incoming && <path d={`M ${x(row.lane)} 0 V ${mid}`} stroke={color(row.color)} />}
      {row.parents.map((edge) => (
        <path
          key={edge.lane}
          d={`M ${x(row.lane)} ${mid} L ${x(edge.lane)} ${height}`}
          stroke={color(edge.color)}
        />
      ))}
      <circle cx={x(row.lane)} cy={mid} r={merge ? 4 : 3} fill={color(row.color)} />
    </svg>
  );
}

function JumpArrow({
  directory,
  ids,
  up,
  lookup,
  jump,
}: {
  directory: string;
  ids: string[];
  up: boolean;
  lookup: (id: string) => GitCommit | undefined;
  jump: (id: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [hover, setHover] = useState<HTMLButtonElement | null>(null);
  const [preview, setPreview] = useState<GitCommit | null>();
  const id = ids.length === 1 ? ids[0] : undefined;
  const loaded = id ? lookup(id) : undefined;
  useEffect(() => {
    if (!hover || !id || loaded || preview?.id === id) return;
    let active = true;
    const timer = window.setTimeout(() => {
      invoke<GitCommit[]>("git_history", { directory, skip: 0, reference: id, maxCount: 1 }).then(
        (rows) => {
          if (active) setPreview(rows[0]?.id === id ? rows[0] : null);
        },
        () => {
          if (active) setPreview(null);
        },
      );
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [directory, hover, id, loaded, preview?.id]);
  const describe = (id: string) => {
    const target = lookup(id) ?? (preview?.id === id ? preview : null);
    return (
      id.slice(0, 8) +
      " · " +
      (target
        ? target.subject + " · " + target.author
        : preview === null
          ? tx("无法预览提交")
          : hover
            ? tx("正在读取…")
            : tx("加载更早的提交"))
    );
  };
  const label =
    (up ? tx("跳转到子提交") : tx("跳转到父提交")) +
    " · " +
    (ids.length === 1 ? describe(ids[0]) : tx("{p0} 个提交", { p0: ids.length }));
  return (
    <>
      <button
        type="button"
        className="git-graph-arrow"
        data-up={up}
        aria-label={label}
        onMouseEnter={(e) => setHover(e.currentTarget)}
        onMouseLeave={() => setHover(null)}
        onFocus={(e) => setHover(e.currentTarget)}
        onBlur={() => setHover(null)}
        onClick={(e) => {
          setHover(null);
          if (ids.length === 1) jump(ids[0]);
          else setAnchor(anchor ? null : e.currentTarget);
        }}
      >
        <svg
          width="14"
          height="18"
          viewBox="0 0 14 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M7 1v14m-5-5 5 5 5-5" />
        </svg>
      </button>
      {hover && !anchor && (
        <Popup tooltip anchor={hover} close={() => setHover(null)}>
          {label}
        </Popup>
      )}
      {anchor && (
        <Popup anchor={anchor} close={() => setAnchor(null)}>
          {ids.map((id) => (
            <button
              type="button"
              key={id}
              title={describe(id)}
              onClick={() => {
                setAnchor(null);
                jump(id);
              }}
            >
              {describe(id)}
            </button>
          ))}
        </Popup>
      )}
    </>
  );
}

function visibleRows(el: HTMLElement, height: number) {
  const overscan = 8;
  return {
    start: Math.max(0, Math.floor(el.scrollTop / height) - overscan),
    end: Math.ceil((el.scrollTop + (el.clientHeight || 480)) / height) + overscan,
  };
}
export function GitHistoryRows({
  directory,
  list,
  history,
  height,
  show,
  loadMore,
  select,
  menu,
  children,
}: {
  directory: string;
  list: RefObject<HTMLDivElement | null>;
  history: HistoryState<GitCommit>;
  height: 28 | 48;
  show: boolean;
  loadMore: () => void;
  select?: (index: number) => void;
  menu?: (item: GitCommit, row: HTMLButtonElement, x: number, y: number) => void;
  children: (commit: GitCommit, index: number, graph: ReactNode) => ReactNode;
}) {
  const { items, loading, more, error } = history;
  const { mode, expanded } = useHistoryDisplay();
  const graph = useMemo(() => new CommitGraphLayout(mode, expanded), [mode, expanded]);
  if (show) graph.update(items, more);
  const [windowRange, setWindowRange] = useState({ start: 0, end: 32 });
  const [pending, jump] = useState<string>();
  const [missing, setMissing] = useState<string>();
  const [focus, setFocus] = useState<number>();
  useEffect(() => {
    const el = list.current!;
    function measure() {
      const { start, end } = visibleRows(el, height);
      setWindowRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    }
    measure();
    el.addEventListener("scroll", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [list, height, items.length]);
  const start = Math.min(windowRange.start, Math.max(0, items.length - 1));
  const end = Math.min(windowRange.end, items.length);
  useLayoutEffect(() => {
    if (!items.length || !show) {
      jump(undefined);
      setMissing(undefined);
      return;
    }
    if (!pending) return;
    const index = graph.indexOf(pending);
    if (index === undefined) {
      if (loading) return;
      if (more && !error) {
        loadMore();
        return;
      }
      if (!error) setMissing(pending);
    } else {
      const el = list.current!;
      el.scrollTop = Math.max(0, index * height - (el.clientHeight - height) / 2);
      el.scrollLeft = 0;
      setWindowRange(visibleRows(el, height));
      select?.(index);
      setFocus(index);
      setMissing(undefined);
    }
    jump(undefined);
  }, [pending, items, show, graph, loading, more, error, list, height, loadMore, select]);
  useLayoutEffect(() => {
    if (focus === undefined) return;
    const el = list.current?.querySelectorAll<HTMLButtonElement>(".git-commit")[focus - start];
    if (el) {
      el.focus({ preventScroll: true });
      setFocus(undefined);
    }
  }, [focus, start, list]);
  const lookup = (id: string) => items[graph.indexOf(id) ?? -1];
  return (
    <>
      {pending && (
        <div className="git-graph-progress" role="status">
          {tx("正在定位提交…")}{" "}
          <button type="button" onClick={() => jump(undefined)}>
            {tx("取消")}
          </button>
        </div>
      )}
      {missing && (
        <div className="git-graph-progress" role="status">
          {tx("当前历史中找不到提交 {p0}", { p0: missing.slice(0, 8) })}{" "}
          <button onClick={() => setMissing(undefined)}>{tx("关闭")}</button>
        </div>
      )}
      {start > 0 && <div aria-hidden style={{ height: start * height }} />}
      {items.slice(start, end).map((item, offset) => {
        const i = start + offset;
        const row = show ? graph.row(i) : null;
        const arrows = row ? Number(row.up.length > 0) + Number(row.down.length > 0) : 0;
        const width = row ? Math.max(graph.reserve * 16, row.width * 16 + arrows * 20) + 8 : 0;
        const content = children(
          item,
          i,
          row ? laneSvg(row, height, width, item.parents.length > 1) : null,
        );
        if (!arrows || !row) return <Fragment key={item.id}>{content}</Fragment>;
        const context = (event: React.MouseEvent<HTMLDivElement>) => {
          if (!menu || !event.currentTarget.contains(event.target as Node)) return;
          const button =
            event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(".git-commit");
          if (button) {
            event.preventDefault();
            menu(item, button, event.clientX, event.clientY);
          }
        };
        return (
          <div className="git-graph-row" key={item.id}>
            {content}
            <div
              className="git-graph-links"
              onContextMenu={context}
              onMouseDown={(event) => {
                if (event.button === 2) context(event);
              }}
              style={{ left: row.width * 16 + (height === 28 ? 8 : 20) }}
            >
              {!!row.up.length && (
                <JumpArrow directory={directory} ids={row.up} up lookup={lookup} jump={jump} />
              )}
              {!!row.down.length && (
                <JumpArrow
                  directory={directory}
                  ids={row.down}
                  up={false}
                  lookup={lookup}
                  jump={jump}
                />
              )}
            </div>
          </div>
        );
      })}
      {end < items.length && <div aria-hidden style={{ height: (items.length - end) * height }} />}
    </>
  );
}
