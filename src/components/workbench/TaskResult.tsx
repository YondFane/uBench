import { FailureOutput } from "./CodexFields";
import { useEffect, useState, lazy, Suspense } from "react";
import { tx, localizeMessage } from "../../lib/i18n";
import { isBusy, isFinished } from "../../lib/workbench/context";
import type { Task, GitReview, RunReport } from "../../lib/workbench/types";
import type { ReadyMerge } from "../../lib/workbench/task-flow";
import type { GitChange } from "../../lib/git-snapshot";
import { useBook, useDesk } from "./Bridge";
import { Btn, Sheet } from "./Common";
import { Icon } from "./Icons";

const CodeDiff = lazy(() => import("./Review").then((m) => ({ default: m.CodeDiff })));

export function useTaskSnapshot(task: Task) {
  const { host, store, page } = useDesk();
  const [view, setView] = useState<{ task: Task; value?: GitReview; error?: string }>();
  const [reload, refresh] = useState(0);
  useEffect(() => {
    if (!task.path || isBusy(task) || !host.active || page !== "tasks") return;
    let active = true;
    void store.api
      .git(store.directory, { action: "review", id: task.id })
      .then((value) => {
        if (active) setView({ task, value });
      })
      .catch((e) => {
        if (active) setView({ task, error: localizeMessage(e) });
      });
    return () => {
      active = false;
    };
  }, [task, store, host.active, host.gitRevision, page, reload]);
  const current = view?.task === task ? view : undefined;
  return { snapshot: current?.value, error: current?.error, refresh: () => refresh((n) => n + 1) };
}
type View = ReturnType<typeof useTaskSnapshot>;
function FileDiff({
  task,
  snapshot,
  change,
  close,
}: {
  task: Task;
  snapshot: GitReview;
  change: GitChange;
  close: () => void;
}) {
  const { store } = useDesk();
  const [diff, setDiff] = useState<{ text: string; truncated: boolean; full_file: boolean }>();
  const [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    void (async () => {
      const { readDiff } = await import("./Review");
      const data = await readDiff(store.directory, snapshot, change);
      const now = await store.api.git(store.directory, { action: "review", id: task.id });
      if (snapshot.token !== now.token) throw Error(tx("变更已更新，请重新审查。"));
      if (live) setDiff(data);
    })().catch((e) => {
      if (live) fail(localizeMessage(e));
    });
    return () => {
      live = false;
    };
  }, [task.id, store, snapshot, change]);
  return (
    <Sheet wide title={tx("代码变更")} subtitle={change.path} close={close}>
      {error ? (
        <p role="alert">{error}</p>
      ) : diff ? (
        <div className="wb-task-diff">
          <Suspense fallback={tx("正在加载…")}>
            <CodeDiff change={change} diff={diff} />
          </Suspense>
        </div>
      ) : (
        tx("正在加载…")
      )}
    </Sheet>
  );
}

