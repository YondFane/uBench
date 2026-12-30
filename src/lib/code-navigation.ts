import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { EditorView } from "@codemirror/view";
import { isDesktop } from "./desktop";
import { editorText, type CodePosition, type CodeRange, type FileData } from "./file-document";
import { isRemoteDirectory } from "./file-target";
import { tx } from "./i18n";
import type { JavaComponentsStatus } from "./java-build";
import { navigationTrust, setNavigationTrust, useNavigationTrust } from "./navigation-trust";
import type { Settings } from "./settings";
import type { useFileDocument } from "./useFileDocument";

export type NavigationLanguage = "java" | "python";
export type NavigationQuery = "definition" | "implementation" | "references";
export type NavigationLocation = {
  path: string;
  range: CodeRange;
  source: string | null;
  preview: string;
  preview_offset?: number;
};
export type NavigationDestination = NavigationLocation & { session?: string };
export type UsageResults = {
  id: number;
  directory: string;
  symbol: string;
  locations: NavigationDestination[];
  truncated: boolean;
  origin: NavigationDestination;
};
type Request = { query: NavigationQuery; position: CodePosition; document: number; text: string };
type Status = "off" | "indexing" | "ready" | "querying";
type Editor = ReturnType<typeof useFileDocument>;
type Startup = { epoch: number; promise: Promise<string>; cancelled?: boolean };
const startupKey = (root: string, language: NavigationLanguage) => JSON.stringify([root, language]);

export function codeLanguage(path: string): NavigationLanguage | null {
  if (/\.(java)$/i.test(path)) return "java";
  if (/\.(py|pyi)$/i.test(path) && !/(^|\/)(?:\.venv|venv|site-packages)(\/|$)/.test(path)) {
    return "python";
  }
  return null;
}

export function codePosition(view: EditorView, offset: number): CodePosition {
  const line = view.state.doc.lineAt(offset);
  return { line: line.number - 1, character: offset - line.from };
}
export function codeOffset(view: EditorView, point: CodePosition): number {
  const line = view.state.doc.line(Math.max(1, Math.min(point.line + 1, view.state.doc.lines)));
  return line.from + Math.max(0, Math.min(point.character, line.length));
}
function positionRange(position: CodePosition): CodeRange {
  return { start: position, end: position };
}
function projectBuffers(
  editor: Pick<Editor, "document" | "documents">,
  root: string,
  language: NavigationLanguage,
) {
  const active = editor.document?.id;
  return editor.documents
    .filter(
      (file) =>
        file.directory === root &&
        !file.external &&
        !file.dependency &&
        file.kind === "text" &&
        codeLanguage(file.path) === language &&
        (file.id === active || file.text !== file.saved),
    )
    .map((file) => ({
      path: file.path,
      text: editorText(file.text),
      saved: file.text === file.saved,
    }));
}
function symbolAt(text: string, position: CodePosition) {
  const line = editorText(text).split("\n")[position.line] ?? "";
  const before = line.slice(0, position.character).match(/[$_\p{ID_Continue}]+$/u)?.[0] ?? "";
  const after = line.slice(position.character).match(/^[$_\p{ID_Continue}]+/u)?.[0] ?? "";
  return before + after;
}
function stop(session: string) {
  return invoke("navigation_stop", { session }).catch(() => {});
}

