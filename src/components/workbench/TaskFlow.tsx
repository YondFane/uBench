import { CodexFields, FailureOutput } from "./CodexFields";
import {
  AgentFailure,
  defaults,
  modelLabel,
  validSettings,
} from "../../lib/workbench/agent-diagnostics";
import { useEffect, useRef, useState } from "react";
import { tx } from "../../lib/i18n";
import { prepareSeed, checkedPrompt, taskSeed, redact } from "../../lib/workbench/context";
import { checkPresets, protectedTarget, type FlowOptions } from "../../lib/workbench/task-flow";
import type { Seed, Task } from "../../lib/workbench/types";
import { useDesk } from "./Bridge";
import { Btn, Sheet, Field } from "./Common";

type Request = {
  seed: Seed;
  previous?: Task;
  prompt: string;
  start: { token: string; branch: string };
  target: string;
  head: string;
  dirty: number;
  existingChanges: number;
  grant: string;
  options: FlowOptions;
  retry: boolean;
};

export function useTaskFlow(clear: () => void) {
  const { host, store, select, agent, edit } = useDesk();
  const [codex, setCodex] = useState(defaults);
  const [planFailure, showFailure] = useState<AgentFailure>();
  const [options, setOptions] = useState(store.flowOptions);
  const configure = (value: FlowOptions) => {
    store.flowOptions = value;
    setOptions(value);
    grant.current = "";
  };
  const [settings, showSettings] = useState(false);
  const [confirmation, confirm] = useState<Request>();
  const [planning, setPlanning] = useState("");
  const [pending, setPending] = useState(false);
  const grant = useRef("");
  const alive = useRef(false);
  const latest = useRef(host);
  latest.current = host;
  useEffect(() => {
    alive.current = true;
    setOptions(store.flowOptions);
    return () => {
      alive.current = false;
      grant.current = "";
    };
  }, [store]);
  const enabled = (id: string) =>
    alive.current &&
    latest.current.directory === store.directory &&
    latest.current.agents.some((a) => a.id === id);
  const merge = (task: Task, auto = false) => {
    if (!enabled(task.agent) || latest.current.busy || (auto && !latest.current.active)) {
      store.tell(tx("请在任务中心确认合入。"));
      return;
    }
    latest.current.protect(async () => {
      try {
        if (!enabled(task.agent)) throw Error(tx("上下文已改变。请重新确认。"));
        const { verification } = await store.acceptResult(task, host.platform, auto);
        void verification.catch(store.showError);
      } catch (err) {
        store.showError(err);
      }
    });
  };
  const begin = (request: Request) => {
    confirm(undefined);
    const { seed, previous, prompt, options: config } = request;
    try {
      if (
        !enabled(seed.agent) ||
        (previous && store.task(previous.id) !== previous) ||
        store.prompt(seed, false, previous) !== prompt
      )
        throw Error(tx("上下文已改变。请重新确认。"));
      if (previous?.failureLog) store.tell("");
      if (!request.retry) grant.current = request.grant;
      if (
        previous &&
        (!request.retry || JSON.stringify(previous.codex) !== JSON.stringify(seed.codex)) &&
        !store.revise(previous.id, seed, true)
      )
        throw Error(tx("请检查任务和 Agent 状态。"));
      const job = previous ? store.task(previous.id) : store.drafts([seed], true)[0];
      select(job.id);
      if (!previous) clear();
      const run = async () => {
        if (!request.retry) {
          const outcome = await store.launch(
            job.id,
            prompt,
            false,
            request.start,
            config.minutes * 60,
            !previous || previous.needsPlan ? "plan" : "execute",
          );
          if (alive.current) latest.current.changed();
          if (!outcome.success || !enabled(seed.agent)) return;
        }
        const ready = await store.assess(job.id, config, host.platform, () => enabled(seed.agent));
        if (ready?.auto && request.head === ready.result.expected && enabled(seed.agent))
          merge(store.task(job.id), true);
      };
      void run().catch(store.showError);
    } catch (err) {
      store.showError(err);
    }
  };
  const start = async (seed: Seed, previous?: Task, retry = false) => {
    if (pending || planning || confirmation) return;
    if (options.mode === "manual" && !retry) {
      edit({ kind: "task", seed, edit: previous });
      return;
    }
    setPending(true);
    try {
      const plan = prepareSeed(seed);
      if (!enabled(plan.agent)) throw Error(tx("请先在 Agent 管理中启用已安装的 CLI。"));
      const prompt = checkedPrompt(store.prompt(plan, false, previous));
      const root = await store.api.git(store.directory, { action: "review", id: null });
      if (root.merge || root.detached || !root.branch || !root.head)
        throw Error(tx("请先切换到本地分支，再创建任务工作目录。"));
      const work = previous?.path ? await store.inspectTask(previous) : undefined;
      if (!alive.current || !latest.current.active) return;
      const target = previous?.target || root.branch;
      if (root.branch !== target) throw Error(tx("请先切换到目标分支并处理所有未提交的变更。"));
      const config = {
        ...options,
        mode:
          !retry && options.mode === "confirm"
            ? ("confirm" as const)
            : options.mode === "auto" && !protectedTarget(target) && !retry
              ? ("auto" as const)
              : ("smart" as const),
      };
      const key = JSON.stringify([store.directory, plan.agent, plan.codex, target, config]);
      const request: Request = {
        seed: plan,
        previous,
        prompt,
        start: { branch: work?.branch ?? target, token: work?.token ?? root.head },
        target,
        head: root.head,
        dirty: root.pending.length,
        existingChanges: work?.pending.length ?? 0,
        grant: key,
        options: config,
        retry,
      };
      const failed =
        previous &&
        ((previous.phase === "failed" && previous.path) ||
          (retry && previous.failureLog?.stage === "review"));
      if (!retry && !failed && grant.current === key && config.mode !== "auto" && !request.dirty)
        begin(request);
      else confirm(request);
    } catch (err) {
      store.showError(err);
    } finally {
      setPending(false);
    }
  };
  const planOnly = async (goal: string, context: string) => {
    if (pending || planning) return;
    const id = crypto.randomUUID();
    setPlanning(id);
    try {
      const seed = prepareSeed({ ...taskSeed(agent, "tasks", goal, context), codex });
      if (!enabled(agent)) throw Error(tx("请先在 Agent 管理中启用已安装的 CLI。"));
      const plan = await store.consult(
        id,
        tx("开发计划"),
        agent,
        [
          tx("将目标拆成可验收的开发步骤，标出影响范围和风险。仅输出计划，不执行命令。"),
          seed.goal,
          seed.context,
        ].join("\n\n"),
        "tasks",
        seed.codex,
      );
      if (!alive.current) return;
      const draft = store.draft({ ...seed, goal: seed.goal + "\n\n" + redact(plan) });
      select(draft.id);
      clear();
      store.tell(tx("已保存任务计划。"));
    } catch (err) {
      if (err instanceof AgentFailure) showFailure(err);
      else store.showError(err);
    } finally {
      setPlanning("");
    }
  };
  const dialogs = (
    <>
      {planFailure && (
        <Sheet
          title={tx("开发计划")}
          close={() => showFailure(undefined)}
          footer={<Btn onClick={() => showFailure(undefined)}>{tx("关闭")}</Btn>}
        >
          <p>{planFailure.message}</p>
          <FailureOutput log={planFailure.log} />
        </Sheet>
      )}
      {settings && (
        <Sheet
          title={tx("高级设置")}
          close={() => showSettings(false)}
          footer={
            <Btn
              tone="primary"
              disabled={agent === "codex" && !validSettings(codex)}
              onClick={() => showSettings(false)}
            >
              {tx("完成")}
            </Btn>
          }
        >
          {agent === "codex" && <CodexFields value={codex} change={setCodex} />}
          <Field label={tx("合入模式")}>
            <select
              value={options.mode}
              onChange={(e) =>
                configure({ ...options, mode: e.target.value as FlowOptions["mode"] })
              }
            >
              <option value="confirm">{tx("人工确认合入")}</option>
              <option value="smart">{tx("AI 智能合入")}</option>
              <option value="auto">{tx("AI 全自动合入")}</option>
              <option value="manual">{tx("逐步审查合入")}</option>
            </select>
          </Field>
          <small>
            {options.mode === "confirm"
              ? tx("开发后只运行本地验收。可随时选择 AI 审查。")
              : options.mode === "manual"
                ? tx("启动前预览完整提示词，之后可逐步审查或直接人工确认合入。")
                : tx("开发后自动请求 AI 审查，也可以自行确认合入。")}
          </small>
          <Field label={tx("验收与合入后回归")}>
            <select
              value={options.check}
              onChange={(e) => configure({ ...options, check: e.target.value })}
            >
              {checkPresets.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label={tx("超时（分钟）")}>
            <select
              value={options.minutes}
              onChange={(e) => configure({ ...options, minutes: Number(e.target.value) })}
            >
              {[5, 10, 15, 30, 60, 90, 120].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </Field>
          <small>
            {tx("设置仅在本次项目会话中生效。默认仅检查差异中的空白错误，项目测试需自行选择。")}
          </small>
          {options.mode === "auto" && (
            <div className="wb-caution">
              {tx("仅对单次授权的小型纯文档任务自动合入。重要分支、冲突或其他变更仍需确认。")}
            </div>
          )}
        </Sheet>
      )}
      {confirmation && (
        <Sheet
          title={confirmation.retry ? tx("AI 审查") : tx("确认执行计划")}
          subtitle={store.directory}
          close={() => confirm(undefined)}
          footer={
            <>
              <Btn onClick={() => confirm(undefined)}>{tx("取消")}</Btn>
              <span className="wb-fill" />
              <Btn
                tone="primary"
                icon="play"
                disabled={!!confirmation.seed.codex && !validSettings(confirmation.seed.codex)}
                onClick={() => begin(confirmation)}
              >
                {confirmation.options.mode === "auto"
                  ? tx("授权本次自动合入并开始")
                  : confirmation.retry
                    ? tx("验收并审查")
                    : tx("授权并开始开发")}
              </Btn>
            </>
          }
        >
          <strong>{confirmation.seed.goal.split("\n")[0]}</strong>
          <div className="wb-row wb-wrap">
            <b>{confirmation.seed.agent}</b>
            <code>
              {confirmation.target} · {confirmation.head.slice(0, 8)}
            </code>{" "}
            → <code>{confirmation.seed.branch}</code>
          </div>
          <p>
            {tx("验收与合入后回归")} · <code>{confirmation.options.check}</code> ·{" "}
            {tx("超时（分钟）")} {confirmation.options.minutes}
          </p>
          {confirmation.seed.agent === "codex" &&
            (confirmation.previous ? (
              <CodexFields
                value={confirmation.seed.codex}
                change={(value) => {
                  const seed = {
                    ...confirmation.seed,
                    codex: value.model || value.effort ? value : undefined,
                  };
                  confirm({ ...confirmation, seed, grant: "" });
                }}
              />
            ) : (
              <small>{tx("Codex · {model}", { model: modelLabel(confirmation.seed.codex) })}</small>
            ))}
          {confirmation.existingChanges > 0 && !confirmation.retry && (
            <div className="wb-caution">
              {tx("将在上次保留的工作目录继续，包含 {n} 个未提交文件。", {
                n: confirmation.existingChanges,
              })}
            </div>
          )}
          {confirmation.dirty > 0 && (
            <div className="wb-caution">
              {tx("独立工作目录从已提交的 HEAD 创建，不包含 {n} 个未提交文件。", {
                n: confirmation.dirty,
              })}
            </div>
          )}
          {confirmation.options.mode === "auto" ? (
            <div className="wb-caution">
              {tx("仅对单次授权的小型纯文档任务自动合入。重要分支、冲突或其他变更仍需确认。")}
            </div>
          ) : !confirmation.retry ? (
            <p>
              {tx(
                "本次会话允许同一项目、目标分支、Agent 和检查设置直接执行。合入本地分支前仍需确认。",
              )}
            </p>
          ) : null}
          <div className="wb-caution">
            {confirmation.options.mode === "confirm"
              ? tx("开发完成后只运行本地验收，不自动请求 AI 审查。检查可运行项目脚本，不自动推送。")
              : tx(
                  "仅使用可信项目与 CLI。将向 Agent 提供任务内容、代码差异及相关冲突片段。检查可运行项目脚本，不自动推送。",
                )}
          </div>
          {!confirmation.retry && (
            <details>
              <summary>{tx("完整提示词")}</summary>
              <pre className="wb-output">{confirmation.prompt}</pre>
            </details>
          )}
        </Sheet>
      )}
    </>
  );
  return {
    options,
    codex,
    dialogs,
    start,
    planOnly,
    merge,
    planning,
    pending: pending || !!planning,
    settings: () => showSettings(true),
  };
}
export type Flow = ReturnType<typeof useTaskFlow>;
