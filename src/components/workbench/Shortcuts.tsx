import { tx } from "../../lib/i18n";
import { isBusy } from "../../lib/workbench/context";
import { useBook, useDesk } from "./Bridge";
import { Icon } from "./Icons";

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
