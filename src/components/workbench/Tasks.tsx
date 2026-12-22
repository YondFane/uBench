import { CurrentActivity, TaskMonitor, TaskTime } from "./TaskActivity";
import { activityLabel } from "../../lib/workbench/lifecycle";
import { modelLabel } from "../../lib/workbench/agent-diagnostics";
import { useEffect, useRef, useState } from "react";
import { localizeMessage, tx } from "../../lib/i18n";
import {
  attachmentText,
  isBusy,
  isFinished,
  isMergingTask,
  pausedCheck,
  resumableAgent,
  taskSeed,
} from "../../lib/workbench/context";
import type { Task } from "../../lib/workbench/types";
import { useBook, useDesk, useLive } from "./Bridge";
import {
  Agent,
  AgentPicker,
  Btn,
  CardTitle,
  Elapsed,
  Empty,
  Head,
  Picker,
  Sheet,
  Status,
  useActions,
  time,
} from "./Common";
import { Icon } from "./Icons";
import { useTaskFlow, type Flow } from "./TaskFlow";
import { useDelivery } from "./TaskDelivery";
import { MergePreview, TaskResult, useTaskSnapshot } from "./TaskResult";
import { unchanged } from "../../lib/workbench/task-flow";
import { TaskMenu, TaskRemoval, type TaskMenuAnchor } from "./TaskRemoval";
import { ResumeJobs } from "./TaskEditor";

function Wave() {
  return (
    <svg className="wb-wave" aria-hidden="true" viewBox="0 0 560 156" preserveAspectRatio="none">
      <defs>
        <linearGradient id="task-wave">
          <stop stopColor="currentColor" stopOpacity="0" />
          <stop offset=".52" stopColor="currentColor" stopOpacity=".8" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".4" />
        </linearGradient>
      </defs>
      {Array.from({ length: 36 }, (_, i) => (
        <path
          key={i}
          d={`M0 ${120 - i * 1.6} C 185 ${-125 + i * 7} 264 ${307 - i * 5} 428 ${83 - i * 1.3} S548 ${22 + i * 2} 590 ${-105 + i * 3}`}
          fill="none"
          stroke="url(#task-wave)"
          strokeWidth=".8"
        />
      ))}
    </svg>
  );
}
function Activity({ task }: { task: Task }) {
  if (isBusy(task)) return <CurrentActivity task={task} />;
  const event = task.events?.at(-1);
  const title = event ? activityLabel(event.kind) : "—";
  return (
    <span className="wb-truncate wb-muted" title={title}>
      {title}
    </span>
  );
}
function RecordedTime({ task }: { task: Task }) {
  if (isBusy(task)) return <TaskTime task={task} />;
  if (!task.execution) return <span>—</span>;
  return <Elapsed start={task.execution.start} end={task.execution.end ?? task.updated} />;
}