export function navigationError(reason: unknown): string {
  switch (String(reason)) {
    case "NAVIGATION_COMPONENT_REQUIRED":
      return tx("请在设置的开发工具中安装语言服务。");
    case "NAVIGATION_JDK_REQUIRED":
      return tx("Java 代码导航需要已安装的 JDK 21。");
    case "NAVIGATION_PROJECT_JDK_REQUIRED":
      return tx("请在 Java 运行配置中检查项目 JDK。");
    case "NAVIGATION_NODE_REQUIRED":
      return tx("未找到 Node.js，请安装后重新打开 uBench。");
    case "NAVIGATION_PYTHON_REQUIRED":
      return tx("请在 Python 运行配置中选择可用的解释器。");
    case "NAVIGATION_MAVEN_REQUIRED":
      return tx("请打开包含 pom.xml 的 Maven 项目根目录。");
    case "NAVIGATION_MAVEN_SETTINGS":
      return tx("请检查 Maven 设置文件和本地仓库路径。");
    case "NAVIGATION_PATH_INVALID":
      return tx("跳转位置不在可打开的项目或依赖范围内。");
    case "NAVIGATION_SOURCE_MISSING":
      return tx("依赖源码不可用。请检查源码包和项目依赖配置。");
    case "NAVIGATION_INDEX_FAILED":
      return tx("项目索引失败，请检查 Maven 配置后重试。");
    case "NAVIGATION_TIMEOUT":
      return tx("语言服务响应超时，可稍后重试。");
    case "NAVIGATION_UNSUPPORTED":
      return tx("语言服务暂不支持此操作。");
    case "NAVIGATION_BUSY":
      return tx("语言服务正在启动。");
    case "NAVIGATION_STOPPED":
      return tx("语言服务已停止，请重新索引。");
    case "NAVIGATION_CANCELLED":
      return "";
    case "NAVIGATION_TOO_LARGE":
      return tx("代码导航的文件或结果超过大小限制。");
    default:
      return tx("代码导航失败。请检查语言环境或重新索引。");
  }
}

function canStart(
  trust: ReturnType<typeof navigationTrust>,
  language: NavigationLanguage,
  allowAll: boolean,
) {
  return (
    trust === "project" ||
    trust === language ||
    (allowAll && trust !== "revoked" && trust !== "unavailable")
  );
}

function useNavigationTools(enabled: boolean) {
  const [tools, setTools] = useState<JavaComponentsStatus>();
  const [toolsError, setToolsError] = useState("");
  const [toolsRevision, setToolsRevision] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setTools(undefined);
      setToolsError("");
      return;
    }
    let disposed = false;
    let request = 0;
    const check = () => {
      const id = ++request;
      void invoke<JavaComponentsStatus>("navigation_components", {
        action: "status",
        id: null,
      }).then(
        (value) => {
          if (disposed || request !== id) return;
          setTools(value);
          setToolsError("");
        },
        (reason) => {
          if (disposed || request !== id) return;
          setTools(undefined);
          setToolsError(navigationError(reason));
        },
      );
    };
    check();
    const unlisten = listen("java-components-changed", check).catch(() => undefined);
    return () => {
      disposed = true;
      void unlisten.then((stop) => stop?.()).catch(() => {});
    };
  }, [enabled, toolsRevision]);

  return { tools, toolsError, refreshTools: () => setToolsRevision((v) => v + 1) };
}

