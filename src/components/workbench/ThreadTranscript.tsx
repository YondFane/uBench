import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tx } from "../../lib/i18n";
import { renderMarkdownPreview } from "../../lib/markdown-preview";
import { parseGitDiff, isDiffCodeLine } from "../../lib/git-diff";
import { activityLabel } from "../../lib/workbench/lifecycle";
import {
  busy,
  type Turn,
  type Patch,
  type Thread,
  type ThreadStore,
} from "../../lib/workbench/threads";
import { Agent, useActions } from "./Common";
import { Icon } from "./Icons";
import "./chat.css";

const Answer = memo(function Answer({ value }: { value: string }) {
  const html = useMemo(
    () => renderMarkdownPreview(value, { links: false, highlightFences: true }).markup,
    [value],
  );
  return <div className="wb-chat-answer" dangerouslySetInnerHTML={html} />;
});
function Counts({ added, removed }: Pick<Patch, "added" | "removed">) {
  return (
    <span className="tw-count">
      <span>+{added}</span>
      <span>−{removed}</span>
    </span>
  );
}
function FileChange({ file }: { file: Patch }) {
  const [open, setOpen] = useState(false);
  const ix = file.path.lastIndexOf("/");
  return (
    <div className="tw-file">
      <button aria-expanded={open} title={file.path} onClick={() => setOpen(!open)}>
        <Icon name="file" />
        <span>{file.path.slice(ix + 1)}</span>
        {ix > 0 && <small>{file.path.slice(0, ix)}</small>}
        <Counts {...file} />
        <Icon name={open ? "down" : "next"} size={13} />
      </button>
      {open && (
        <div className="tw-patch" tabIndex={0}>
          {parseGitDiff(file.patch).map((line, index) =>
            isDiffCodeLine(line) ? (
              <div key={index} className={line.kind}>
                <i>{line.oldLine}</i>
                <i>{line.newLine}</i>
                <code>
                  {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "} {line.text}
                </code>
              </div>
            ) : (
              <div className="tw-hunk" key={index}>
                {line.text}
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
function Changes({ files }: { files: Patch[] }) {
  const [open, setOpen] = useState(false);
  const counts = files.reduce(
    (tot, f) => ({ added: tot.added + f.added, removed: tot.removed + f.removed }),
    { added: 0, removed: 0 },
  );
  return (
    <div
      className="tw-changes"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        className="tw-files"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={tx("本轮期间的文件变化，也可能包含同时进行的其他编辑。")}
      >
        <Icon name="files" />
        {files.length === 1 ? tx("修改了 1 个文件") : tx("修改了 {n} 个文件", { n: files.length })}
        <Counts {...counts} />
        <Icon name={open ? "down" : "next"} size={13} />
      </button>
      {open && (
        <div className="tw-listing">
          {files.map((f) => (
            <FileChange key={f.path} file={f} />
          ))}
        </div>
      )}
    </div>
  );
}
const Exchange = memo(function Exchange({
  index,
  turn,
  latest,
  agent,
  store,
}: {
  index: number;
  turn: Turn;
  latest: boolean;
  agent: string;
  store: ThreadStore;
}) {
  const { copy } = useActions();
  const running =
    turn.status === "waiting" || turn.status === "running" || turn.status === "stopping";
  const events = turn.events.filter(
    (e) => !["started", "session", "turn", "complete", "message", "thinking"].includes(e),
  );
  const last = turn.events.at(-1);
  return (
    <section className="tw-turn">
      <div className="tw-prompt">
        <div>{turn.prompt}</div>
      </div>
      {turn.references.length > 0 && (
        <div className="tw-refs">
          <Icon name="link" />
          {turn.references.join(" · ")}
        </div>
      )}
      <Agent id={agent} />
      {events.length > 0 && (
        <details className="tw-steps">
          <summary>
            {events.length === 1
              ? tx("查看 1 条执行记录")
              : tx("查看 {n} 条执行记录", { n: events.length })}
          </summary>
          {events.map((ev, j) => (
            <div key={j}>{activityLabel(ev)}</div>
          ))}
        </details>
      )}
      {turn.answer && (!running ? <Answer value={turn.answer} /> : <pre>{turn.answer}</pre>)}
      {running && (
        <div className="tw-activity">
          <i className="tw-spin" />
          {turn.status === "waiting"
            ? tx("此目录有其他会话正在写入，已排队。")
            : turn.status === "stopping"
              ? tx("正在停止")
              : last
                ? activityLabel(last)
                : tx("正在回复")}
        </div>
      )}
      {turn.error && (
        <p className="tw-error" role="alert">
          {turn.error}
        </p>
      )}
      {turn.status === "stopped" && <p className="tw-hint">{tx("已停止本轮")}</p>}
      {turn.truncated && <p className="tw-hint">{tx("输出已截断")}</p>}
      {turn.files.length > 0 && <Changes files={turn.files} />}
      {turn.partial && <p className="tw-hint">{tx("部分改动无法预览，请在 Git 中查看。")}</p>}
      {!running && (
        <div className="tw-reply-actions">
          {turn.answer && (
            <button title={tx("复制回复")} onClick={() => void copy(turn.answer)}>
              <Icon name="copy" size={15} />
            </button>
          )}
          {latest && store.canRetry(turn) && (
            <button onClick={() => void store.retry(turn)}>
              <Icon name="refresh" size={14} />
              {tx("重新发送")}
            </button>
          )}
          {turn.status === "complete" ? (
            <button title={tx("从这里新开会话")} onClick={() => store.fork(index)}>
              <Icon name="fork" size={15} />
            </button>
          ) : (
            <button
              onClick={() => {
                const t = store.active;
                if (t) store.edit({ draft: [t.draft, turn.prompt].filter(Boolean).join("\n") });
              }}
            >
              <Icon name="edit" size={14} />
              {tx("放回输入框")}
            </button>
          )}
        </div>
      )}
    </section>
  );
});

export function ThreadTranscript({
  store,
  thread,
  terminal,
  close,
}: {
  store: ThreadStore;
  thread: Thread;
  terminal: boolean;
  close: () => void;
}) {
  const stream = useRef<HTMLDivElement>(null);
  const follow = useRef(!store.positions.has(thread.id));
  const [limit, setLimit] = useState(() => store.positions.get(thread.id)?.limit ?? 35);
  const latest = thread.turns.at(-1)!;
  const [logId, choose] = useState("");
  const output = thread.turns.find((m) => m.id === logId) ?? latest;
  const log = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const saved = store.positions.get(thread.id);
    if (saved && stream.current) stream.current.scrollTop = saved.top;
  }, [thread.id, store]);
  useLayoutEffect(() => {
    const el = stream.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [latest, terminal, thread.queue.length]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [output, terminal]);
  const first = Math.max(0, thread.turns.length - limit);
  return (
    <>
      <div
        className="tw-stream"
        ref={stream}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          if (follow.current) store.positions.delete(thread.id);
          else store.positions.set(thread.id, { top: el.scrollTop, limit });
        }}
      >
        <article className="tw-wrap">
          {first > 0 && (
            <button
              className="tw-older"
              onClick={() => {
                const el = stream.current;
                if (!el) return;
                const height = el.scrollHeight;
                setLimit((v) => v + 35);
                requestAnimationFrame(() => (el.scrollTop += el.scrollHeight - height));
              }}
            >
              {tx("查看更早的消息")}
            </button>
          )}
          {thread.turns.slice(first).map((turn, j) => (
            <Exchange
              key={turn.id}
              index={j + first}
              turn={turn}
              latest={turn === latest}
              store={store}
              agent={thread.agent}
            />
          ))}
        </article>
      </div>
      {terminal && (
        <div className="tw-output">
          <div>
            <Icon name="terminal" />
            {tx("终端输出")}
            <select
              aria-label={tx("选择消息")}
              value={logId}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">{tx("最近一轮")}</option>
              {thread.turns.slice(0, -1).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.prompt.slice(0, 40)}
                </option>
              ))}
            </select>
            <button title={tx("关闭")} onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          <pre ref={log}>
            <span>
              {thread.directory} {thread.branch}
            </span>
            {"\n"}
            {output.events.map(activityLabel).join(" · ")}
            {"\n"}
            {[output.log || output.error, output.answer].filter(Boolean).join("\n") ||
              (busy(thread) && output === latest ? tx("等待响应") : tx("没有终端输出"))}
          </pre>
        </div>
      )}
    </>
  );
}
