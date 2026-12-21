import { useState } from "react";
import { tx } from "../../lib/i18n";
import { scopedContext } from "../../lib/workbench/context";
import type { Memory, SummarySource } from "../../lib/workbench/types";
import { useBook, useDesk } from "./Bridge";
import {
  Agent,
  AgentPicker,
  Btn,
  CardTitle,
  Empty,
  Head,
  Picker,
  phaseName,
  Sheet,
  time,
  useActions,
} from "./Common";
import { Icon, pageName } from "./Icons";

export default function MemoryPage() {
  const { store, host, go, agent, chooseAgent, remember, edit, assign, ask } = useDesk();
  const { memories, tasks, reports } = useBook();
  const { copy, exportFile } = useActions();
  const [filter, setFilter] = useState<"all" | "pending" | "confirmed">("all");
  const [query, setQuery] = useState("");
  const [selected, select] = useState("");
  const [handoff, setHandoff] = useState<{ text: string; scope: SummarySource }>();
  const [preview, setPreview] = useState(false);
  const [remove, setRemove] = useState(false);
  const rows = memories.filter(
    (item) =>
      (filter === "all" || item.shared === (filter === "confirmed")) &&
      (item.title + " " + item.body).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const current = rows.find((m) => m.id === selected) ?? rows[0];
  const rules = scopedContext(memories, agent);
  const all = memories.map((m) => `## ${m.title}\n\n${m.body}`).join("\n\n");
  const recent = tasks
    .slice(0, 5)
    .map((t) =>
      // A failed launcher can echo private input in its error note.
      // 启动器的失败备注可能回显受限输入，交接时只附带任务状态。
      [t.branch, t.goal.split("\n")[0], phaseName(t.phase), rules.summaryOf(t).slice(-500)]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  const latest = reports
    .filter((r) => r.source !== "import")
    .slice(0, 6)
    .map(
      (r) =>
        `- ${r.label} · ${!r.token ? tx("未绑定版本") : r.outcome.success ? tx("验收通过") : tx("未通过")} · ${time(r.at, true)}`,
    )
    .join("\n");
  const summary = [
    `# ${host.project} · ${tx("交接摘要")}`,
    host.branch,
    rules.text,
    recent && `## ${tx("最近任务")}\n\n${recent}`,
    latest && `## ${tx("验收记录")}\n\n${latest}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const names: Record<string, string> = {
    rule: tx("项目规则"),
    decision: tx("技术决策"),
    bug: tx("问题复盘"),
    handoff: tx("交接摘要"),
    run: tx("运行约定"),
  };
  const patch = (item: Memory, values: Partial<Memory>) => {
    store.change((book) => ({
      ...book,
      memories: book.memories.map((m) =>
        m.id === item.id ? { ...item, ...values, version: item.version + 1, at: Date.now() } : m,
      ),
    }));
  };
  const create = () => remember({ page: "memory", title: "", text: "" });
  const total = rules.text.length;
  const pending = memories.filter((m) => !m.shared).length;
  return (
    <>
      <Head page="memory" detail={host.project}>
        <Btn icon="notes" onClick={() => go("notes")}>
          {tx("记事本")}
        </Btn>
        <Btn icon="sparkle" onClick={() => setHandoff({ text: summary, scope: rules.source })}>
          {tx("生成交接摘要")}
        </Btn>
        <Btn icon="plus" tone="primary" onClick={create}>
          {tx("新增记忆")}
        </Btn>
      </Head>
      <div className="wb-memory-grid">
        <div className="wb-card wb-stack wb-memory-list">
          <input
            type="search"
            placeholder={tx("搜索记忆")}
            aria-label={tx("搜索记忆")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Picker
            label={tx("筛选记忆")}
            value={filter}
            choose={setFilter}
            values={[
              ["all", tx("全部")],
              ["pending", tx("待确认") + " " + pending],
              ["confirmed", tx("已共享")],
            ]}
          />
          <div className="wb-scroll">
            {rows.map((m) => (
              <button
                type="button"
                onClick={() => select(m.id)}
                key={m.id}
                aria-pressed={m === current}
              >
                <small>
                  <Icon name={m.source} size={13} />
                  {names[m.category] ?? m.category}
                  <span className="wb-fill" />
                  <span data-ok={m.shared}>
                    <Icon name={m.shared ? "check" : "clock"} size={13} />
                  </span>
                </small>
                <strong>{m.title}</strong>
                <small>{time(m.at, true)}</small>
              </button>
            ))}
            {!rows.length && <Empty title={tx("暂无记忆")} icon="memory" />}
          </div>
          <Btn
            icon="download"
            tone="bare"
            disabled={!all}
            onClick={() => void exportFile("memory", all)}
          >
            {tx("导出全部记忆")}
          </Btn>
        </div>
        {current ? (
          <div className="wb-card wb-stack wb-memory-detail">
            <div className="wb-row wb-wrap wb-pad">
              <span className="wb-status" data-status={current.shared ? "ok" : "warn"}>
                {current.shared ? tx("已共享") : tx("待确认")}
              </span>
              <span>{names[current.category]}</span>
              <span className="wb-fill" />
              <Btn
                icon="edit"
                tone="bare"
                onClick={() => edit({ kind: "memory", memory: current })}
              >
                {tx("编辑")}
              </Btn>
              <Btn
                icon="trash"
                tone="bare"
                aria-label={tx("删除记忆")}
                onClick={() => setRemove(true)}
              />
            </div>
            <div className="wb-scroll wb-pad">
              <h2>{current.title}</h2>
              <small>
                {pageName(current.source)} · {time(current.at, true)}
              </small>
              <pre>{current.body}</pre>
              <h3>{tx("关联来源")}</h3>
              <Btn
                icon={current.source}
                tone="soft"
                onClick={() =>
                  current.source === "files" && current.reference
                    ? host.openFile(current.reference)
                    : go(current.source)
                }
              >
                {current.reference || pageName(current.source)}
                <Icon name="open" size={14} />
              </Btn>
            </div>
            <div className="wb-row wb-pad wb-wrap">
              <code>
                {"v"}
                {current.version}
              </code>
              <Btn icon="copy" tone="bare" onClick={() => void copy(current.body)}>
                {tx("复制")}
              </Btn>
              <span className="wb-fill" />
              <Btn
                icon="tasks"
                onClick={() => assign({ title: current.title, text: current.body, page: "memory" })}
              >
                {tx("派任务")}
              </Btn>
              <Btn
                tone={current.shared ? "soft" : "primary"}
                icon="check"
                disabled={!current.shared && !current.agents.length}
                onClick={() => patch(current, { shared: !current.shared })}
              >
                {current.shared ? tx("取消共享") : tx("确认并共享")}
              </Btn>
            </div>
          </div>
        ) : (
          <div className="wb-card">
            <Empty icon="memory" title={tx("保存可以复用的项目知识")}>
              <p>{tx("从记事本提取规则、保存排障结论，或手动记录技术决策。")}</p>
              <Btn icon="plus" tone="primary" onClick={create}>
                {tx("新增记忆")}
              </Btn>
            </Empty>
          </div>
        )}
        <div className="wb-stack wb-memory-side wb-scroll">
          <div className="wb-card">
            <CardTitle title={tx("共享范围")} icon="shield" />
            <div className="wb-pad">
              {host.agents.map((a) => (
                <label key={a.id} className="wb-share">
                  <Agent id={a.id} />
                  <input
                    type="checkbox"
                    role="switch"
                    disabled={!current}
                    checked={current?.agents.includes(a.id) ?? false}
                    onChange={(e) =>
                      patch(current, {
                        shared: false,
                        agents: e.target.checked
                          ? [...current.agents, a.id]
                          : current.agents.filter((id) => id !== a.id),
                      })
                    }
                  />
                </label>
              ))}
              <small>{tx("变更范围后需重新确认。仅在发送任务时勾选才会附加。")}</small>
            </div>
          </div>
          <div className="wb-card wb-budget">
            <CardTitle
              title={tx("上下文用量")}
              actions={<AgentPicker value={agent} onChange={chooseAgent} />}
            />
            <div
              className="wb-ring"
              style={{
                background: `conic-gradient(var(--wb-purple) ${total / 120}%,var(--wb-line) 0)`,
              }}
            >
              <div>
                <strong>{Math.round(total / 120)}%</strong>
                <small>{total} / 12000</small>
              </div>
            </div>
            <p>
              {tx("按字符计，共包含 {n} 条记忆。超出上限的条目将跳过。", { n: rules.used.length })}
            </p>
            <Btn icon="sessions" tone="soft" onClick={() => setPreview(true)}>
              {tx("预览下次会话")}
            </Btn>
          </div>
        </div>
      </div>
      {remove && current && (
        <Sheet
          title={tx("删除记忆")}
          close={() => setRemove(false)}
          footer={
            <>
              <Btn onClick={() => setRemove(false)}>{tx("取消")}</Btn>
              <Btn
                tone="danger"
                onClick={() => {
                  store.change((b) => ({
                    ...b,
                    memories: b.memories.filter((m) => m.id !== current.id),
                  }));
                  setRemove(false);
                }}
              >
                {tx("删除")}
              </Btn>
            </>
          }
        >
          {current.title}
        </Sheet>
      )}
      {preview && (
        <Sheet
          title={tx("预览下次会话")}
          close={() => setPreview(false)}
          footer={
            <>
              <Btn onClick={() => setPreview(false)}>{tx("关闭")}</Btn>
              <Btn disabled={!rules.text} onClick={() => void copy(rules.text)}>
                {tx("复制")}
              </Btn>
            </>
          }
        >
          <Agent id={agent} />
          <pre className="wb-output">{rules.text || tx("没有可用的上下文。")}</pre>
        </Sheet>
      )}
      {handoff && (
        <Sheet
          title={tx("交接摘要")}
          wide
          close={() => setHandoff(undefined)}
          footer={
            <>
              <Btn icon="copy" onClick={() => void copy(handoff.text)}>
                {tx("复制")}
              </Btn>
              <Btn icon="download" onClick={() => void exportFile("handoff", handoff.text)}>
                {tx("导出")}
              </Btn>
              <span className="wb-fill" />
              <Btn
                icon="sparkle"
                onClick={() => {
                  const { text } = handoff;
                  setHandoff(undefined);
                  ask({
                    title: tx("交接摘要"),
                    source: { page: "memory", title: host.project, text },
                    instruction: tx(
                      "将资料整理为项目交接摘要，分为当前目标、已完成、验收和待确认问题。",
                    ),
                    scope: handoff.scope,
                    apply: (text) => setHandoff({ ...handoff, text }),
                  });
                }}
              >
                {tx("AI 整理")}
              </Btn>
              <Btn
                tone="primary"
                icon="memory"
                onClick={() => {
                  const { text } = handoff;
                  setHandoff(undefined);
                  remember({
                    title: tx("交接摘要") + " · " + time(Date.now(), true),
                    text,
                    page: "memory",
                  });
                }}
              >
                {tx("存为记忆")}
              </Btn>
            </>
          }
        >
          <textarea
            className="wb-mono"
            rows={15}
            value={handoff.text}
            onChange={(e) => setHandoff({ ...handoff, text: e.target.value })}
          />
        </Sheet>
      )}
    </>
  );
}