type Filter = "all" | "active" | "action" | "finished";
function useEditTask() {
  const { edit, agent } = useDesk();
  return (task: Task) =>
    edit({
      kind: "task",
      edit: task,
      seed: {
        goal: task.goal,
        branch: task.branch,
        agent: task.agent || agent,
        codex: task.codex,
        origin: task.origin,
        context: task.context,
        parent: task.parent,
        group: task.group,
      },
    });
}
function CheckoutStatus({ task }: { task: Task }) {
  const run = useLive().find((r) => r.task === task.id && r.checkout);
  const state = run?.checkout;
  if (!run || !state || run.stopping) return null;
  const label =
    state.stage === "checking"
      ? tx("正在核对起始分支")
      : state.stage === "recovering"
        ? tx("正在检查已有工作目录")
        : state.stage === "verifying"
          ? tx("正在验证工作目录")
          : tx("正在检出项目文件");
  const percent = state.stage === "checkout" ? state.percent : null;
  return (
    <div className="wb-checkout" data-stage={state.stage}>
      <span role="status">{label}</span>
      {percent !== null && <strong>{percent}%</strong>}
      <Elapsed start={run.start} />
      <progress aria-label={label} max={100} value={percent ?? undefined} />
    </div>
  );
}
function LiveOutput({ task }: { task: Task }) {
  const run = useLive().find((r) => r.task === task.id);
  const log = task.failureLog;
  const last = task.steps.at(-1);
  const text = run
    ? run.frames.map((frame) => frame.text).join("") || run.label
    : log &&
        (task.phase === "failed" || (task.phase === "review" && !task.result)) &&
        last?.at === log.at
      ? [
          last?.note,
          log.truncated && tx("日志超过保留上限或输出中断，仅显示已保存内容。"),
          log.text,
        ]
          .filter(Boolean)
          .join("\n\n")
      : task.summary || last?.note;
  const ref = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (ref.current && follow.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <pre
      className="wb-console"
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {text}
    </pre>
  );
}
function TaskActions({ task }: { task: Task }) {
  const { store, go } = useDesk();
  const editTask = useEditTask();
  const run = useLive().find((r) => r.task === task.id);
  if (isBusy(task))
    return (
      <Btn
        icon="pause"
        disabled={task.phase === "stopping" || !!run?.stopping || !run || isMergingTask(task)}
        onClick={() => void store.pause(task.id)}
      >
        {tx("暂停")}
      </Btn>
    );
  return (
    <>
      {!task.merging &&
        !isFinished(task) &&
        task.phase !== "rolledBack" &&
        (pausedCheck(task) ? (
          <Btn icon="checks" onClick={() => go("checks", task.id)}>
            {tx("重新验收")}
          </Btn>
        ) : (
          <Btn icon={task.path ? "play" : "edit"} onClick={() => editTask(task)}>
            {task.path ? tx("继续") : tx("编辑并执行")}
          </Btn>
        ))}
      {task.path && (
        <Btn tone="primary" icon="review" onClick={() => go("review", task.id)}>
          {task.phase === "rolledBack" ? tx("恢复工作目录") : tx("审查变更")}
        </Btn>
      )}
    </>
  );
}
function TaskDetail({
  task,
  flow,
  remove,
  hidden,
  toggleHidden,
}: {
  task: Task;
  flow: Flow;
  remove: () => void;
  hidden: boolean;
  toggleHidden: () => void;
}) {
  const editTask = useEditTask();
  const live = useLive().find((r) => r.task === task.id);
  const events = live?.events ?? task.events;
  const timeline = [
    ...task.steps,
    ...(events ?? []).map((e) => ({
      at: e.at,
      phase:
        e.kind === "failed" || e.kind === "itemFailed" ? ("failed" as const) : ("running" as const),
      note: activityLabel(e.kind),
    })),
  ].sort((a, b) => a.at - b.at);
  const { store, host, edit, go, remember, select } = useDesk();
  const { exportFile } = useActions();
  const [archiving, setArchiving] = useState(false);
  const finished = isFinished(task);
  const archive = async () => {
    setArchiving(true);
    try {
      if (await store.archive(task.id, (data) => exportFile("task", data))) select(null);
    } catch (reason) {
      store.showError(reason);
    } finally {
      setArchiving(false);
    }
  };
  const view = useTaskSnapshot(task);
  const delivery = useDelivery(task, view.snapshot);
  const completed = !isBusy(task);
  const [tab, setTab] = useState<"result" | "steps" | "output">(completed ? "result" : "steps");
  const [feedback, write] = useState("");
  const [saving, save] = useState(false);
  const editable = completed && !finished && !task.merging && task.phase !== "rolledBack";
  const resultOnly =
    !!view.snapshot &&
    !view.snapshot.detached &&
    !view.snapshot.merge &&
    unchanged(view.snapshot) &&
    ["review", "passed", "approved"].includes(task.phase);
  const changes =
    editable &&
    !!view.snapshot &&
    !view.snapshot.detached &&
    !view.snapshot.merge &&
    !view.snapshot.integration?.pending &&
    !unchanged(view.snapshot);
  const disabled = saving || delivery.busy || flow.pending || host.busy;
  const ready =
    !!view.snapshot && view.snapshot.token === task.result?.token && store.proposal(task);
  const manual =
    flow.options.mode === "manual" ||
    (task.phase === "paused" && !!task.path) ||
    task.phase === "rolledBack";
  const revising = !manual && !!feedback.trim();
  const finish = async () => {
    if (saving || !resultOnly || !view.snapshot) return;
    save(true);
    try {
      await store.act({ action: "finish", id: task.id, token: view.snapshot.token });
    } catch (err) {
      store.showError(err);
      view.refresh();
    } finally {
      save(false);
    }
  };
  useEffect(() => {
    setTab(completed ? "result" : "steps");
    if (!completed) write("");
  }, [completed]);
  const [confirm, setConfirm] = useState(false);
  const steps = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (steps.current) steps.current.scrollTop = steps.current.scrollHeight;
  }, [task.steps, events?.at(-1)?.at, tab]);
  const secondary = (
    <>
      {task.path && (
        <Btn
          icon="branches"
          tone="bare"
          title={task.path}
          onClick={() => void host.goToTree(task.path).catch(store.showError)}
        >
          {tx("独立工作目录")}
          <span className="wb-fill" />
          <Icon name="open" size={13} />
        </Btn>
      )}
      <div className="wb-row wb-wrap">
        <Btn
          tone="soft"
          icon="parallel"
          onClick={() =>
            edit({
              kind: "task",
              seed: { ...taskSeed(task.agent, "parallel", "", task.goal), parent: task.id },
              parallel: true,
            })
          }
        >
          {tx("拆分任务")}
        </Btn>
        {task.path && (
          <Btn tone="soft" icon="checks" onClick={() => go("checks", task.id)}>
            {tx("查看验收")}
          </Btn>
        )}
        {task.summary && (
          <Btn
            icon="memory"
            tone="bare"
            title={tx("存为记忆")}
            onClick={() =>
              remember({ page: "tasks", title: task.goal.split("\n")[0], text: task.summary })
            }
          />
        )}
        {finished && !task.merging && (
          <Btn tone="soft" icon="download" disabled={archiving} onClick={() => setConfirm(true)}>
            {tx("导出并归档")}
          </Btn>
        )}
      </div>
      {!finished && (
        <div className="wb-row wb-wrap">
          {editable && !manual && task.path ? (
            <>
              {task.execution?.allowResume && (
                <Btn tone="bare" icon="play" onClick={() => editTask(task)}>
                  {tx("会话选项")}
                </Btn>
              )}
              {!changes && (
                <Btn tone="bare" icon="review" onClick={() => go("review", task.id)}>
                  {tx("审查变更")}
                </Btn>
              )}
            </>
          ) : (
            <TaskActions task={task} />
          )}
        </div>
      )}
    </>
  );
  return (
    <div className="wb-card wb-task-info">
      <div className="wb-task-heading">
        <div className="wb-row">
          <code>{task.id.slice(0, 8)}</code>
          <span className="wb-fill" />
          <Status task={task} />
          <Btn
            tone="bare"
            className="wb-visibility"
            title={hidden ? tx("恢复显示") : tx("仅从任务中心隐藏，后台执行和文件均保留。")}
            onClick={toggleHidden}
          >
            {hidden ? tx("恢复显示") : tx("隐藏任务")}
          </Btn>
          <Btn
            tone="bare"
            icon="trash"
            className="wb-remove-task"
            aria-label={tx("删除任务")}
            title={tx("删除任务")}
            disabled={archiving}
            onClick={remove}
          >
            {tx("删除")}
          </Btn>
        </div>
        <h3>{task.goal.split("\n")[0]}</h3>
        <details>
          <summary>{tx("任务目标与上下文")}</summary>
          {task.agent === "codex" && (
            <small>{tx("Codex · {model}", { model: modelLabel(task.codex) })}</small>
          )}
          <pre>{[task.goal, task.context].filter(Boolean).join("\n\n")}</pre>
        </details>
        <div className="wb-row">
          <Agent id={task.agent} />
          <span className="wb-fill" />
          <span className="wb-muted wb-truncate" title={task.branch}>
            {task.branch}
          </span>
        </div>
      </div>
      <div className="wb-task-record" data-result={tab === "result" || undefined}>
        <div className="wb-row">
          <Picker
            value={tab}
            choose={setTab}
            label={tx("执行记录")}
            values={[
              ...(completed
                ? [["result", task.path ? tx("开发结果") : tx("开发计划")] as ["result", string]]
                : []),
              ["steps", tx("执行记录")],
              ["output", tx("终端输出")],
            ]}
          />
          <span className="wb-fill" />
        </div>
        <CheckoutStatus task={task} />
        {!completed && <TaskMonitor task={task} />}
        {tab === "result" ? (
          <TaskResult task={task} view={view} />
        ) : tab === "steps" ? (
          <div className="wb-timeline" ref={steps}>
            {timeline.map((step, i) => (
              <div key={i} data-step={step.phase}>
                <i>
                  <Icon
                    name={
                      i === timeline.length - 1 && isBusy(task)
                        ? "refresh"
                        : step.phase === "failed"
                          ? "warning"
                          : "check"
                    }
                    size={12}
                  />
                </i>
                <p>{localizeMessage(step.note)}</p>
                <time>{time(step.at)}</time>
              </div>
            ))}
          </div>
        ) : (
          <LiveOutput task={task} />
        )}
      </div>
      <div className="wb-task-controls">
        {editable && task.path && (!manual || changes || resultOnly) && (
          <>
            {ready && <MergePreview task={task} plan={ready} />}
            {!manual && (
              <textarea
                className="wb-feedback"
                value={feedback}
                aria-label={tx("补充修改意见")}
                placeholder={tx("补充修改意见，继续当前任务…")}
                onChange={(e) => write(e.target.value)}
                rows={2}
              />
            )}
            <div className="wb-row wb-wrap wb-main-actions">
              {!manual && (feedback.trim() || task.phase === "failed") && (
                <Btn
                  tone={feedback.trim() || !changes ? "primary" : "soft"}
                  disabled={disabled}
                  icon="play"
                  onClick={() =>
                    void flow.start(
                      { ...task, goal: [task.goal, feedback.trim()].filter(Boolean).join("\n\n") },
                      task,
                    )
                  }
                >
                  {feedback.trim()
                    ? tx("继续修改")
                    : task.failureLog || task.needsPlan
                      ? tx("重试原任务")
                      : tx("继续修复")}
                </Btn>
              )}
              {resultOnly && !revising && (
                <Btn
                  disabled={saving || flow.pending}
                  tone="primary"
                  icon="check"
                  onClick={() => void finish()}
                >
                  {tx("确认完成")}
                </Btn>
              )}
              {changes &&
                (ready ? (
                  <Btn
                    disabled={disabled || revising}
                    tone="soft"
                    icon="sparkle"
                    onClick={() => flow.merge(task)}
                  >
                    {tx("AI 确认并合入")}
                  </Btn>
                ) : (
                  <Btn
                    tone="soft"
                    disabled={disabled || revising || !host.agents.some((a) => a.id === task.agent)}
                    icon="sparkle"
                    onClick={() => void flow.start(task, task, true)}
                  >
                    {tx("AI 审查")}
                  </Btn>
                ))}
              {changes && (
                <Btn
                  tone="primary"
                  icon="branches"
                  disabled={disabled || revising}
                  onClick={() => delivery.open()}
                >
                  {tx("人工确认合入")}
                </Btn>
              )}
            </div>
          </>
        )}
        {editable && !task.path && !manual && (
          <Btn
            tone="primary"
            icon="play"
            disabled={flow.pending}
            onClick={() => void flow.start(task, task)}
          >
            {task.base ? tx("修复并重试") : tx("开始开发")}
          </Btn>
        )}
        {changes && (
          <div className="wb-row wb-wrap wb-delivery-links">
            {!manual && (
              <Btn tone="bare" icon="review" onClick={() => go("review", task.id)}>
                {tx("审查变更")}
              </Btn>
            )}
            <Btn
              tone="bare"
              icon="check"
              disabled={disabled || revising}
              onClick={() => delivery.open(true)}
            >
              {tx("仅确认完成")}
            </Btn>
          </div>
        )}
        {editable && !manual && (task.result || changes) ? (
          <details className="wb-task-more">
            <summary>{tx("更多操作")}</summary>
            {secondary}
          </details>
        ) : (
          secondary
        )}
      </div>
      {delivery.dialog}
      {confirm && (
        <Sheet
          title={tx("导出并归档")}
          busy={archiving}
          close={() => setConfirm(false)}
          footer={
            <>
              <Btn disabled={archiving} onClick={() => setConfirm(false)}>
                {tx("取消")}
              </Btn>
              <Btn tone="primary" disabled={archiving} onClick={() => void archive()}>
                {tx("导出并归档")}
              </Btn>
            </>
          }
        >
          <p>
            {tx(
              "保存 JSON 后，将从工作台移除此任务、关联验收和拖拽报告。Git 分支、工作目录和项目记忆会保留。文件可能包含项目内容，请妥善保管。",
            )}
          </p>
          {task.goal}
        </Sheet>
      )}
    </div>
  );
}