export function useCodeNavigation(
  editor: Editor,
  root: string | null,
  repositoryRevision: number,
  {
    navigationAutoStart = true,
    navigationTrustedOnly = true,
  }: Partial<Pick<Settings, "navigationAutoStart" | "navigationTrustedOnly">> = {},
  openSettings?: () => void,
) {
  const doc = editor.document;
  const language =
    root &&
    doc?.directory === root &&
    !doc.external &&
    !doc.dependency &&
    !isRemoteDirectory(root) &&
    doc.kind === "text" &&
    isDesktop()
      ? codeLanguage(doc.path)
      : null;
  const [status, setStatus] = useState<Status>("off");
  const [error, setError] = useState("");
  const trust = useNavigationTrust(root);
  const allowAll = navigationAutoStart && !navigationTrustedOnly;
  const allowed = !!language && canStart(trust, language, allowAll);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const { tools, toolsError, refreshTools } = useNavigationTools(!!language);
  const [refreshId, setRefreshId] = useState(0);
  const tool = language === "java" ? "jdtls" : "pyright";
  const installed = tools?.items?.find((item) => item.id === tool)?.installed;
  const [prompt, setPrompt] = useState<{
    root: string;
    language: NavigationLanguage;
    document: number;
    request?: Request;
  }>();
  const pending =
    prompt && prompt.root === root && prompt.language === language && prompt.document === doc?.id
      ? prompt
      : undefined;
  const suggest =
    navigationAutoStart &&
    !!root &&
    !dismissed.has(root) &&
    trust !== "revoked" &&
    trust !== "unavailable";
  const missing = !!language && installed === false && (!!pending || suggest);
  const confirmation =
    root && language && installed && !allowed && (suggest || pending)
      ? { root, language }
      : undefined;
  const [results, setResults] = useState<{
    title: NavigationQuery;
    locations: NavigationDestination[];
    truncated: boolean;
    origin: NavigationDestination;
  }>();
  const [usages, setUsages] = useState<UsageResults>();
  const [history, setHistory] = useState<{ items: NavigationDestination[]; index: number }>({
    items: [],
    index: -1,
  });
  const active = useRef({ editor, root, language });
  active.current = { editor, root, language };
  const sessions = useRef(new Map<NavigationLanguage, string>());
  const starting = useRef(new Map<string, Startup>());
  const revision = useRef(0);
  const requestVersion = useRef(0);
  const generation = useRef(0);
  const attempted = useRef(new Set<NavigationLanguage>());

  function invalidate() {
    generation.current++;
    requestVersion.current++;
    const closing = [...sessions.current.values()];
    sessions.current.clear();
    attempted.current.clear();
    return Promise.all(closing.map(stop));
  }

  function clearNavigation(message = "") {
    setPrompt(undefined);
    setResults(undefined);
    setUsages(undefined);
    setHistory({ items: [], index: -1 });
    setError(message);
    setStatus("off");
  }

  useEffect(() => {
    clearNavigation();
    return () => {
      void invalidate();
    };
  }, [root]);

  useEffect(() => {
    setPrompt(undefined);
    setResults(undefined);
    setError("");
    const task = root && language ? starting.current.get(startupKey(root, language)) : undefined;
    setStatus(
      language && sessions.current.has(language)
        ? "ready"
        : task?.epoch === generation.current && !task.cancelled
          ? "indexing"
          : "off",
    );
  }, [doc?.id, language]);

  useEffect(() => {
    if (!root || !isDesktop() || isRemoteDirectory(root)) return;
    const refresh = () => {
      void invalidate();
      clearNavigation();
      setRefreshId((v) => v + 1);
    };
    refresh();
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void listen("navigation-configuration-changed", refresh).then(
      (stop) => {
        if (disposed) stop();
        else unsubscribe = stop;
      },
      () => {},
    );
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [root, repositoryRevision, navigationAutoStart, navigationTrustedOnly]);

  useEffect(() => {
    if (trust !== "revoked" && trust !== "unavailable") return;
    void invalidate();
    clearNavigation(trust === "unavailable" ? tx("无法读取代码导航信任设置。") : "");
  }, [trust]);

  useEffect(() => {
    if (!root || !language || !allowed || !installed || editor.pending || editor.transitioning)
      return;
    if (pending) {
      // A user can keep typing while the notice is visible. Never replay stale cursor positions.
      // 提示显示期间用户可以继续编辑，不重放已过期的光标位置。
      const request = pending.request;
      void run(request?.text === editor.flushEdits().document?.text ? request : undefined);
    } else if (navigationAutoStart && !attempted.current.has(language)) {
      void run();
    }
  }, [
    root,
    language,
    navigationAutoStart,
    allowed,
    installed,
    editor.pending,
    editor.transitioning,
    refreshId,
    pending,
  ]);

  useEffect(() => {
    if (!root || !sessions.current.size || status === "querying") return;
    const timer = setTimeout(() => {
      const version = ++revision.current;
      for (const [kind, session] of sessions.current) {
        const buffers = projectBuffers(active.current.editor, root, kind);
        void invoke("navigation_sync", { session, revision: version, buffers }).catch((reason) => {
          if (sessions.current.get(kind) === session && String(reason) === "NAVIGATION_STOPPED") {
            sessions.current.delete(kind);
            setError(navigationError(reason));
            setStatus("off");
          }
        });
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [root, editor.documents, status]);

  async function sessionFor(root: string, language: NavigationLanguage, reset = false) {
    const existing = sessions.current.get(language);
    if (existing) return existing;
    const key = startupKey(root, language);
    const previous = starting.current.get(key);
    const epoch = generation.current;
    if (previous?.epoch === epoch && !previous.cancelled) return previous.promise;
    setStatus("indexing");
    // Native startup is exclusive per directory and language, even while a stale start drains.
    // 同一目录和语言的原生启动操作互斥，必须等待过期的启动请求结束。
    const current = () => {
      const task = starting.current.get(key);
      return (
        active.current.root === root &&
        generation.current === epoch &&
        task?.epoch === epoch &&
        !task.cancelled &&
        task.promise === started &&
        canStart(navigationTrust(root), language, allowAll)
      );
    };
    const started: Promise<string> = (async () => {
      if (previous) {
        await previous.promise.catch(() => {});
        if (!current()) throw "NAVIGATION_CANCELLED";
      }
      const session = await invoke<string>("navigation_start", {
        directory: root,
        language,
        reset,
      });
      if (!current()) {
        await stop(session);
        throw "NAVIGATION_CANCELLED";
      }
      sessions.current.set(language, session);
      if (active.current.language === language) setStatus("ready");
      return session;
    })();
    starting.current.set(key, { epoch, promise: started });
    try {
      return await started;
    } finally {
      if (starting.current.get(key)?.promise === started) starting.current.delete(key);
    }
  }

  function move(
    target: NavigationDestination,
    origin: NavigationDestination,
    project: string,
    version: number,
  ) {
    if (active.current.root !== project || version !== requestVersion.current) return;
    setResults(undefined);
    void active.current.editor.openSymbol(project, target.path, target.range, {
      source:
        target.source && target.session
          ? () =>
              invoke<FileData>("navigation_source", {
                session: target.session,
                source: target.source,
              }).catch((reason) => {
                throw new Error(navigationError(reason));
              })
          : undefined,
      valid: () => active.current.root === project && version === requestVersion.current,
      onOpened: () =>
        setHistory(({ items, index }) => {
          const trail = [...items.slice(0, Math.max(index, 0)), origin, target].slice(-100);
          return { items: trail, index: trail.length - 1 };
        }),
    });
  }

  async function run(request?: Request, reset = false) {
    const { root, language, editor } = active.current;
    const { document } = editor.flushEdits();
    if (!root || !language || !document || editor.pending || editor.transitioning) return;
    if (request && (request.document !== document.id || request.text !== document.text)) return;
    setError("");
    const permission = navigationTrust(root);
    if (permission === "unavailable") {
      setError(tx("无法读取代码导航信任设置。"));
      return;
    }
    if (!installed || !canStart(permission, language, allowAll)) {
      if (toolsError) refreshTools();
      setPrompt({ root, language, document: document.id, request });
      return;
    }
    setPrompt(undefined);
    if (reset) {
      const closing = invalidate();
      const token = generation.current;
      await closing;
      if (
        token !== generation.current ||
        active.current.root !== root ||
        active.current.editor.document?.id !== document.id ||
        !canStart(navigationTrust(root), language, allowAll)
      )
        return;
      setUsages(undefined);
      setHistory({ items: [], index: -1 });
    }
    attempted.current.add(language);
    const epoch = generation.current;
    const version = ++requestVersion.current;
    setResults(undefined);
    const current = () =>
      active.current.root === root &&
      generation.current === epoch &&
      requestVersion.current === version &&
      active.current.language === language &&
      (!request || active.current.editor.document?.id === document.id);
    let session: string | undefined;
    try {
      session = await sessionFor(root, language, reset);
      if (!current()) return;
      if (!request) {
        setStatus("ready");
        return;
      }
      // The cursor already reflects pending edits. Read both buffers and text from the same snapshot.
      // 光标已反映尚未发布的输入，缓冲区和正文必须取自同一份快照。
      const snapshot = active.current.editor.flushEdits();
      if (snapshot.document?.id !== document.id || snapshot.document.text !== document.text) {
        setStatus("ready");
        return;
      }
      const buffers = projectBuffers(snapshot, root, language);
      setStatus("querying");
      const response = await invoke<{ locations: NavigationLocation[]; truncated: boolean }>(
        "navigation_query",
        {
          session,
          path: document.path,
          position: request.position,
          query: request.query,
          revision: ++revision.current,
          buffers,
        },
      );
      if (!current()) return;
      setStatus("ready");
      const latest = active.current.editor.flushEdits().document;
      if (latest?.id !== document.id || latest.text !== document.text) return;
      const locations = response.locations.map((location) => ({ ...location, session }));
      const origin = {
        path: document.path,
        range: positionRange(request.position),
        source: null,
        preview: "",
      };
      if (request.query === "references") {
        setUsages({
          ...response,
          locations,
          id: version,
          directory: root,
          symbol: symbolAt(document.text, request.position),
          origin,
        });
      } else if (!locations.length) setError(tx("未找到对应的符号位置。"));
      else if (locations.length === 1) move(locations[0], origin, root, version);
      else setResults({ ...response, locations, title: request.query, origin });
    } catch (reason) {
      if (!current()) return;
      if (String(reason) === "NAVIGATION_COMPONENT_REQUIRED") {
        refreshTools();
        setDismissed((previous) => {
          const next = new Set(previous);
          next.delete(root);
          return next;
        });
      }
      if (String(reason) === "NAVIGATION_STOPPED") sessions.current.delete(language);
      setStatus(session && sessions.current.has(language) ? "ready" : "off");
      setError(navigationError(reason));
    }
  }
  function confirm() {
    if (!confirmation || confirmation.root !== root || confirmation.language !== language) return;
    try {
      setNavigationTrust(confirmation.root, true);
      if (!pending && doc)
        setPrompt({ root: confirmation.root, language: confirmation.language, document: doc.id });
    } catch {
      setError(tx("无法保存代码导航信任设置。"));
    }
  }
  function choose(target: NavigationDestination) {
    if (results && root) move(target, results.origin, root, ++requestVersion.current);
  }
  function travel(delta: number) {
    if (!root || !doc || doc.directory !== root) return;
    const index = history.index + delta;
    const target = history.items[index];
    if (!target) return;
    const version = ++requestVersion.current;
    void editor.openSymbol(root, target.path, target.range, {
      source:
        target.source && target.session
          ? () =>
              invoke<FileData>("navigation_source", {
                session: target.session,
                source: target.source,
              }).catch((reason) => {
                throw new Error(navigationError(reason));
              })
          : undefined,
      valid: () => active.current.root === root && version === requestVersion.current,
      onOpened: () => setHistory({ ...history, index }),
    });
  }
  function cancel() {
    requestVersion.current++;
    if (status === "indexing" && root && language) {
      const task = starting.current.get(startupKey(root, language));
      if (task) task.cancelled = true;
    }
    setStatus(language && sessions.current.has(language) ? "ready" : "off");
    setResults(undefined);
    if (root && (confirmation || missing)) setDismissed((previous) => new Set(previous).add(root));
    setPrompt(undefined);
  }
  return {
    language,
    status,
    error: language && !missing ? error || (pending || suggest ? toolsError : "") : "",
    confirmation,
    allowed,
    missing,
    openSettings,
    results,
    usages,
    closeUsages: () => setUsages(undefined),
    chooseUsage: (target: NavigationDestination) => {
      if (!root || usages?.directory !== root) return;
      const last = history.items[history.index];
      const origin = last?.path === doc?.path ? last : usages.origin;
      move(target, origin ?? usages.origin, root, ++requestVersion.current);
    },
    confirm,
    cancel,
    choose,
    travel,
    back: history.index > 0,
    forward: history.index >= 0 && history.index < history.items.length - 1,
    runQuery: (query: NavigationQuery, position: CodePosition) => {
      const { document } = editor.flushEdits();
      if (document && document.id === doc?.id)
        void run({ query, position, document: document.id, text: document.text });
    },
    start: () => void run(),
    reindex: () => void run(undefined, true),
  };
}

export type CodeNavigation = ReturnType<typeof useCodeNavigation>;
