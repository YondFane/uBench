import { useEffect, useRef, useState, type ReactNode } from "react";
import { localizeMessage, tx } from "../../lib/i18n";
import type { Project } from "../../lib/workspace";
import { searchProject, type ThreadStore } from "../../lib/workbench/threads";
import { threadIO } from "../../lib/workbench/thread-transport";
import { useDesk } from "./Bridge";
import { Icon } from "./Icons";

export function WorkspacePicker() {
  const { host } = useDesk();
  const [open, set] = useState(false);
  const [query, search] = useState("");
  const parent = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!parent.current?.contains(e.target as Node)) set(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  const groups = host.workspaceGroups.filter((g) =>
    g.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  function choose(id: string) {
    set(false);
    button.current?.focus();
    host.selectWorkspace(id);
  }
  return (
    <div
      className="tw-workspace"
      ref={parent}
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") {
          set(false);
          button.current?.focus();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const nodes = Array.from(
            parent.current!.querySelectorAll<HTMLElement>(".tw-pop input,.tw-pop button"),
          );
          nodes[
            (nodes.indexOf(e.target as HTMLElement) +
              (e.key === "ArrowDown" ? 1 : -1) +
              nodes.length) %
              nodes.length
          ]?.focus();
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <button
        className="tw-project"
        ref={button}
        title={tx("切换工作区")}
        aria-expanded={open}
        onClick={() => {
          set(!open);
          search("");
        }}
      >
        <Icon name="workspace" size={16} />
        <strong>{host.workspace || tx("本地工作区")}</strong>
        <Icon name="down" size={13} />
      </button>
      {open && (
        <div className="tw-pop tw-groups">
          <label className="tw-search">
            <Icon name="search" size={14} />
            <input
              autoFocus
              value={query}
              placeholder={tx("搜索工作区")}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && groups.length)
                  choose(groups[0].id);
              }}
            />
          </label>
          <div>
            {groups.map((g) => (
              <button
                key={g.id}
                aria-current={g.id === host.workspaceId}
                title={g.name}
                onClick={() => choose(g.id)}
              >
                <Icon name={g.id === host.workspaceId ? "check" : "workspace"} size={14} />
                <span>{g.name}</span>
                <small>
                  {tx("{n} 个项目", {
                    n: host.projects.filter((p) => (p.workspaceId ?? "local") === g.id).length,
                  })}
                </small>
              </button>
            ))}
          </div>
          {!groups.length && <small>{tx("没有匹配的工作区")}</small>}
          <button
            onClick={() => {
              set(false);
              host.open("workspace");
            }}
          >
            <Icon name="settings" size={15} />
            {tx("工作区管理")}
          </button>
        </div>
      )}
    </div>
  );
}

type Hit = Awaited<ReturnType<typeof searchProject>>[number];
type Result = { id: string; hits: Hit[]; error?: string };
export function ProjectGroups({
  projects,
  current,
  library,
  select,
  query,
  children,
  empty,
  create,
}: {
  projects: Project[];
  current?: string;
  library: Map<string, ThreadStore>;
  select: (project: Project, id?: string) => void;
  query: string;
  children: ReactNode;
  empty: boolean;
  create: () => void;
}) {
  const { host } = useDesk();
  const [closed, fold] = useState(false);
  const [collapsed, collapse] = useState(false);
  const [results, set] = useState<Result[]>([]);
  const [pending, wait] = useState(false);
  const needle = query.trim().toLowerCase();
  useEffect(() => {
    set([]);
    wait(!!needle);
    if (!needle) return;
    const search = new AbortController();
    const timer = setTimeout(async () => {
      const queue = projects.filter((p) => p.id !== current && !p.directoryMissing);
      async function worker() {
        while (!search.signal.aborted && queue.length) {
          const p = queue.shift()!;
          const state = library.get(p.directory)?.get();
          try {
            const hits = await searchProject(
              threadIO,
              p.directory,
              needle,
              state?.ready ? state.threads : undefined,
              search.signal,
            );
            if (!search.signal.aborted && hits.length) set((prev) => [...prev, { id: p.id, hits }]);
          } catch (e) {
            if (!search.signal.aborted)
              set((prev) => [...prev, { id: p.id, hits: [], error: localizeMessage(e) }]);
          }
        }
      }
      await Promise.all([worker(), worker()]);
      if (!search.signal.aborted) wait(false);
    }, 250);
    return () => {
      search.abort();
      clearTimeout(timer);
    };
  }, [needle, projects, current, library]);
  return (
    <>
      <div className="tw-group-heading">
        <button aria-expanded={!closed || !!needle} onClick={() => fold(!closed)}>
          <Icon name={closed && !needle ? "next" : "down"} size={13} />
          {tx("会话")}
        </button>
        <button title={tx("新建会话")} onClick={create}>
          <Icon name="plus" size={15} />
        </button>
      </div>
      {(!closed || !!needle) && <div className="tw-thread-list">{children}</div>}
      <div className="tw-group-heading">
        <button aria-expanded={!collapsed || !!needle} onClick={() => collapse(!collapsed)}>
          <Icon name={collapsed && !needle ? "next" : "down"} size={13} />
          {tx("项目")}
        </button>
        <button title={tx("添加项目")} onClick={host.addProject}>
          <Icon name="plus" size={15} />
        </button>
      </div>
      {(!collapsed || !!needle) && (
        <div className="tw-project-list">
          {projects.map((project) => {
            const selected = project.id === current;
            const result = results.find((r) => r.id === project.id);
            if (needle && !selected && !result) return null;

            return (
              <div key={project.id} className="tw-group">
                <button
                  className="tw-project-row"
                  aria-current={selected}
                  title={project.directory}
                  disabled={project.directoryMissing}
                  onClick={() => {
                    if (!selected) select(project);
                    else fold(false);
                  }}
                >
                  <Icon name="files" size={15} />
                  <span>{project.name}</span>
                  {project.directoryMissing && <small>{tx("目录不可用")}</small>}
                </button>
                {result?.error && <p role="alert">{result.error}</p>}
                {result?.hits.map((hit) => (
                  <button
                    className="tw-hit"
                    key={hit.id}
                    title={hit.branch}
                    onClick={() => select(project, hit.id)}
                  >
                    <span>{hit.title}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {pending ? (
        <p>{tx("正在搜索…")}</p>
      ) : (
        needle && empty && !results.length && <p>{tx("没有匹配的会话")}</p>
      )}
    </>
  );
}