export function TaskCenter() {
  const { tasks: allTasks } = useBook();
  const [showHidden, setShowHidden] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("ubench-hidden-tasks") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const tasks = allTasks.filter((t) => hidden.has(t.id) === showHidden);
  const hiddenCount = allTasks.filter((t) => hidden.has(t.id)).length;
  const { select, selected, agent, chooseAgent, read, edit, host, store } = useDesk();
  const [filter, setFilter] = useState<Filter>("all");
  const [goal, setGoal] = useState("");
  const [context, setContext] = useState("");
  const [search, setSearch] = useState("");
  const [showFind, setShowFind] = useState(false);
  const [oldest, setOldest] = useState(false);
  const [batch, setBatch] = useState<Set<string> | null>(null);
  const [menu, setMenu] = useState<TaskMenuAnchor>();
  const [removal, setRemoval] = useState<Set<string>>();
  const rows = tasks.filter(
    (t) =>
      (filter === "all" ||
        (filter === "active" && isBusy(t)) ||
        (filter === "action" && !isBusy(t) && !isFinished(t)) ||
        (filter === "finished" && isFinished(t))) &&
      (t.goal + " " + t.agent + " " + t.branch).toLowerCase().includes(search.toLowerCase()),
  );
  if (oldest) rows.reverse();
  const checked = rows.filter((t) => batch?.has(t.id));
  const toRemove = allTasks.filter((t) => removal?.has(t.id));
  const toggle = (id: string) => {
    const next = new Set(batch);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setBatch(next);
  };
  const requestRemoval = (id: string) => {
    setRemoval(new Set([id]));
    select(id);
  };
  useEffect(() => {
    setBatch(null);
    setMenu(undefined);
  }, [filter, search, showHidden]);

  const task = rows.find((t) => t.id === selected) ?? rows[0];
  const pending = allTasks.filter((t) => t.phase === "review" || t.phase === "passed").length;
  const active = allTasks.filter(isBusy).length;
  const seed = () => ({
    ...taskSeed(agent, "tasks", goal, context),
    codex: agent === "codex" ? flow.codex : undefined,
  });
  const open = () => edit({ kind: "task", seed: seed() });
  const flow = useTaskFlow(() => {
    setGoal("");
    setContext("");
    setFilter("all");
    setSearch("");
    setOldest(false);
  });
  const start = () => void flow.start(seed());
  const recentTask = tasks[0]?.id;
  useEffect(() => {
    if (recentTask && tasks[0].goal === goal.trim() && goal.trim()) {
      setGoal("");
      setContext("");
    }
  }, [recentTask]);
  useEffect(() => {
    if (!hiddenCount) setShowHidden(false);
  }, [hiddenCount]);
  useEffect(() => {
    if (selected) setShowHidden(hidden.has(selected));
    if (selected && !rows.some((t) => t.id === selected)) {
      setFilter("all");
      setSearch("");
    }
  }, [selected]);
  return (
    <>
      <Head
        page="tasks"
        detail={
          <div className="wb-row">
            <span className="wb-blue">{tx("{n} 项运行中", { n: active })}</span>
            <span className="wb-yellow">{tx("{n} 项待确认", { n: pending })}</span>
          </div>
        }
      >
        <Btn icon="history" tone="bare" onClick={() => edit({ kind: "history" })}>
          {tx("任务历史")}
        </Btn>
        <Btn tone="primary" icon="plus" onClick={open}>
          {tx("新建任务")}
        </Btn>
      </Head>
      {flow.dialogs}
      {menu && (
        <TaskMenu
          anchor={menu}
          close={() => setMenu(undefined)}
          remove={() => requestRemoval(menu.id)}
        />
      )}
      {!!toRemove.length && (
        <TaskRemoval
          tasks={toRemove}
          close={() => setRemoval(undefined)}
          done={() => {
            if (selected && removal?.has(selected)) select(null);
            setRemoval(undefined);
            setBatch(null);
          }}
        />
      )}
      <div className="wb-task-grid">
        <div className="wb-stack">
          <div className="wb-compose">
            <Wave />
            <div className="wb-compose-input">
              <Icon name="sparkle" size={20} />
              <textarea
                disabled={flow.pending}
                aria-label={tx("开发目标")}
                placeholder={tx("描述开发目标，或粘贴报错信息…")}
                maxLength={12000}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    start();
                  }
                }}
              />
            </div>
            <div className="wb-row">
              <AgentPicker value={agent} onChange={chooseAgent} />
              <Btn
                tone="bare"
                className="wb-attachment"
                title={context ? tx("已附加上下文") : tx("添加上下文")}
                aria-label={context ? tx("已附加上下文") : tx("添加上下文")}
                icon={context ? "close" : "link"}
                onClick={() => {
                  if (context) {
                    setContext("");
                    return;
                  }
                  const item = read();
                  if (item) setContext(attachmentText(item));
                  else open();
                }}
              >
                <span>{context ? tx("已附加上下文") : tx("添加上下文")}</span>
              </Btn>
              <Btn
                icon="config"
                tone="bare"
                aria-label={tx("高级设置")}
                title={[
                  tx("高级设置"),
                  agent === "codex" && modelLabel(flow.codex),
                  flow.options.check,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                onClick={flow.settings}
                disabled={flow.pending}
              >
                {tx("高级设置")}
              </Btn>
              <span className="wb-fill" />
              {flow.planning ? (
                <Btn icon="stop" onClick={() => void store.cancel(flow.planning)}>
                  {tx("停止")}
                </Btn>
              ) : (
                <div className="wb-row wb-start-actions">
                  <Btn
                    tone="soft"
                    title={tx("发送目标和上下文生成计划")}
                    disabled={flow.pending || !goal.trim()}
                    onClick={() => void flow.planOnly(goal, context)}
                  >
                    {tx("仅生成计划")}
                  </Btn>
                  <Btn
                    tone="primary"
                    icon="play"
                    onClick={start}
                    disabled={flow.pending || !goal.trim()}
                  >
                    {flow.options.mode === "manual" ? tx("预览计划") : tx("开始开发")}
                  </Btn>
                </div>
              )}
            </div>
          </div>
          <div className="wb-card wb-table" data-batch={!!batch}>
            <div className="wb-row wb-table-heading">
              <Picker
                value={filter}
                choose={setFilter}
                label={tx("任务筛选")}
                values={[
                  ["all", tx("全部任务") + " " + tasks.length],
                  ["active", tx("进行中")],
                  ["action", tx("待确认")],
                  ["finished", tx("已完成")],
                ]}
              />
              <span className="wb-fill" />
              <Btn
                icon="sort"
                aria-label={tx("按创建时间排序")}
                aria-pressed={oldest}
                title={oldest ? tx("最早创建在前") : tx("最近创建在前")}
                tone="bare"
                onClick={() => setOldest(!oldest)}
              />
              <Btn
                icon="search"
                tone="bare"
                aria-label={tx("查找任务")}
                onClick={() => {
                  setShowFind(!showFind);
                  setSearch("");
                }}
              />
            </div>
            {showFind && (
              <input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tx("查找任务")}
              />
            )}
            <div className="wb-task-row wb-table-label">
              <span>{tx("任务")}</span>
              <span>{"Agent"}</span>
              <span>{tx("状态")}</span>
              <span>{tx("最近活动")}</span>
              <span>{tx("用时")}</span>
            </div>
            <div className="wb-scroll">
              {rows.map((t) => (
                <div key={t.id} className="wb-task-item">
                  {batch && (
                    <input
                      type="checkbox"
                      aria-label={tx("选择任务 {name}", { name: t.goal.split("\n")[0] })}
                      checked={batch.has(t.id)}
                      onChange={() => toggle(t.id)}
                    />
                  )}
                  <button
                    className="wb-task-row"
                    type="button"
                    onClick={() => (batch ? toggle(t.id) : select(t.id))}
                    aria-pressed={batch ? batch.has(t.id) : task?.id === t.id}
                    aria-haspopup="menu"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenu({ id: t.id, button: e.currentTarget, x: e.clientX, y: e.clientY });
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setMenu({
                        id: t.id,
                        button: e.currentTarget,
                        x: rect.left + 10,
                        y: rect.bottom,
                      });
                    }}
                  >
                    <span title={t.goal}>
                      <strong>{t.goal.split("\n")[0]}</strong>
                      <small>
                        {t.id.slice(0, 6)} · {t.branch}
                      </small>
                    </span>
                    <Agent id={t.agent} />
                    <Status task={t} />
                    <Activity task={t} />
                    <RecordedTime task={t} />
                  </button>
                  {!batch && (
                    <Btn
                      className="wb-row-delete"
                      icon="trash"
                      tone="bare"
                      title={isBusy(t) && !isMergingTask(t) ? tx("停止并删除") : tx("删除任务")}
                      aria-label={tx("删除任务 {name}", { name: t.goal.split("\n")[0] })}
                      aria-haspopup="dialog"
                      onClick={() => requestRemoval(t.id)}
                    />
                  )}
                </div>
              ))}
              {!rows.length && (
                <Empty
                  icon="tasks"
                  title={tasks.length ? tx("没有匹配结果") : tx("从一个可验收的目标开始")}
                >
                  <p>{tx("输入目标后即可开始开发，也可以先生成计划。")}</p>
                </Empty>
              )}
            </div>
            <div className="wb-row wb-table-footer wb-wrap">
              {batch ? (
                <>
                  <label className="wb-check">
                    <input
                      type="checkbox"
                      checked={!!rows.length && checked.length === rows.length}
                      onChange={(e) =>
                        setBatch(new Set(e.target.checked ? rows.map((t) => t.id) : []))
                      }
                    />
                    {tx("全选")}
                  </label>
                  <span className="wb-fill" />
                  <Btn tone="bare" onClick={() => setBatch(null)}>
                    {tx("取消")}
                  </Btn>
                  <Btn
                    icon="trash"
                    tone="danger"
                    disabled={!checked.length}
                    onClick={() => setRemoval(new Set(checked.map((t) => t.id)))}
                  >
                    {tx("删除 ({n})", { n: checked.length })}
                  </Btn>
                </>
              ) : (
                <>
                  <span>{tx("显示 {n} 项任务", { n: rows.length })}</span>
                  {hiddenCount > 0 && (
                    <Btn
                      tone="bare"
                      onClick={() => {
                        setShowHidden(!showHidden);
                        setSearch("");
                        setFilter("all");
                        select(null);
                      }}
                    >
                      {showHidden ? tx("返回任务列表") : tx("已隐藏 ({n})", { n: hiddenCount })}
                    </Btn>
                  )}
                  <Btn
                    icon="trash"
                    tone="bare"
                    disabled={!rows.length}
                    onClick={() => {
                      store.tell("");
                      setBatch(new Set());
                    }}
                  >
                    {tx("批量删除")}
                  </Btn>
                  <span className="wb-fill" />
                  <Icon name="files" size={13} />
                  <span className="wb-truncate">{host.project}</span>
                </>
              )}
            </div>
          </div>
        </div>
        {task ? (
          <TaskDetail
            key={task.id}
            task={task}
            flow={flow}
            remove={() => requestRemoval(task.id)}
            hidden={hidden.has(task.id)}
            toggleHidden={() => {
              const next = new Set(hidden);
              if (!next.delete(task.id)) next.add(task.id);
              try {
                localStorage.setItem("ubench-hidden-tasks", JSON.stringify([...next]));
                setHidden(next);
                setBatch(null);
                select(null);
                if (next.has(task.id)) store.tell(tx("仅从任务中心隐藏，后台执行和文件均保留。"));
              } catch (error) {
                store.showError(error);
              }
            }}
          />
        ) : (
          <TaskGuide />
        )}
      </div>
    </>
  );
}

