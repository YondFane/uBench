import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { localizeMessage, tx } from "../../lib/i18n";
import { isBusy, isFinished, parseCheck, redact } from "../../lib/workbench/context";
import {
  dragSummary,
  baseline,
  dragVerdict,
  dragCsv,
  dragPosition,
  exportDrag,
  exportRun,
  importRun,
  addReport,
  importDrag,
  listenDrags,
  recordDrags,
  recording,
  stopRecording,
} from "../../lib/workbench/reports";
import { checkPanels } from "../../lib/workbench/panel-check";
import { outcomeLabel } from "../../lib/workbench/store";
import type { DragReport, RunReport } from "../../lib/workbench/types";
import { useBook, useDesk, useLive } from "./Bridge";
import {
  Btn,
  CardTitle,
  Elapsed,
  Empty,
  Field,
  Head,
  Picker,
  Sheet,
  TaskSelect,
  duration,
  time,
  useActions,
} from "./Common";
import { Icon } from "./Icons";

const presets = [
  "git diff --check",
  "pnpm test",
  "pnpm check",
  "pnpm build",
  "npm test",
  "yarn test",
  "bun test",
  "node --test",
  "cargo test",
  "cargo check",
  "python -m pytest",
  "python3 -m unittest",
  "mvn test",
  "gradle test",
  "go test ./...",
  "dotnet test",
];

