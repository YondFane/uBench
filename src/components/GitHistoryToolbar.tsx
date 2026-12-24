import { useEffect, useId, useRef, useState } from "react";
import { tx } from "../lib/i18n";
import type { GitReference } from "../lib/git-references";
import { HistoryDisplayButton } from "./GitHistoryGraph";
import { ToolbarIcon } from "./SidebarIcon";

export interface HistoryFields {
  author: string;
  start: string;
  end: string;
  paths: string;
}
export const emptyHistoryFields: HistoryFields = { author: "", start: "", end: "", paths: "" };
type Filter = "branch" | "author" | "date" | "paths";

export function GitHistoryToolbar({
  text,
  setText,
  search,
  regex,
  matchCase,
  toggleRegex,
  toggleCase,
  scope,
  scopeName,
  branches,
  setScope,
  fields,
  setFields,
  searchError,
  refresh,
  loading,
}: {
  text: string;
  setText: (text: string) => void;
  search: () => void;
  regex: boolean;
  matchCase: boolean;
  toggleRegex: () => void;
  toggleCase: () => void;
  scope: string;
  scopeName: string;
  branches: readonly GitReference[];
  setScope: (scope: string) => void;
  fields: HistoryFields;
  setFields: (fields: HistoryFields) => void;
  searchError?: string;
  refresh: () => void;
  loading: boolean;
}) {
  const toolbar = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLFormElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const [opened, setOpened] = useState<Filter | "all" | null>(null);
  const [draft, setDraft] = useState(fields);
  const [draftScope, setDraftScope] = useState(scope);
  const [dateError, setDateError] = useState(false);
  const labels = {
    branch: tx("分支"),
    author: tx("作者"),
    date: tx("日期"),
    paths: tx("路径"),
  };
  const summaries = {
    branch: scopeName,
    author: fields.author,
    date: [fields.start, fields.end].filter(Boolean).join(" – "),
    paths: fields.paths.trim(),
  };
  const choices = branches.filter(({ kind, oid }) =>
    kind === "head" ? true : (kind === "local" || kind === "remote") && !!oid,
  );
  const show = (filter: Filter) => opened === filter || opened === "all";

  useEffect(() => {
    if (!opened) return;
    popover.current?.querySelector<HTMLElement>("select,input,textarea")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (
        !toolbar.current?.contains(event.target as Node) ||
        (event.target as Element).closest(".git-graph-settings")
      )
        setOpened(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [opened]);

  function close() {
    setOpened(null);
    const button = trigger.current;
    button?.focus();
    if (document.activeElement !== button) toolbar.current?.querySelector("input")?.focus();
  }

  function open(filter: Filter | "all", button: HTMLButtonElement) {
    if (filter === opened) {
      close();
      return;
    }
    trigger.current = button;
    setDraft(fields);
    setDraftScope(scope);
    setDateError(false);
    setOpened(filter);
  }

  function apply() {
    if (show("date") && draft.start && draft.end && draft.start > draft.end) {
      setDateError(true);
      return;
    }
    setFields({ ...draft, author: draft.author.trim(), paths: draft.paths.trim() });
    if (scope !== draftScope) setScope(draftScope);
    close();
  }

  function clear() {
    setFields({
      author: show("author") ? "" : fields.author,
      start: show("date") ? "" : fields.start,
      end: show("date") ? "" : fields.end,
      paths: show("paths") ? "" : fields.paths,
    });
    if (show("branch") && scope) setScope("");
    close();
  }

  return (
    <div
      ref={toolbar}
      className="git-history-toolbar"
      role="group"
      aria-label={tx("提交历史")}
      onKeyDown={(event) => {
        if (event.key === "Escape" && opened) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <form
        className="git-history-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          search();
        }}
      >
        <ToolbarIcon name="search" />
        <input
          type="search"
          aria-label={tx("搜索提交消息或哈希")}
          placeholder={tx("文本或哈希")}
          aria-invalid={!!searchError || undefined}
          aria-describedby={searchError}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button
          type="button"
          title={tx("正则表达式")}
          aria-label={tx("正则表达式")}
          aria-pressed={regex}
          onClick={toggleRegex}
        >
          .*
        </button>
        <button
          type="button"
          title={tx("区分大小写")}
          aria-label={tx("区分大小写")}
          aria-pressed={matchCase}
          onClick={toggleCase}
        >
          Aa
        </button>
      </form>
      <div className="git-history-filter-buttons">
        {(Object.keys(labels) as Filter[]).map((filter) => (
          <button
            type="button"
            key={filter}
            aria-expanded={opened === filter}
            aria-controls={opened === filter ? popoverId : undefined}
            data-active={!!summaries[filter] || undefined}
            title={summaries[filter] || labels[filter]}
            onClick={(event) => open(filter, event.currentTarget)}
          >
            <span>{labels[filter]}</span>
            {filter === "branch" && <strong>{scopeName}</strong>}
            <span aria-hidden="true">▾</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="git-history-filter-overflow toolbar-icon-button"
        title={tx("筛选提交")}
        aria-label={tx("筛选提交")}
        aria-expanded={opened === "all"}
        aria-controls={opened === "all" ? popoverId : undefined}
        onClick={(event) => open("all", event.currentTarget)}
      >
        <ToolbarIcon name="sliders" />
      </button>
      <button
        type="button"
        className="toolbar-icon-button git-history-reload"
        disabled={loading}
        title={tx("刷新提交历史")}
        aria-label={tx("刷新提交历史")}
        onClick={refresh}
      >
        <ToolbarIcon name="restart" />
      </button>
      <HistoryDisplayButton />
      {opened && (
        <form
          ref={popover}
          id={popoverId}
          className="git-history-filter-panel"
          aria-label={opened === "all" ? tx("筛选提交") : labels[opened]}
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          <div className="git-history-filter-fields">
            {show("branch") && (
              <label>
                {labels.branch}
                <select value={draftScope} onChange={(event) => setDraftScope(event.target.value)}>
                  <option value="">{tx("全部分支")}</option>
                  {!choices.some((item) => item.full_name === "HEAD") && (
                    <option value="HEAD">{tx("当前检出")}</option>
                  )}
                  {scope &&
                    scope !== "HEAD" &&
                    !choices.some((item) => item.full_name === scope) && (
                      <option value={scope}>{scopeName}</option>
                    )}
                  {choices.map((item) => (
                    <option value={item.full_name} key={item.full_name}>
                      {item.kind === "head" ? tx("当前检出") : item.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {show("author") && (
              <label>
                {labels.author}
                <input
                  value={draft.author}
                  placeholder={tx("姓名或邮箱")}
                  onChange={(event) => setDraft({ ...draft, author: event.target.value })}
                />
              </label>
            )}
            {show("date") && (
              <div className="git-history-date-range">
                <label>
                  {tx("开始日期")}
                  <input
                    type="date"
                    value={draft.start}
                    onChange={(event) => setDraft({ ...draft, start: event.target.value })}
                  />
                </label>
                <label>
                  {tx("结束日期")}
                  <input
                    type="date"
                    value={draft.end}
                    onChange={(event) => setDraft({ ...draft, end: event.target.value })}
                  />
                </label>
                {dateError && <p role="alert">{tx("日期范围无效。")}</p>}
              </div>
            )}
            {show("paths") && (
              <label>
                {labels.paths}
                <textarea
                  rows={3}
                  value={draft.paths}
                  placeholder={tx("仓库相对路径，每行一项")}
                  onChange={(event) => setDraft({ ...draft, paths: event.target.value })}
                />
              </label>
            )}
          </div>
          <div className="git-history-filter-actions">
            <button type="button" onClick={clear}>
              {tx("清除筛选")}
            </button>
            <button type="submit">{tx("应用筛选")}</button>
          </div>
        </form>
      )}
    </div>
  );
}
