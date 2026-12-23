import { useState, useRef, useLayoutEffect, useEffect, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx, localizeMessage } from "../../lib/i18n";
import type { FileData } from "../../lib/file-document";
import { sensitivePath } from "../../lib/workbench/context";
import { validSettings } from "../../lib/workbench/agent-diagnostics";
import {
  busy,
  readAgents,
  modelAgents,
  type Thread,
  type ThreadStore,
  type Location,
} from "../../lib/workbench/threads";
import type { ResourceKey } from "./Bridge";
import { useDesk } from "./Bridge";
import { Agent, Btn, Sheet } from "./Common";
import { Icon } from "./Icons";
import { CodexFields } from "./CodexFields";

type Popup = "agent" | "model" | "access" | "where" | "attach";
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
  const [settings, change] = useState(t.settings);
  const [preview, show] = useState<number>();
  const [nextAgent, confirmAgent] = useState("");
  const [fromAt, mention] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const fresh = t.turns.length === 0;
  const enabled = host.agents.some((a) => a.id === t.agent);
  const running = busy(t);
  const stopped = t.turns.at(-1)?.status === "stopping";
  const write = readAgents.has(t.agent);
  const toggle = (name: Popup) => set(open === name ? undefined : name);
  const close = () => {
    set(undefined);
    requestAnimationFrame(() => input.current?.focus());
  };
  useEffect(() => {
    if (!open || open === "model") return;
    function click(e: PointerEvent) {
      if (
        !popup.current?.contains(e.target as Node) &&
        !(e.target as HTMLElement).closest(".tw-bar,.tw-where")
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
    const a = input.current;
    if (!a) return;
    a.style.height = "1px";
    a.style.height = Math.min(165, a.scrollHeight) + "px";
  }, [t.draft, input]);
  useEffect(() => {
    if (fresh) input.current?.focus({ preventScroll: true });
  }, [fresh, input]);
  function send() {
    if (!blocked && enabled && !stopped) {
      set(undefined);
      void store.send();
      input.current?.focus();
    }
  }
  const path = t.directory;
  const location = locations.find((l) => l.directory === path);
  const branch = t.branch || location?.branch;
  return (
    <div className="tw-wrap tw-compose" data-new={fresh || undefined}>
      {fresh && (
        <div className="tw-welcome">
          <Icon name="sparkle" size={38} />
          <h1>{tx("想在 {project} 里做什么？", { project: host.project || host.label })}</h1>
        </div>
      )}
      {!enabled && (
        <button className="tw-hint" onClick={() => go("agents")}>
          {tx("启用 Agent")} <Icon name="next" />
        </button>
      )}
      {t.queue.length > 0 && (
        <div className="tw-queue">
          {t.queue.map((m, i) => (
            <div key={i}>
              <Icon name="sort" />
              <span>
                {tx("排队中")} · {m.text}
              </span>
              <button
                title={tx("撤回编辑")}
                onClick={() => {
                  store.dequeue(i, true);
                  input.current?.focus();
                }}
              >
                <Icon name="edit" size={14} />
              </button>
              <button title={tx("移除")} onClick={() => store.dequeue(i, false)}>
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="tw-box">
        {t.attachments.length > 0 && (
          <div className="tw-attachments">
            {t.attachments.map((a, i) => (
              <span key={i}>
                <button title={tx("预览")} onClick={() => show(i)}>
                  <Icon name="file" />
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
              : fresh
                ? tx("输入问题或描述想做的改动…")
                : tx("继续对话，输入 @ 引用文件")
          }
          value={t.draft}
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
        <div className="tw-bar">
          <button
            title={tx("添加上下文")}
            onClick={() => {
              mention(false);
              toggle("attach");
            }}
          >
            <Icon name="plus" size={20} />
          </button>
          <i />
          <button title={tx("选择 Agent")} disabled={running} onClick={() => toggle("agent")}>
            <Agent id={t.agent} />
            <Icon name="down" size={13} />
          </button>
          {modelAgents.has(t.agent) && (
            <button
              className="tw-model"
              disabled={running}
              title={tx("选择模型")}
              onClick={() => {
                change(t.settings);
                toggle("model");
              }}
            >
              <span>{t.settings.model || tx("默认模型")}</span>
              <Icon name="down" size={13} />
            </button>
          )}
          <button
            className="tw-access"
            disabled={running}
            title={tx("访问权限")}
            onClick={() => toggle("access")}
          >
            <Icon name="shield" />
            <span>{write ? (t.readOnly ? tx("只读") : tx("目录写入")) : tx("CLI 权限")}</span>
            <Icon name="down" size={13} />
          </button>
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
              disabled={!enabled || !t.draft.trim() || blocked}
              onClick={send}
            >
              <Icon name="up" size={20} />
            </button>
          )}
        </div>
      </div>
      <div className="tw-below">
        <button className="tw-where" title={path} onClick={() => toggle("where")}>
          <Icon name="files" size={14} />
          <span>{host.project || host.label}</span>
          {branch && (
            <>
              {" "}
              / <Icon name="branches" size={13} />
              <span>{branch}</span>
            </>
          )}
          {fresh && <Icon name="down" size={13} />}
        </button>
        {running && <small>{tx("Enter 排队")}</small>}
      </div>
      {open && open !== "model" && (
        <div className="tw-pop tw-compose-pop" data-menu={open} ref={popup}>
          {open === "attach" &&
            (location ? (
              <Files thread={t} store={store} close={close} fromAt={fromAt} />
            ) : (
              <small>{tx("工作目录已失效，请选择其他目录新建会话。")}</small>
            ))}
          {open === "agent" && (
            <>
              {!fresh && <small>{tx("切换 Agent 将新建会话，原对话保留。")}</small>}
              {host.agents.map((a) => (
                <button
                  key={a.id}
                  onClick={() => {
                    if (!fresh && a.id !== t.agent) {
                      set(undefined);
                      confirmAgent(a.id);
                    } else {
                      if (a.id !== t.agent)
                        store.choose(a.id, { directory: path, branch: branch || "" });
                      close();
                    }
                  }}
                >
                  <Agent id={a.id} />
                  {a.id === t.agent && <Icon name="check" />}
                </button>
              ))}
              <button onClick={() => go("agents")}>
                <Icon name="settings" />
                {tx("Agent 管理")}
              </button>
            </>
          )}
          {open === "access" && (
            <>
              {write &&
                [true, false].map((readOnly) => (
                  <button
                    key={String(readOnly)}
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
      {nextAgent && (
        <Sheet
          title={tx("用所选 Agent 新建会话？")}
          close={() => confirmAgent("")}
          footer={
            <>
              <Btn onClick={() => confirmAgent("")}>{tx("取消")}</Btn>
              <Btn
                tone="primary"
                onClick={() => {
                  store.choose(nextAgent, { directory: path, branch: branch || "" });
                  confirmAgent("");
                }}
              >
                {tx("新建会话")}
              </Btn>
            </>
          }
        >
          <Agent id={nextAgent} />
          <p>{tx("之前的消息和附件不会发送给新的 Agent。")}</p>
        </Sheet>
      )}
      {open === "model" && (
        <Sheet
          title={tx("选择模型")}
          close={close}
          footer={
            <>
              <Btn onClick={close}>{tx("取消")}</Btn>
              <Btn
                tone="primary"
                disabled={!validSettings(settings)}
                onClick={() => {
                  store.edit({ settings });
                  close();
                }}
              >
                {tx("保存")}
              </Btn>
            </>
          }
        >
          {t.agent === "codex" ? (
            <CodexFields value={settings} change={change} />
          ) : (
            <input
              data-autofocus
              maxLength={128}
              aria-label={tx("模型名称")}
              placeholder={tx("CLI 默认模型")}
              value={settings.model}
              onChange={(e) => change({ ...settings, model: e.target.value.trim() })}
            />
          )}
        </Sheet>
      )}
      {preview !== undefined && t.attachments[preview] && (
        <Sheet title={t.attachments[preview].title} close={() => show(undefined)}>
          <pre>{t.attachments[preview].text}</pre>
        </Sheet>
      )}
    </div>
  );
}
