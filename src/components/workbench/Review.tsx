import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { localizeMessage, tx } from "../../lib/i18n";
import { matchesReview } from "../../lib/workbench/reports";
import { useDelivery } from "./TaskDelivery";
import type { GitChange } from "../../lib/git-snapshot";
import type { GitReview, Task } from "../../lib/workbench/types";
import { isBusy, isFinished, sensitivePath, taskSeed } from "../../lib/workbench/context";
import { changeLayout, changeFileName } from "../../lib/git-changes";
import {
  compactDiffFileHeader,
  diffSourceLines,
  linkedDiffLayout,
  parseGitDiff,
} from "../../lib/git-diff";
import { fileLanguage } from "../../lib/file-code";
import { useSettings } from "../../lib/SettingsContext";
import { isLightInterfaceTheme } from "../../lib/interface-themes";
import { GitDiffContent, type GitDiffContentHandle } from "../GitDiffContent";
import { useBook, useDesk } from "./Bridge";
import {
  Agent,
  Btn,
  CardTitle,
  Empty,
  Field,
  Head,
  Picker,
  Sheet,
  Status,
  TaskSelect,
  time,
} from "./Common";
import { Icon } from "./Icons";

type Diff = { text: string; truncated: boolean; full_file: boolean };
type Action = "commit" | "rollback" | "restore" | "approve" | "integrate" | "finish";
const actions = (): Record<Action, string> => ({
  commit: tx("创建检查点"),
  rollback: tx("回滚任务"),
  restore: tx("恢复任务分支"),
  approve: tx("通过审查"),
  integrate: tx("合入本地分支"),
  finish: tx("结束任务"),
});
export function CodeDiff({ diff, change }: { diff: Diff; change: GitChange }) {
  const { settings, light } = useSettings();
  const [mode, setMode] = useState<"split" | "inline" | "linked">("inline");
  const [active, setActive] = useState(0);
  const [wrap, setWrap] = useState(false);
  const ref = useRef<GitDiffContentHandle>(null);
  const split = useRef(50);
  const lang = useMemo(() => fileLanguage(change.path), [change.path]);
  const lines = useMemo(() => parseGitDiff(diff.text), [diff.text]);
  const display = useMemo(() => compactDiffFileHeader(lines), [lines]);
  const layout = useMemo(() => linkedDiffLayout(display), [display]);
  const source = useMemo(() => diffSourceLines(lines), [lines]);
  const jump = useCallback((n: number) => {
    ref.current?.jump(n, "center");
    setActive(n);
  }, []);
  const count = layout.blocks.length;
  const total = useMemo(
    () =>
      lines.reduce(
        (n, line) => {
          if (line.kind === "added") n[0]++;
          if (line.kind === "removed") n[1]++;
          return n;
        },
        [0, 0],
      ),
    [lines],
  );
  return (
    <section className="git-diff wb-code-diff" data-linked={mode === "linked" || undefined}>
      <div className="wb-row wb-review-mode">
        <span className="wb-truncate" title={change.path}>
          {changeFileName(change.path)}
        </span>
        <span className="wb-green">+{total[0]}</span>
        <span className="wb-red">−{total[1]}</span>
        <span className="wb-fill" />
        <Picker
          label={tx("对比方式")}
          value={mode}
          choose={setMode}
          values={[
            ["inline", tx("行内")],
            ["split", tx("并排")],
            ["linked", tx("连线")],
          ]}
        />
      </div>
      {diff.truncated && <small>{tx("Diff 较大，仅显示前 2 MB 或 10,000 行。")}</small>}
      {diff.text ? (
        <GitDiffContent
          key={mode}
          ref={ref}
          language={lang}
          originalLanguage={change.original ? fileLanguage(change.original) : lang}
          lines={display}
          folded={false}
          activeBlock={active}
          onJump={jump}
          sideBySide={mode === "split"}
          layout={layout}
          linked={mode === "linked"}
          onActiveBlock={setActive}
          sourceLines={source}
          split={split}
          wrap={wrap}
          light={isLightInterfaceTheme(settings.interfaceTheme, light)}
        />
      ) : (
        <Empty icon="file" title={tx("没有可显示的文本差异。")} />
      )}
      <div className="wb-row wb-change-nav">
        <span>{lang?.name ?? ""}</span>
        <Btn tone="bare" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          {tx("自动换行")}
        </Btn>
        <span className="wb-fill" />
        <Btn
          icon="up"
          tone="bare"
          disabled={!count || active <= 0}
          aria-label={tx("上一处变更")}
          onClick={() => jump(active - 1)}
        />
        <small>
          {count ? active + 1 : 0} / {count}
        </small>
        <Btn
          icon="down"
          tone="bare"
          disabled={!count || active >= count - 1}
          aria-label={tx("下一处变更")}
          onClick={() => jump(active + 1)}
        />
      </div>
    </section>
  );
}
function changeLine(change: GitChange) {
  const path = change.original ? `${change.original} → ${change.path}` : change.path;
  return `${change.index}${change.working}   ${path}`;
}
export function readDiff(root: string, snapshot: GitReview, change: GitChange) {
  const untracked = change.index === "?";
  return invoke<Diff>("git_diff", {
    directory: snapshot.checkout?.path ?? root,
    path: change.path,
    original: change.original,
    reference: untracked ? null : snapshot.base,
    mode: untracked ? "working" : "reference-working",
    fullFile: false,
  });
}
function Approval({
  action,
  snapshot,
  task,
  close,
  done,
}: {
  action: Action;
  snapshot: GitReview;
  task: Task;
  close: () => void;
  done: (value: GitReview) => void;
}) {
  const { store, host } = useDesk();
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState<GitReview>();
  const token = snapshot.token,
    id = task.id;
  const branch = source?.branch ?? "";
  useEffect(() => {
    if (action !== "integrate") return;
    let current = true;
    store.api
      .git(host.directory, { action: "review", id: null })
      .then((result) => {
        if (current) setSource(result);
      })
      .catch((err) => {
        if (current) setError(localizeMessage(err));
      });
    return () => {
      current = false;
    };
  }, [action, host.directory, store]);
  const commit = action === "commit";
  const changes = commit ? snapshot.pending : snapshot.files;
  const submit = async () => {
    if (busy) return;
    if (action === "integrate") {
      if (!source || !branch || confirm !== branch) return;
      close();
      host.protect(async () => {
        try {
          const result = await store.act({
            action: "integrate",
            id,
            token,
            expected: source.head,
            target: branch,
          });
          done(result);
          if (result.integration?.pending) {
            store.tell(tx("合入 {branch} 时遇到冲突，请先解决或中止合并。", { branch }));
            return () => host.open("conflicts");
          }
          store.tell(tx("已合入本地分支。"));
        } catch (err) {
          store.showError(err);
        }
      });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result =
        action === "commit"
          ? await store.act({ action, id, token, message })
          : await store.act({ action, id, token });
      done(result);
      close();
    } catch (err) {
      setError(localizeMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const allowed =
    !busy &&
    (!commit || message.trim().length > 0) &&
    (action !== "integrate" ||
      (!!source && !!branch && !source.pending.length && !source.merge && confirm === branch));
  return (
    <Sheet
      title={actions()[action]}
      subtitle={task.path}
      close={close}
      busy={busy}
      footer={
        <>
          <Btn disabled={busy} onClick={close}>
            {tx("取消")}
          </Btn>
          <Btn
            tone={action === "rollback" || action === "integrate" ? "danger" : "primary"}
            disabled={!allowed}
            onClick={() => void submit()}
          >
            {actions()[action]}
          </Btn>
        </>
      }
    >
      <div className="wb-row wb-wrap">
        <Icon name="branches" />
        <strong>{task.branch}</strong>
        <code>{snapshot.tip.slice(0, 10)}</code>
        {source && (
          <>
            <Icon name="arrow" />
            <strong>{branch || "HEAD"}</strong>
            <code>{source.head.slice(0, 10)}</code>
          </>
        )}
      </div>
      {commit && (
        <>
          <div className="wb-caution">
            {tx("将以下全部文件提交到任务分支。请检查新增文件和敏感信息。此操作不推送。")}
          </div>
          <Field label={tx("提交信息")}>
            <textarea
              data-autofocus
              rows={4}
              maxLength={10000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </Field>
        </>
      )}
      {action === "integrate" && (
        <>
          <div className="wb-caution">
            {tx("在当前项目执行本地 Git 合并。若有冲突，请在开发工作台解决。不推送到远程仓库。")}
          </div>
          {source && (source.pending.length > 0 || source.merge || !branch) ? (
            <div className="wb-error-text">{tx("请先切换到目标分支并处理所有未提交的变更。")}</div>
          ) : (
            <Field label={tx("输入目标分支名确认合入")}>
              <input
                autoComplete="off"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </Field>
          )}
        </>
      )}
      {action === "rollback" && (
        <div className="wb-caution">
          {tx("仅将任务工作目录切回起始提交 {sha}。检查点保留在原分支，之后可恢复。", {
            sha: snapshot.base.slice(0, 10),
          })}
        </div>
      )}
      {action === "restore" && <p>{tx("切回原任务分支并恢复最后一次检查点。")}</p>}
      {action === "approve" && (
        <p>{tx("确认已检查文件与验收结果。此操作只记录人工审批，后续变动将使审批失效。")}</p>
      )}
      {action === "finish" && <p>{tx("结束任务，不合入当前项目。独立工作目录和分支均会保留。")}</p>}
      {!!changes.length && <pre className="wb-output">{changes.map(changeLine).join("\n")}</pre>}
      {error && (
        <div role="alert" className="wb-error-text">
          {error}
        </div>
      )}
    </Sheet>
  );
}

export default function Review() {
  const { store, host, go, selected, page, ask, edit, agent } = useDesk();
  const { tasks, reports } = useBook();
  const task = tasks.find((t) => t.id === selected);
  const [result, put] = useState<GitReview>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, refresh] = useState(0);
  const [path, choose] = useState("");
  const [diff, setDiff] = useState<Diff>();
  const [diffError, setDiffError] = useState("");
  const [advice, setAdvice] = useState<{ token: string; path: string; body: string }>();
  const [action, confirm] = useState<Action>();
  const [wide, expand] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const active = page === "review" && host.active;
  const busy = !!task && isBusy(task);
  const id = task?.id ?? null;
  const snapshot = result && (result.checkout?.id ?? null) === id ? result : undefined;
  const delivery = useDelivery(task, snapshot);
  const files = snapshot?.files ?? [];
  const layout = useMemo(() => changeLayout(files, "extension"), [files]);
  const change = files.find((c) => c.path === path) ?? layout.ordered[0];
  const proposal =
    advice?.token === snapshot?.token && advice?.path === change?.path ? advice?.body : "";
  const approval = !!snapshot && snapshot.token === task?.approved;
  const readOnly =
    !!task?.merging || busy || (!!task && isFinished(task)) || !!snapshot?.merge || loading;
  const last = reports.find((r) => matchesReview(r, id, snapshot?.token));
  // The operation returns an updated snapshot. Reloading on dialog close can clear the next dialog's data.
  // 每次操作都会返回最新快照，关闭对话框时重新加载会清空下一个对话框的数据。
  useLayoutEffect(() => {
    if (!active) return;
    let disposed = false;
    setLoading(true);
    setError("");
    put(undefined);
    setDiff(undefined);
    setDiffError("");
    if (task && !task.path) {
      setLoading(false);
      setError(tx("任务还没有工作目录，请先执行任务。"));
      return;
    }
    store.api
      .git(host.directory, { action: "review", id })
      .then((value) => {
        if (!disposed) {
          put(value);
          if (id) store.reconcileMerge(id, value);
        }
      })
      .catch((err) => {
        if (!disposed) setError(localizeMessage(err));
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [active, host.directory, store, id, revision, task?.path, busy]);
  useEffect(() => {
    if (!active || !snapshot || !change) return;
    let disposed = false;
    setDiff(undefined);
    setDiffError("");
    readDiff(host.directory, snapshot, change)
      .then((value) => {
        if (!disposed) setDiff(value);
      })
      .catch((err) => {
        if (!disposed) setDiffError(localizeMessage(err));
      });
    return () => {
      disposed = true;
    };
  }, [snapshot, change, active, host.directory]);
  useEffect(() => {
    confirm(undefined);
    setFeedback(null);
    choose("");
    setAdvice(undefined);
  }, [id]);
  const browse = () => {
    if (task?.path) void host.goToTree(task.path).catch(store.showError);
    else go("git");
  };
  const review = () => {
    if (!snapshot || !diff || !change) return;
    const text = [task?.goal ?? "", files.slice(0, 80).map(changeLine).join("\n"), diff.text].join(
      "\n\n",
    );
    ask({
      title: tx("AI 审查"),
      instruction: tx(
        "审查当前文件差异，按风险排序。引用具体行，说明行为变化和遗漏的测试，区分推测与证据。不要修改文件。",
      ),
      source: { page: "review", title: change.path, path: change.path, text },
      action: tx("保留审查意见"),
      apply: (body) => setAdvice({ body, path: change.path, token: snapshot.token }),
    });
  };
  return (
    <>
      <Head page="review" detail={<TaskSelect taskOnly />}>
        <Btn icon="git" onClick={browse}>
          {tx("本地对比")}
        </Btn>
        <Btn icon="checks" onClick={() => go("checks", id)}>
          {tx("查看验收")}
        </Btn>
        {task?.path && !isFinished(task) && (
          <Btn
            icon="history"
            disabled={
              readOnly || !!snapshot?.pending.length || !snapshot || snapshot.tip === snapshot.base
            }
            onClick={() => confirm(snapshot?.detached ? "restore" : "rollback")}
          >
            {actions()[snapshot?.detached ? "restore" : "rollback"]}
          </Btn>
        )}
        <Btn
          icon="refresh"
          disabled={loading}
          title={tx("刷新")}
          aria-label={tx("刷新")}
          onClick={() => refresh((n) => n + 1)}
        />
      </Head>
      {error ? (
        <div className="wb-card wb-grow">
          <Empty icon="warning" title={error}>
            <Btn icon="git" onClick={browse}>
              {tx("本地对比")}
            </Btn>
            {task && (
              <Btn icon="tasks" onClick={() => go("tasks", task.id)}>
                {tx("查看任务")}
              </Btn>
            )}
          </Empty>
        </div>
      ) : !snapshot ? (
        <div role="status">{tx("正在读取…")}</div>
      ) : (
        <>
          <div className="wb-row wb-card wb-pad wb-wrap wb-review-summary">
            <Icon name="branches" />
            <b>{task?.branch || snapshot.branch || "HEAD"}</b>
            <code>{snapshot.head.slice(0, 8)}</code>
            {task && (
              <>
                <Icon name="arrow" />
                <span>{host.branch || task.target}</span>
              </>
            )}
            <span className="wb-muted">{tx("{n} 个文件", { n: files.length })}</span>
            <span className="wb-fill" />
            {task && (
              <>
                <Agent id={task.agent} />
                <Status task={task} />
              </>
            )}
            {snapshot.merge && (
              <Btn tone="soft" onClick={() => (task ? browse() : go("conflicts"))}>
                {tx("解决冲突")}
              </Btn>
            )}
          </div>
          <div className="wb-review-grid" data-wide={wide || undefined}>
            <div className="wb-card wb-review-files">
              <CardTitle title={tx("变更文件")} actions={<small>{files.length}</small>} />
              <div className="wb-scroll">
                {layout.groups?.map(([extension, items]) => (
                  <details key={extension} open>
                    <summary>
                      {extension || tx("无扩展名")} <small>{items.length}</small>
                    </summary>
                    {items.map((c) => (
                      <button
                        type="button"
                        key={c.path}
                        aria-pressed={change === c}
                        onClick={() => {
                          if (change === c) {
                            if (diffError) refresh((n) => n + 1);
                            return;
                          }
                          setDiff(undefined);
                          choose(c.path);
                        }}
                        title={c.path}
                      >
                        <span>
                          <b>{changeFileName(c.path)}</b>
                          <small>
                            {c.path.includes("/") ? c.path.slice(0, c.path.lastIndexOf("/")) : "/"}
                          </small>
                        </span>
                        <code>{c.index.trim() || c.working.trim()}</code>
                      </button>
                    ))}
                  </details>
                ))}
              </div>
              <div className="wb-checkpoints">
                <strong>{tx("任务检查点")}</strong>
                <span>
                  <i />
                  {tx("当前")}
                  <code>{snapshot.head.slice(0, 7)}</code>
                </span>
                {task && (
                  <span>
                    <i />
                    {tx("任务开始")}
                    <code>{snapshot.base.slice(0, 7)}</code>
                  </span>
                )}
                {task && snapshot.detached && (
                  <span>
                    <i />
                    {tx("保留分支")}
                    <code>{snapshot.tip.slice(0, 7)}</code>
                  </span>
                )}
              </div>
            </div>
            <div className="wb-card wb-diff-body">
              <div className="wb-row wb-diff-title">
                <span title={change?.path}>{change?.path ?? tx("本地对比")}</span>
                <span className="wb-fill" />
                <Btn
                  icon="open"
                  title={tx("展开对比")}
                  aria-pressed={wide}
                  tone="bare"
                  onClick={() => expand(!wide)}
                />
              </div>
              {diffError ? (
                <div className="wb-error-text">{diffError}</div>
              ) : !change ? (
                <Empty
                  icon="checks"
                  title={snapshot.detached ? tx("已回到起始提交") : tx("没有待审查的变更")}
                />
              ) : !diff ? (
                <small>{tx("正在读取…")}</small>
              ) : (
                <CodeDiff diff={diff} change={change} key={change.path} />
              )}
            </div>
            <div className="wb-card wb-review-result">
              <CardTitle title={tx("AI 审查意见（可选）")} icon="sparkle" />
              <div className="wb-scroll wb-pad">
                {proposal ? (
                  <pre>{proposal}</pre>
                ) : (
                  <p>{tx("选择文件并确认发送范围后，获取具体的风险与补测建议。")}</p>
                )}
                <Btn
                  icon="sparkle"
                  tone="soft"
                  disabled={!change || !diff || sensitivePath(change.path)}
                  onClick={review}
                >
                  {tx("审查当前文件")}
                </Btn>
                <h3>{tx("审查事项")}</h3>
                <p data-ok={!snapshot.merge}>
                  <Icon name={snapshot.merge ? "warning" : "check"} />
                  {snapshot.merge ? tx("请先解决合并冲突。") : tx("无进行中的合并")}
                </p>
                <p data-ok={!snapshot.pending.length}>
                  <Icon name={snapshot.pending.length ? "clock" : "check"} />
                  {tx("{n} 个未提交文件", { n: snapshot.pending.length })}
                </p>
                <p data-ok={last?.outcome.success ?? false}>
                  <Icon name={last?.outcome.success ? "check" : "clock"} />
                  {last
                    ? time(last.at) + " · " + (last.outcome.success ? tx("验收通过") : tx("未通过"))
                    : tx("此版本暂无验收记录")}
                </p>
                {task && approval && (
                  <p className="wb-green">
                    <Icon name="shield" />
                    {tx("已通过人工审查。")}
                  </p>
                )}
                {task?.approved && !approval && (
                  <div className="wb-caution">{tx("变更已更新，请重新审查。")}</div>
                )}
              </div>
              {task?.merging && (
                <div className="wb-caution">
                  {tx("请在项目分支 {branch} 上核对合并结果。", { branch: task.merging })}
                  {snapshot.integration?.pending && (
                    <Btn icon="conflicts" onClick={() => go("conflicts")}>
                      {tx("解决冲突")}
                    </Btn>
                  )}
                </div>
              )}
              <div className="wb-review-actions wb-pad">
                {task && !snapshot.detached && !isFinished(task) && (
                  <Btn
                    icon="sessions"
                    disabled={readOnly}
                    onClick={() => setFeedback(proposal || "")}
                  >
                    {tx("反馈修改")}
                  </Btn>
                )}
                {!task && change && (
                  <>
                    <Btn
                      icon="tasks"
                      onClick={() =>
                        edit({
                          kind: "task",
                          seed: taskSeed(agent, "review", "", [change.path, proposal].join("\n")),
                        })
                      }
                    >
                      {tx("派任务")}
                    </Btn>
                    <Btn tone="primary" icon="git" onClick={browse}>
                      {tx("在 Git 中提交")}
                    </Btn>
                  </>
                )}
                {task && !isFinished(task) && !snapshot.detached && (
                  <>
                    {!!snapshot.files.length && !snapshot.integration?.pending && (
                      <Btn
                        tone="primary"
                        icon="branches"
                        disabled={readOnly || host.busy || delivery.busy}
                        onClick={() => delivery.open()}
                      >
                        {tx("人工确认合入")}
                      </Btn>
                    )}
                    {snapshot.pending.length > 0 ? (
                      <Btn
                        icon="plus"
                        tone="soft"
                        disabled={readOnly}
                        onClick={() => confirm("commit")}
                      >
                        {actions().commit}
                      </Btn>
                    ) : (
                      snapshot.tip !== snapshot.base &&
                      (approval ? (
                        <Btn
                          tone="primary"
                          disabled={readOnly}
                          icon="branches"
                          onClick={() => confirm("integrate")}
                        >
                          {actions().integrate}
                        </Btn>
                      ) : (
                        <Btn
                          icon="check"
                          tone="soft"
                          disabled={readOnly}
                          onClick={() => confirm("approve")}
                        >
                          {actions().approve}
                        </Btn>
                      ))
                    )}
                    {!snapshot.pending.length && (
                      <Btn tone="bare" disabled={readOnly} onClick={() => confirm("finish")}>
                        {actions().finish}
                      </Btn>
                    )}
                  </>
                )}
                {task && snapshot.detached && (
                  <Btn
                    tone="primary"
                    icon="history"
                    disabled={readOnly || !!snapshot.pending.length}
                    onClick={() => confirm("restore")}
                  >
                    {actions().restore}
                  </Btn>
                )}
              </div>
            </div>
          </div>
          {delivery.dialog}
          {action && task && (
            <Approval
              action={action}
              task={task}
              snapshot={snapshot}
              close={() => confirm(undefined)}
              done={(value) => {
                put(value);
                confirm(undefined);
                host.changed();
              }}
            />
          )}
          {feedback !== null && task && (
            <Sheet
              title={tx("反馈修改")}
              close={() => setFeedback(null)}
              footer={
                <>
                  <Btn onClick={() => setFeedback(null)}>{tx("取消")}</Btn>
                  <Btn
                    tone="primary"
                    disabled={!feedback.trim()}
                    onClick={() => {
                      setFeedback(null);
                      edit({
                        kind: "task",
                        edit: task,
                        seed: { ...task, goal: task.goal + "\n\n" + feedback },
                      });
                    }}
                  >
                    {tx("预览计划")}
                  </Btn>
                </>
              }
            >
              <Field label={tx("修改要求")}>
                <textarea
                  data-autofocus
                  rows={8}
                  value={feedback}
                  maxLength={8000}
                  onChange={(e) => setFeedback(e.target.value)}
                />
              </Field>
            </Sheet>
          )}
        </>
      )}
    </>
  );
}
