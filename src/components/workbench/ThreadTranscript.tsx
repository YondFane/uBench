import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tx } from "../../lib/i18n";
import { renderMarkdownPreview } from "../../lib/markdown-preview";
import { parseGitDiff, isDiffCodeLine } from "../../lib/git-diff";
import { activityLabel } from "../../lib/workbench/lifecycle";
import {
  busy,
  pageSize,
  type Turn,
  type Patch,
  type Thread,
  type ThreadStore,
} from "../../lib/workbench/threads";
import { Agent, Sheet, useActions } from "./Common";
import { Icon } from "./Icons";
import { Elapsed, TurnActivity, liveLabel } from "./TurnActivity";
import { executionLog } from "../../lib/workbench/timeline";
import type { Picture } from "../../lib/workbench/thread-images";
import "./chat.css";

const Answer = memo(function Answer({ value }: { value: string }) {
  const html = useMemo(
    () => renderMarkdownPreview(value, { threadLinks: true, highlightFences: true }).markup,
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
      <div className="tw-file-row">
        <button aria-expanded={open} title={file.path} onClick={() => setOpen(!open)}>
          <Icon name="file" />
          <span>{file.path.slice(ix + 1)}</span>
          {ix > 0 && <small>{file.path.slice(0, ix)}</small>}
          <Counts {...file} />
          <Icon name={open ? "down" : "next"} size={13} />
        </button>
        <button
          className="tw-open-file"
          data-thread-path={file.path}
          title={tx("打开文件")}
          aria-label={tx("打开文件")}
        >
          <Icon name="open" size={14} />
        </button>
      </div>
      {open && (
        <div className="tw-patch" tabIndex={0}>
          {parseGitDiff(file.patch).map((line, index) =>
            isDiffCodeLine(line) ? (
              <div key={index} className={line.kind}>
                <i>{line.oldLine}</i>
                {line.newLine ? (
                  <button
                    className="tw-open-line"
                    data-thread-path={file.path}
                    data-line={line.newLine}
                    title={tx("转到第 {line} 行", { line: line.newLine })}
                  >
                    {line.newLine}
                  </button>
                ) : (
                  <i />
                )}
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
function SentImages({ pictures }: { pictures?: Picture[] }) {
  const [selected, select] = useState<number>();
  if (!pictures?.length) return null;
  const preview = selected === undefined ? undefined : pictures[selected];
  return (
    <>
      <div className="tw-sent-images">
        {pictures.map((picture, i) => (
          <button key={i} title={tx("预览")} onClick={() => select(i)}>
            <img src={picture.image} alt={picture.title} />
          </button>
        ))}
      </div>
      {preview && (
        <Sheet wide title={preview.title} close={() => select(undefined)}>
          <img className="tw-picture-preview" src={preview.image} alt={preview.title} />
        </Sheet>
      )}
    </>
  );
}
const Exchange = memo(function Exchange({
  threadId,
  checkBlocked,
  index,
  turn,
  continued,
  latest,
  agent,
  store,
}: {
  threadId: string;
  checkBlocked: boolean;
  index: number;
  turn: Turn;
  continued: boolean;
  latest: boolean;
  agent: string;
  store: ThreadStore;
}) {
  const { copy } = useActions();
  const pictures = store.sentPictures(turn.id);
  const references = pictures
    ? turn.references.filter((name) => !pictures.some((image) => image.title === name))
    : turn.references;
  const running =
    turn.status === "waiting" || turn.status === "running" || turn.status === "stopping";
  const showingOperation =
    turn.status === "running" &&
    !turn.recovering &&
    !turn.prompts?.length &&
    (turn.reconnecting !== undefined ||
      turn.steps?.some((s) => s.state === "running" && s.kind !== "message"));
  const events = turn.events.filter(
    (e) => !["started", "session", "turn", "complete", "message", "thinking"].includes(e),
  );

  return (
    <section className="tw-turn" data-turn={turn.id}>
      <SentImages pictures={pictures} />
      {turn.continuation ? (
        <div className="tw-hint" title={turn.prompt}>
          <Icon name="shield" /> {tx("以完全访问继续当前任务")}
        </div>
      ) : (
        turn.prompt && (
          <div className="tw-prompt">
            <div>{turn.prompt}</div>
          </div>
        )
      )}
      {references.length > 0 && (
        <div className="tw-refs">
          <Icon name="link" />
          {references.join(" · ")}
        </div>
      )}
      {turn.additions?.map((text, i) => (
        <div className="tw-prompt tw-addition" key={i}>
          <div>
            <SentImages pictures={store.sentPictures(turn.id, i)} />
            <small>{tx("本轮追加")}</small>
            {text}
          </div>
        </div>
      ))}
      <div className="tw-byline">
        <Agent id={agent} />
        {turn.model && <small title={turn.model}>{turn.model}</small>}
        <Elapsed turn={turn} />
      </div>
      {turn.localContext && (
        <div className="tw-hint">{tx("本轮引用了本地近期对话，较长内容可能已截断。")}</div>
      )}
      {turn.historyClipped && <div className="tw-hint">{tx("较早的执行详情已清理。")}</div>}
      {turn.steps?.length ? (
        <TurnActivity
          steps={turn.steps}
          running={running}
          startedAt={turn.startedAt}
          reconnecting={turn.reconnecting}
          render={(value) => <Answer value={value} />}
        />
      ) : null}
      {!turn.steps?.length && events.length > 0 && (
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
      {running && !showingOperation && (
        <div className="tw-activity">
          <i className="tw-spin" />
          {turn.status === "waiting"
            ? tx("此目录有其他会话正在写入，已排队。")
            : turn.status === "stopping"
              ? tx("正在停止")
              : turn.writerWait
                ? tx("正在等待 Codex 释放会话，稍后自动重试连接")
                : turn.recovering
                  ? tx("正在重新连接并核对本轮结果")
                  : turn.prompts?.length
                    ? tx("等待你的回复")
                    : liveLabel(turn)}
        </div>
      )}
      {turn.error && (
        <p className="tw-error" role="alert">
          {turn.error}
        </p>
      )}
      {!turn.prompts?.some((p) => p.action === "review") &&
        turn.denials?.map((note, i) => (
          <details className="tw-denial" key={i}>
            <summary>
              <Icon name="next" size={13} />
              {tx("自动审核未通过")}
            </summary>
            <pre>{note}</pre>
          </details>
        ))}
      {turn.steerUnconfirmed && (
        <p className="tw-hint">{tx("发送结果待确认，请先核对执行记录。")}</p>
      )}
      {turn.status === "unconfirmed" && (
        <div className="tw-hint" role="status">
          {turn.checking ? tx("正在核对上次结果") : tx("结果待确认")}
          {!turn.checking && (
            <button
              disabled={checkBlocked}
              onClick={() => void store.checkResult(threadId, turn.id)}
            >
              <Icon name="refresh" size={13} />
              {tx("重新核对")}
            </button>
          )}
        </div>
      )}
      {turn.status === "stopped" && !continued && <p className="tw-hint">{tx("已停止本轮")}</p>}
      {turn.truncated && <p className="tw-hint">{tx("输出已截断")}</p>}
      {turn.files.length > 0 && <Changes files={turn.files} />}
      {turn.partial && <p className="tw-hint">{tx("部分改动无法预览，请在 Git 中查看。")}</p>}
      {!running && !continued && (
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
          ) : turn.prompt || pictures ? (
            <button onClick={() => store.restoreInput(turn)}>
              <Icon name="edit" size={14} />
              {tx("放回输入框")}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
});

export function ThreadTranscript({
  store,
  thread,
  find,
  closeFind,
  terminal,
  close,
}: {
  store: ThreadStore;
  thread: Thread;
  find?: boolean;
  closeFind?: () => void;
  terminal: boolean;
  close: () => void;
}) {
  const stream = useRef<HTMLDivElement>(null);
  const follow = useRef(!store.positions.has(thread.id));
  const [showJump, setShowJump] = useState(!follow.current);
  const [limit, setLimit] = useState(() => store.positions.get(thread.id)?.limit ?? 35);
  const latest = thread.turns.at(-1)!;
  const [logId, choose] = useState("");
  const output = thread.turns.find((m) => m.id === logId) ?? latest;
  const log = useRef<HTMLPreElement>(null);
  const [paused, pause] = useState(false);
  const content = useMemo(
    () => (terminal ? executionLog(output.steps, output.log, output.error) : ""),
    [terminal, output],
  );
  useLayoutEffect(() => {
    const saved = store.positions.get(thread.id);
    if (saved && stream.current && !latest.archived) stream.current.scrollTop = saved.top;
  }, [thread.id, store, latest.archived]);
  useLayoutEffect(() => {
    const el = stream.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = stream.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [latest, terminal, thread.queue.length]);
  useEffect(() => {
    pause(false);
  }, [output.id, terminal]);
  // Sheet opens its native dialog in an effect. A hidden log has no scroll height.
  // 弹窗在副作用中打开，隐藏状态下无法测量日志滚动高度。
  useEffect(() => {
    if (log.current && !paused) log.current.scrollTop = log.current.scrollHeight;
  }, [paused, content, terminal, output.id]);
  const checkBlocked = busy(thread) || thread.turns.some((m) => m.checking);
  const unloaded = thread.turns.reduce((last, m, i) => (m.archived ? i + 1 : last), 0);
  const first = Math.max(unloaded, thread.turns.length - limit);
  const [loading, setLoading] = useState(false);
  const [query, search] = useState("");
  const [index, move] = useState(0);
  const [archived, setArchived] = useState(() => new Set<string>());
  const needle = find ? query.trim().toLowerCase() : "";
  useEffect(() => {
    if (!needle) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void store
        .searchHistory(needle, thread.id, controller.signal)
        .then((ids) => {
          if (!controller.signal.aborted) setArchived(new Set(ids));
        })
        .catch((err) => {
          if (!controller.signal.aborted) store.error(err);
        });
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [store, needle, thread.id, unloaded]);
  const hits = useMemo(
    () =>
      needle
        ? thread.turns
            .filter((m) =>
              m.archived
                ? archived.has(m.id)
                : [m.prompt, m.answer, ...(m.additions ?? [])].some((text) =>
                    text.toLowerCase().includes(needle),
                  ),
            )
            .reverse()
        : [],
    [thread.turns, archived, needle],
  );
  const hit = hits[index % hits.length]?.id;
  const row = hit ? thread.turns.findIndex((m) => m.id === hit) : -1;
  const offset = row >= 0 && row < first ? Math.floor(row / pageSize) * pageSize : -1;
  const [page, setPage] = useState<{ start: number; bodies: Map<string, Turn> }>();
  // Search uses a temporary page so jumping far back does not expand the scroll history.
  // 搜索使用临时分页，跳到很早的消息时不展开中间的滚动历史。
  useEffect(() => {
    setPage(undefined);
    if (offset < 0) return;
    let cancelled = false;
    void store
      .searchPage(thread.id, offset)
      .then((bodies) => {
        if (!cancelled && bodies) setPage({ start: offset, bodies });
      })
      .catch((err) => {
        if (!cancelled) store.error(err);
      });
    return () => {
      cancelled = true;
    };
  }, [store, thread.id, offset, unloaded]);
  const preview = page?.start === offset;
  const start = preview ? offset : first;
  const showing = preview
    ? thread.turns.slice(start, start + pageSize).map((m) => page.bodies.get(m.id) ?? m)
    : thread.turns.slice(first);
  const wasPreview = useRef(false);
  useLayoutEffect(() => {
    if (wasPreview.current && !preview && stream.current) {
      const saved = store.positions.get(thread.id);
      follow.current = !saved;
      setShowJump(!!saved);
      stream.current.scrollTop = saved?.top ?? stream.current.scrollHeight;
    }
    wasPreview.current = preview;
  }, [preview, store, thread.id]);
  useLayoutEffect(() => {
    if (!hit || (offset >= 0 && !preview)) return;
    const el = stream.current?.querySelector<HTMLElement>(`[data-turn="${hit}"]`);
    if (!el) return;
    follow.current = false;
    el.dataset.match = "true";
    el.scrollIntoView({ block: "center" });
    return () => {
      delete el.dataset.match;
    };
  }, [hit, offset, preview]);
  function next(delta: number) {
    if (hits.length) move((i) => (i + delta + hits.length) % hits.length);
  }
  return (
    <>
      {find && (
        <div className="tw-find" role="search">
          <Icon name="search" size={14} />
          <input
            autoFocus
            placeholder={tx("在聊天中查找")}
            aria-label={tx("在聊天中查找")}
            value={query}
            onChange={(e) => {
              search(e.target.value);
              move(0);
              setArchived(new Set());
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") next(e.shiftKey ? 1 : -1);
              else if (e.key === "Escape") closeFind?.();
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
          <small aria-live="polite">
            {hits.length ? (index % hits.length) + 1 : 0}/{hits.length}
          </small>
          <button title={tx("上一个匹配")} disabled={!hits.length} onClick={() => next(1)}>
            <Icon name="up" />
          </button>
          <button title={tx("下一个匹配")} disabled={!hits.length} onClick={() => next(-1)}>
            <Icon name="down" />
          </button>
          <button title={tx("关闭")} onClick={closeFind}>
            <Icon name="close" />
          </button>
        </div>
      )}
      <div className="tw-scroller">
        <div
          className="tw-stream"
          ref={stream}
          onScroll={(e) => {
            if (preview) return;
            const el = e.currentTarget;
            const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            if (follow.current !== atEnd) setShowJump(!atEnd);
            follow.current = atEnd;
            if (follow.current) store.positions.delete(thread.id);
            else store.positions.set(thread.id, { top: el.scrollTop, limit });
          }}
        >
          <article className="tw-wrap">
            {first > 0 && !preview && (
              <button
                className="tw-older"
                disabled={loading}
                onClick={async () => {
                  const el = stream.current;
                  if (!el) return;
                  const height = el.scrollHeight;
                  if (unloaded === first) {
                    setLoading(true);
                    const ok = await store.hydrate(thread.id, true);
                    setLoading(false);
                    if (!ok) return;
                  }
                  setLimit((v) => v + 35);
                  requestAnimationFrame(() => (el.scrollTop += el.scrollHeight - height));
                }}
              >
                {tx("查看更早的消息")}
              </button>
            )}
            {showing.map((turn, j) => (
              <Exchange
                key={turn.id}
                threadId={thread.id}
                checkBlocked={checkBlocked}
                index={j + start}
                turn={turn}
                continued={!!thread.turns[j + start + 1]?.continuation}
                latest={turn === latest}
                store={store}
                agent={turn.author ?? thread.agent}
              />
            ))}
          </article>
        </div>
        {(preview || showJump) && (
          <button
            className="tw-jump"
            title={tx("回到最新消息")}
            aria-label={tx("回到最新消息")}
            onClick={() => {
              const el = stream.current;
              if (!el) return;
              if (find) closeFind?.();
              follow.current = true;
              store.positions.delete(thread.id);
              setShowJump(false);
              el.scrollTop = el.scrollHeight;
            }}
          >
            <Icon name="latest" size={17} />
          </button>
        )}
      </div>
      {terminal && (
        <Sheet wide title={tx("执行日志")} subtitle={thread.directory} close={close}>
          <div className="tw-output">
            <div>
              <Icon name="logs" />
              <select
                aria-label={tx("选择消息")}
                value={logId}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">{tx("最近一轮")}</option>
                {thread.turns.slice(unloaded, -1).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.prompt.slice(0, 40)}
                  </option>
                ))}
              </select>
              {paused && <button onClick={() => pause(false)}>{tx("回到底部")}</button>}
            </div>
            <pre
              ref={log}
              tabIndex={0}
              onScroll={(e) => {
                const el = e.currentTarget;
                pause(el.scrollHeight - el.clientHeight - el.scrollTop > 32);
              }}
            >
              {content ||
                (busy(thread) && output === latest ? tx("等待响应") : tx("本轮没有命令记录"))}
            </pre>
          </div>
        </Sheet>
      )}
    </>
  );
}
