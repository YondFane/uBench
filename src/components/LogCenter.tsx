import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx, localizeMessage } from "../lib/i18n";
import { displayLocalPath } from "../lib/file-target";
import {
  readServiceBook,
  serviceBookPrefix,
  serviceError,
  type ServiceBook,
} from "../lib/service-groups";
import type { Workspace } from "../lib/workspace";
import type { useRunTasks } from "../lib/useRunTasks";
import {
  blankFilter,
  exportLines,
  filterLines,
  levels,
  LogBuffer,
  logSources,
  otherWorkspaceRuns,
  logUrl,
  sourceLocation,
  type Filters,
  type Level,
  type LogBatch,
  type LogLine,
} from "../lib/log-center";
import { ToolbarIcon } from "./SidebarIcon";

import { useOptionalDesk, useResource } from "./workbench/Bridge";
import { relativeRunDirectory } from "../lib/useProjectRunSummary";
import { extractTrace, incident, matchesTrace, redact } from "../lib/workbench/context";
import type { LogSample } from "../lib/workbench/types";
function logError(e: unknown) {
  switch (String(e)) {
    case "SERVICE_EXPORT_LIMIT":
      return tx("导出内容超过 8 MiB，请缩小筛选范围。");
    case "SERVICE_EXPORT_FAILED":
      return tx("导出失败，请检查保存位置和文件权限。");
    case "SERVICE_LOG_READ":
      return tx("无法读取后台服务日志，请检查服务状态。");
    case "SERVICE_SOURCE":
      return tx("未在项目内找到唯一匹配的源文件。");
    default:
      return serviceError(e);
  }
}
function timeOf(ms: number) {
  const d = new Date(ms);
  return (
    [d.getHours(), d.getMinutes(), d.getSeconds()]
      .map((n) => String(n).padStart(2, "0"))
      .join(":") +
    "." +
    String(d.getMilliseconds()).padStart(3, "0")
  );
}
function localLines(lines: LogLine[], foreign: ReadonlySet<string> | null) {
  if (!foreign) return [];
  return foreign.size ? lines.filter((line) => !foreign.has(line.source.key)) : lines;
}
const rowHeight = 27;
type Props = {
  active: boolean;
  workspace: Workspace | null;
  runTasks: ReturnType<typeof useRunTasks>;
  book: ServiceBook;
  filter?: { group?: string; service?: string; trace?: string };
  source: (root: string, path: string, line: number) => void;
  openUrl: (url: string) => void;
};
export function LogCenter({ active, workspace, runTasks, book, filter, source, openUrl }: Props) {
  const [buffer] = useState(() => new LogBuffer());
  const decoding = useRef(false);
  const [received, setLines] = useState<LogLine[]>([]);
  const [saved, setPinned] = useState<LogLine[]>([]);
  const [stars, setStars] = useState(false);
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(true);
  const [errors, setErrors] = useState("");
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [opening, setOpening] = useState(false);
  const [selected, setSelected] = useState<LogLine>();
  const [filters, setFilters] = useState<Filters>(blankFilter);
  const [showTime, setShowTime] = useState(false);
  const [position, setPosition] = useState({ top: 0, height: 520 });
  const list = useRef<HTMLDivElement>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    function reload(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(serviceBookPrefix)) setRevision((v) => v + 1);
    }
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, []);
  const foreign = useMemo(() => {
    try {
      return otherWorkspaceRuns(workspace, (id) =>
        readServiceBook(localStorage.getItem(serviceBookPrefix + id)),
      );
    } catch {
      return null;
    }
  }, [workspace, revision, active]);
  const lines = useMemo(() => localLines(received, foreign), [received, foreign]);
  const pinned = useMemo(() => localLines(saved, foreign), [saved, foreign]);
  useLayoutEffect(() => {
    if (selected && (!foreign || foreign.has(selected.source.key))) setSelected(undefined);
  }, [selected, foreign]);
  const sources = useMemo(
    () => (foreign ? logSources(runTasks.tasks, workspace, book, foreign) : []),
    [runTasks.tasks, workspace, book, foreign],
  );
  // Never render or share the previous service's rows under a new service label.
  // 切换服务或分组时立即收窄范围，避免在新标题下显示或分享原服务日志。
  const deferred = useDeferredValue(filters);
  const viewFilter =
    filters.group !== deferred.group ||
    filters.service !== deferred.service ||
    filters.trace !== deferred.trace
      ? filters
      : deferred;
  const visible = useMemo(
    () => filterLines(stars ? pinned : lines, viewFilter),
    [lines, pinned, stars, viewFilter],
  );
  const choices = useMemo(() => {
    const all = new Map(
      sources.filter((s) => !filters.group || s.group === filters.group).map((s) => [s.key, s]),
    );
    for (const line of [...lines, ...pinned])
      if (!all.has(line.source.key) && (!filters.group || line.source.group === filters.group))
        all.set(line.source.key, line.source);
    return [...all.values()];
  }, [sources, filters.group, pinned, lines]);
  const bookmarks = useMemo(() => new Set(pinned.map((l) => l.id)), [pinned]);
  function change(patch: Partial<Filters>) {
    setFilters((old) => ({ ...old, ...patch }));
    setSelected(undefined);
    setFollow(true);
  }
  useLayoutEffect(() => {
    if (filter) {
      change({
        ...blankFilter,
        group: filter.group ?? "",
        service: filter.service ?? "",
        trace: filter.trace ?? "",
      });
      setStars(false);
    }
  }, [filter]);
  useEffect(() => {
    if (filters.group && !book.groups.some((g) => g.id === filters.group))
      change({ group: "", service: "" });
  }, [book, filters.group]);
  useEffect(() => {
    if (!active || paused || !runTasks.ready) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    async function poll() {
      if (disposed || reading || document.hidden) return;
      clearTimeout(timer);
      if (decoding.current) {
        timer = setTimeout(poll, 50);
        return;
      }
      const cursors = buffer.cursors(sources);
      if (!cursors.length) {
        setErrors("");
        return;
      }
      reading = true;
      let delay = 500;
      try {
        const batch = await invoke<LogBatch[]>("service_logs", { cursors });
        if (disposed) return;
        decoding.current = true;
        try {
          if (await buffer.receive(sources, batch)) setLines(buffer.snapshot());
        } finally {
          decoding.current = false;
        }
        if (disposed) return;
        setErrors(
          batch
            .filter((b) => b.error)
            .map((b) => localizeMessage(b.error))
            .join("\n"),
        );
      } catch (e) {
        if (!disposed) setErrors(logError(e));
        delay = 2500;
      } finally {
        reading = false;
        if (!disposed && !document.hidden) timer = setTimeout(poll, delay);
      }
    }
    const resume = () => void poll();
    document.addEventListener("visibilitychange", resume);
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [active, paused, sources, runTasks.ready, buffer]);
  useLayoutEffect(() => {
    if (!active || !list.current) return;
    const root = list.current;
    const size = () => {
      if (follow) root.scrollTop = root.scrollHeight;
      setPosition({ height: root.clientHeight, top: root.scrollTop });
    };
    size();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(size);
    observer.observe(root);
    return () => observer.disconnect();
  }, [active, follow, !!selected]);
  useLayoutEffect(() => {
    if (!active || !list.current || !follow) return;
    const root = list.current;
    root.scrollTop = root.scrollHeight;
    const top = root.scrollTop;
    setPosition((old) => (old.top === top ? old : { ...old, top }));
  }, [active, visible, follow]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  function pin(line: LogLine) {
    if (bookmarks.has(line.id)) {
      setPinned((old) => old.filter((v) => v.id !== line.id));
      if (stars && selected === line) setSelected(undefined);
    } else if (saved.length >= 100) setNotice(tx("本次运行最多可收藏 100 行日志。"));
    else setPinned((old) => [...old, line].sort((a, b) => a.time - b.time));
  }
  async function save() {
    setExporting(true);
    try {
      const ok = await invoke<boolean>("service_export", { data: exportLines(visible) });
      if (ok) setNotice(tx("已导出筛选结果。"));
    } catch (e) {
      setNotice(logError(e));
    } finally {
      setExporting(false);
    }
  }
  const url = selected && logUrl(selected.text);
  const location = selected && sourceLocation(selected.text, selected.source.root);
  async function reveal() {
    if (!selected || !location) return;
    setOpening(true);
    try {
      const directory = selected.source.root;
      const path = await invoke<string>("service_source", {
        directory,
        relative: location.relative,
      });
      source(directory, path, location.line);
    } catch (e) {
      setNotice(logError(e));
    } finally {
      setOpening(false);
    }
  }
  const desk = useOptionalDesk();
  const project = desk?.host.directory ?? "";
  const inScope = (root: string) => !!project && relativeRunDirectory(project, root) !== null;
  const toSample = (line: LogLine): LogSample => {
    const position = sourceLocation(line.text, line.source.root);
    const prefix = relativeRunDirectory(project, line.source.root);
    const ms = line.text.match(/\b(\d+(?:\.\d+)?)\s*ms\b/i);
    return {
      at: line.time,
      source: line.source.title,
      level: line.level,
      message: redact(line.text).slice(0, 2000),
      path: position
        ? (prefix && prefix !== "." ? prefix + "/" : "") + position.relative
        : undefined,
      line: position?.line,
      ms: ms ? Number(ms[1]) : undefined,
    };
  };
  const report = () => {
    const focused = selected ?? visible.at(-1);
    if (!focused || !inScope(focused.source.root)) return null;
    const trace = focused.trace || extractTrace(focused.text);
    const sample = toSample(focused);
    const related = visible.filter(
      (line) =>
        inScope(line.source.root) &&
        (trace
          ? line.trace === trace || matchesTrace(line.text, trace)
          : line.source.key === focused.source.key),
    );
    return incident({
      page: "logs",
      title: sample.source,
      trace,
      body: sample.message,
      logs: related.slice(-180).map(toSample),
      at: sample.at,
      path: sample.path,
      line: sample.line,
    });
  };
  useResource("logs", !!project, {
    attachment: () => {
      const item = report();
      return item
        ? { title: item.title, page: "logs", text: item.logs.map((row) => row.message).join("\n") }
        : null;
    },
    logs: () =>
      lines
        .filter((line) => inScope(line.source.root))
        .slice(-400)
        .map(toSample),
    incident: report,
    fetchLogs: async () => {
      const own = sources.filter((s) => inScope(s.root)).slice(0, 16);
      const buffer = new LogBuffer(),
        cursors = buffer.cursors(own);
      if (!cursors.length) return [];
      const batch = await invoke<LogBatch[]>("service_logs", { cursors });
      await buffer.receive(own, batch);
      const error = batch.find((b) => b.error)?.error;
      if (error) throw Error(logError(error));
      return buffer.snapshot().slice(-500).map(toSample);
    },
    detail: () => ({
      lines: lines.filter((line) => inScope(line.source.root)).length,
      sources: sources.filter((s) => inScope(s.root)).map((s) => s.title),
    }),
    trace: (trace) => {
      change({ ...blankFilter, trace });
      setStars(false);
    },
  });
  const start = Math.max(0, Math.floor(position.top / rowHeight) - 8);
  const slice = visible.slice(start, start + Math.ceil(position.height / rowHeight) + 17);
  return (
    <section hidden={!active} className="log-center" aria-label={tx("聚合日志")}>
      <div className="flow-line log-tools">
        <select
          aria-label={tx("筛选服务组")}
          value={filters.group}
          onChange={(e) => change({ group: e.target.value, service: "" })}
        >
          <option value="">{tx("整个工作区")}</option>
          {book.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <select
          aria-label={tx("筛选服务")}
          value={filters.service}
          onChange={(e) => change({ service: e.target.value })}
        >
          <option value="">{tx("全部服务")}</option>
          {choices.map((s) => (
            <option key={s.key} value={s.key}>
              {s.title} · {s.running ? tx("运行中") : tx("已停止")} ·{" "}
              {new Date(s.created).toLocaleString()}
            </option>
          ))}
        </select>
        {desk && (
          <button
            className="wb-assist"
            disabled={!visible.length || filters !== viewFilter}
            onClick={() => {
              const item = report();
              if (item) desk.diagnose(item);
              else setNotice(tx("请选择当前项目的日志后再排障。"));
            }}
          >
            {tx("AI 排障")}
          </button>
        )}
        <button className="push-end" aria-pressed={paused} onClick={() => setPaused(!paused)}>
          {paused ? tx("继续接收") : tx("暂停接收")}
        </button>
        <button aria-pressed={follow} onClick={() => setFollow(!follow)}>
          {tx("自动滚动")}
        </button>
        <button
          aria-pressed={stars}
          onClick={() => {
            setStars(!stars);
            setSelected(undefined);
            setFollow(true);
          }}
        >
          <ToolbarIcon name="bookmark" />
          {tx("收藏行")} {pinned.length}
        </button>
        <button
          disabled={!visible.length || exporting || filters !== viewFilter}
          title={tx("将筛选到的日志明文保存到本机，请注意敏感信息。")}
          onClick={() => void save()}
        >
          {tx("导出日志")}
        </button>
        <button
          disabled={stars || !lines.length}
          onClick={() => {
            buffer.clear();
            setLines([]);
            setSelected(undefined);
            setNotice(tx("已清空本地视图，收藏行和服务原始日志已保留。"));
          }}
        >
          {tx("清空视图")}
        </button>
      </div>
      <div className="flow-line log-filters">
        <select
          value={filters.level}
          aria-label={tx("日志级别")}
          onChange={(e) => change({ level: e.target.value as Level })}
        >
          <option value="">{tx("全部级别")}</option>
          {levels.map((level) => (
            <option key={level}>{level}</option>
          ))}
        </select>
        <input
          type="search"
          spellCheck={false}
          placeholder={tx("搜索日志内容")}
          aria-label={tx("搜索日志内容")}
          value={filters.search}
          onChange={(e) => change({ search: e.target.value })}
        />
        <input
          type="search"
          spellCheck={false}
          placeholder={tx("线程名")}
          aria-label={tx("线程名")}
          value={filters.thread}
          onChange={(e) => change({ thread: e.target.value })}
        />
        <input
          type="search"
          spellCheck={false}
          placeholder={"traceId"}
          aria-label={"traceId"}
          value={filters.trace}
          onChange={(e) => change({ trace: e.target.value })}
        />
        <button
          aria-pressed={showTime}
          onClick={() => {
            if (showTime) change({ from: "", until: "" });
            setShowTime(!showTime);
          }}
        >
          {tx("时间范围")}
        </button>
        <button
          onClick={() => {
            setShowTime(false);
            change(blankFilter);
            setStars(false);
          }}
        >
          {tx("重置筛选")}
        </button>
      </div>
      {showTime && (
        <div className="flow-line log-times">
          <label>
            {tx("开始时间")}
            <input
              type="datetime-local"
              value={filters.from}
              onChange={(event) => change({ from: event.target.value })}
            />
          </label>
          <label>
            {tx("结束时间")}
            <input
              type="datetime-local"
              value={filters.until}
              onChange={(event) => change({ until: event.target.value })}
            />
          </label>
          {filters.from && filters.until && filters.from > filters.until ? (
            <span role="alert">{tx("结束时间不能早于开始时间。")}</span>
          ) : (
            <small>{tx("按本地时间筛选，包含结束分钟。")}</small>
          )}
        </div>
      )}
      {(!foreign || errors || runTasks.error) && (
        <div className="flow-error" role="alert">
          {!foreign
            ? tx("服务组配置无法读取，原数据已保留。")
            : errors || serviceError(runTasks.error)}
        </div>
      )}
      {notice && (
        <div role="status" className="log-notice">
          {notice}
        </div>
      )}
      <div className="log-columns">
        <span />
        {tx("时间")}
        <span>{tx("服务名称")}</span>
        <span>{tx("级别")}</span>
        <span>{tx("日志内容")}</span>
      </div>
      <div
        className="log-scroller"
        ref={list}
        tabIndex={0}
        aria-label={tx("日志内容")}
        onScroll={(e) => {
          const el = e.currentTarget;
          const top = el.scrollTop;
          if (top + el.clientHeight < el.scrollHeight - rowHeight) setFollow(false);
          setPosition({ top, height: el.clientHeight });
        }}
      >
        {visible.length === 0 ? (
          <div className="flow-empty">
            <ToolbarIcon name="logs" />
            <strong>
              {stars
                ? tx("没有匹配的收藏行")
                : lines.length
                  ? tx("没有匹配的日志")
                  : tx("等待服务输出")}
            </strong>
            <span>{tx("这里汇总当前工作区中由 uBench 启动的 Java、Python 和前端服务日志。")}</span>
          </div>
        ) : (
          <div style={{ height: visible.length * rowHeight, position: "relative" }} role="list">
            {slice.map((line, i) => (
              <div
                key={line.id}
                className="log-row"
                role="listitem"
                data-current={line.id === selected?.id || undefined}
                data-level={line.level}
                style={{ top: (start + i) * rowHeight, height: rowHeight }}
              >
                <button
                  className="flow-icon"
                  aria-pressed={bookmarks.has(line.id)}
                  aria-label={bookmarks.has(line.id) ? tx("取消收藏") : tx("收藏此行")}
                  onClick={() => pin(line)}
                >
                  <ToolbarIcon name="bookmark" />
                </button>
                <time title={new Date(line.time).toLocaleString()}>{timeOf(line.time)}</time>
                <span title={line.source.title + " · " + displayLocalPath(line.source.root)}>
                  {line.source.title}
                </span>
                <b>{line.level || "·"}</b>
                <button
                  className="log-line-text"
                  onClick={() => setSelected(selected === line ? undefined : line)}
                >
                  {line.text}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      {selected && (
        <section className="log-detail">
          <div className="flow-line">
            <strong title={displayLocalPath(selected.source.root)}>{selected.source.title}</strong>
            {selected.thread && (
              <button onClick={() => change({ thread: selected.thread })}>{selected.thread}</button>
            )}
            {selected.trace && (
              <button onClick={() => change({ trace: selected.trace })}>
                {"traceId · "}
                {selected.trace}
              </button>
            )}
            {location && (
              <button
                disabled={opening}
                onClick={() => void reveal()}
                title={location.relative + " · " + location.line}
              >
                {tx("打开源码")}
              </button>
            )}
            {url && (
              <button title={url} onClick={() => openUrl(url)}>
                {tx("转到 API 调试")}
              </button>
            )}
            <button
              className="push-end"
              onClick={() =>
                void navigator.clipboard.writeText(selected.text).then(
                  () => setNotice(tx("已复制")),
                  () => setNotice(tx("复制失败")),
                )
              }
            >
              {tx("复制")}
            </button>
            <button
              aria-label={tx("关闭详情")}
              className="flow-icon"
              onClick={() => setSelected(undefined)}
            >
              <ToolbarIcon name="close" />
            </button>
          </div>
          <pre tabIndex={0}>{selected.text}</pre>
        </section>
      )}
      <div className="flow-line log-foot">
        <span data-status={paused ? "warn" : "ok"}>{paused ? tx("已暂停") : tx("正在接收")}</span>
        <span>{tx("匹配 {p0} 行", { p0: visible.length })}</span>
        {!!buffer.dropped && <span>{tx("已移出 {p0} 行", { p0: buffer.dropped })}</span>}
        <span className="push-end">{tx("最近 5,000 行 · 点击正文查看详情")}</span>
      </div>
    </section>
  );
}
