import { useEffect, useLayoutEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx, localizeMessage } from "../../lib/i18n";
import {
  extractTrace,
  incident,
  incidentSummary,
  relatedLogs,
  sourceLink,
} from "../../lib/workbench/context";
import type { Incident, LogSample } from "../../lib/workbench/types";
import { useDesk, type ReplayTarget } from "./Bridge";
import {
  Agent,
  Btn,
  CardTitle,
  Empty,
  Field,
  Head,
  Picker,
  Sheet,
  time,
  useActions,
} from "./Common";
import { Icon, pageName } from "./Icons";

function Timings({ item, rows }: { item: Incident; rows: LogSample[] }) {
  const spans = rows
    .filter((r) => r.ms !== undefined && Number.isFinite(r.ms) && r.ms >= 0)
    .slice(-16);
  if (item.duration !== undefined)
    spans.unshift({
      at: item.at,
      source: item.title,
      message: item.body,
      level: "",
      ms: item.duration,
    });
  const longest = Math.max(1, ...spans.map((r) => r.ms ?? 0));
  return (
    <div className="wb-card wb-timings">
      <CardTitle
        title={tx("调用耗时")}
        actions={
          <code title={item.trace}>
            {item.trace ? `Trace ID · ${item.trace}` : tx("没有 Trace ID")}
          </code>
        }
      />
      {spans.length ? (
        <div className="wb-spans">
          {spans.map((r, i) => (
            <div key={i} title={r.message}>
              <span>{r.source}</span>
              <div>
                <i style={{ width: `${Math.max(0.4, ((r.ms ?? 0) / longest) * 100)}%` }} />
              </div>
              <code>
                {r.ms}
                {" ms"}
              </code>
            </div>
          ))}
          <small>{tx("按已记录的时长比较，缺少耗时的日志不参与计算。")}</small>
        </div>
      ) : (
        <p className="wb-pad wb-muted">{tx("未记录调用耗时。可在下方核对原始证据。")}</p>
      )}
    </div>
  );
}

