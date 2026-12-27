import { useState, useRef, useLayoutEffect, useEffect, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx, localizeMessage } from "../../lib/i18n";
import type { FileData } from "../../lib/file-document";
import { isPicture, pastedPictures } from "../../lib/workbench/thread-images";
import { sensitivePath } from "../../lib/workbench/context";
import type { Catalog, CodexSettings } from "../../lib/workbench/types";
import {
  busy,
  draftReady,
  steerBlocked,
  contextUsage,
  type Access,
  readAgents,
  type Thread,
  type ThreadStore,
  type Location,
} from "../../lib/workbench/threads";
import type { ResourceKey } from "./Bridge";
import { useDesk } from "./Bridge";
import { Agent, Btn, Sheet } from "./Common";
import { Icon } from "./Icons";
import { ThreadPrompt } from "./ThreadPrompt";
import { ThreadModels, effortLabel } from "./ThreadModels";

function AccessName({ mode }: { mode: Access }) {
  return mode === "ask" ? tx("请我批准") : mode === "auto" ? tx("替我批准") : tx("完全访问");
}

function ContextRing({ thread }: { thread: Thread }) {
  const usage = contextUsage(thread);
  const [pinned, pin] = useState(false);
  if (!usage) return null;
  const { used, window: limit, percent } = usage;
  const label = tx("上下文已用 {n}%", { n: percent });
  const counts = tx("已用 {used} / {total} 个 Token", {
    used: used.toLocaleString(),
    total: limit.toLocaleString(),
  });
  return (
    <button
      className="tw-usage"
      data-critical={percent >= 90 || undefined}
      aria-label={label + " · " + counts}
      aria-expanded={pinned}
      onClick={() => pin(!pinned)}
      onKeyDown={(e) => {
        if (e.key === "Escape") pin(false);
      }}
      onBlur={() => pin(false)}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="8" opacity=".22" />
        <circle
          cx="10"
          cy="10"
          r="8"
          pathLength="100"
          strokeDasharray={percent + " 100"}
          transform="rotate(-90 10 10)"
        />
      </svg>
      <span role="tooltip">
        <strong>{label}</strong>
        <progress value={percent} max={100} />
        {counts}
      </span>
    </button>
  );
}
type Popup = "model" | "access" | "where" | "attach";
function fitDraft(field: HTMLTextAreaElement) {
  field.style.height = "1px";
  field.style.height = Math.min(165, field.scrollHeight) + "px";
}

