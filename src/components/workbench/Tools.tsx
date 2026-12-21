import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx, localizeMessage } from "../../lib/i18n";
import {
  canCall,
  parseArguments,
  redact,
  taskSeed,
  toolPolicyKey,
} from "../../lib/workbench/context";
import { localToolEndpoint } from "../../lib/workbench/book";
import type { DevPage, Policy, Tool, ToolServer, ToolResponse } from "../../lib/workbench/types";
import type { GitSnapshot } from "../../lib/git-snapshot";
import { useBook, useDesk, type ResourceKey } from "./Bridge";
import {
  Agent,
  AgentPicker,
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
import { Icon } from "./Icons";

type Native = ResourceKey & DevPage;
type Builtin = { id: Native; name: string; description: string; tools: string[] };
const builtins = (): Builtin[] => [
  {
    id: "database",
    name: tx("数据库"),
    description: tx("表结构和会话状态"),
    tools: ["schema.inspect", "connection.status"],
  },
  { id: "redis", name: "Redis", description: tx("已选键类型、大小和 TTL"), tools: ["key.info"] },
  {
    id: "git",
    name: "Git",
    description: tx("分支、变更与冲突"),
    tools: ["git.status", "git.files"],
  },
  {
    id: "api",
    name: tx("API 调试"),
    description: tx("响应状态和 Trace ID"),
    tools: ["response.metrics"],
  },
  {
    id: "logs",
    name: tx("聚合日志"),
    description: tx("服务来源和日志条数"),
    tools: ["logs.summary"],
  },
  {
    id: "services",
    name: tx("服务管理"),
    description: tx("依赖、端口和运行状态"),
    tools: ["services.status"],
  },
  { id: "ssh", name: "SSH", description: tx("终端连接状态"), tools: ["ssh.status"] },
];
const localTool = (name: string, description: string): Tool => ({
  name,
  description,
  readOnly: true,
  inputSchema: { type: "object", additionalProperties: false },
  signature: "",
});
function json(value: unknown) {
  return JSON.stringify(value, null, 2);
}
function parseParams(value: string) {
  const obj: unknown = JSON.parse(value);
  if (
    !obj ||
    typeof obj !== "object" ||
    Array.isArray(obj) ||
    new TextEncoder().encode(value).length > 65536
  )
    throw Error(tx("工具参数必须是 64 KiB 以内的 JSON 对象。"));
  return obj as Record<string, unknown>;
}
function mcp(id: string, server: ToolServer, action: object) {
  return invoke<ToolResponse>("workbench_mcp", {
    id,
    server:
      server.endpoint !== undefined
        ? { endpoint: server.endpoint }
        : { program: server.program, arguments: server.arguments },
    action,
  });
}

function Connect({ close, select }: { close: () => void; select: (id: string) => void }) {
  const { store } = useDesk();
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [transport, setTransport] = useState<"stdio" | "http">("stdio");
  const http = transport === "http";
  const [args, setArgs] = useState("[]");
  const [error, setError] = useState("");
  const save = () => {
    try {
      if (!name.trim()) throw Error(tx("请输入服务名称。"));
      const identity = { id: crypto.randomUUID(), name: name.trim() };
      let item: ToolServer;
      if (http) {
        if (!localToolEndpoint(endpoint.trim()))
          throw Error(
            tx(
              "请输入本机 HTTP 服务地址，使用 localhost、127.0.0.1 或 [::1]，不含凭据、查询或片段。",
            ),
          );
        item = { ...identity, endpoint: endpoint.trim() };
      } else {
        const parameters = parseArguments(args);
        if (!/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path.trim()) || parameters.length > 32)
          throw Error(tx("MCP 程序须使用绝对路径，最多 32 个参数。"));
        if (
          parameters.some(
            (s) => /token|password|secret|api[_-]?key|authorization/i.test(s) || redact(s) !== s,
          )
        )
          throw Error(tx("请移除启动参数中的凭据。"));
        item = { ...identity, program: path.trim(), arguments: parameters };
      }
      if (store.change((b) => ({ ...b, servers: [...b.servers, item] }))) {
        select(item.id);
        close();
      }
    } catch (err) {
      setError(localizeMessage(err));
    }
  };
  return (
    <Sheet
      title={tx("接入 MCP 工具")}
      close={close}
      footer={
        <>
          <Btn onClick={close}>{tx("取消")}</Btn>
          <Btn tone="primary" icon="plus" onClick={save}>
            {tx("保存配置")}
          </Btn>
        </>
      }
    >
      <Field label={tx("服务名称")}>
        <input
          data-autofocus
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Picker
        label={tx("连接方式")}
        value={transport}
        choose={(method) => {
          setTransport(method);
          setError("");
        }}
        values={[
          ["stdio", tx("本地程序（stdio）")],
          ["http", "Streamable HTTP"],
        ]}
      />
      {http ? (
        <Field label={tx("本地服务地址")}>
          <input
            className="wb-mono"
            maxLength={2048}
            placeholder={tx("例如 {url}", { url: "http://127.0.0.1:3100/mcp" })}
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
          />
        </Field>
      ) : (
        <>
          <Field label={tx("本地可执行文件的绝对路径")}>
            <input
              className="wb-mono"
              maxLength={4096}
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
          </Field>
          <Field label={tx("启动参数（JSON 数组）")}>
            <textarea
              className="wb-mono"
              rows={4}
              value={args}
              maxLength={12000}
              onChange={(e) => setArgs(e.target.value)}
            />
          </Field>
        </>
      )}
      <div className="wb-caution">
        <Icon name="shield" />
        {http
          ? tx(
              "只连接可信的本机 HTTP 服务。地址保存在本机，请勿填入密钥。不使用代理，不跟随重定向。",
            )
          : tx("配置保存在本机，勿填密钥。连接时将以当前用户权限启动 stdio 服务。只添加可信程序。")}
      </div>
      {error && <div className="wb-error-text">{error}</div>}
    </Sheet>
  );
}