export default function Diagnosis() {
  const { host, issue, diagnose, resources, go, ask, agent, assign, page } = useDesk();
  const { copy } = useActions();
  const [typed, setTyped] = useState("");
  const [trace, setTrace] = useState("");
  const [custom, setCustom] = useState(false);
  const [rows, setRows] = useState<LogSample[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState("");
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState<"logs" | "chain" | "response">("logs");
  const [confirm, setConfirm] = useState(false);
  const [offer, setOffer] = useState<Pick<ReplayTarget, "title" | "timeout">>();
  const [playing, setPlaying] = useState<ReplayTarget>();
  const [replayed, setReplayed] = useState<{ original: Incident; response: Incident }>();
  const [sourceError, setSourceError] = useState("");
  const [origin, setOrigin] = useState<Incident | null>(null);
  const context = resources.get("logs");
  // Clear the previous incident before the new retry button can accept its first click.
  // 在新问题的重试按钮首次可点击之前，清除上一个问题的确认状态。
  useLayoutEffect(() => {
    setRows([]);
    setOffer(undefined);
    setConfirm(false);
    setReplayed(undefined);
    setAnswer("");
    setSourceError("");
    setOrigin(null);
    setError("");
    setTab(issue?.trace || issue?.logs.length ? "logs" : "response");
  }, [issue]);
  useEffect(() => {
    if (page !== "diagnosis" || !host.active || !issue) return;
    setSourceError("");
    if (!issue.trace || !context) {
      setRows(issue.logs);
      return;
    }
    let disposed = false;
    setLoading(true);
    setError("");
    const cached = context.logs?.() ?? [];
    setRows(relatedLogs(issue, cached));
    void (context.fetchLogs?.() ?? Promise.resolve([]))
      .then((next) => {
        if (!disposed) setRows(relatedLogs(issue, [...cached, ...next]));
      })
      .catch((err) => {
        if (!disposed) setError(localizeMessage(err));
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
      setLoading(false);
    };
  }, [issue, context, revision, page, host.active]);
  const summary = issue ? incidentSummary(issue, rows) : "";
  const links =
    issue && host.directory
      ? [
          ...(issue.path ? [{ path: issue.path, line: issue.line }] : []),
          ...rows
            .map((r) => (r.path ? { path: r.path, line: r.line } : sourceLink(r.message)))
            .filter((r) => !!r),
        ]
      : [];
  const source = async (path: string, line?: number) => {
    try {
      const relative = await invoke<string>("service_source", {
        directory: host.directory,
        relative: path,
      });
      host.openFile(relative, line);
    } catch (reason) {
      setSourceError(localizeMessage(reason));
    }
  };
  function analyze() {
    if (!issue) return;
    ask({
      title: tx("AI 关联排障"),
      source: { page: "diagnosis", title: issue.title, text: summary },
      instruction: tx(
        "仅根据证据定位故障。引用日志或响应行，区分已知事实和推测，提出最小修复、风险和复测步骤。不要执行命令。",
      ),
      action: tx("采用诊断"),
      apply: (value) => setAnswer(value),
    });
  }
  const openLogs = () => {
    go("logs");
    if (issue?.trace) context?.trace?.(issue.trace);
  };
  const reload = () => {
    if (issue?.page === "api") {
      const fresh = resources.get("api")?.incident?.();
      if (fresh && fresh.request === issue.request && fresh.at !== issue.at) {
        diagnose(fresh);
        return;
      }
    }
    setRevision((v) => v + 1);
  };
  const retest = () => {
    if (!issue) return;
    if (
      issue.page === "api" &&
      issue.request !== undefined &&
      !resources.get("api")?.reopen?.(issue.request)
    ) {
      setError(tx("原请求标签已关闭或项目已切换。请回到 API 调试手动选择请求。"));
      setConfirm(false);
      return;
    }
    setConfirm(false);
    setOrigin(issue);
    go(issue.page === "api" ? "api" : issue.page === "checks" ? "checks" : "logs");
  };
  const openRetry = () => {
    if (!issue) return;
    const candidate = resources.get("api")?.localReplay?.(issue);
    setOffer(candidate ? { title: candidate.title, timeout: candidate.timeout } : undefined);
    setError("");
    setConfirm(true);
  };
  const replay = async () => {
    if (!issue || !offer || playing) return;
    const request = resources.get("api")?.localReplay?.(issue);
    if (!request || request.title !== offer.title || request.timeout !== offer.timeout) {
      setError(tx("请求或环境已改变，请回到 API 调试核对。"));
      setConfirm(false);
      return;
    }
    setPlaying(request);
    try {
      const response = await request.execute();
      if (!response) throw Error(tx("请求或环境已改变，请回到 API 调试核对。"));
      setReplayed({ original: issue, response });
      setOrigin(issue);
    } catch (err) {
      setError(localizeMessage(err));
    } finally {
      setConfirm(false);
      setPlaying(undefined);
    }
  };
  const played = issue && replayed?.original === issue ? replayed.response : null;
  const update = played ?? resources.get("api")?.incident?.();
  const hasNew =
    origin?.page === "api" &&
    update?.request === origin.request &&
    !!update &&
    update.at !== origin.at;
  return (
    <>
      <Head page="diagnosis">
        <Btn icon="plus" onClick={() => setCustom(true)}>
          {tx("粘贴报错")}
        </Btn>
        <Btn icon="logs" onClick={openLogs}>
          {tx("查看聚合日志")}
        </Btn>
        {issue && (
          <>
            <Btn icon="copy" onClick={() => void copy(summary)}>
              {tx("复制诊断信息")}
            </Btn>
            <Btn icon="refresh" disabled={loading} onClick={reload}>
              {tx("刷新证据")}
            </Btn>
          </>
        )}
      </Head>
      {error && (
        <div role="alert" className="wb-error-text">
          {error}
        </div>
      )}
      {hasNew && (
        <div
          className={
            played && (!played.status || played.status >= 400) ? "wb-caution" : "wb-success"
          }
          role="status"
        >
          {played
            ? tx("本地重放结果 {previous} → {current}", {
                previous: origin.status ?? "—",
                current: played.status ?? tx("请求失败"),
              })
            : tx("检测到新的 API 响应。")}
          {played && !played.status && <span>{played.body}</span>}
          <Btn onClick={() => diagnose(update)}>{tx("使用最新响应")}</Btn>
        </div>
      )}
      {!issue ? (
        <div className="wb-card wb-grow">
          <Empty icon="diagnosis" title={tx("从失败请求或错误日志开始")}>
            <p>{tx("在开发工作台选择一条错误，或粘贴经过脱敏的异常信息。")}</p>
            <div className="wb-row wb-wrap">
              {(["api", "logs", "terminal", "run"] as const).map((name) => (
                <Btn
                  key={name}
                  icon={name}
                  onClick={() => {
                    const input = resources.get(name)?.incident?.();
                    if (input) diagnose(input);
                    else go(name);
                  }}
                >
                  {pageName(name)}
                </Btn>
              ))}
            </div>
          </Empty>
        </div>
      ) : (
        <div className="wb-split wb-diagnosis">
          <div className="wb-stack">
            <div className="wb-card">
              <div className="wb-row wb-pad wb-wrap">
                <strong className="wb-truncate">{issue.title}</strong>
                {issue.status !== undefined && (
                  <span className="wb-status" data-status={issue.status >= 400 ? "bad" : "ok"}>
                    {issue.status}
                  </span>
                )}
                <span className="wb-fill" />
                {["api", "checks", "logs"].includes(issue.page) && (
                  <Btn icon="play" onClick={openRetry}>
                    {issue.page === "api" ? tx("重试请求") : tx("回到来源")}
                  </Btn>
                )}
              </div>
              <Timings item={issue} rows={rows} />
            </div>
            <div className="wb-card wb-chain">
              <CardTitle
                title={
                  <Picker
                    label={tx("证据")}
                    value={tab}
                    choose={setTab}
                    values={[
                      ["logs", tx("关联日志") + " " + rows.length],
                      ["chain", tx("调用线索")],
                      ["response", tx("请求与响应")],
                    ]}
                  />
                }
                actions={<small>{loading ? tx("正在加载…") : tx("发送前可编辑")}</small>}
              />
              {tab === "logs" ? (
                <div className="wb-scroll wb-log-rows">
                  {rows.map((r, i) => (
                    <div key={i} data-level={r.level}>
                      <time>{time(r.at)}</time>
                      <b>{r.level || "·"}</b>
                      <span title={r.source}>{r.source}</span>
                      <code>{r.message}</code>
                    </div>
                  ))}
                  {!rows.length && (
                    <Empty icon="logs" title={tx("没有匹配的日志")}>
                      <Btn onClick={openLogs}>{tx("查看聚合日志")}</Btn>
                    </Empty>
                  )}
                </div>
              ) : tab === "chain" ? (
                <div className="wb-scroll wb-pad">
                  {links.length
                    ? links.map((l, i) => (
                        <Btn key={i} icon="file" onClick={() => void source(l.path, l.line)}>
                          {l.path} {l.line}
                        </Btn>
                      ))
                    : tx("证据中没有可定位的项目文件。")}
                </div>
              ) : (
                <pre className="wb-output">{issue.body}</pre>
              )}
            </div>
          </div>
          <div className="wb-card wb-analysis">
            <CardTitle
              title={tx("AI 诊断")}
              icon="sparkle"
              actions={agent && <Agent id={agent} />}
            />
            <div className="wb-scroll wb-pad">
              <div className="wb-row wb-wrap">
                <span className="wb-status" data-status={answer ? "ok" : "warn"}>
                  {answer ? tx("已生成建议") : tx("待分析")}
                </span>
                <span>{time(issue.at, true)}</span>
              </div>
              {answer ? (
                <pre>{answer}</pre>
              ) : (
                <>
                  <h3>{tx("已收集的证据")}</h3>
                  <pre className="wb-evidence">{issue.body.slice(0, 900)}</pre>
                  <p>
                    {tx("关联 {count} 条日志，定位到 {files} 处源码引用。", {
                      count: rows.length,
                      files: links.length,
                    })}
                  </p>
                </>
              )}
              {links.slice(0, 4).map((l, i) => (
                <Btn key={i} icon="open" onClick={() => void source(l.path, l.line)}>
                  {l.path} {l.line}
                </Btn>
              ))}
              {sourceError && <div className="wb-error-text">{sourceError}</div>}
            </div>
            <div className="wb-caution">
              <Icon name="shield" />
              {tx("核对证据后再发送。诊断不会自动重放请求或写入数据库。")}
            </div>
            <div className="wb-row wb-pad wb-wrap">
              <Btn icon="sparkle" tone={answer ? "soft" : "primary"} onClick={analyze}>
                {answer ? tx("重新诊断") : tx("AI 关联排障")}
              </Btn>
              <Btn
                tone={answer ? "primary" : "soft"}
                onClick={() =>
                  assign(
                    { page: "diagnosis", title: issue.title, text: [answer, summary].join("\n\n") },
                    tx("核实并修复 {issue}，补充回归测试。", { issue: issue.title }),
                  )
                }
              >
                {answer ? tx("确认方案并修复") : tx("创建修复任务")}
              </Btn>
            </div>
          </div>
        </div>
      )}
      {custom && (
        <Sheet
          title={tx("粘贴报错")}
          close={() => setCustom(false)}
          footer={
            <>
              <Btn onClick={() => setCustom(false)}>{tx("取消")}</Btn>
              <Btn
                tone="primary"
                disabled={!typed.trim()}
                onClick={() => {
                  diagnose(
                    incident({
                      page: "diagnosis",
                      title: tx("手动输入"),
                      body: typed,
                      trace: trace.trim() || extractTrace(typed),
                    }),
                  );
                  setTyped("");
                  setTrace("");
                  setCustom(false);
                }}
              >
                {tx("收集证据")}
              </Btn>
            </>
          }
        >
          <Field label={tx("错误信息")}>
            <textarea
              data-autofocus
              rows={9}
              maxLength={24000}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </Field>
          <Field label={"Trace ID"}>
            <input maxLength={128} value={trace} onChange={(e) => setTrace(e.target.value)} />
          </Field>
        </Sheet>
      )}
      {confirm && issue && (
        <Sheet
          title={offer ? tx("重放本地请求") : tx("回到来源")}
          busy={!!playing}
          close={() => setConfirm(false)}
          footer={
            <>
              {playing ? (
                <Btn
                  onClick={() => void playing.cancel().catch((e) => setError(localizeMessage(e)))}
                >
                  {tx("停止")}
                </Btn>
              ) : (
                <>
                  <Btn onClick={() => setConfirm(false)}>{tx("取消")}</Btn>
                  <Btn tone={offer ? "soft" : "primary"} onClick={retest}>
                    {pageName(issue.page)}
                  </Btn>
                  {offer && (
                    <Btn tone="primary" onClick={() => void replay()}>
                      {tx("确认重放")}
                    </Btn>
                  )}
                </>
              )}
            </>
          }
        >
          <strong className="wb-mono" style={{ overflowWrap: "anywhere" }}>
            {offer?.title ?? issue.title}
          </strong>
          {offer ? (
            <p>
              {tx(
                "将向本机发送一次请求，超时 {seconds} 秒。不会携带认证信息、跟随重定向或重启服务。请确认服务已载入待测代码。",
                { seconds: offer.timeout },
              )}
            </p>
          ) : (
            <p>{tx("将打开原始工具，请核对当前环境和输入后手动重试。")}</p>
          )}
        </Sheet>
      )}
    </>
  );
}
