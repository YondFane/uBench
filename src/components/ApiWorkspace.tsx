import { useEffect, useRef, useState, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../lib/i18n";
import {
  type ApiDraft,
  type ApiEnvironment,
  type ApiResponse,
  type BodyKind,
  type Field,
  type Method,
  type SavedRequest,
  apiError,
  blankRequest,
  field,
  formatResponse,
  methods,
  missingVariables,
  prepareRequest,
  localReplayTarget,
  readRequests,
  requestBodyEnabled,
  savedDraft,
} from "../lib/api-request";
import type { ImportedRequest } from "../lib/api-import";
import type { OpenFile } from "../lib/file-document";
import { ApiImport } from "./ApiImport";
import { ToolbarIcon } from "./SidebarIcon";
import { requestExport } from "../lib/api-export";
import { useActions } from "./workbench/Common";
import { useDesk, useOptionalDesk, useResource, Assist } from "./workbench/Bridge";
import { extractTrace, incident, redact } from "../lib/workbench/context";

const savedKey = "ubench.api.favorites.v1";
type Pane = "params" | "headers" | "body" | "auth" | "environment";
type Drawer = "import" | "saved" | "history" | "save" | "export";
type Tab = {
  responded?: number;
  replay?: { target: string; timeout: number };
  sourceDirectory?: string;
  id: number;
  draft: ApiDraft;
  response?: ApiResponse;
  environment: number | null;
  bearerOrigin?: string;
  error?: string;
  name?: string;
};
type History = SavedRequest & { status?: number; at: number };
type Environment = ApiEnvironment & { id: number };
const defaultEnv = (id: number, name: string): Environment => ({
  id,
  name,
  variables: [field("baseUrl", "http://localhost:8080")],
  token: "",
});
function readSaved() {
  try {
    const raw = localStorage.getItem(savedKey);
    return { items: readRequests(raw), raw };
  } catch {
    return { items: [], error: tx("无法读取收藏，原有数据已保留。") };
  }
}

function Fields({
  items,
  change,
  label,
  files,
  directory,
  fail,
}: {
  items: Field[];
  change: (items: Field[]) => void;
  label: string;
  files?: boolean;
  directory?: string;
  fail: (msg: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const pending = useRef(0);
  useEffect(
    () => () => {
      pending.current++;
    },
    [directory],
  );
  function update(i: number, value: Partial<Field>) {
    const next = [...items];
    next[i] = { ...(next[i] ?? field()), ...value };
    change(next);
  }
  async function choose(i: number) {
    setPicking(true);
    const ticket = ++pending.current;
    try {
      const value = await invoke<string | null>("api_select_file", { directory });
      if (value && ticket === pending.current) update(i, { file: true, value, directory });
    } catch (e) {
      fail(apiError(e));
    } finally {
      setPicking(false);
    }
  }
  const rows = items.length < 100 ? [...items, field()] : items;
  return (
    <fieldset className="api-fields" disabled={picking} aria-label={label}>
      {rows.map((item, i) => (
        <div className="api-field" key={i}>
          <input
            type="checkbox"
            checked={item.enabled}
            aria-label={tx("启用第 {p0} 行", { p0: i + 1 })}
            onChange={(e) => update(i, { enabled: e.target.checked })}
          />
          <input
            spellCheck={false}
            autoComplete="off"
            placeholder={tx("名称")}
            aria-label={tx("第 {p0} 行名称", { p0: i + 1 })}
            value={item.key}
            onChange={(e) => update(i, { key: e.target.value })}
          />
          {files && (
            <select
              aria-label={tx("字段类型")}
              value={item.file ? "file" : "text"}
              onChange={(e) => update(i, { file: e.target.value === "file", value: "" })}
            >
              <option value="text">{tx("文本")}</option>
              <option value="file">{tx("文件")}</option>
            </select>
          )}
          {item.file ? (
            <button
              className="api-pick"
              disabled={!directory}
              title={
                (item.directory === directory && item.value) || directory || tx("请先选择项目")
              }
              onClick={() => void choose(i)}
            >
              {(item.directory === directory && item.value) || tx("选择项目文件")}
            </button>
          ) : (
            <input
              autoComplete="off"
              spellCheck={false}
              placeholder={tx("值")}
              aria-label={tx("第 {p0} 行值", { p0: i + 1 })}
              value={item.value}
              onChange={(e) => update(i, { value: e.target.value })}
            />
          )}
          <button
            aria-label={tx("移除第 {p0} 行", { p0: i + 1 })}
            className="flow-icon"
            disabled={i >= items.length}
            onClick={() => change(items.filter((_, index) => index !== i))}
          >
            <ToolbarIcon name="remove" />
          </button>
        </div>
      ))}
    </fieldset>
  );
}

function ApiExport({ tab, tabs }: { tab: Tab; tabs: Tab[] }) {
  const { host } = useDesk();
  const { copy, exportFile } = useActions();
  const [mode, setMode] = useState<"curl" | "http" | "all" | "response">("curl");
  const labels = {
    curl: host.windows ? "cURL (PowerShell)" : "cURL",
    http: tx("当前请求 .http"),
    all: tx("全部标签 .http"),
    response: tx("响应原文"),
  };
  const { text, error } = useMemo(() => {
    if (mode === "response") return { text: !tab.response?.binary ? tab.response?.body : "" };
    try {
      return {
        text: requestExport(
          mode === "all" ? tabs.filter((t) => t.draft.url.trim()) : [tab],
          mode === "curl" ? "curl" : "http",
          host.windows,
        ),
      };
    } catch (err) {
      return { text: "", error: apiError(err) };
    }
  }, [mode, tab, tabs, host.windows]);
  return (
    <div className="api-import api-export">
      <div className="flow-tabs">
        {(["curl", "http", "all", "response"] as const).map((id) => (
          <button
            key={id}
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
            disabled={
              id === "response" && (!tab.response || tab.response.binary || !tab.response.body)
            }
          >
            {labels[id]}
          </button>
        ))}
      </div>
      <small>
        {mode === "response"
          ? tx("仅导出已接收的响应正文，内容未脱敏。请核对下方预览。")
          : tx(
              "导出请求模板，不包含环境值、认证令牌和上传文件。请核对预览中的私密信息并补全变量。",
            )}
      </small>
      {mode === "response" && tab.response?.truncated && (
        <small role="status">{tx("响应超过 2 MiB，仅显示开头部分。")}</small>
      )}
      {error && (
        <div role="alert" className="flow-error">
          {error}
        </div>
      )}
      <textarea readOnly value={text ?? ""} aria-label={tx("导出预览")} spellCheck={false} />
      <div className="flow-line">
        <button disabled={!text} onClick={() => text && void copy(text)}>
          {tx("复制")}
        </button>
        {mode !== "curl" && (
          <button
            className="flow-primary"
            disabled={!text}
            onClick={() => text && void exportFile(mode === "response" ? "response" : "http", text)}
          >
            {tx("导出文件")}
          </button>
        )}
      </div>
    </div>
  );
}

function Response({
  response,
  busy,
  actions,
}: {
  response?: ApiResponse;
  busy: boolean;
  actions?: import("react").ReactNode;
}) {
  const [view, setView] = useState<"pretty" | "raw" | "headers">("pretty");
  const [copy, setCopy] = useState("");
  const text = useMemo(() => {
    if (!response) return "";
    if (view === "headers") return response.headers.map((h) => h.join(": ")).join("\n");
    if (response.binary) return tx("二进制响应，无法以文本显示。");
    return view === "pretty" && !response.truncated ? formatResponse(response.body) : response.body;
  }, [response, view]);
  useEffect(() => {
    setCopy("");
  }, [text]);
  useEffect(() => {
    if (!copy) return;
    const t = setTimeout(() => setCopy(""), 2500);
    return () => clearTimeout(t);
  }, [copy]);
  return (
    <section className="api-response" aria-label={tx("响应")}>
      <div className="flow-line api-response-head" aria-live="polite">
        {response ? (
          <>
            <strong
              className="flow-pill"
              data-status={response.status < 300 ? "ok" : response.status < 400 ? "warn" : "error"}
            >
              {response.status} {response.reason}
            </strong>
            <span>
              {response.elapsedMs}
              {" ms"}
            </span>
            <span>
              {response.truncated ? "≥ " : ""}
              {response.size.toLocaleString()}
              {" B"}
            </span>
          </>
        ) : (
          <b>{tx("响应")}</b>
        )}
        {actions}
      </div>
      {response ? (
        <>
          <div className="flow-tabs">
            {(["pretty", "raw", "headers"] as const).map((k) => (
              <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>
                {k === "pretty" ? tx("格式化") : k === "raw" ? tx("原文") : tx("响应头")}
              </button>
            ))}
            <button
              className="push-end"
              disabled={!text || (response.binary && view !== "headers")}
              onClick={() =>
                void navigator.clipboard.writeText(text).then(
                  () => setCopy(tx("已复制")),
                  () => setCopy(tx("复制失败")),
                )
              }
            >
              {copy || tx("复制")}
            </button>
          </div>
          {response.truncated && (
            <small role="status">{tx("响应超过 2 MiB，仅显示开头部分。")}</small>
          )}
          <pre tabIndex={0}>{text || tx("响应体为空")}</pre>
        </>
      ) : (
        <div className="flow-empty">
          <ToolbarIcon name="api" />
          <strong>{busy ? tx("正在等待响应…") : tx("发送请求后在这里查看响应")}</strong>
          <span>{tx("支持 JSON 格式化、原文和响应头")}</span>
        </div>
      )}
    </section>
  );
}

export function ApiWorkspace({
  directory,
  file,
  address,
  active,
}: {
  directory?: string;
  file?: OpenFile | null;
  address?: { url: string };
  active: boolean;
}) {
  const seq = useRef(1);
  const [tabs, setTabs] = useState<Tab[]>(() => [{ id: 1, draft: blankRequest(), environment: 0 }]);
  const [current, setCurrent] = useState(1);
  const tab = tabs.find((v) => v.id === current)!;
  const draft = tab.draft;
  const [pane, setPane] = useState<Pane>("params");
  const [drawer, setDrawer] = useState<Drawer>();
  const envSeq = useRef(2);
  const [environments, setEnvironments] = useState(() => [
    defaultEnv(0, "local"),
    defaultEnv(1, "test"),
  ]);
  const env = environments.find((entry) => entry.id === tab.environment);
  const origin = useMemo(() => {
    if (!env || (!draft.bearer && pane !== "auth")) return;
    try {
      return new URL(prepareRequest(blankRequest(draft.url), env).url).origin;
    } catch {
      return;
    }
  }, [draft.url, draft.bearer, env, pane]);
  const reviewToken = draft.bearer && (!origin || tab.bearerOrigin !== origin);
  function selectEnvironment(environment: number) {
    if (environment === tab.environment) return;
    patch({ environment, bearerOrigin: undefined, error: undefined, response: undefined });
  }
  function authorize(bearer: boolean) {
    patch({
      draft: { ...draft, bearer },
      bearerOrigin: bearer ? origin : undefined,
      error: undefined,
      response: undefined,
    });
  }
  const [history, setHistory] = useState<History[]>([]);
  const [saved, setSaved] = useState(readSaved);
  const [name, setName] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string>();
  const lastAddress = useRef<{ url: string }>(undefined);
  const inFlight = useRef<string>(undefined);
  const urlRef = useRef<HTMLInputElement>(null);
  const environmentRef = useRef<HTMLSelectElement>(null);
  const hasBody = requestBodyEnabled(draft.method);
  const bodyLabels: Record<BodyKind, string> = {
    empty: tx("无请求体"),
    json: "JSON",
    text: tx("纯文本"),
    form: "x-www-form-urlencoded",
    multipart: "multipart/form-data",
  };
  const labels: Record<Pane, string> = {
    params: tx("参数"),
    headers: tx("请求头"),
    body: tx("请求体"),
    auth: tx("认证"),
    environment: tx("环境"),
  };
  const drawers: Record<Drawer, string> = {
    import: tx("导入请求"),
    export: tx("导出请求"),
    saved: tx("我的收藏"),
    history: tx("请求历史"),
    save: tx("收藏请求"),
  };
  const placeholders = useMemo(
    () => (env && pane === "environment" ? missingVariables(draft, env.variables) : []),
    [draft, env, pane],
  );
  function patch(update: Partial<Tab>) {
    setTabs((old) => old.map((t) => (t.id === current ? { ...t, ...update } : t)));
  }
  function change(update: Partial<ApiDraft>) {
    patch({
      draft: { ...draft, ...update },
      error: undefined,
      response: undefined,
      replay: undefined,
    });
  }
  function environment(update: Partial<ApiEnvironment>) {
    if (!env) return;
    setEnvironments((old) => old.map((e) => (e.id === env.id ? { ...e, ...update } : e)));
    if (update.token !== undefined)
      setTabs((old) =>
        old.map((t) =>
          t.environment === env.id && t.id !== current && t.bearerOrigin
            ? { ...t, bearerOrigin: undefined }
            : t,
        ),
      );
  }
  function open(entry?: ImportedRequest) {
    if (tabs.length >= 8) {
      patch({ error: tx("最多同时打开 8 个请求，请先关闭一个标签。") });
      setDrawer(undefined);
      return;
    }
    const next = entry?.draft ?? blankRequest();
    const id = ++seq.current;
    let selected = tab.environment;
    if (entry?.variables?.length) {
      const match = environments.find(
        (e) =>
          e.variables.length === entry.variables!.length &&
          entry.variables!.every((v) =>
            e.variables.some((f) => f.key === v.key && v.value === f.value && f.enabled),
          ),
      );
      if (match) selected = match.id;
      else {
        if (environments.length >= 12) {
          fail(tx("最多支持 12 个环境，请先移除一个。"));
          return;
        }
        const envId = envSeq.current++;
        selected = envId;
        setEnvironments((old) => [
          ...old,
          { id: envId, name: "http-" + id, variables: entry.variables!, token: "" },
        ]);
      }
    }
    const name = entry?.name === next.url ? undefined : entry?.name;
    setTabs((old) => [...old, { id, draft: next, environment: selected, name }]);
    setCurrent(id);
    setPane(next.kind !== "empty" ? "body" : "params");
    setDrawer(undefined);
    requestAnimationFrame(() => urlRef.current?.focus());
  }
  useEffect(() => {
    if (!active || !address || lastAddress.current === address || busy) return;
    lastAddress.current = address;
    open({ name: address.url, draft: blankRequest(address.url) });
  }, [address, active, busy]);
  useEffect(
    () => () => {
      if (inFlight.current) void invoke("api_cancel", { id: inFlight.current }).catch(() => {});
    },
    [],
  );
  function saveItems(items: SavedRequest[]) {
    if (saved.error) return;
    try {
      const raw = JSON.stringify(items);
      const checked = readRequests(raw);
      if (localStorage.getItem(savedKey) !== saved.raw) {
        setSaved(readSaved());
        patch({ error: tx("收藏已在其他窗口更改，已重新读取。请核对后重试。") });
        return false;
      }
      localStorage.setItem(savedKey, raw);
      setSaved({ items: checked, raw });
      patch({ error: undefined });
      return true;
    } catch {
      patch({ error: tx("无法保存收藏，请检查存储空间。最多 50 条、共 1 MiB。") });
      return false;
    }
  }
  async function execute(replayTarget?: string, trackId?: (id: string) => void) {
    if (inFlight.current || !draft.url.trim()) return;
    if (!env) {
      environmentRef.current?.focus();
      return;
    }
    let request;
    try {
      request = prepareRequest(draft, env, directory);
      // Compare the final, expanded destination even when another tab edited the environment.
      // 即使其他标签更改了环境，也按变量展开后的实际目标核对授权。
      if (draft.bearer && tab.bearerOrigin !== new URL(request.url).origin) {
        setPane("auth");
        return;
      }
    } catch (error) {
      patch({ error: apiError(error) });
      return;
    }
    const local = localReplayTarget(request);
    if (
      replayTarget &&
      (replayTarget !== local ||
        tab.replay?.target !== local ||
        tab.replay?.timeout !== request.timeout)
    )
      return;
    const id = crypto.randomUUID();
    trackId?.(id);
    setBusy(id);
    inFlight.current = id;
    patch({ error: undefined, response: undefined, replay: undefined });
    let status: number | undefined;
    const finish = (result: Pick<Tab, "response" | "error">) => {
      const next: Partial<Tab> = {
        ...result,
        replay: local ? { target: local, timeout: request.timeout } : undefined,
        responded: Date.now(),
        sourceDirectory: directory,
      };
      patch(next);
      if (replayTarget) return snapshot({ ...tab, ...next });
    };
    try {
      const response = await invoke<ApiResponse>("api_send", {
        id,
        request: replayTarget ? { ...request, localReplay: true } : request,
      });
      status = response.status;
      return finish({ response, error: undefined });
    } catch (e) {
      return finish({ error: apiError(e), response: undefined });
    } finally {
      const snap = savedDraft(draft);
      setHistory((prev) => {
        const items = [
          {
            name: tab.name === draft.url ? "" : (tab.name ?? ""),
            draft: snap,
            at: Date.now(),
            status,
          },
          ...prev,
        ].slice(0, 50);
        let size = 0;
        return items.filter((v) => (size += JSON.stringify(v.draft).length) <= 2 * 1024 * 1024);
      });
      setBusy(undefined);
      inFlight.current = undefined;
    }
  }
  function menu(next: Drawer) {
    setFilter("");
    setDrawer(next === drawer ? undefined : next);
    if (next === "saved" || next === "save") setSaved(readSaved());
    if (next === "save") setName((tab.name ?? "").slice(0, 100));
  }
  const fail = (error: string) => patch({ error });
  const library = drawer === "history" ? history : saved.items;
  const desk = useOptionalDesk();
  const snapshot = (source: Tab = tab) => {
    const response = source.response;
    const body = response?.binary ? "" : (response?.body ?? source.error ?? "").slice(0, 20000);
    const trace = extractTrace(
      [
        ...(response?.headers ?? [])
          .filter(([k]) => /trace|correlation|request-id/i.test(k))
          .map((pair) => pair.join(": ")),
        body,
      ].join("\n"),
    );
    const title = redact(draft.method + " " + savedDraft(draft).url.split("?")[0]);
    return incident({
      request: tab.id,
      page: "api",
      title,
      trace,
      at: source.responded ?? Date.now(),
      duration: response?.elapsedMs,
      status: response?.status,
      body: response
        ? [
            response.status + " " + response.reason + " · " + response.elapsedMs + " ms",
            redact(body),
          ].join("\n")
        : body,
    });
  };
  const foreignResult = !!tab.responded && tab.sourceDirectory !== directory;
  const attachment = () => {
    const { title, body } = snapshot();
    return { title, page: "api" as const, text: foreignResult ? "" : body };
  };
  useResource(
    "api",
    !!desk && !!draft.url.trim() && (!tab.responded || tab.sourceDirectory === directory),
    {
      attachment,
      incident: () => snapshot(),
      localReplay: (original) => {
        if (
          !env ||
          busy ||
          !tab.replay ||
          !tab.responded ||
          original.request !== tab.id ||
          original.at !== tab.responded ||
          original.page !== "api" ||
          tab.sourceDirectory !== directory
        )
          return;
        try {
          const prepared = prepareRequest(draft, env, directory);
          const title = localReplayTarget(prepared);
          if (
            !title ||
            title !== tab.replay.target ||
            prepared.timeout !== tab.replay.timeout ||
            redact(title) !== title
          )
            return;
          let ticket: string | undefined;
          return {
            title,
            timeout: prepared.timeout,
            execute: () =>
              execute(title, (id) => {
                ticket = id;
              }),
            cancel: async () => {
              if (ticket && ticket === inFlight.current) await invoke("api_cancel", { id: ticket });
            },
          };
        } catch {
          return;
        }
      },
      reopen: (id) => {
        if (!tabs.some((t) => t.id === id && t.sourceDirectory === directory)) return false;
        setCurrent(id);
        setDrawer(undefined);
        return true;
      },
      detail: () => ({
        method: draft.method,
        status: tab.response?.status,
        elapsedMs: tab.response?.elapsedMs,
        bytes: tab.response?.size,
        trace: snapshot().trace,
      }),
    },
  );
  return (
    <section
      className="api-workbench"
      hidden={!active}
      onKeyDown={(e) => {
        if (e.key === "Escape" && drawer) {
          e.preventDefault();
          setDrawer(undefined);
        }
        if (
          !drawer &&
          e.key === "Enter" &&
          (e.metaKey || e.ctrlKey) &&
          !e.nativeEvent.isComposing
        ) {
          e.preventDefault();
          void execute();
        }
      }}
    >
      <div className="flow-line api-actions">
        <button disabled={!!busy} onClick={() => open()}>
          <ToolbarIcon name="plus" />
          {tx("新建请求")}
        </button>
        {(["import", "saved", "history", "export"] as const).map((key) =>
          key === "export" && !desk ? null : (
            <button
              key={key}
              disabled={!!busy}
              aria-pressed={drawer === key}
              onClick={() => menu(key)}
            >
              {drawers[key]}
            </button>
          ),
        )}
        <Assist
          title={tx("生成测试用例")}
          disabled={!draft.url.trim() || !!busy}
          request={() => ({
            title: tx("生成测试用例"),
            instruction: tx(
              "根据接口方法、路径和响应生成成功、失败和边界测试。给出可执行的断言示例，不调用接口。",
            ),
            source: attachment(),
          })}
        />
        <select
          ref={environmentRef}
          className="push-end"
          value={env?.id ?? ""}
          disabled={!!busy}
          aria-label={tx("切换环境")}
          onChange={(e) => {
            selectEnvironment(+e.target.value);
          }}
        >
          {!env && (
            <option value="" disabled>
              {tx("选择环境")}
            </option>
          )}
          {environments.map((entry) => (
            <option value={entry.id} key={entry.id}>
              {entry.name || tx("未命名环境")}
            </option>
          ))}
        </select>
        <button
          disabled={!!busy}
          className="flow-icon"
          title={tx("环境变量")}
          aria-label={tx("环境变量")}
          onClick={() => {
            setPane("environment");
            setDrawer(undefined);
          }}
        >
          <ToolbarIcon name="sliders" />
        </button>
      </div>
      <div className="api-tabs">
        {tabs.map((item, i) => (
          <div key={item.id} data-current={current === item.id || undefined}>
            <button
              disabled={!!busy}
              onClick={() => {
                setCurrent(item.id);
                setDrawer(undefined);
                setPane("params");
              }}
              title={item.draft.url}
              aria-pressed={current === item.id}
            >
              <b className="api-method" data-method={item.draft.method}>
                {item.draft.method}
              </b>
              <span>{item.name || item.draft.url || tx("请求 {p0}", { p0: i + 1 })}</span>
            </button>
            <button
              className="flow-icon"
              disabled={!!busy}
              aria-label={tx("关闭请求 {p0}", { p0: i + 1 })}
              onClick={() => {
                if (tabs.length === 1) {
                  setTabs([{ id: current, draft: blankRequest(), environment: tab.environment }]);
                } else {
                  const remaining = tabs.filter((t) => t.id !== item.id);
                  setTabs(remaining);
                  if (current === item.id)
                    setCurrent(remaining[Math.min(i, remaining.length - 1)].id);
                }
                setDrawer(undefined);
                setPane("params");
              }}
            >
              <ToolbarIcon name="close" />
            </button>
          </div>
        ))}
      </div>
      {tab.error && (
        <div className="flow-error" role="alert">
          {tab.error}
        </div>
      )}
      {!drawer && !env && (
        <div className="flow-error" role="alert">
          {tx("此请求的环境已移除。请先在上方重新选择环境。")}
        </div>
      )}
      {!drawer && env && reviewToken && origin && (
        <div className="flow-line api-token-review" role="alert">
          <span>
            {tx("确认将环境 {p0} 的令牌用于 {p1}？", {
              p0: env.name || tx("未命名环境"),
              p1: origin,
            })}
          </span>
          <button type="button" disabled={!!busy} onClick={() => authorize(true)}>
            {tx("确认授权")}
          </button>
          <button type="button" disabled={!!busy} onClick={() => authorize(false)}>
            {tx("不使用令牌")}
          </button>
        </div>
      )}
      {drawer ? (
        <section className="api-drawer">
          <div className="flow-line">
            <strong>{drawers[drawer]}</strong>
            <button className="push-end" onClick={() => setDrawer(undefined)}>
              {tx("返回请求")}
            </button>
          </div>
          {drawer === "import" ? (
            <ApiImport directory={directory} file={file} open={open} />
          ) : drawer === "export" && desk ? (
            <ApiExport key={current} tab={tab} tabs={tabs} />
          ) : saved.error && drawer !== "history" ? (
            <div role="alert" className="flow-error">
              {saved.error}
            </div>
          ) : drawer === "save" ? (
            <>
              <input
                aria-label={tx("收藏名称")}
                placeholder={tx("收藏名称")}
                maxLength={100}
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <small>
                {tx(
                  "请求模板将明文保存在本机。环境变量、Bearer Token 和上传路径不会保存。请将正文和地址中的私密信息改用变量。",
                )}
              </small>
              <pre>{JSON.stringify(savedDraft(draft), null, 2)}</pre>
              <div>
                <button
                  className="primary"
                  disabled={!name.trim()}
                  onClick={() => {
                    if (
                      saveItems([
                        { name: name.trim(), draft: savedDraft(draft) },
                        ...saved.items.filter((s) => s.name !== name.trim()),
                      ])
                    ) {
                      patch({ name: name.trim(), error: undefined });
                      setDrawer(undefined);
                    }
                  }}
                >
                  {saved.items.some((s) => s.name === name.trim())
                    ? tx("更新同名收藏")
                    : tx("保存收藏")}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flow-line">
                <input
                  type="search"
                  value={filter}
                  placeholder={tx("按名称、地址或方法筛选")}
                  aria-label={tx("筛选请求")}
                  onChange={(e) => setFilter(e.target.value)}
                />
                {drawer === "history" && (
                  <button onClick={() => setHistory([])}>{tx("清空历史")}</button>
                )}
              </div>
              {drawer === "history" && (
                <small>{tx("仅保留本次运行的请求模板，不记录响应。")}</small>
              )}
              <div className="api-templates">
                {!library.length && (
                  <div className="flow-empty">
                    {drawer === "history" ? tx("暂无请求历史") : tx("尚未收藏请求")}
                  </div>
                )}
                {library.map(
                  (item, i) =>
                    [item.name, item.draft.url, item.draft.method]
                      .join(" ")
                      .toLowerCase()
                      .includes(filter.toLowerCase()) && (
                      <div key={i}>
                        <button onClick={() => open(item)}>
                          <b className="api-method" data-method={item.draft.method}>
                            {item.draft.method}
                          </b>
                          <span>
                            {item.name && item.name !== item.draft.url && (
                              <strong>{item.name}</strong>
                            )}
                            <code>{item.draft.url}</code>
                          </span>
                          {"at" in item && (
                            <small>
                              {new Date((item as History).at).toLocaleTimeString()} ·{" "}
                              {(item as History).status ?? tx("未完成")}
                            </small>
                          )}
                        </button>
                        {drawer === "saved" && (
                          <button
                            className="flow-icon"
                            aria-label={tx("取消收藏")}
                            onClick={() => saveItems(saved.items.filter((s) => s !== item))}
                          >
                            <ToolbarIcon name="remove" />
                          </button>
                        )}
                      </div>
                    ),
                )}
              </div>
            </>
          )}
        </section>
      ) : (
        <>
          <div className="api-target">
            <select
              className="api-method"
              data-method={draft.method}
              aria-label={tx("请求方法")}
              value={draft.method}
              disabled={!!busy}
              onChange={(e) => {
                change({ method: e.target.value as Method });
                if (pane === "body" && !requestBodyEnabled(e.target.value as Method))
                  setPane("params");
              }}
            >
              {methods.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <input
              ref={urlRef}
              aria-label={tx("请求地址")}
              value={draft.url}
              spellCheck={false}
              autoComplete="off"
              placeholder={"https://…"}
              disabled={!!busy}
              onChange={(e) => {
                change({ url: e.target.value });
                if (tab.name === draft.url) patch({ name: "" });
              }}
            />
            {busy ? (
              <button
                className="danger"
                onClick={() =>
                  void invoke("api_cancel", { id: busy }).catch((e) => fail(apiError(e)))
                }
              >
                {tx("取消请求")}
              </button>
            ) : (
              <button
                className="flow-submit"
                disabled={!draft.url.trim()}
                onClick={() => void execute()}
              >
                {tx("发送")}
              </button>
            )}
            <button
              className="flow-icon"
              aria-label={tx("收藏请求")}
              title={tx("收藏请求")}
              disabled={!!busy || !draft.url.trim()}
              onClick={() => menu("save")}
            >
              <ToolbarIcon name="bookmark" />
            </button>
          </div>
          <div className="api-split">
            <fieldset disabled={!!busy} className="api-edit">
              <div className="flow-tabs">
                {(Object.keys(labels) as Pane[]).map((key) => (
                  <button
                    key={key}
                    disabled={key === "body" && !hasBody}
                    aria-pressed={pane === key}
                    onClick={() => setPane(key)}
                  >
                    {labels[key]}
                    {(key === "params" || key === "headers") &&
                    draft[key].some((f) => f.key && f.enabled)
                      ? " · " + draft[key].filter((f) => f.key && f.enabled).length
                      : ""}
                  </button>
                ))}
              </div>
              <div className="api-content">
                {(pane === "params" || pane === "headers") && (
                  <>
                    <small>
                      {pane === "params"
                        ? tx("这些参数会附加到地址已有的查询参数之后。")
                        : tx("请求体格式会自动设置内容类型。")}
                    </small>
                    <Fields
                      items={draft[pane]}
                      label={labels[pane]}
                      change={(items) => change({ [pane]: items })}
                      fail={fail}
                    />
                  </>
                )}
                {pane === "body" && hasBody && (
                  <>
                    <select
                      aria-label={tx("请求体格式")}
                      value={draft.kind}
                      onChange={(e) =>
                        change({
                          kind: e.target.value as BodyKind,
                          fields:
                            e.target.value === "form"
                              ? draft.fields.filter((v) => !v.file)
                              : draft.fields,
                        })
                      }
                    >
                      {Object.entries(bodyLabels).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                    {draft.kind === "empty" && <small>{tx("选择格式以添加请求体。")}</small>}
                    {["form", "multipart"].includes(draft.kind) && (
                      <>
                        {draft.kind === "multipart" && (
                          <small>{tx("仅上传当前项目中的文件，合计最多 8 MiB。")}</small>
                        )}
                        <Fields
                          key={tab.id}
                          items={draft.fields}
                          files={draft.kind === "multipart"}
                          label={labels.body}
                          directory={directory}
                          fail={fail}
                          change={(items) => change({ fields: items })}
                        />
                      </>
                    )}
                    {["json", "text"].includes(draft.kind) && (
                      <textarea
                        spellCheck={false}
                        placeholder={draft.kind === "json" ? '{"id": 1}' : tx("纯文本")}
                        aria-label={tx("请求内容")}
                        value={draft.text}
                        onChange={(e) => change({ text: e.target.value })}
                      />
                    )}
                  </>
                )}
                {pane === "auth" && env && (
                  <>
                    <label className="flow-line">
                      <input
                        type="checkbox"
                        disabled={!origin}
                        checked={draft.bearer && !reviewToken}
                        onChange={(e) => authorize(e.target.checked)}
                      />
                      {tx("使用当前环境的 Bearer Token")}
                    </label>
                    <small>{origin || tx("请先填写有效的请求地址和环境变量。")}</small>
                    <input
                      type="password"
                      autoComplete="off"
                      aria-label={"Token"}
                      placeholder={"Token"}
                      value={env.token}
                      onChange={(e) => environment({ token: e.target.value })}
                    />
                    <small>{tx("令牌仅保留在内存中。其他认证方式可在请求头中填写。")}</small>
                  </>
                )}
                {pane === "environment" && env && (
                  <>
                    <div className="flow-line">
                      <input
                        aria-label={tx("环境名称")}
                        value={env.name}
                        maxLength={48}
                        onChange={(e) => environment({ name: e.target.value })}
                      />
                      <button
                        disabled={environments.length >= 12}
                        onClick={() => {
                          const next = defaultEnv(
                            envSeq.current++,
                            "env-" + (environments.length + 1),
                          );
                          setEnvironments([...environments, next]);
                          selectEnvironment(next.id);
                        }}
                      >
                        {tx("新增环境")}
                      </button>
                      <button
                        disabled={environments.length === 1}
                        onClick={() => {
                          setEnvironments(environments.filter((entry) => entry.id !== env.id));
                          setTabs((prev) =>
                            prev.map((t) =>
                              t.environment === env.id
                                ? {
                                    ...t,
                                    environment: null,
                                    bearerOrigin: undefined,
                                    response: undefined,
                                    error: undefined,
                                  }
                                : t,
                            ),
                          );
                        }}
                      >
                        {tx("移除环境")}
                      </button>
                    </div>
                    <small>
                      {tx("在请求中用双花括号引用变量。变量仅本次运行有效。")}{" "}
                      <code>{"{{baseUrl}}"}</code>
                    </small>
                    {placeholders.length > 0 && (
                      <button
                        onClick={() =>
                          environment({
                            variables: [
                              ...env.variables,
                              ...placeholders
                                .slice(0, 100 - env.variables.length)
                                .map((k) => field(k, "")),
                            ],
                          })
                        }
                      >
                        {tx("添加缺少的变量")}
                      </button>
                    )}
                    <Fields
                      label={tx("环境变量")}
                      items={env.variables}
                      change={(variables) => environment({ variables })}
                      fail={fail}
                    />
                  </>
                )}
              </div>
              <div className="flow-line api-options">
                <label>
                  {tx("超时（秒）")}{" "}
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={draft.timeout || ""}
                    onChange={(e) => change({ timeout: Number(e.target.value) })}
                  />
                </label>
                <small>{tx("不自动跟随重定向")}</small>
              </div>
            </fieldset>
            <Response
              response={tab.response}
              busy={!!busy}
              actions={
                desk &&
                (tab.response || tab.error) &&
                (foreignResult ? (
                  <small>{tx("响应来自其他项目，请在当前项目重新发送后再排障。")}</small>
                ) : (
                  <>
                    <button
                      className="push-end"
                      onClick={() => {
                        const item = snapshot();
                        desk.resources.get("logs")?.trace?.(item.trace);
                        desk.go("logs");
                      }}
                    >
                      {tx("关联日志")}
                    </button>
                    <button className="wb-assist" onClick={() => desk.diagnose(snapshot())}>
                      {tx("AI 排障")}
                    </button>
                  </>
                ))
              }
            />
          </div>
        </>
      )}
    </section>
  );
}
