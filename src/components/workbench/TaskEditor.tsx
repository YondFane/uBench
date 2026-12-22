import { CodexFields, FailureOutput } from "./CodexFields";
import { AgentFailure, modelLabel } from "../../lib/workbench/agent-diagnostics";
import { canResume, probeTask } from "../../lib/workbench/lifecycle";
import type { AgentLog } from "../../lib/workbench/types";
import { useEffect, useLayoutEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { localizeMessage, tx } from "../../lib/i18n";
import {
  attachmentText,
  checkedPrompt,
  newBranch,
  prepareSeed,
  redact,
  sensitivePath,
  sharedContext,
} from "../../lib/workbench/context";
import type { GitSnapshot } from "../../lib/git-snapshot";
import type { FileData } from "../../lib/file-document";
import type { Seed, Task } from "../../lib/workbench/types";
import { useBook, useDesk, type Editor } from "./Bridge";
import { Agent, AgentPicker, Btn, Field, Sheet } from "./Common";
import { Icon, pageName } from "./Icons";

export function TaskEditor({ seed, edit: existing, parallel }: Extract<Editor, { kind: "task" }>) {
  const { host, edit, store, go, read, resources } = useDesk();
  const { memories } = useBook();
  const [seeds, setSeeds] = useState<Seed[]>([seed]);
  const [index, setIndex] = useState(0);
  const current = seeds[index];
  const [file, setFile] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, showFailure] = useState<AgentLog>();
  const [generation, setGeneration] = useState("");
  const [approved, setApproved] = useState(false);
  const [memory, setMemory] = useState(false);
  const [resume, setResume] = useState(false);
  const [available, setAvailable] = useState(false);
  const [timeout, setTimeoutMinutes] = useState(30);
  const [preview, setPreview] = useState<{
    token: string;
    branch: string;
    dirty: number;
    prompts: string[];
  } | null>(null);
  const close = () => edit(null);
  const busy = pending || !!generation;
  const update = (patch: Partial<Seed>) =>
    setSeeds((rows) => rows.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const addContext = (text: string) =>
    update({ context: [current.context, text].filter(Boolean).join("\n\n").slice(0, 24000) });
  const addSlot = () => {
    if (seeds.length >= 4) return;
    setSeeds([
      ...seeds,
      {
        ...seed,
        agent: host.agents[seeds.length % host.agents.length]?.id ?? "",
        branch: newBranch(),
        goal: "",
      },
    ]);
    setIndex(seeds.length);
  };
  const generate = async () => {
    if (!current.agent || busy) return;
    const id = crypto.randomUUID();
    setGeneration(id);
    showFailure(undefined);
    setError("");
    try {
      const prompt = [
        tx("将目标拆成可验收的开发步骤，标出影响范围和风险。仅输出计划，不执行命令。"),
        current.goal,
        current.context,
      ].join("\n\n");
      const plan = await store.consult(
        id,
        tx("开发计划"),
        current.agent,
        redact(prompt),
        "tasks",
        current.agent === "codex" ? current.codex : undefined,
      );
      const goal = current.goal + "\n\n" + plan;
      update({ goal });
      if (goal.length > 12000) setError(tx("任务目标和计划共限 12000 个字符，请精简内容。"));
    } catch (err) {
      if (err instanceof AgentFailure) showFailure(err.log);
      setError(localizeMessage(err));
    } finally {
      setGeneration("");
    }
  };
  const attach = async () => {
    if (!file.trim()) return;
    setPending(true);
    setError("");
    try {
      const path = file.trim();
      if (sensitivePath(path)) throw Error(tx("敏感文件内容已排除。"));
      const result = await invoke<FileData>("file_read", { directory: host.directory, path });
      if (result.kind !== "text") throw Error(tx("请选择文本文件。"));
      addContext(
        attachmentText({ page: "files", title: path, path, text: result.text.slice(0, 24000) }),
      );
      setFile("");
    } catch (err) {
      setError(localizeMessage(err));
    } finally {
      setPending(false);
    }
  };
  const plan = async () => {
    if (busy) return;
    setError("");
    setPending(true);
    setApproved(false);
    setResume(false);
    setAvailable(false);
    try {
      const plans = seeds.map(prepareSeed);
      if (
        seeds.some(
          (s) =>
            !s.branch.startsWith("ai/") ||
            new TextEncoder().encode(s.branch).length > 120 ||
            /(\.\.|[\s@~^:?*[\]\\])/.test(s.branch),
        ) ||
        new Set(seeds.map((s) => s.branch)).size !== seeds.length
      )
        throw Error(tx("每个任务需要不同的有效 ai/ 分支。"));
      let token: string, branch: string, dirty: number;
      if (existing?.path) {
        const result = await store.inspectTask(existing);
        if (plans.length === 1 && plans[0].agent === "codex" && existing.execution?.allowResume) {
          setAvailable(canResume(existing, await probeTask(store.api, existing.id)));
        }
        token = result.token;
        branch = result.branch;
        dirty = result.pending.length;
      } else {
        const result = await invoke<GitSnapshot>("git_snapshot", {
          directory: host.directory,
          selectedOnly: true,
        });
        if (!result.head) throw Error(tx("请先在仓库创建初始提交。"));
        if (!result.branch || result.branch === "Detached HEAD")
          throw Error(tx("请先切换到本地分支，再创建任务工作目录。"));
        if (result.merge_in_progress) throw Error(tx("请先解决合并冲突。"));
        token = result.head;
        branch = result.branch;
        dirty = result.changes.length;
      }
      setPreview({
        branch,
        token,
        dirty,
        prompts: plans.map((s) => checkedPrompt(store.prompt(s, memory, existing))),
      });
    } catch (err) {
      setError(localizeMessage(err));
    } finally {
      setPending(false);
    }
  };
  const save = async (start: boolean) => {
    if (busy || (start && (!approved || !preview))) return;
    setError("");
    if (seeds.some((s) => !s.goal.trim())) {
      setError(tx("请填写任务目标。"));
      return;
    }
    if (start && seeds.some((s) => !host.agents.some((a) => a.id === s.agent))) {
      setError(tx("请先在 Agent 管理中启用已安装的 CLI。"));
      return;
    }
    if (!store.get().ready) {
      setError(tx("工作台数据尚未载入。"));
      return;
    }
    setPending(true);
    try {
      const group = seeds.length > 1 ? crypto.randomUUID() : seed.group;
      let jobs: Task[];
      if (existing) {
        if (!store.revise(existing.id, seeds[0], start))
          throw Error(tx("请检查任务和 Agent 状态。"));
        jobs = [store.task(existing.id)];
      } else
        jobs = store.drafts(
          seeds.map((s) => ({ ...s, group })),
          start,
        );
      go(parallel || jobs.length > 1 ? "parallel" : "tasks", jobs[0].id);
      if (start && preview) {
        const off = store.subscribe(() => {
          if (jobs.some((job) => store.task(job.id).path)) {
            off();
            host.changed();
          } else if (jobs.every((job) => store.task(job.id).phase === "failed")) off();
        });
        void Promise.allSettled(
          jobs.map((job, i) =>
            store.launch(
              job.id,
              preview.prompts[i],
              memory,
              { token: preview.token, branch: preview.branch },
              timeout * 60,
              false,
              resume && available,
            ),
          ),
        ).then((results) => {
          off();
          host.changed();
          const rejected = results.find((r) => r.status === "rejected");
          if (rejected?.status === "rejected") store.showError(rejected.reason);
        });
      } else store.tell(tx("已保存任务计划。"));
    } catch (err) {
      setError(localizeMessage(err));
    } finally {
      setPending(false);
    }
  };
  useLayoutEffect(() => {
    if (
      preview &&
      preview.prompts.some((p, i) => p !== store.prompt(prepareSeed(seeds[i]), memory, existing))
    ) {
      setPreview(null);
      setApproved(false);
      setError(tx("上下文已改变。请重新确认。"));
    }
  }, [memories, preview, store, seeds, existing, memory]);
  return (
    <Sheet
      title={
        preview
          ? tx("确认执行计划")
          : existing
            ? tx("编辑任务")
            : parallel
              ? tx("分配任务")
              : tx("新建任务")
      }
      subtitle={host.directory}
      wide
      busy={busy}
      close={close}
      footer={
        <>
          {generation ? (
            <Btn icon="stop" onClick={() => void store.cancel(generation)}>
              {tx("停止")}
            </Btn>
          ) : (
            <Btn
              disabled={busy}
              onClick={() => {
                if (preview) {
                  setPreview(null);
                  setApproved(false);
                } else close();
              }}
            >
              {preview ? tx("上一步") : tx("取消")}
            </Btn>
          )}
          <span className="wb-fill" />
          <Btn disabled={busy} onClick={() => void save(false)}>
            {tx("保存计划")}
          </Btn>
          {preview ? (
            <Btn
              tone="primary"
              icon="play"
              disabled={
                !approved ||
                busy ||
                !Number.isInteger(timeout) ||
                timeout < 1 ||
                timeout > 120 ||
                seeds.some((s) => !host.agents.some((a) => a.id === s.agent))
              }
              onClick={() => void save(true)}
            >
              {existing?.path ? tx("继续执行") : tx("创建并开始")}
            </Btn>
          ) : (
            <Btn tone="primary" icon="arrow" disabled={busy} onClick={() => void plan()}>
              {tx("预览计划")}
            </Btn>
          )}
        </>
      }
    >
      {preview ? (
        <>
          <div className="wb-row">
            <Icon name="branches" />
            <b>{preview.branch || "HEAD"}</b>
            <code>{existing?.path ? existing.base.slice(0, 10) : preview.token.slice(0, 10)}</code>
            <span className="wb-fill" />
            <span>{tx("{n} 个工作目录", { n: seeds.length })}</span>
          </div>
          {available && (
            <label className="wb-check wb-session-choice">
              <input
                type="checkbox"
                checked={resume}
                disabled={busy}
                onChange={(e) => {
                  setResume(e.target.checked);
                  setApproved(false);
                }}
              />
              <span>
                {tx("恢复上次 Codex 会话")}
                <small>{tx("将使用原会话的历史消息和工具结果。留空则开启新会话。")}</small>
              </span>
            </label>
          )}
          {preview.dirty > 0 && (
            <div className="wb-caution">
              {existing?.path
                ? tx("将在上次保留的工作目录继续，包含 {n} 个未提交文件。", { n: preview.dirty })
                : tx("独立工作目录从已提交的 HEAD 创建，不包含 {n} 个未提交文件。", {
                    n: preview.dirty,
                  })}
            </div>
          )}
          {seeds.map((s, i) => (
            <div className="wb-plan" key={s.branch}>
              <div className="wb-row">
                <Agent id={s.agent} />
                <Icon name="arrow" />
                <code>{s.branch}</code>
              </div>
              {s.agent === "codex" && (
                <small>{tx("Codex · {model}", { model: modelLabel(s.codex) })}</small>
              )}
              <strong>{s.goal.split("\n")[0]}</strong>
              <small>{tx("独立开发 → 自动验收 → 人工审查 → 确认合入")}</small>
              <details open={seeds.length === 1}>
                <summary>{tx("完整提示词")}</summary>
                <pre className="wb-output">{preview.prompts[i]}</pre>
              </details>
            </div>
          ))}
          <Consent
            timeout={timeout}
            setTimeoutMinutes={setTimeoutMinutes}
            approved={approved}
            setApproved={setApproved}
          />
        </>
      ) : (
        <>
          {(parallel || seeds.length > 1) && (
            <div className="wb-row wb-wrap">
              {seeds.map((_, i) => (
                <Btn
                  key={i}
                  disabled={busy}
                  tone={i === index ? "soft" : undefined}
                  onClick={() => setIndex(i)}
                >
                  {tx("任务 {n}", { n: i + 1 })}
                </Btn>
              ))}
              {seeds.length < 4 && (
                <Btn icon="plus" disabled={busy} onClick={addSlot}>
                  {tx("增加任务")}
                </Btn>
              )}
              {seeds.length > 1 && (
                <Btn
                  icon="trash"
                  tone="bare"
                  disabled={busy}
                  onClick={() => {
                    setSeeds(seeds.filter((_, i) => i !== index));
                    setIndex(Math.max(0, index - 1));
                  }}
                >
                  {tx("移除")}
                </Btn>
              )}
            </div>
          )}
          <Field label={tx("开发目标和验收条件")}>
            <textarea
              rows={5}
              data-autofocus
              maxLength={Math.max(12000, current.goal.length)}
              value={current.goal}
              disabled={busy}
              onChange={(e) => update({ goal: e.target.value })}
              placeholder={tx("描述开发目标，或粘贴报错信息…")}
            />
          </Field>
          <div className="wb-row wb-wrap">
            <AgentPicker value={current.agent} onChange={(agent) => update({ agent })} />
            <input
              className="wb-flex"
              aria-label={tx("任务分支")}
              value={current.branch}
              disabled={!!existing?.path || busy}
              onChange={(e) => update({ branch: e.target.value })}
            />
            <Btn
              icon="sparkle"
              disabled={
                busy ||
                current.goal.length >= 12000 ||
                !current.goal.trim() ||
                !host.agents.some((a) => a.id === current.agent)
              }
              onClick={() => void generate()}
            >
              {generation ? tx("分析中…") : tx("发送目标和上下文生成计划")}
            </Btn>
          </div>
          {current.agent === "codex" && (
            <CodexFields
              key={index}
              disabled={busy}
              value={current.codex}
              change={(codex) => update({ codex })}
            />
          )}
          {failure && <FailureOutput log={failure} />}
          <Field label={tx("参考上下文")}>
            <textarea
              rows={4}
              className="wb-mono"
              maxLength={24000}
              value={current.context}
              onChange={(e) => update({ context: e.target.value })}
              disabled={busy}
            />
          </Field>
          <div className="wb-row wb-wrap">
            <input
              className="wb-flex"
              value={file}
              onChange={(e) => setFile(e.target.value)}
              placeholder={tx("项目内文件路径")}
            />
            <Btn icon="link" disabled={!file.trim() || busy} onClick={() => void attach()}>
              {tx("附加文件")}
            </Btn>
            {Array.from(resources.keys())
              .filter((name) => name !== "terminal" && name !== "files")
              .map((name) => (
                <Btn
                  key={name}
                  disabled={busy}
                  onClick={() => {
                    const item = read(name);
                    if (item) addContext(attachmentText(item));
                    else setError(tx("没有可用的上下文。"));
                  }}
                >
                  {name === "comparison"
                    ? tx("Git 对比")
                    : name === "conversation"
                      ? tx("Agent 对话")
                      : pageName(name)}
                </Btn>
              ))}
          </div>
          {!!memories.length && (
            <label className="wb-check">
              <input
                type="checkbox"
                checked={memory}
                onChange={(e) => setMemory(e.target.checked)}
              />
              {tx("包含已共享记忆（{n}）", {
                n: sharedContext(memories, current.agent).used.length,
              })}
            </label>
          )}
          <small>
            {tx("生成计划会把输入内容发送给选中的本地 CLI。执行开发任务前还需单独确认。")}
          </small>
        </>
      )}
      {seeds.some((s) => !host.agents.some((a) => a.id === s.agent)) && (
        <div className="wb-caution">
          {tx("可先保存计划。在 Agent 管理中安装并启用 CLI 后即可执行。")}
        </div>
      )}
      {error && (
        <div role="alert" className="wb-error-text">
          {error}
        </div>
      )}
    </Sheet>
  );
}

function Consent({
  timeout,
  setTimeoutMinutes,
  approved,
  setApproved,
}: {
  timeout: number;
  setTimeoutMinutes: (n: number) => void;
  approved: boolean;
  setApproved: (v: boolean) => void;
}) {
  return (
    <>
      <Field label={tx("超时（分钟）")}>
        <input
          type="number"
          value={timeout || ""}
          min={1}
          max={120}
          onChange={(e) => setTimeoutMinutes(Number(e.target.value))}
        />
      </Field>
      <div className="wb-caution">
        <Icon name="shield" />
        {tx(
          "工作目录仅隔离 Git 文件。可信 CLI 仍可能读取本机文件、联网、执行命令或产生费用。暂停会停止进程并保留修改。",
        )}
      </div>
      <label className="wb-check">
        <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />
        {tx("已核对分支、上下文和命令行工具，允许执行。")}
      </label>
    </>
  );
}

export function ResumeJobs({ tasks, close }: { tasks: Task[]; close: () => void }) {
  const { host, store } = useDesk();
  const book = useBook();
  const [timeout, setTimeoutMinutes] = useState(30);
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState("");
  const [plans, setPlans] = useState<
    { task: Task; token: string; head: string; prompt: string; dirty: number }[]
  >([]);
  useEffect(() => {
    let open = true;
    void Promise.all(
      tasks.map(async (task) => {
        const snapshot = await store.inspectTask(task);
        return {
          task,
          token: snapshot.token,
          head: snapshot.head,
          prompt: checkedPrompt(store.prompt(task, false, task)),
          dirty: snapshot.pending.length,
        };
      }),
    ).then(
      (values) => {
        if (open) setPlans(values);
      },
      (reason) => {
        if (open) setError(localizeMessage(reason));
      },
    );
    return () => {
      open = false;
    };
  }, [store, tasks]);
  const changed = tasks.some((t) => !book.tasks.includes(t));
  const unavailable = tasks.some((t) => !host.agents.some((a) => a.id === t.agent));
  const ready =
    !!tasks.length &&
    tasks.length <= 4 &&
    plans.length === tasks.length &&
    !changed &&
    !unavailable &&
    approved &&
    Number.isInteger(timeout) &&
    timeout >= 1 &&
    timeout <= 120;
  function start() {
    if (!ready) return;
    close();
    void Promise.allSettled(
      plans.map(({ task, prompt, token }) =>
        store.launch(task.id, prompt, false, { token, branch: task.branch }, timeout * 60),
      ),
    ).then((results) => {
      host.changed();
      const rejected = results.find((r) => r.status === "rejected");
      if (rejected?.status === "rejected") store.showError(rejected.reason);
    });
  }
  return (
    <Sheet
      title={tx("继续全部")}
      subtitle={host.directory}
      wide
      close={close}
      footer={
        <>
          <Btn onClick={close}>{tx("取消")}</Btn>
          <Btn tone="primary" icon="play" disabled={!ready} onClick={start}>
            {tx("继续执行")}
          </Btn>
        </>
      }
    >
      <p>
        {tx("在原工作目录启动新的 Agent 进程。批量继续不附加共享记忆，也不会重跑暂停的验收命令。")}
      </p>
      {error ? (
        <div role="alert" className="wb-caution">
          {error}
        </div>
      ) : !plans.length ? (
        <div role="status">{tx("正在检查…")}</div>
      ) : null}
      {changed && (
        <div role="alert" className="wb-caution">
          {tx("上下文已改变。请重新确认。")}
        </div>
      )}
      {unavailable && (
        <div role="alert" className="wb-caution">
          {tx("请先在 Agent 管理中启用已安装的 CLI。")}
        </div>
      )}
      {plans.map(({ task, head, prompt, dirty }) => (
        <div key={task.id} className="wb-plan">
          <div className="wb-row wb-wrap">
            <Agent id={task.agent} />
            <Icon name="arrow" />
            <code>{task.branch}</code>
            <code>{head.slice(0, 10)}</code>
          </div>
          <strong>{task.goal.split("\n")[0]}</strong>
          <small>{task.path}</small>
          {dirty > 0 && (
            <div className="wb-caution">
              {tx("将在上次保留的工作目录继续，包含 {n} 个未提交文件。", { n: dirty })}
            </div>
          )}
          <details open={plans.length === 1}>
            <summary>{tx("完整提示词")}</summary>
            <pre className="wb-output">{prompt}</pre>
          </details>
        </div>
      ))}
      {plans.length > 0 && (
        <Consent
          timeout={timeout}
          setTimeoutMinutes={setTimeoutMinutes}
          approved={approved}
          setApproved={setApproved}
        />
      )}
    </Sheet>
  );
}