export function TaskResult({ task, view }: { task: Task; view: View }) {
  const { store } = useDesk();
  const { reports } = useBook();
  const { snapshot, error } = view;
  const [file, show] = useState<GitChange>();
  const plan = store.proposal(task);
  const result = task.result;
  const old = !!(snapshot && result && !isFinished(task) && snapshot.token !== result.token);
  const report = reports.find(
    (r) =>
      r.task === task.id &&
      r.source !== "import" &&
      r.token &&
      r.token === (isFinished(task) ? result?.token : snapshot?.token),
  );
  const post = reports.find(
    (r) => r.id === result?.postReport && r.task === null && r.source !== "import",
  );
  const stats = plan?.patch
    .split("\n")
    .reduce(
      ([a, d], line) => [
        a + Number(line.startsWith("+") && !line.startsWith("+++ ")),
        d + Number(line.startsWith("-") && !line.startsWith("--- ")),
      ],
      [0, 0],
    );
  const note = task.steps.at(-1)?.note;
  return (
    <div className="wb-result wb-scroll">
      {old && <p className="wb-caution">{tx("变更已更新，请重新审查。")}</p>}
      {result?.status === "clear" && !plan && <p className="wb-caution">{tx("请重新验收。")}</p>}
      {note && result?.status !== "clear" && (
        <div
          className={
            task.phase === "failed" || result?.status === "regression"
              ? "wb-error-text"
              : "wb-result-note"
          }
        >
          {localizeMessage(note)}
        </div>
      )}
      {task.failureLog && <FailureOutput log={task.failureLog} />}
      {(!task.failureLog || task.summary !== note) && (
        <div className="wb-result-text">
          {result?.summary ||
            task.summary ||
            (task.failureLog ||
            !task.path ||
            task.phase === "paused" ||
            task.phase === "failed" ||
            (task.phase === "review" && !task.result)
              ? task.goal
              : tx("Agent 没有输出，请检查命令行配置。"))}
        </div>
      )}
      {task.plan && (
        <details>
          <summary>{tx("开发计划")}</summary>
          <p>{task.plan}</p>
        </details>
      )}
      {report && <Report report={report} />}
      {post && <Report report={post} post={result?.status} />}
      {result?.review && (
        <section>
          <strong className={result.status === "blocked" || old ? "wb-yellow" : "wb-green"}>
            {tx("AI 审查")}
          </strong>
          <p>{result.review}</p>
          {result.conflicts > 0 && (
            <small>{tx("已准备 {n} 处冲突的解决方案。", { n: result.conflicts })}</small>
          )}
          {result.message && (
            <details>
              <summary>{tx("提交信息")}</summary>
              <p>{result.message}</p>
            </details>
          )}
        </section>
      )}
      {task.path && result?.status !== "unchanged" && (
        <section>
          <div className="wb-row">
            <strong>
              {tx("代码变更")}
              {snapshot ? ` · ${snapshot.files.length}` : ""}
            </strong>
            <span className="wb-fill" />
            {stats && !old && (
              <>
                <span className="wb-green">+{stats[0]}</span>
                <span className="wb-red">−{stats[1]}</span>
              </>
            )}
            <Btn
              tone="bare"
              icon="refresh"
              aria-label={tx("刷新")}
              title={tx("刷新")}
              onClick={view.refresh}
            />
          </div>
          {error ? (
            <div className="wb-error-text">{error}</div>
          ) : !snapshot ? (
            tx("正在加载…")
          ) : !snapshot.files.length ? (
            <small>{tx("没有待审查的变更")}</small>
          ) : (
            snapshot.files.map((c) => (
              <button
                type="button"
                key={c.path}
                className="wb-result-file"
                title={c.path}
                onClick={() => show(c)}
              >
                <Icon size={14} name="file" />
                <span>{c.path}</span>
                <Icon name="next" size={13} />
              </button>
            ))
          )}
          {file && snapshot && (
            <FileDiff task={task} snapshot={snapshot} change={file} close={() => show(undefined)} />
          )}
        </section>
      )}
      {task.target && !plan && result?.status !== "unchanged" && (
        <div className="wb-row">
          <Icon name="branches" size={14} />
          <b>{tx("合入目标")}</b>
          <span className="wb-truncate" title={task.target}>
            {task.target}
          </span>
          <code>{(result?.expected || task.base).slice(0, 8)}</code>
        </div>
      )}
    </div>
  );
}

function Report({ report, post }: { report: RunReport; post?: string }) {
  const passed = post ? post === "verified" : report.outcome.success;
  return (
    <details className={post ? "wb-post-check" : undefined}>
      <summary className={passed ? "wb-green" : "wb-red"}>
        {post ? tx("合入后回归") : tx("自动验收")} · {passed ? tx("验收通过") : tx("未通过")} ·{" "}
        {report.label}
      </summary>
      <pre>
        {[report.outcome.stdout, report.outcome.stderr].filter(Boolean).join("\n") ||
          tx("退出码 {p0}", { p0: report.outcome.code ?? "—" })}
      </pre>
    </details>
  );
}

export function MergePreview({ task, plan }: { task: Task; plan: ReadyMerge }) {
  const [patch, enlarge] = useState(false);
  return (
    <div className="wb-row wb-merge-preview">
      <Icon name="branches" size={14} />
      <span className="wb-truncate" title={tx("合入目标") + " · " + task.target}>
        {task.target}
      </span>
      <code>{plan.result.expected.slice(0, 8)}</code>
      <span className="wb-fill" />
      <Btn tone="bare" icon="review" onClick={() => enlarge(true)}>
        {tx("查看最终合入差异")}
      </Btn>
      {patch && plan && (
        <Sheet
          wide
          title={tx("查看最终合入差异")}
          subtitle={task.target + " · " + plan.result.expected.slice(0, 8)}
          close={() => enlarge(false)}
        >
          <pre className="wb-output wb-patch">
            {plan.patch.split("\n").map((line, index) => (
              <span
                key={index}
                className={line.startsWith("+") ? "wb-green" : line.startsWith("-") ? "wb-red" : ""}
              >
                {line + "\n"}
              </span>
            ))}
          </pre>
        </Sheet>
      )}
    </div>
  );
}