function TaskGuide() {
  const { go, host } = useDesk();
  return (
    <div className="wb-card wb-steps">
      <CardTitle title={tx("开始开发")} icon="sparkle" />
      {(
        [
          [
            "agents",
            tx("选择本地 Agent"),
            host.agents.length
              ? host.agents.map((a) => a.name).join(", ")
              : tx("安装并启用可信 CLI。"),
          ],
          ["parallel", tx("并行开发"), tx("每个任务使用独立的 Git 分支和工作目录。")],
          ["checks", tx("自动验收"), tx("运行项目检查，记录实际输出和耗时。")],
          ["review", tx("变更审查"), tx("任务中心可直接确认结果，也可逐项手动审查。")],
        ] as const
      ).map(([page, name, detail]) => (
        <button key={page} type="button" onClick={() => go(page)}>
          <Icon name={page} />
          <span>
            <strong>{name}</strong>
            <small>{detail}</small>
          </span>
          <Icon name="next" />
        </button>
      ))}
    </div>
  );
}

export function Parallel() {
  const { host, store, agent, edit, selected, select, go } = useDesk();
  const { tasks } = useBook();
  const [view, setView] = useState<"map" | "list">("map");
  const [checking, setChecking] = useState(false);
  const [overlap, setOverlap] = useState<{ key: string; files: string[]; failed: string[] } | null>(
    null,
  );
  const [focus, setFocus] = useState<string>();
  const [pause, setPause] = useState(false);
  const [resume, setResume] = useState<Task[] | null>(null);
  const root = tasks.find((task) => task.id === selected) ?? tasks[0];
  const groups = Array.from(new Set(tasks.map((t) => t.group).filter((s): s is string => !!s)));
  const [group, setGroup] = useState<string>("");
  const rows = group ? tasks.filter((t) => t.group === group) : tasks.filter((t) => !isFinished(t));
  const live = rows.filter(isBusy);
  const paused = rows.filter(resumableAgent);
  const finished = rows.filter((t) => t.phase === "approved" || isFinished(t));
  const selectedTask = tasks.find((t) => t.id === focus);
  const key = rows.map((task) => task.id + "-" + task.updated).join(",");
  useEffect(() => {
    if (root?.group) setGroup(root.group);
  }, [root?.group]);
  const check = async () => {
    const files = new Map<string, Set<string>>(),
      failed: string[] = [];
    setChecking(true);
    try {
      for (const task of rows.filter((t) => t.path)) {
        try {
          const review = await store.api.git(host.directory, { action: "review", id: task.id });
          for (const path of review.files.flatMap((change) => [change.path, change.original])) {
            if (!path) continue;
            const owners = files.get(path) ?? new Set<string>();
            owners.add(task.branch);
            files.set(path, owners);
          }
        } catch (reason) {
          failed.push(task.branch + " · " + localizeMessage(reason));
        }
      }
      setOverlap({
        key,
        files: Array.from(files.entries())
          .filter(([, owners]) => owners.size > 1)
          .map(([path, owners]) => path + "  ·  " + Array.from(owners).join(" / ")),
        failed,
      });
    } finally {
      setChecking(false);
    }
  };
  const create = () => edit({ kind: "task", parallel: true, seed: taskSeed(agent, "parallel") });
  return (
    <>
      <Head
        page="parallel"
        detail={
          <select
            aria-label={tx("任务组")}
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">{tx("全部未结束任务")}</option>
            {groups.map((id) => (
              <option value={id} key={id}>
                {id.slice(0, 6)} · {tasks.find((t) => t.group === id)?.goal.slice(0, 42)}
              </option>
            ))}
          </select>
        }
      >
        <Btn icon="branches" onClick={() => setView(view === "list" ? "map" : "list")}>
          {view === "list" ? tx("任务依赖图") : tx("工作目录")}
        </Btn>
        {!live.length && paused.length ? (
          <Btn
            icon="play"
            disabled={paused.length > 4}
            title={
              paused.length > 4 ? tx("一次最多继续四个任务，请选择任务组或逐个继续。") : undefined
            }
            onClick={() => setResume(paused)}
          >
            {tx("继续全部")}
          </Btn>
        ) : (
          <Btn icon="pause" disabled={!live.length} onClick={() => setPause(true)}>
            {tx("暂停全部")}
          </Btn>
        )}
        <Btn icon="plus" tone="primary" onClick={create}>
          {tx("分配任务")}
        </Btn>
      </Head>
      <div className="wb-scroll wb-parallel">
        {!rows.length ? (
          <Empty title={tx("并行分配多个独立目标")} icon="parallel">
            <p>{tx("一次最多分配四个任务。每个任务可选择不同的 Agent 和分支。")}</p>
            <Btn tone="primary" icon="plus" onClick={create}>
              {tx("分配任务")}
            </Btn>
          </Empty>
        ) : (
          <>
            {view === "map" && (
              <div className="wb-card">
                <CardTitle
                  title={tx("任务依赖图")}
                  actions={
                    <span className="wb-muted">{tx("{n} 项运行中", { n: live.length })}</span>
                  }
                />
                <div className="wb-diagram">
                  <div className="wb-tree" style={{ minHeight: Math.max(210, rows.length * 78) }}>
                    <button type="button" onClick={create}>
                      <Icon name="parallel" />
                      <div>
                        {tx("拆分开发任务")}
                        <small>
                          {tx("{n} 个工作目录", { n: rows.filter((t) => t.path).length })}
                        </small>
                      </div>
                    </button>
                    <svg viewBox="0 0 100 100" aria-hidden="true" preserveAspectRatio="none">
                      {rows.map((t, i) => {
                        const y = ((i + 0.5) * 100) / rows.length;
                        return (
                          <path
                            d={`M0 50 C60 50 40 ${y} 100 ${y}`}
                            key={t.id}
                            data-phase={t.phase}
                          />
                        );
                      })}
                    </svg>
                    <div className="wb-nodes">
                      {rows.map((t) => (
                        <button
                          type="button"
                          key={t.id}
                          aria-pressed={t.id === root?.id}
                          onClick={() => {
                            select(t.id);
                            setFocus(t.id);
                          }}
                        >
                          <Agent id={t.agent} />
                          <span className="wb-truncate">
                            {t.goal.split("\n")[0]}
                            <small>{t.branch}</small>
                          </span>
                          <Status task={t} />
                        </button>
                      ))}
                    </div>
                    <svg viewBox="0 0 100 100" aria-hidden="true" preserveAspectRatio="none">
                      {rows.map((t, i) => {
                        const y = ((i + 0.5) * 100) / rows.length;
                        return (
                          <path
                            d={`M0 ${y} C60 ${y} 40 50 100 50`}
                            key={t.id}
                            data-phase={t.phase}
                            strokeDasharray={finished.includes(t) ? "" : "4 5"}
                          />
                        );
                      })}
                    </svg>
                    <button
                      type="button"
                      disabled={checking || !rows.some((t) => t.path)}
                      onClick={() => void check()}
                    >
                      <Icon name="checks" />
                      <div>
                        {tx("集成检查")}
                        <small>
                          {finished.length} / {rows.length} · {tx("已审查")}
                        </small>
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            )}
            <CardTitle
              title={tx("独立工作目录")}
              icon="branches"
              actions={
                <Btn
                  icon="checks"
                  onClick={() => void check()}
                  disabled={checking || !rows.some((t) => t.path)}
                >
                  {checking ? tx("正在检查…") : tx("检查重叠文件")}
                </Btn>
              }
            />
            {overlap?.key === key && (
              <div
                className={
                  overlap.failed.length || overlap.files.length ? "wb-caution" : "wb-success"
                }
              >
                <div>
                  {overlap.failed.length
                    ? tx("部分工作目录检查失败。")
                    : overlap.files.length
                      ? tx("多个任务修改了同一文件，请逐项审查。")
                      : tx("当前未发现重叠文件。合并前仍需验收。")}
                  <pre>{[...overlap.failed, ...overlap.files].join("\n")}</pre>
                </div>
              </div>
            )}
            <div className="wb-workers" data-list={view === "list"}>
              {rows.map((t) => (
                <div className="wb-card wb-worker" key={t.id}>
                  <div className="wb-row">
                    <Agent id={t.agent} />
                    <span className="wb-fill" />
                    <Status task={t} />
                  </div>
                  <strong className="wb-truncate">{t.goal.split("\n")[0]}</strong>
                  <button
                    type="button"
                    title={t.path}
                    disabled={!t.path}
                    className="wb-location"
                    onClick={() => void host.goToTree(t.path).catch(store.showError)}
                  >
                    <Icon name="branches" size={14} />
                    <span>{view === "list" ? t.path || t.branch : t.branch}</span>
                    <Icon name="open" size={13} />
                  </button>
                  <Activity task={t} />
                  <CheckoutStatus task={t} />
                  <LiveOutput task={t} />
                  <div className="wb-row wb-wrap">
                    <Btn tone="bare" icon="terminal" onClick={() => setFocus(t.id)}>
                      {tx("查看输出")}
                    </Btn>
                    <span className="wb-fill" />
                    <TaskActions task={t} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {selectedTask && (
        <Sheet
          title={tx("执行记录")}
          subtitle={selectedTask.branch}
          close={() => setFocus(undefined)}
          wide
          footer={
            <>
              <Btn onClick={() => setFocus(undefined)}>{tx("关闭")}</Btn>
              <span className="wb-fill" />
              <Btn
                onClick={() => {
                  setFocus(undefined);
                  go("tasks", selectedTask.id);
                }}
              >
                {tx("查看任务")}
              </Btn>
              <Btn
                tone="primary"
                disabled={!selectedTask.path}
                onClick={() => {
                  setFocus(undefined);
                  go("review", selectedTask.id);
                }}
              >
                {tx("审查变更")}
              </Btn>
            </>
          }
        >
          <LiveOutput task={selectedTask} />
        </Sheet>
      )}
      {resume && <ResumeJobs tasks={resume} close={() => setResume(null)} />}
      {pause && (
        <Sheet
          title={tx("暂停全部")}
          close={() => setPause(false)}
          footer={
            <>
              <Btn onClick={() => setPause(false)}>{tx("取消")}</Btn>
              <Btn
                tone="primary"
                onClick={() => {
                  void Promise.all(live.map((t) => store.pause(t.id)));
                  setPause(false);
                }}
              >
                {tx("暂停全部")}
              </Btn>
            </>
          }
        >
          {tx("停止当前组中已启动的进程，保留各工作目录中的修改。")}
        </Sheet>
      )}
    </>
  );
}