export default function Tools() {
  const { store, host, agent, chooseAgent, resources, go, edit } = useDesk();
  const { servers, policies, calls } = useBook();
  const { copy } = useActions();
  const [serverId, select] = useState("git");
  const [filter, setFilter] = useState<"all" | "active" | "off">("all");
  const [catalog, setCatalog] = useState<Record<string, ToolResponse>>({});
  const [off, setOff] = useState<string[]>([]);
  const [toolName, setToolName] = useState("");
  const [params, setParams] = useState("{}");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    agent: string;
    body: string;
    server: string;
    tool: string;
  } | null>(null);
  const [busy, setBusy] = useState("");
  const [dialog, setDialog] = useState<"call" | "discover" | "new" | "remove" | "history">();
  const currentAgent = agent || "local";
  const builtin = builtins().find((item) => item.id === serverId);
  const server = servers.find((s) => s.id === serverId);
  const nativeActive = (id: Native) => !off.includes(id) && (id === "git" || resources.has(id));
  const ready = builtin ? nativeActive(builtin.id) : !!catalog[serverId];
  const list = [
    ...builtins().map((s) => ({ ...s, active: nativeActive(s.id) })),
    ...servers.map((s) => ({
      id: s.id,
      name: s.name,
      description: catalog[s.id]?.server || s.endpoint || s.program,
      active: !!catalog[s.id],
    })),
  ];
  const tools = builtin
    ? builtin.tools.map((name) => localTool(name, builtin.description))
    : (catalog[serverId]?.tools ?? []);
  const tool = tools.find((item) => item.name === toolName) ?? tools[0];
  const activeServer = server?.name || builtin?.name || "";
  const policy = (id: string): Policy => policies[toolPolicyKey(serverId, id)] ?? "ask";
  const policyForAgent = policy(currentAgent);
  const allowed = !!tool && canCall(policyForAgent, tool.readOnly);
  const close = () => setDialog(undefined);
  const selectServer = (id: string) => {
    select(id);
    setParams("{}");
    setToolName("");
    setResult(null);
    setError("");
  };
  const clear = (id: string) => {
    setCatalog((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setResult(null);
    setToolName("");
    setParams("{}");
  };
  const remove = () => {
    if (server)
      store.change((b) => ({
        ...b,
        servers: b.servers.filter((s) => s.id !== server.id),
        policies: Object.fromEntries(
          Object.entries(b.policies).filter(([key]) => !key.startsWith('["' + server.id + '",')),
        ),
      }));
    clear(serverId);
    selectServer("git");
    close();
  };
  const nativeRead = async (item: Builtin) => {
    if (!nativeActive(item.id)) throw Error(tx("请先打开对应的开发工具。"));
    if (item.id === "git") {
      const snapshot = await invoke<GitSnapshot>("git_snapshot", {
        directory: host.directory,
        selectedOnly: true,
      });
      return tool.name === "git.files"
        ? {
            files: snapshot.changes
              .slice(0, 500)
              .map(({ index, working, path }) => ({ path, index, working })),
            truncated: snapshot.truncated || snapshot.changes.length > 500,
          }
        : {
            branch: snapshot.branch,
            head: snapshot.head,
            changes: snapshot.changes.length,
            merge: snapshot.merge_in_progress,
          };
    }
    const detail = resources.get(item.id)?.detail?.();
    if (!detail) throw Error(tx("请先打开对应的开发工具。"));
    return tool.name === "connection.status"
      ? { engine: detail.engine, environment: detail.environment, connected: detail.connected }
      : detail;
  };
  const execute = async (discover: boolean) => {
    if (busy) return;
    close();
    setError("");
    setResult(null);
    const id = crypto.randomUUID(),
      at = Date.now(),
      name = discover ? "tools/list" : tool.name;
    setBusy(id);
    let ok = false;
    try {
      if (!discover && !allowed) throw Error(tx("当前权限不允许调用该工具。"));
      if (!(await store.flush())) throw Error(tx("请先保存工作台数据。"));
      const input = discover ? {} : parseParams(params);
      let result: unknown;
      if (server) {
        const response = await mcp(
          id,
          server,
          discover
            ? { kind: "discover" }
            : {
                kind: "call",
                tool: tool.name,
                arguments: input,
                signature: tool.signature,
                policy: policyForAgent,
                confirmed: true,
              },
        );
        setCatalog((old) => ({ ...old, [serverId]: { ...response, result: null } }));
        result = response.result;
        if (
          !discover &&
          response.result &&
          typeof response.result === "object" &&
          "isError" in response.result &&
          response.result.isError
        )
          throw Error(redact(json(response.result)));
      } else if (builtin) {
        if (Object.keys(input).length) throw Error(tx("内置工具不接受额外参数。"));
        result = await nativeRead(builtin);
      }
      if (!discover)
        setResult({
          server: serverId,
          tool: name,
          agent: currentAgent,
          body: redact(json(result)).slice(0, 64000),
        });
      ok = true;
    } catch (err) {
      setError(redact(localizeMessage(err)).slice(0, 3000));
    } finally {
      store.change((b) => ({
        ...b,
        calls: [
          {
            at,
            server: activeServer,
            name,
            agent: currentAgent,
            success: ok,
            elapsed: Date.now() - at,
            allowed: discover || allowed,
          },
          ...b.calls,
        ].slice(0, 150),
      }));
      setBusy("");
    }
  };
  const switchConnection = () => {
    if (!builtin) {
      if (ready) clear(serverId);
      else setDialog("discover");
      return;
    }
    if (ready) {
      setOff([...off, builtin.id]);
      setResult(null);
    } else {
      setOff(off.filter((s) => s !== builtin.id));
      if (!resources.has(builtin.id) && builtin.id !== "git") go(builtin.id);
    }
  };
  const agentList = host.agents.length ? host.agents : [{ id: "local", name: tx("手动调用") }];
  const visibleResult =
    result?.agent === currentAgent &&
    result.server === serverId &&
    result.tool === tool?.name &&
    allowed
      ? result.body
      : "";
  return (
    <>
      <Head
        page="tools"
        detail={tx("{n} / {total} 可用", {
          n: list.filter((s) => s.active).length,
          total: list.length,
        })}
      >
        {builtin && (
          <Btn icon="open" onClick={() => go(builtin.id)}>
            {tx("打开对应工具")}
          </Btn>
        )}
        <Btn icon="history" onClick={() => setDialog("history")}>
          {tx("调用记录")}
        </Btn>
        <Btn icon="plus" tone="primary" disabled={!!busy} onClick={() => setDialog("new")}>
          {tx("接入工具")}
        </Btn>
      </Head>
      <div className="wb-split wb-tool-grid">
        <div className="wb-card wb-catalog">
          <CardTitle
            title={tx("工具服务")}
            actions={
              <Picker
                value={filter}
                label={tx("筛选工具")}
                choose={setFilter}
                values={[
                  ["all", tx("全部")],
                  ["active", tx("可用")],
                  ["off", tx("未连接")],
                ]}
              />
            }
          />
          <div className="wb-scroll">
            {list
              .filter((s) => filter === "all" || s.active === (filter === "active"))
              .map((s) => {
                const native = builtins().find((item) => item.id === s.id);
                return (
                  <button
                    type="button"
                    key={s.id}
                    disabled={!!busy}
                    aria-pressed={serverId === s.id}
                    onClick={() => selectServer(s.id)}
                  >
                    <span className="wb-tile" data-native={native?.id}>
                      <Icon name={native?.id ?? "tools"} size={19} />
                    </span>
                    <span>
                      <strong>{s.name}</strong>
                      <small>{s.description}</small>
                    </span>
                    <i data-online={s.active} title={s.active ? tx("可用") : tx("未连接")} />
                  </button>
                );
              })}
          </div>
          <small>{tx("本机配置 · 外部工具仅在确认后启动")}</small>
        </div>
        <div className="wb-card wb-tool-body wb-scroll">
          <div className="wb-row wb-pad wb-wrap">
            <span className="wb-tile">
              <Icon name={builtin?.id ?? "tools"} size={20} />
            </span>
            <h3>{activeServer}</h3>
            <small>{ready ? tx("可用") : tx("未连接")}</small>
            <span className="wb-fill" />
            <Btn icon="link" disabled={!!busy} onClick={switchConnection}>
              {ready ? tx("断开连接") : builtin ? tx("启用工具") : tx("连接并发现")}
            </Btn>
            {server && (
              <Btn
                icon="trash"
                disabled={!!busy}
                aria-label={tx("移除工具")}
                onClick={() => setDialog("remove")}
              />
            )}
          </div>
          {server && (
            <code className="wb-pad">
              {server.endpoint ?? server.program + " · " + json(server.arguments)}
            </code>
          )}
          <div className="wb-permissions">
            <CardTitle
              title={tx("Agent 访问权限")}
              actions={<small>{tx("仅当前项目生效")}</small>}
            />
            {agentList.map((a) => (
              <div className="wb-row wb-wrap" key={a.id}>
                {a.id === "local" ? <strong>{a.name}</strong> : <Agent id={a.id} />}
                <span className="wb-fill" />
                <Picker
                  value={policy(a.id)}
                  label={a.name}
                  choose={(p) => {
                    if (busy) return;
                    setResult(null);
                    store.change((b) => ({
                      ...b,
                      policies: { ...b.policies, [toolPolicyKey(serverId, a.id)]: p },
                    }));
                  }}
                  values={[
                    ["readOnly", tx("仅限只读")],
                    ["ask", tx("每次询问")],
                    ["deny", tx("禁止访问")],
                  ]}
                />
              </div>
            ))}
          </div>
          <CardTitle
            title={tx("调用预览")}
            actions={
              host.agents.length ? (
                <AgentPicker value={agent} onChange={chooseAgent} />
              ) : (
                <small>{tx("手动调用")}</small>
              )
            }
          />
          {ready && tool ? (
            <div className="wb-pad wb-query">
              <div className="wb-row wb-wrap">
                <select
                  className="wb-flex"
                  aria-label={tx("选择工具")}
                  disabled={!!busy}
                  value={tool.name}
                  onChange={(e) => {
                    setToolName(e.target.value);
                    setResult(null);
                    setParams("{}");
                  }}
                >
                  {tools.map((item) => (
                    <option value={item.name} key={item.name}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <span className="wb-status" data-status={tool.readOnly ? "ok" : "warn"}>
                  {tool.readOnly ? tx("只读") : tx("可能写入")}
                </span>
              </div>
              <p>{tool.description}</p>
              {server && (
                <>
                  <details>
                    <summary>{tx("参数结构")}</summary>
                    <pre className="wb-output">{json(tool.inputSchema)}</pre>
                  </details>
                  <Field label={tx("参数（JSON 对象）")}>
                    <textarea
                      className="wb-mono"
                      value={params}
                      maxLength={65536}
                      rows={4}
                      disabled={!!busy}
                      onChange={(e) => {
                        setParams(e.target.value);
                        setResult(null);
                      }}
                    />
                  </Field>
                </>
              )}
              <div className="wb-caution">
                <Icon name="shield" />
                {!allowed
                  ? tx("当前权限不允许调用该工具。")
                  : builtin
                    ? tx(
                        "仅查看工作台已载入的元数据。不会执行 SQL 或写入，也不会沿用生产库写入授权。",
                      )
                    : server?.endpoint
                      ? tx("只读标记由服务自行声明。核对本机服务地址、工具和参数后再调用。")
                      : tx(
                          "只读标记由外部服务自行声明。每次调用会启动本地程序，请核对参数及风险。",
                        )}
              </div>
              <div className="wb-row">
                {busy ? (
                  <Btn
                    icon="stop"
                    onClick={() => void store.api.cancel(busy).catch(store.showError)}
                  >
                    {tx("停止")}
                  </Btn>
                ) : (
                  <Btn
                    icon="play"
                    tone="primary"
                    disabled={!allowed}
                    onClick={() => {
                      try {
                        parseParams(params);
                        setDialog("call");
                      } catch (err) {
                        setError(localizeMessage(err));
                      }
                    }}
                  >
                    {tool.readOnly ? tx("允许本次读取") : tx("审查调用")}
                  </Btn>
                )}
                {visibleResult && (
                  <>
                    <Btn icon="copy" onClick={() => void copy(visibleResult)}>
                      {tx("复制")}
                    </Btn>
                    {currentAgent !== "local" && (
                      <Btn
                        icon="tasks"
                        onClick={() =>
                          edit({
                            kind: "task",
                            seed: taskSeed(
                              currentAgent,
                              "tools",
                              "",
                              tool.name + "\n" + visibleResult,
                            ),
                          })
                        }
                      >
                        {tx("附加到任务")}
                      </Btn>
                    )}
                  </>
                )}
              </div>
              {visibleResult && <pre className="wb-output">{visibleResult}</pre>}
            </div>
          ) : (
            <Empty
              icon="tools"
              title={
                busy ? tx("正在连接…") : ready ? tx("该服务未提供工具。") : tx("请先连接工具。")
              }
            />
          )}
          {error && (
            <div role="alert" className="wb-error-text">
              {error}
            </div>
          )}
        </div>
      </div>
      {dialog === "new" && (
        <Connect
          close={close}
          select={(id) => {
            setFilter("all");
            selectServer(id);
          }}
        />
      )}
      {dialog === "remove" && (
        <Sheet
          title={tx("移除工具")}
          close={close}
          footer={
            <>
              <Btn onClick={close}>{tx("取消")}</Btn>
              <Btn tone="danger" onClick={remove}>
                {tx("移除")}
              </Btn>
            </>
          }
        >
          {activeServer}
        </Sheet>
      )}
      {(dialog === "call" || dialog === "discover") && (
        <Sheet
          title={dialog === "call" ? tx("单次授权") : tx("连接并发现")}
          close={close}
          footer={
            <>
              <Btn onClick={close}>{tx("取消")}</Btn>
              <Btn
                tone={dialog === "call" && !tool.readOnly ? "danger" : "primary"}
                onClick={() => void execute(dialog === "discover")}
              >
                {tx("确认执行")}
              </Btn>
            </>
          }
        >
          <strong>
            {activeServer} · {dialog === "call" ? tool.name : "tools/list"}
          </strong>
          <small>{currentAgent === "local" ? tx("手动调用") : currentAgent}</small>
          {server && (
            <code>{server.endpoint ?? server.program + " · " + json(server.arguments)}</code>
          )}
          {dialog === "call" && <pre className="wb-output">{json(parseParams(params))}</pre>}
          {server && (
            <div className="wb-caution">
              {server.endpoint
                ? tx("将向此地址创建临时 MCP 会话。授权仅适用于本次操作。")
                : tx("该服务将以本机用户权限运行。此授权仅适用于本次操作。")}
            </div>
          )}
        </Sheet>
      )}
      {dialog === "history" && (
        <Sheet title={tx("调用记录")} close={close}>
          {calls.map((c, i) => (
            <div className="wb-row wb-wrap" key={i} data-ok={c.success}>
              <Icon name={c.success ? "check" : "warning"} />
              <span>
                {c.server} · {c.name}
              </span>
              <small>{c.agent}</small>
              <span className="wb-fill" />
              <code>
                {c.elapsed}
                {" ms"}
              </code>
              <small>{time(c.at, true)}</small>
            </div>
          ))}
          {!calls.length && <Empty icon="history" title={tx("还没有调用记录")} />}
        </Sheet>
      )}
    </>
  );
}