function Files({
  thread,
  store,
  close,
  fromAt,
}: {
  thread: Thread;
  store: ThreadStore;
  close: () => void;
  fromAt: boolean;
}) {
  const { host, read } = useDesk();
  const [query, setQuery] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [pending, wait] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    const value = query.trim();
    setPaths([]);
    setError("");
    if (!value) return;
    const timeout = setTimeout(() => {
      invoke<{ matches: { path: string }[] }>("files_search", {
        directory: thread.directory,
        query: value,
        hidden: false,
        content: false,
        sensitive: false,
      })
        .then((r) => {
          if (!cancelled)
            setPaths(
              r.matches
                .map((f) => f.path)
                .filter((p) => !sensitivePath(p))
                .slice(0, 16),
            );
        })
        .catch((err) => {
          if (!cancelled) setError(localizeMessage(err));
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [thread.directory, query]);
  function finish() {
    if (fromAt && store.active?.draft.endsWith("@"))
      store.edit({ draft: store.active.draft.slice(0, -1) });
    close();
  }
  async function add(path: string) {
    if (pending || !path) return;
    setError("");
    wait(true);
    try {
      if (sensitivePath(path)) throw Error(tx("敏感文件内容已排除。"));
      const file = await invoke<FileData>("file_read", { directory: thread.directory, path });
      if (!mounted.current || thread.id !== store.active?.id) return;
      if (file.kind !== "text") throw Error(tx("请选择文本文件。"));
      store.attach({ page: "files", title: path, path, text: file.text });
      finish();
    } catch (e) {
      if (mounted.current) setError(localizeMessage(e));
    } finally {
      if (mounted.current) wait(false);
    }
  }
  function from(source?: ResourceKey) {
    try {
      const input = read(source);
      if (!input) throw Error(tx("没有可用的上下文。"));
      store.attach(input);
      finish();
    } catch (err) {
      setError(localizeMessage(err));
    }
  }
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add(paths.includes(query) ? query : paths[0] || query.trim());
        }}
      >
        <input
          autoFocus
          placeholder={tx("搜索文件或输入相对路径")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </form>
      {error && <p role="alert">{error}</p>}
      {paths.map((path) => (
        <button key={path} disabled={pending} onClick={() => void add(path)}>
          <Icon name="file" />
          <span>{path}</span>
        </button>
      ))}
      {query.trim() && !paths.length && (
        <button disabled={pending} onClick={() => void add(query.trim())}>
          {tx("添加文件")}
        </button>
      )}
      {!query && host.directory === thread.directory && (
        <>
          <button onClick={() => from()}>
            <Icon name="link" />
            {tx("当前选区或页面")}
          </button>
          <button onClick={() => from("terminal")}>
            <Icon name="terminal" />
            {tx("终端输出")}
          </button>
        </>
      )}
    </>
  );
}

function FollowupQueue({
  thread: t,
  store,
  blocked,
  focus,
}: {
  thread: Thread;
  store: ThreadStore;
  blocked: boolean;
  focus: () => void;
}) {
  const [target, setTarget] = useState<number>();
  const queue = useRef<HTMLDivElement>(null);
  const multiple = t.queue.length > 1;
  return (
    <div className="tw-queue" ref={queue}>
      {t.queue.map((item, i) => {
        const reason = steerBlocked(t, item);
        const label = [item.text, ...item.attachments.map((a) => a.title)]
          .filter(Boolean)
          .join(" · ");
        return (
          <div key={item.id} data-target={target === i || undefined}>
            {multiple ? (
              <span
                className="tw-queue-handle"
                title={tx("拖动排序")}
                onPointerDown={(e) => {
                  if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const grip = e.currentTarget;
                  const list = queue.current;
                  if (!list || !grip.hasPointerCapture(e.pointerId)) return;
                  const bounds = list.getBoundingClientRect();
                  if (e.clientY < bounds.top + 10) list.scrollTop -= 10;
                  if (e.clientY > bounds.bottom - 10) list.scrollTop += 10;
                  const row = Array.from(list.children).findIndex(
                    (el) => e.clientY < el.getBoundingClientRect().bottom,
                  );
                  setTarget(row < 0 ? t.queue.length - 1 : row);
                }}
                onPointerUp={() => {
                  if (target !== undefined) store.moveQueued(item, target);
                  setTarget(undefined);
                }}
                onLostPointerCapture={() => setTarget(undefined)}
              >
                <Icon name="sort" />
              </span>
            ) : (
              <Icon name="sort" />
            )}
            <span title={label}>
              {tx("排队中")} · {label}
            </span>
            {multiple && (
              <>
                <button
                  className="tw-move-up"
                  title={tx("上移")}
                  disabled={!i}
                  onClick={() => store.moveQueued(item, i - 1)}
                >
                  <Icon name="down" size={15} />
                </button>
                <button
                  className="tw-move-down"
                  title={tx("下移")}
                  disabled={i === t.queue.length - 1}
                  onClick={() => store.moveQueued(item, i + 1)}
                >
                  <Icon name="down" size={15} />
                </button>
              </>
            )}
            {t.agent === "codex" && (
              <button
                className="tw-guide"
                title={reason || tx("追加到本轮")}
                disabled={blocked || !!reason}
                onClick={() => void store.steer(item)}
              >
                {tx("引导")}
              </button>
            )}
            <button
              title={tx("撤回编辑")}
              onClick={() => {
                store.dequeue(i, true);
                focus();
              }}
            >
              <Icon name="edit" size={14} />
            </button>
            <button title={tx("移除")} onClick={() => store.dequeue(i, false)}>
              <Icon name="close" size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ThreadComposer({
  store,
  thread: t,
  input,
  locations,
  loc,
  blocked,
}: {
  store: ThreadStore;
  thread: Thread;
  input: RefObject<HTMLTextAreaElement | null>;
  locations: Location[];
  loc: Location;
  blocked: boolean;
}) {
  const { host, go } = useDesk();
  const [open, set] = useState<Popup>();
  const [catalog, setCatalog] = useState<Catalog>();

  const [confirmFull, setFull] = useState<string>();
  const [preview, show] = useState<number>();
  const ready = draftReady(t);
  const attachment = preview === undefined ? undefined : t.attachments[preview];
  const [nextAgent, confirmAgent] = useState<{ agent: string; settings: CodexSettings }>();
  const [fromAt, mention] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const fresh = t.turns.length === 0;
  const enabled = host.agents.some((a) => a.id === t.agent);
  const running = busy(t);
  const latest = t.turns.at(-1);
  const prompt = latest?.prompts?.[0];
  const reason = steerBlocked(t);
  const [steering, setSteering] = useState(false);
  const stopped = t.turns.at(-1)?.status === "stopping";
  const write = readAgents.has(t.agent);
  const toggle = (name: Popup) => set(open === name ? undefined : name);
  const close = () => {
    set(undefined);
    requestAnimationFrame(() => input.current?.focus());
  };
  useEffect(() => {
    if (!open) return;
    function click(e: PointerEvent) {
      if (
        !popup.current?.contains(e.target as Node) &&
        !(e.target as HTMLElement).closest(".tw-bar")
      )
        set(undefined);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    }
    document.addEventListener("pointerdown", click, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", click, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (input.current) fitDraft(input.current);
  }, [t.draft, input]);
  useLayoutEffect(() => {
    const field = input.current;
    const box = field?.parentElement;
    if (!field || !box) return;
    let width = field.clientWidth;
    const layout = () => {
      if (field.clientWidth !== width) {
        width = field.clientWidth;
        fitDraft(field);
      }
      const menu = popup.current;
      if (!menu) return;
      const bottom = box.getBoundingClientRect().bottom;
      const space = Math.floor(window.innerHeight - bottom - 20);
      const below = fresh && space >= 186;
      menu.toggleAttribute("data-below", below);
      menu.style.maxHeight = Math.min(372, below ? space : bottom - 60) + "px";
    };
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(box);
    window.addEventListener("resize", layout);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", layout);
    };
  }, [input, fresh, open]);
  useEffect(() => {
    if (fresh) input.current?.focus({ preventScroll: true });
  }, [fresh, input]);
  const path = t.directory;
  const location = locations.find((l) => l.directory === path);
  const branch = location?.branch || t.branch;
  const changed = !running && !!t.branch && !!branch && t.branch !== branch;
  function send() {
    if (ready && !blocked && !changed && enabled && !stopped && !latest?.checking) {
      set(undefined);
      void store.send();
      input.current?.focus();
    }
  }
  return (
    <div className="tw-wrap tw-compose" data-new={fresh || undefined}>
      {fresh && <h1 className="tw-welcome">{tx("我们要构建什么？")}</h1>}
      {changed && (
        <div className="tw-hint tw-branch-change" role="status">
          <span>{tx("分支已切换：{from} → {to}", { from: t.branch, to: branch })}</span>
          <button
            disabled={blocked || latest?.checking}
            onClick={() => {
              store.continueOnBranch(t.id, branch);
              input.current?.focus();
            }}
          >
            {tx("在当前分支继续会话")}
          </button>
        </div>
      )}
      {!enabled && (
        <button className="tw-hint" onClick={() => go("agents")}>
          {tx("启用 Agent")} <Icon name="next" />
        </button>
      )}
      {latest?.switchingAccess ? (
        <div className="tw-hint" role="status">
          {tx("正在切换为完全访问…")}
        </div>
      ) : (
        running &&
        t.access &&
        latest?.runningAccess !== t.access && (
          <div className="tw-hint" role="status">
            {tx("新权限从下一轮生效，本轮及追加指令仍使用原权限。")}
          </div>
        )
      )}
      {prompt && latest?.status === "running" && !latest.switchingAccess && (
        <ThreadPrompt
          key={latest.id + "/" + prompt.token}
          run={latest.id}
          store={store}
          request={prompt}
        />
      )}
      {t.queue.length > 0 && (
        <FollowupQueue
          thread={t}
          store={store}
          blocked={blocked || !enabled}
          focus={() => input.current?.focus()}
        />
      )}
      <div className="tw-box">
        {t.attachments.length > 0 && (
          <div className="tw-attachments">
            {t.attachments.map((a, i) => (
              <span key={i}>
                <button
                  title={tx("预览")}
                  disabled={isPicture(a) && !a.image}
                  onClick={() => show(i)}
                >
                  {isPicture(a) ? (
                    a.image ? (
                      <img className="tw-thumb" src={a.image} alt="" />
                    ) : (
                      <i className="tw-spin" />
                    )
                  ) : (
                    <Icon name="file" />
                  )}
                  {a.title}
                </button>
                <button
                  title={tx("移除")}
                  onClick={() =>
                    store.edit({ attachments: t.attachments.filter((_, j) => j !== i) })
                  }
                >
                  <Icon name="close" size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={input}
          rows={1}
          aria-label={tx("消息")}
          placeholder={
            running
              ? tx("输入补充要求，按 Enter 排入下一轮")
              : t.agent === "codex"
                ? tx("输入消息、粘贴图片或输入 @ 引用文件")
                : fresh
                  ? tx("描述任务或提问，输入 @ 引用文件")
                  : tx("继续对话，输入 @ 引用文件")
          }
          value={t.draft}
          onPaste={(event) => {
            const files = pastedPictures(event.clipboardData);
            if (!files.length) return;
            event.preventDefault();
            set(undefined);
            void store.pasteImages(files);
          }}
          onChange={(e) => {
            const draft = e.target.value;
            store.edit({ draft });
            if (
              /(^|[^a-zA-Z0-9._+-])@$/.test(draft) &&
              !(e.nativeEvent as InputEvent).isComposing
            ) {
              mention(true);
              set("attach");
            }
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault();
              send();
            }
          }}
        />
        {running && !stopped && ready && (
          <div className="tw-followup">
            {reason && <span>{reason}</span>}
            <button
              className="tw-enqueue"
              disabled={blocked || !enabled || t.queue.length >= 8}
              onClick={send}
            >
              {tx("排入下一轮")} <kbd>↵</kbd>
            </button>
            {t.agent === "codex" && (
              <button
                className="tw-steer"
                title={tx("追加到本轮")}
                disabled={blocked || !enabled || steering || !!reason}
                onClick={() => {
                  setSteering(true);
                  void store.steer().finally(() => {
                    setSteering(false);
                    input.current?.focus();
                  });
                }}
              >
                <Icon name="up" size={15} />
                <span>{tx("追加到本轮")}</span>
              </button>
            )}
          </div>
        )}
        <div className="tw-bar">
          <button
            title={tx("添加上下文")}
            aria-expanded={open === "attach"}
            onClick={() => {
              mention(false);
              toggle("attach");
            }}
          >
            <Icon name="plus" size={20} />
          </button>
          <button
            className="tw-access"
            data-full={t.access === "full" || undefined}
            disabled={
              !write || stopped || latest?.switchingAccess || (running && t.agent !== "codex")
            }
            aria-expanded={open === "access"}
            title={tx("访问权限")}
            onClick={() => toggle("access")}
          >
            <Icon name="shield" />
            <span>
              {t.access ? (
                <AccessName mode={t.access} />
              ) : write ? (
                t.readOnly ? (
                  tx("只读")
                ) : (
                  tx("目录写入")
                )
              ) : (
                tx("CLI 权限")
              )}
            </span>
            <Icon name="down" size={13} />
          </button>
          <button
            className="tw-model"
            data-chosen={!!t.settings.model}
            disabled={running}
            aria-expanded={open === "model"}
            title={tx("选择模型")}
            onClick={() => toggle("model")}
          >
            <Agent id={t.agent} />
            {t.settings.model && (
              <span>
                {(t.agent === "codex" &&
                  catalog?.models.find((m) => m.slug === t.settings.model)?.name) ||
                  t.settings.model}
              </span>
            )}
            {t.settings.effort && <small>{effortLabel(t.settings.effort)}</small>}
            {t.settings.fast && <Icon name="bolt" size={14} />}
            <Icon name="down" size={13} />
          </button>
          <ContextRing thread={t} />
          {running ? (
            <button
              className="tw-send tw-stop"
              title={tx("停止本轮")}
              onClick={() => void store.stop(t.id)}
            >
              <Icon name="stop" size={15} />
            </button>
          ) : (
            <button
              className="tw-send"
              title={tx("发送")}
              disabled={!enabled || !ready || blocked || changed || latest?.checking}
              onClick={send}
            >
              <Icon name="up" size={20} />
            </button>
          )}
        </div>
      </div>
      <button
        className="tw-where"
        title={path}
        aria-expanded={open === "where"}
        onClick={() => toggle("where")}
      >
        <Icon name="terminal" size={13} />
        {tx("本机")}
        <Icon name="files" size={13} />
        <span>{path.split(/[\\/]/).filter(Boolean).at(-1) || host.project}</span>
        {branch && (
          <>
            <Icon name="branches" size={13} />
            <span title={branch}>{branch}</span>
          </>
        )}
        <Icon name="down" size={12} />
      </button>
      {open && (
        <div className="tw-pop tw-compose-pop" data-menu={open} ref={popup}>
          {open === "attach" &&
            (location ? (
              <Files thread={t} store={store} close={close} fromAt={fromAt} />
            ) : (
              <small>{tx("工作目录已失效，请选择其他目录新建会话。")}</small>
            ))}
          {open === "model" && (
            <ThreadModels
              catalog={catalog}
              setCatalog={setCatalog}
              thread={t}
              threads={store.get().threads}
              change={(settings) => store.edit({ settings })}
              manage={() => {
                set(undefined);
                go("agents");
              }}
              pick={(agent, settings) => {
                if (agent !== t.agent && (!fresh || (t.readOnly && !readAgents.has(agent)))) {
                  set(undefined);
                  confirmAgent({ agent, settings });
                  return;
                }
                if (agent !== t.agent)
                  store.choose(agent, { directory: path, branch: branch || "" });
                store.edit({ settings });
                close();
              }}
            />
          )}
          {open === "access" && (
            <>
              {t.agent === "codex" && (
                <>
                  {(["ask", "auto", "full"] as const).map((mode) => (
                    <button
                      key={mode}
                      data-full={mode === "full" || undefined}
                      onClick={() => {
                        close();
                        if (mode === "full" && t.access !== "full") setFull(latest?.id ?? "");
                        else store.setAccess(mode);
                      }}
                    >
                      <Icon name="shield" />
                      <span>
                        <AccessName mode={mode} />
                        <small>
                          {mode === "ask"
                            ? tx("修改前请求你的批准")
                            : mode === "auto"
                              ? tx("工作区可写，额外权限由 Codex 审核")
                              : tx("关闭 Codex 沙箱与审批提示")}
                        </small>
                      </span>
                      {t.access === mode && <Icon name="check" />}
                    </button>
                  ))}
                  {running && (
                    <small>
                      {tx("完全访问确认后立即切换。其他模式从下一轮生效，排队消息将放回草稿。")}
                    </small>
                  )}
                </>
              )}
              {write &&
                (!t.access || t.agent !== "codex") &&
                [true, false].map((readOnly) => (
                  <button
                    key={String(readOnly)}
                    disabled={running}
                    onClick={() => {
                      store.edit({ readOnly });
                      close();
                    }}
                  >
                    {readOnly ? tx("只读") : tx("目录写入")}
                    {readOnly === t.readOnly && <Icon name="check" />}
                  </button>
                ))}
              <small>{tx("仅使用可信的 CLI。实际权限取决于本机的 Agent 配置。")}</small>
            </>
          )}
          {open === "where" && (
            <>
              <small>{fresh ? tx("选择工作目录") : tx("当前工作目录")}</small>
              {(fresh ? locations : [{ directory: path, branch }]).map((l) => (
                <button
                  key={l.directory}
                  onClick={() => {
                    if (fresh && path !== l.directory)
                      store.choose(t.agent, { directory: l.directory, branch: l.branch ?? "" });
                    close();
                  }}
                >
                  <Icon name="branches" />
                  <span>
                    {l.branch || host.project}
                    <small>{l.directory}</small>
                  </span>
                  {l.directory === path && <Icon name="check" />}
                </button>
              ))}
              {!fresh && (
                <button
                  onClick={() => {
                    store.create(loc, t.agent);
                    close();
                  }}
                >
                  <Icon name="plus" />
                  {tx("新建会话")}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {confirmFull === (latest?.id ?? "") && (
        <Sheet
          title={tx("启用完全访问？")}
          close={() => setFull(undefined)}
          footer={
            <>
              <Btn onClick={() => setFull(undefined)}>{tx("取消")}</Btn>
              <Btn
                tone="primary"
                onClick={() => {
                  store.setAccess("full");
                  setFull(undefined);
                }}
              >
                {tx("启用完全访问")}
              </Btn>
            </>
          }
        >
          <p>
            {tx(
              "Codex 可在系统权限范围内读写工作区外的文件、访问网络和执行命令，无需逐项批准。仅对当前会话生效。",
            )}
          </p>
          {running && (
            <p>
              {tx(
                "将立即切换权限。正在执行的命令可能中断，Codex 会在原会话中续做，排队消息也将使用完全访问。",
              )}
            </p>
          )}
          <code>{path}</code>
        </Sheet>
      )}
      {nextAgent && (
        <Sheet
          title={fresh ? tx("确认切换智能体？") : tx("用所选 Agent 新建会话？")}
          close={() => confirmAgent(undefined)}
          footer={
            <>
              <Btn onClick={() => confirmAgent(undefined)}>{tx("取消")}</Btn>
              <Btn
                tone="primary"
                onClick={() => {
                  store.choose(nextAgent.agent, { directory: path, branch: branch || "" });
                  store.edit({ settings: nextAgent.settings });
                  confirmAgent(undefined);
                }}
              >
                {fresh ? tx("确认切换") : tx("新建会话")}
              </Btn>
            </>
          }
        >
          <Agent id={nextAgent.agent} />
          {!fresh && <p>{tx("之前的消息和附件不会发送给新的 Agent。")}</p>}
          {t.readOnly && (
            <p>
              {readAgents.has(nextAgent.agent)
                ? tx("新会话将保持只读。")
                : tx("目标智能体不支持只读，继续后将使用其 CLI 权限，可能修改文件。")}
            </p>
          )}
        </Sheet>
      )}
      {attachment && (
        <Sheet title={attachment.title} wide={isPicture(attachment)} close={() => show(undefined)}>
          {isPicture(attachment) ? (
            <img className="tw-picture-preview" src={attachment.image} alt={attachment.title} />
          ) : (
            <pre>{attachment.text}</pre>
          )}
        </Sheet>
      )}
    </div>
  );
}