function Playback({
  length,
  step,
  position,
  move,
}: {
  length: number;
  step?: number;
  position: number;
  move: (n: number) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const { host, page } = useDesk();
  useEffect(() => {
    if (!playing) return;
    if (!host.active || page !== "checks" || position >= length) {
      setPlaying(false);
      return;
    }
    const start = performance.now();
    const id = setTimeout(
      () => move(Math.min(length, position + Math.max(1, Math.round(performance.now() - start)))),
      60,
    );
    return () => clearTimeout(id);
  }, [playing, position, length, move, host.active, page]);
  return (
    <div className="wb-playback">
      <Btn
        icon={playing ? "pause" : "play"}
        tone="bare"
        disabled={!length}
        aria-label={playing ? tx("暂停") : tx("播放")}
        onClick={() => {
          if (!playing && position >= length) move(0);
          setPlaying(!playing);
        }}
      />
      <code>{duration(position)}</code>
      <input
        aria-label={tx("回放位置")}
        type="range"
        min={0}
        step={step ?? 1}
        max={length}
        value={position}
        onChange={(e) => {
          setPlaying(false);
          move(Number(e.target.value));
        }}
      />
      <code>{duration(length)}</code>
    </div>
  );
}
function CommandReplay({ report }: { report: RunReport }) {
  const { diagnose } = useDesk();
  const [position, setPosition] = useState(report.outcome.elapsedMs);
  const area = useRef<HTMLPreElement>(null);
  const result = report.outcome;
  useEffect(() => {
    if (area.current) area.current.scrollTop = area.current.scrollHeight;
  }, [position]);
  return (
    <div className="wb-card wb-replay">
      <CardTitle
        title={tx("输出回放")}
        actions={
          <small>
            {report.source === "import" ? tx("导入") : tx("本机")} · {report.platform} ·{" "}
            {time(report.at, true)}
          </small>
        }
      />
      {report.source === "import" && (
        <div className="wb-import-note">{tx("外部报告仅供回放，不会载入命令或计入本地审查。")}</div>
      )}
      <div className="wb-row wb-check-out" data-ok={result.success}>
        <Icon name={result.success ? "check" : "warning"} />
        {outcomeLabel(result)}
        {result.truncated && <span>{tx("输出已截断")}</span>}
        <span className="wb-fill" />
        <Btn
          icon="diagnosis"
          onClick={() =>
            diagnose({
              page: "checks",
              title: report.label,
              body: [result.stderr, result.stdout].join("\n"),
              trace: "",
              logs: [],
              at: report.at,
            })
          }
        >
          {tx("AI 排障")}
        </Btn>
      </div>
      <pre className="wb-console" ref={area}>
        {report.frames.length
          ? report.frames
              .filter((f) => f.elapsedMs <= position)
              .map((f, i) => (
                <span data-stream={f.stream} key={i}>
                  {f.text}
                </span>
              ))
          : position >= result.elapsedMs
            ? result.stdout || result.stderr || tx("命令未产生输出。")
            : ""}
      </pre>
      <Playback length={result.elapsedMs} position={position} move={setPosition} />
      <details>
        <summary>{tx("查看保留的完整输出")}</summary>
        <pre className="wb-output">
          {result.stdout}
          {"\n"}
          {result.stderr}
        </pre>
      </details>
    </div>
  );
}

function Chart({ current, previous }: { current: number[]; previous: number[] }) {
  const max = Math.max(40, ...current, ...previous);
  const path = (values: number[]) =>
    values
      .map(
        (n, i) =>
          `${i ? "L" : "M"}${(i / (values.length - 1 || 1)) * 340 + 20} ${130 - (n / max) * 108}`,
      )
      .join(" ");
  return (
    <svg className="wb-chart" viewBox="0 0 370 150" role="img" aria-label={tx("帧间隔曲线")}>
      {[0, 20, max].map((n) => (
        <g key={n}>
          <text x="0" y={134 - (n / max) * 108} fontSize={10} fill="currentColor">
            {Math.round(n)}
          </text>
          <path
            d={`M22 ${130 - (n / max) * 108}h340`}
            stroke={n === 20 ? "var(--wb-amber)" : "var(--wb-line)"}
            strokeDasharray={n === 20 ? "3 5" : undefined}
          />
        </g>
      ))}
      <path d={path(previous)} fill="none" stroke="var(--wb-red)" opacity=".86" strokeWidth={1.6} />
      <path d={path(current)} fill="none" stroke="var(--wb-green)" strokeWidth={1.6} />
    </svg>
  );
}
const showMs = (n: number | null) => (n === null ? "—" : n.toFixed(1) + " ms");

function DragReplay({ report, others }: { report: DragReport; others: DragReport[] }) {
  const { go } = useDesk();
  const [previous, setPrevious] = useState(baseline(others, report)?.id ?? "");
  const [position, move] = useState(report.steps[0].end);
  const [sample, setSample] = useState(false);
  const before = others.find((r) => r.id === previous);
  const [expanded, setExpanded] = useState(false);
  const compare = useMemo(() => before && dragSummary(before), [before]);
  const summary = useMemo(() => dragSummary(report), [report]);
  const meetsP95 = summary.p95 !== null && summary.p95 <= 20;
  const chart = useMemo(
    () => (
      <Chart
        current={report.steps.flatMap((s) => s.frames)}
        previous={before?.steps.flatMap((s) => s.frames) ?? []}
      />
    ),
    [report, before],
  );
  const current = [...report.steps].reverse().find((s) => s.start <= position) ?? report.steps[0];
  const { value, fraction } = dragPosition(current, position);
  const tip = dragVerdict(report, summary);
  const vertical = current.axis === "y";
  const size = `${14 + 72 * fraction}%`;
  const replay = (
    <>
      <div className="wb-replay-scene">
        <div className="wb-row">
          <Icon name="workspace" />
          <span className="wb-truncate">{current.panel}</span>
          <span className="wb-fill" />
          {value}
          {" px"}
        </div>
        <div className="wb-trajectory" data-vertical={vertical || undefined}>
          <div style={vertical ? { height: size } : { width: size }}>
            <span>{vertical ? "↕" : "↔"}</span>
          </div>
        </div>
        <small>
          {current.points?.length
            ? tx("按采样位置和时间回放拖拽轨迹")
            : tx("按起止位置回放拖拽轨迹")}
        </small>
      </div>
      <Playback length={report.duration} position={position} move={move} />
    </>
  );
  return (
    <div className="wb-split wb-drags">
      <div className="wb-stack">
        <div className="wb-card">
          <CardTitle
            title={tx("操作回放")}
            actions={
              <div className="wb-row">
                <span className="wb-muted">
                  {report.platform} · {report.source === "import" ? tx("导入") : tx("本机")} ·{" "}
                  {report.automatic ? tx("自动拖拽") : tx("手动拖拽")}
                </span>
                <Btn
                  tone="bare"
                  icon="expand"
                  aria-label={tx("放大回放")}
                  title={tx("放大回放")}
                  onClick={() => setExpanded(true)}
                />
              </div>
            }
          />
          {expanded ? (
            <Sheet
              wide
              title={tx("操作回放")}
              subtitle={report.platform + " · " + report.title}
              close={() => setExpanded(false)}
            >
              <div className="wb-enlarged">{replay}</div>
            </Sheet>
          ) : (
            replay
          )}
        </div>
        <div className="wb-card wb-drag-steps">
          <CardTitle title={tx("验收步骤")} actions={<span data-ok={summary.passed}>{tip}</span>} />
          <div className="wb-scroll">
            {report.steps.map((step, i) => (
              <button
                key={i}
                type="button"
                onClick={() => move(step.end)}
                aria-pressed={step === current}
              >
                <code>{duration(step.start)}</code>
                <Icon name="play" size={14} />
                <span>{step.panel}</span>
                <code>
                  {step.from} → {step.to}
                </code>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="wb-card wb-measure">
        <CardTitle title={tx("性能数据报告")} icon="checks" />
        <div className="wb-pad">
          <small>
            {time(report.at, true)} ·{" "}
            {tx("{n} 次拖拽，{frames} 帧", { n: report.steps.length, frames: summary.samples })}
          </small>
          <Field label={tx("对比基线")}>
            <select value={previous} onChange={(e) => setPrevious(e.target.value)}>
              <option value="">{tx("不对比")}</option>
              {others
                .filter(
                  (r) =>
                    r.id !== report.id &&
                    r.platform === report.platform &&
                    !!report.automatic === !!r.automatic,
                )
                .map((b) => (
                  <option value={b.id} key={b.id}>
                    {time(b.at, true)} · {b.title}
                  </option>
                ))}
            </select>
          </Field>
          <div className="wb-measure-hero" data-ok={meetsP95}>
            <small>{tx("P95 帧间隔")}</small>
            <div>
              {compare && (
                <>
                  <span>{showMs(compare.p95)}</span>
                  <Icon name="arrow" />
                </>
              )}
              <b>{showMs(summary.p95)}</b>
            </div>
          </div>
          {chart}
          <div className="wb-row wb-muted">
            <span className="wb-green">{tx("当前")}</span>
            {before && <span className="wb-red">{tx("基线")}</span>}
            <span className="wb-fill" />
            {tx("时间单位为毫秒")}
          </div>
          <h3>{tx("验收标准")}</h3>
          <div className="wb-metrics">
            {[
              [tx("P95 帧间隔"), "≤ 20 ms", showMs(summary.p95), meetsP95],
              [tx("松手后两帧"), "≤ 50 ms", showMs(summary.worst), summary.worst <= 50],
              [tx("超过 50 ms"), "0", summary.stalls, summary.stalls === 0],
              [tx("采样帧数"), "≥ 10", summary.samples, summary.samples >= 10],
              [
                tx("含有效帧的拖拽"),
                report.steps.length,
                summary.sampled,
                summary.sampled === report.steps.length,
              ],
            ].map(([name, limit, result, ok]) => (
              <div className="wb-row" data-ok={!!ok} key={String(name)}>
                <Icon name={ok ? "check" : "warning"} size={15} />
                <span>{name}</span>
                <span className="wb-fill" />
                <small>{limit}</small>
                <code>{result}</code>
              </div>
            ))}
          </div>
          <div className="wb-row wb-wrap">
            <Btn onClick={() => setSample(true)}>{tx("查看样本")}</Btn>
            <span className="wb-fill" />
            <Btn tone="primary" icon="review" onClick={() => go("review", report.task)}>
              {tx("进入变更审查")}
            </Btn>
          </div>
        </div>
      </div>
      {sample && (
        <Sheet wide title={tx("原始采样")} close={() => setSample(false)}>
          <pre className="wb-output">{exportDrag(report)}</pre>
        </Sheet>
      )}
    </div>
  );
}

export default function Checks() {
  const { host, store, selected, go, back } = useDesk();
  const { tasks, reports, drags } = useBook();
  const { exportFile } = useActions();
  const [mode, setMode] = useState<"command" | "drag">("command");
  const [command, setCommand] = useState("git diff --check");
  const [timeout, setTimeoutValue] = useState(10);
  const [chosen, choose] = useState("");
  const [runPlatform, filterRuns] = useState("");
  const [drag, setDrag] = useState("");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [begin, setBegin] = useState<"manual" | "auto" | null>(null);
  const [rounds, setRounds] = useState(1);
  const observing = useRef<AbortSignal | null>(null);
  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      if (observing.current && !observing.current.aborted) stopRecording();
    };
  }, []);
  const [title, setTitle] = useState(tx("面板拖拽"));
  const [confirm, setConfirm] = useState(false);
  const [executing, setExecuting] = useState(false);
  const recordingCount = useSyncExternalStore(listenDrags, recording);
  const live = useLive().find((run) => run.task === selected);
  const task = tasks.find((t) => t.id === selected);
  const localAndImported = reports.filter((r) => r.task === selected);
  const rows = localAndImported.filter((r) => !runPlatform || r.platform === runPlatform);
  const report = rows.find((r) => r.id === chosen) ?? rows[0];
  const allDrags = drags.filter((r) => !selected || r.task === selected);
  const matching = allDrags.filter((r) => !filter || r.platform === filter);
  const current = matching.find((d) => d.id === drag) ?? matching[0];
  const directory = task?.path ?? host.directory;
  const blocked =
    executing ||
    !!live ||
    !command.trim() ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 120 ||
    (!!task &&
      (!!task.merging ||
        !task.path ||
        isBusy(task) ||
        isFinished(task) ||
        task.phase === "rolledBack"));
  useEffect(() => {
    setFilter("");
    setError("");
    setConfirm(false);
    choose("");
    filterRuns("");
  }, [selected]);
  const run = async () => {
    setError("");
    setConfirm(false);
    if (blocked) return;
    setExecuting(true);
    try {
      const args = parseCheck(command);
      if (redact(command) !== command) throw Error(tx("检查命令中可能包含凭据，请移除后重试。"));
      const next = await store.check(selected, args, command, host.platform, timeout * 60);
      filterRuns("");
      choose(next.id);
    } catch (reason) {
      setError(localizeMessage(reason));
    } finally {
      setExecuting(false);
    }
  };
  const record = () => {
    try {
      const auto = begin === "auto";
      let complete = !auto,
        problem = "";
      const signal = recordDrags(
        selected,
        host.platform,
        redact(title.trim()),
        (report) => {
          observing.current = null;
          if (!isMounted.current) return;
          if (!complete) {
            setError(problem || tx("本轮测试已停止，未保存不完整的报告。"));
          } else if (report) {
            if (
              !store.change((book) => ({ ...book, drags: [report, ...book.drags].slice(0, 30) }))
            ) {
              go("checks", selected);
              return;
            }
            setDrag(report.id);
            setFilter("");
            store.tell(tx("已保存拖拽报告。"));
          } else store.tell(tx("未检测到拖拽，请重新录制。"));
          go("checks", selected);
        },
        auto,
      );
      observing.current = signal;
      setError("");
      setBegin(null);
      back();
      if (auto)
        void checkPanels(signal, rounds)
          .then(
            () => {
              if (!signal.aborted) complete = true;
            },
            (err) => {
              problem = localizeMessage(err);
            },
          )
          .finally(() => {
            if (!signal.aborted) stopRecording();
          });
    } catch (reason) {
      setError(localizeMessage(reason));
    }
  };
  const upload = async (file: File) => {
    try {
      if (file.size > 512000) throw Error(tx("报告格式无效或超出限制。"));
      const content = await file.text();
      if (!isMounted.current) return;
      if (mode === "command") {
        const result = { ...importRun(content), task: selected };
        if (!store.change((b) => ({ ...b, reports: addReport(b.reports, result) }))) return;
        filterRuns("");
        choose(result.id);
        setError("");
        return;
      }
      const result = { ...importDrag(content), task: selected };
      if (!store.change((book) => ({ ...book, drags: [result, ...book.drags].slice(0, 30) })))
        return;
      setDrag(result.id);
      setFilter("");
      setError("");
    } catch (reason) {
      setError(localizeMessage(reason));
    }
  };
  return (
    <>
      <Head page="checks" detail={<TaskSelect taskOnly />}>
        <Picker
          value={mode}
          choose={setMode}
          label={tx("验收方式")}
          values={[
            ["command", tx("项目检查")],
            ["drag", tx("拖拽性能")],
          ]}
        />
        <Btn
          tone="primary"
          icon="download"
          disabled={mode === "command" ? !report : !current}
          onClick={() =>
            mode === "command"
              ? void exportFile("check", exportRun(report))
              : void exportFile("drag", exportDrag(current))
          }
        >
          {tx("导出报告")}
        </Btn>
      </Head>
      {error && (
        <div className="wb-error-text" role="alert">
          {error}
        </div>
      )}
      {mode === "command" ? (
        <>
          <div className="wb-row wb-check-bar wb-wrap">
            <input
              list="wb-preset"
              className="wb-mono wb-flex"
              placeholder={tx("检查命令")}
              aria-label={tx("检查命令")}
              maxLength={2000}
              value={command}
              onChange={(e) => setCommand(e.target.value)}
            />
            <datalist id="wb-preset">
              {presets.map((name) => (
                <option value={name} key={name} />
              ))}
            </datalist>
            <input
              type="number"
              aria-label={tx("超时（分钟）")}
              min={1}
              max={120}
              value={timeout || ""}
              onChange={(e) => setTimeoutValue(Number(e.target.value))}
            />
            <small>{tx("分钟")}</small>
            <label className="wb-btn wb-upload">
              <Icon name="upload" size={14} />
              {tx("导入报告")}
              <input
                type="file"
                accept=".json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                  e.target.value = "";
                }}
              />
            </label>
            {live ? (
              <Btn icon="stop" disabled={live.stopping} onClick={() => void store.cancel(live.id)}>
                {tx("停止")}
              </Btn>
            ) : (
              <Btn tone="primary" icon="play" disabled={blocked} onClick={() => setConfirm(true)}>
                {tx("运行检查")}
              </Btn>
            )}
          </div>
          <small className="wb-truncate" title={directory}>
            {directory}
          </small>
          <div className="wb-split wb-check-grid">
            {live ? (
              <div className="wb-card wb-replay">
                <CardTitle title={live.label} actions={<Elapsed start={live.start} />} />
                <pre className="wb-console">{live.frames.map((f) => f.text).join("")}</pre>
              </div>
            ) : report ? (
              <CommandReplay report={report} key={report.id} />
            ) : (
              <div className="wb-card">
                <Empty icon="checks" title={tx("运行项目检查")}>
                  <p>
                    {tx("选择上方命令，确认工作目录。输出和退出码会保留在本机，可回放或导出。")}
                  </p>
                  <div className="wb-row wb-wrap">
                    {presets.slice(0, 6).map((p) => (
                      <Btn key={p} onClick={() => setCommand(p)}>
                        {p}
                      </Btn>
                    ))}
                  </div>
                </Empty>
              </div>
            )}
            <div className="wb-card wb-check-history">
              <CardTitle title={tx("验收记录")} actions={<small>{rows.length}</small>} />
              {localAndImported.length > 0 && (
                <select
                  className="wb-check-platform"
                  aria-label={tx("平台")}
                  value={runPlatform}
                  onChange={(e) => filterRuns(e.target.value)}
                >
                  <option value="">{tx("全部平台")}</option>
                  {Array.from(new Set(localAndImported.map((r) => r.platform))).map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              )}
              <div className="wb-scroll">
                {rows.map((r) => (
                  <button
                    type="button"
                    key={r.id}
                    data-ok={r.outcome.success}
                    onClick={() => {
                      choose(r.id);
                      if (r.source !== "import") setCommand(r.label);
                    }}
                    aria-pressed={r === report}
                  >
                    <Icon name={r.outcome.success ? "check" : "warning"} />
                    <div>
                      <b>{r.label}</b>
                      <small>
                        {r.source === "import" ? tx("导入") : tx("本机")} · {r.platform} ·{" "}
                        {time(r.at, true)}
                        {r.source !== "import" && !r.token && " · " + tx("未绑定版本")}
                      </small>
                    </div>
                    <code>{duration(r.outcome.elapsedMs)}</code>
                  </button>
                ))}
                {!rows.length && <Empty icon="history" title={tx("还没有验收记录")} />}
              </div>
              <Btn tone="soft" icon="review" onClick={() => go("review", selected)}>
                {tx("进入变更审查")}
              </Btn>
            </div>
          </div>
          {confirm && (
            <Sheet
              title={tx("运行检查")}
              close={() => setConfirm(false)}
              footer={
                <>
                  <Btn onClick={() => setConfirm(false)}>{tx("取消")}</Btn>
                  <Btn tone="primary" icon="play" onClick={() => void run()}>
                    {tx("确认执行")}
                  </Btn>
                </>
              }
            >
              <code>{directory}</code>
              <pre className="wb-output">{redact(command)}</pre>
              <div className="wb-caution">
                {tx("仅执行可信项目中的检查。脚本可修改文件、执行子进程和联网。")}
              </div>
            </Sheet>
          )}
        </>
      ) : (
        <>
          <div className="wb-row wb-wrap">
            <select
              aria-label={tx("平台")}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">{tx("全部平台")}</option>
              {Array.from(new Set(allDrags.map((d) => d.platform))).map((p) => (
                <option value={p} key={p}>
                  {p}
                </option>
              ))}
            </select>
            {matching.length > 0 && (
              <select
                aria-label={tx("性能数据报告")}
                className="wb-flex"
                value={current?.id ?? ""}
                onChange={(e) => setDrag(e.target.value)}
              >
                {matching.map((d) => (
                  <option key={d.id} value={d.id}>
                    {time(d.at, true)} · {d.title} · {d.platform} ·{" "}
                    {d.automatic ? tx("自动拖拽") : tx("手动拖拽")}
                  </option>
                ))}
              </select>
            )}
            <span className="wb-fill" />
            <Btn
              disabled={!matching.length}
              onClick={() => void exportFile("csv", dragCsv(matching))}
              title={tx("导出筛选范围内的性能报告")}
            >
              {"CSV"}
            </Btn>
            <label className="wb-btn wb-upload">
              <Icon name="upload" size={14} />
              {tx("导入报告")}
              <input
                type="file"
                accept=".json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                  e.target.value = "";
                }}
              />
            </label>
            {recordingCount >= 0 ? (
              <Btn tone="danger" onClick={stopRecording}>
                {tx("结束录制（{n}）", { n: recordingCount })}
              </Btn>
            ) : (
              <>
                <Btn icon="dot" tone="soft" onClick={() => setBegin("manual")}>
                  {tx("录制拖拽")}
                </Btn>
                <Btn icon="play" tone="primary" onClick={() => setBegin("auto")}>
                  {tx("自动拖拽")}
                </Btn>
              </>
            )}
          </div>
          {current ? (
            <DragReplay key={current.id} report={current} others={allDrags} />
          ) : (
            <div className="wb-card wb-grow">
              <Empty icon="checks" title={tx("采集真实的面板拖拽数据")}>
                <p>
                  {tx("在当前设备录制，或导入另一台设备导出的 JSON 报告。每个平台独立选择基线。")}
                </p>
                <Btn tone="soft" icon="git" onClick={() => go("git")}>
                  {tx("打开 Git 变更")}
                </Btn>
              </Empty>
            </div>
          )}
          {begin && (
            <Sheet
              title={begin === "auto" ? tx("自动拖拽") : tx("录制拖拽")}
              close={() => setBegin(null)}
              footer={
                <>
                  <Btn onClick={() => setBegin(null)}>{tx("取消")}</Btn>
                  <Btn tone="primary" icon="dot" disabled={!title.trim()} onClick={record}>
                    {begin === "auto" ? tx("开始测试") : tx("开始录制")}
                  </Btn>
                </>
              }
            >
              <Field label={tx("报告名称")}>
                <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              {begin === "auto" ? (
                <>
                  <Field label={tx("重复轮数")}>
                    <select value={rounds} onChange={(e) => setRounds(Number(e.target.value))}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="wb-caution">
                    {tx(
                      "将返回当前开发页面，每轮依次往返拖动可见的项目栏、工具栏、底部面板、历史和差异分隔条。测试只使用应用内模拟指针，不移动系统鼠标。",
                    )}
                  </div>
                  <p>
                    {tx(
                      "测试期间请保持页面可见。按 Esc 或单击可停止，中断时可能保留已调整的尺寸。结果只与同平台自动拖拽比较。",
                    )}
                  </p>
                </>
              ) : (
                <p>
                  {tx(
                    "返回开发工作台后，拖动项目栏、工具栏、差异分隔条或底部面板。点击底栏的结束录制返回此页。",
                  )}
                </p>
              )}
              <small>
                {tx("只记录位置和动画帧时间。最多 2 分钟、60 次拖拽或 6000 帧。不会保存屏幕内容。")}
              </small>
            </Sheet>
          )}
        </>
      )}
    </>
  );
}
