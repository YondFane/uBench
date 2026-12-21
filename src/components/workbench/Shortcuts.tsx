import { tx } from "../../lib/i18n";
import { isBusy } from "../../lib/workbench/context";
import type { WorkspaceGroup } from "../../lib/workspace";
import type { DevPage } from "../../lib/workbench/types";
import { useBook, useDesk, useOptionalDesk } from "./Bridge";
import { Icon, pageName } from "./Icons";

export function DevelopmentLinks({ group }: { group?: WorkspaceGroup }) {
  const desk = useOptionalDesk();
  if (!desk) return null;
  const production =
    group?.databaseConnections?.filter((c) => c.environment === "production").length ?? 0;
  const link = (page: DevPage, count?: number) => (
    <button key={page} className="wb-sidebar-link" type="button" onClick={() => desk.go(page)}>
      <Icon name={page} size={15} />
      <span>{pageName(page)}</span>
      {page === "database" && production > 0 && (
        <small className="wb-production-count" title={tx("生产环境连接 {n} 个", { n: production })}>
          {tx("生产")}
        </small>
      )}
      {count !== undefined && <b>{count || <Icon name="plus" size={12} />}</b>}
    </button>
  );
  return (
    <div className="wb-sidebar-links">
      <small>{tx("连接与数据")}</small>
      {link("ssh", group?.sshConnections?.length ?? 0)}
      {link("database", group?.databaseConnections?.length ?? 0)}
      {link("redis", group?.redisConnections?.length ?? 0)}
      <small>{tx("个人工具")}</small>
      {link("notes")}
      {link("config")}
      {link("agents", desk.host.agents.length)}
    </div>
  );
}
export function TaskSummary() {
  const { host, go, guide } = useDesk();
  const { tasks } = useBook();
  const running = tasks.filter(isBusy).length;
  const pending = tasks.filter(
    (t) => t.phase === "review" || t.phase === "failed" || t.phase === "passed",
  ).length;
  return (
    <div className="wb-quick">
      <button
        type="button"
        className="wb-tasks-shortcut"
        title={tx("打开任务中心")}
        onClick={() => go("tasks")}
      >
        <span>
          <Icon name="sparkle" size={15} />
          {tx("AI 任务")}
          <Icon name="open" size={12} />
        </span>
        <small>
          {host.directory ? (
            <>
              <span>{tx("运行中 {n}", { n: running })}</span>
              <span>{tx("{n} 个待处理", { n: pending })}</span>
            </>
          ) : (
            tx("选择项目")
          )}
        </small>
      </button>
      <button type="button" onClick={guide}>
        <Icon name="workspace" size={14} />
        {tx("全部功能")}
        <Icon name="next" size={12} />
      </button>
    </div>
  );
}

export function RailHandoff() {
  const { go, assign, diagnose } = useDesk();
  const actions = [
    ["sparkle", tx("派任务"), tx("派任务"), () => assign()],
    ["diagnosis", tx("AI 排障"), tx("排障"), () => diagnose()],
    ["review", tx("AI 审查"), tx("审查"), () => go("review", null)],
  ] as const;
  return (
    <div className="wb-rail-ai">
      {actions.map(([icon, title, caption, action]) => (
        <button
          type="button"
          className="toolbar-icon-button"
          key={icon}
          aria-label={title}
          title={title}
          data-caption={caption}
          onClick={action}
        >
          <Icon name={icon} size={16} />
        </button>
      ))}
    </div>
  );
}
