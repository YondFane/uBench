import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { tx } from "../../lib/i18n";
import { chatPrompt, conversation, type Exchange } from "../../lib/workbench/chat";
import { renderMarkdownPreview } from "../../lib/markdown-preview";
import type { Attachment } from "../../lib/workbench/types";
import { useDesk, useLive, useResource } from "./Bridge";
import { Agent, AgentPicker, Btn, Empty, Sheet, time, useActions } from "./Common";
import { Icon, pageName } from "./Icons";
import "./chat.css";

function Answer({ value }: { value: string }) {
  const markup = useMemo(
    () => renderMarkdownPreview(value, { links: false, highlightFences: true }).markup,
    [value],
  );
  return <div className="wb-chat-answer" dangerouslySetInnerHTML={markup} />;
}
export default function AgentChat({ close }: { close: () => void }) {
  const { store, agent } = useDesk();
  return <Thread key={JSON.stringify([store.directory, agent])} close={close} />;
}
function Thread({ close }: { close: () => void }) {
  const { host, agent, chooseAgent, store, go, read, assign, remember } = useDesk();
  const chat = conversation(store, agent);
  const state = useSyncExternalStore(chat.subscribe, chat.get);
  const { draft, turns, attachment, current, error, history } = state;
  const { copy } = useActions();
  const [panel, setPanel] = useState<"clear" | "context" | "preview" | null>(null);
  const [selected, select] = useState<Attachment>();
  const [caption, explain] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const live = useLive().find((job) => job.id === current?.id);
  const progress = live?.frames
    .filter((frame) => frame.stream === "stdout")
    .map((frame) => frame.text)
    .join("")
    .slice(-2500);
  const last = turns.at(-1);
  const { prompt, count, question } = useMemo(() => chatPrompt(state), [state]);
  const enabled = !!agent && !!question && !current;
  const source = (turn: Exchange): Attachment => ({
    page: "sessions",
    title: turn.question.split("\n")[0].slice(0, 120),
    text: turn.answer,
  });
  useResource("conversation", true, {
    attachment: () =>
      draft.trim()
        ? { page: "sessions", title: tx("Agent 对话"), text: draft.trim() }
        : last
          ? source(last)
          : null,
  });
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, current, error]);
  const send = () => {
    if (!enabled) return;
    setPanel(null);
    void chat.send();
  };
  const dismiss = () => {
    setPanel(null);
    input.current?.focus({ preventScroll: true });
  };
  const add = () => {
    explain("");
    select(attachment);
    setPanel("context");
  };
  return (
    <section
      className="wb-chat wb-panel"
      aria-label={tx("Agent 对话")}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !panel &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <header className="wb-row">
        <AgentPicker value={agent} onChange={chooseAgent} />
        <small className="wb-truncate">
          {host.project}
          {host.branch && " · " + host.branch}
        </small>
        <span className="wb-fill" />
        <Btn
          className="wb-chat-interactive"
          icon="terminal"
          title={tx("新建交互会话")}
          aria-label={tx("新建交互会话")}
          disabled={!agent}
          onClick={() => host.selectAgent(agent)}
        >
          <span>{tx("新建交互会话")}</span>
        </Btn>
        <Btn
          icon="plus"
          tone="bare"
          title={tx("新建对话")}
          aria-label={tx("新建对话")}
          disabled={!!current}
          onClick={() => {
            if (draft || turns.length || attachment) setPanel("clear");
            else input.current?.focus();
          }}
        />
        <Btn icon="close" tone="bare" title={tx("关闭")} aria-label={tx("关闭")} onClick={close} />
      </header>
      <div ref={list} className="wb-chat-log" role="log" aria-label={tx("对话记录")}>
        {!last && !current && !error && (
          <Empty icon="sessions" title={tx("从项目中的一个问题开始")}>
            <p>{tx("附加文件选区、终端输出或其他上下文，向选中的 Agent 提问。")}</p>
            <small>{tx("在临时目录调用本机 CLI。最近 30 轮问答仅在本次应用运行期间保留。")}</small>
          </Empty>
        )}
        {turns.map((turn) => (
          <article key={turn.at}>
            <div className="wb-chat-question">
              {turn.question}
              {turn.attachment && (
                <small>
                  {turn.file ? (
                    <Btn
                      tone="bare"
                      icon="file"
                      onClick={() => host.openFile(turn.file!.path, turn.file!.line)}
                    >
                      {turn.attachment}
                    </Btn>
                  ) : (
                    <>
                      <Icon name="link" size={13} /> {turn.attachment}
                    </>
                  )}
                </small>
              )}
            </div>
            <div className="wb-row">
              <Agent id={agent} />
              <small>{time(turn.at)}</small>
              <span className="wb-fill" />
              <Btn
                icon="copy"
                tone="bare"
                title={tx("复制")}
                aria-label={tx("复制")}
                onClick={() => void copy(turn.answer)}
              />
            </div>
            <Answer value={turn.answer} />
            {turn.trimmed && <small>{tx("回复过长，仅保留前 32000 个字符。")}</small>}
            <div className="wb-row wb-wrap wb-chat-actions">
              <Btn tone="soft" icon="sparkle" onClick={() => assign(source(turn), turn.question)}>
                {tx("派任务")}
              </Btn>
              <Btn icon="parallel" onClick={() => go("parallel")}>
                {tx("并行开发")}
              </Btn>
              <Btn icon="memory" onClick={() => remember(source(turn))}>
                {tx("添加到项目记忆")}
              </Btn>
            </div>
          </article>
        ))}
        {current && (
          <article>
            <div className="wb-chat-question">{current.question}</div>
            <div className="wb-row">
              <Agent id={agent} />
              <span role="status">{tx("分析中…")}</span>
            </div>
            {progress && <pre className="wb-chat-progress">{progress}</pre>}
          </article>
        )}
        {error && <pre role="alert">{error}</pre>}
      </div>
      <div className="wb-chat-bottom">
        <div className="wb-chat-compose">
          <textarea
            ref={input}
            aria-label={tx("输入问题")}
            placeholder={tx("输入问题，Shift+Enter 换行…")}
            maxLength={8000}
            value={draft}
            readOnly={!!current}
            onChange={(e) => chat.edit({ draft: e.target.value })}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.altKey &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                send();
              }
            }}
          />
          <div className="wb-row wb-wrap">
            <Btn
              icon="link"
              tone="bare"
              disabled={!!current}
              onClick={add}
              title={attachment?.title}
            >
              <span className="wb-truncate">{attachment?.title || tx("添加上下文")}</span>
            </Btn>
            {attachment && (
              <Btn
                icon="close"
                tone="bare"
                disabled={!!current}
                aria-label={tx("移除附件")}
                title={tx("移除附件")}
                onClick={() => chat.edit({ attachment: undefined })}
              />
            )}
            <span className="wb-fill" />
            {last && (
              <label className="wb-check">
                <input
                  type="checkbox"
                  checked={history}
                  disabled={!!current}
                  onChange={(e) => chat.edit({ history: e.target.checked })}
                />
                {tx("携带 {n} 轮问答", { n: count })}
              </label>
            )}
            <Btn disabled={!enabled} onClick={() => setPanel("preview")}>
              {tx("预览")}
            </Btn>
            {current ? (
              <Btn
                icon="stop"
                disabled={live?.stopping}
                onClick={() => void store.cancel(current.id)}
              >
                {tx("停止")}
              </Btn>
            ) : (
              <Btn tone="primary" icon="up" disabled={!enabled} onClick={send}>
                {tx("发送")}
              </Btn>
            )}
          </div>
        </div>
        <small>{tx("Enter 发送给当前 Agent。附件只随本次提问发送。")}</small>
      </div>
      {panel === "clear" && (
        <Sheet
          title={tx("新建对话")}
          close={dismiss}
          footer={
            <>
              <Btn onClick={dismiss}>{tx("取消")}</Btn>
              <Btn
                tone="primary"
                onClick={() => {
                  chat.clear();
                  dismiss();
                }}
              >
                {tx("清空并新建")}
              </Btn>
            </>
          }
        >
          <p>{tx("将清空当前项目中这个 Agent 的对话和输入草稿。已保存的任务和记忆会保留。")}</p>
        </Sheet>
      )}
      {panel === "preview" && (
        <Sheet
          title={tx("预览发送内容")}
          close={dismiss}
          subtitle={agent}
          wide
          footer={
            <>
              <Btn onClick={dismiss}>{tx("取消")}</Btn>
              <Btn tone="primary" icon="up" disabled={!enabled} onClick={send}>
                {tx("发送")}
              </Btn>
            </>
          }
        >
          <p>{tx("请检查以下内容，尤其是日志、路径和凭据。发送后由本机 CLI 按其配置处理。")}</p>
          <pre className="wb-output">{prompt}</pre>
        </Sheet>
      )}
      {panel === "context" && (
        <Sheet
          title={tx("添加上下文")}
          close={dismiss}
          wide
          footer={
            <>
              <Btn onClick={dismiss}>{tx("取消")}</Btn>
              <Btn
                tone="primary"
                icon="link"
                disabled={!selected?.text.trim()}
                onClick={() => {
                  chat.edit({ attachment: selected });
                  dismiss();
                }}
              >
                {tx("附加")}
              </Btn>
            </>
          }
        >
          <div className="wb-row wb-wrap">
            {(["files", "terminal", "git", "logs", "api"] as const).map((page) => (
              <Btn
                key={page}
                icon={page}
                onClick={() => {
                  const item = page === "git" ? (read("comparison") ?? read(page)) : read(page);
                  if (item?.text.trim()) {
                    select(item);
                    explain("");
                  } else explain(tx("没有可用内容，请先打开对应工具或粘贴文本。"));
                }}
              >
                {pageName(page)}
              </Btn>
            ))}
          </div>
          {caption && <p role="status">{caption}</p>}
          <p>{selected?.title || tx("选择来源或粘贴文本")}</p>
          <textarea
            rows={10}
            maxLength={16000}
            className="wb-mono"
            aria-label={tx("本次附件")}
            value={selected?.text ?? ""}
            onChange={(e) =>
              select({
                ...selected,
                title: selected?.title || tx("参考上下文"),
                page: selected?.page ?? "sessions",
                text: e.target.value,
              })
            }
          />
        </Sheet>
      )}
    </section>
  );
}
