import { displayDirectory, displayLocalPath, sshError } from "../lib/file-target";
import { localizeMessage } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { tx } from "../lib/i18n";
import { AgentStatusIndicator, ToolbarIcon } from "./SidebarIcon";
import { themes } from "../lib/themes";
import { useEffect, useRef, useState } from "react";
import { binding, shortcutLabel } from "../lib/settings";
import { useSettings } from "../lib/SettingsContext";
import {
  attachTerminalPunctuationInput,
  isBareShiftTab,
  terminalClipboardAction,
  terminalPunctuationKey,
} from "../lib/terminal-input";
import {
  autoCloseAgent,
  reconnectAttachment,
  releaseAttachment,
  type SessionAttachment,
} from "../lib/session-lifecycle";
import { decodeTerminalFrame } from "../lib/terminal-frame";
import {
  followTaskReplayViewport,
  restoreTaskReplayViewport,
  taskLogText,
} from "../lib/terminal-replay";
import type { AgentActivityEvent } from "../lib/terminal-frame";
import { attachTerminalScrollInput } from "../lib/terminal-scroll";
import { attachTerminalFit, createTerminalResizeQueue } from "../lib/terminal-resize";
import { terminalRendererPool } from "../lib/terminal-renderer";
import { attachTerminalAccessibilityLimit } from "../lib/terminal-accessibility";
import { attachTaskLogHighlighting } from "../lib/task-log-highlighting";
import type { RunLanguage } from "../lib/run-tabs";
import { invoke } from "@tauri-apps/api/core";
import {
  openAttachment,
  attachmentAction as action,
  closeProcess,
  detach,
} from "../lib/session-transport";
import { Terminal } from "@xterm/xterm";
import type { PointerEventHandler } from "react";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import type { PaneFrame, SessionConfig } from "../lib/workspace";
import type { TerminalStatus } from "../lib/ssh";
import "@xterm/xterm/css/xterm.css";

type Connection = SessionAttachment & {
  exited: boolean;
  replaying: boolean;
  suspended?: boolean;
  replayViewport: number | null;
  queue: Promise<void>;
  bytes: number;
  resize: ReturnType<typeof createTerminalResizeQueue>;
};

import { useOptionalDesk, useResource } from "./workbench/Bridge";
import { incident } from "../lib/workbench/context";
import { Icon as WorkbenchIcon } from "./workbench/Icons";
function DiagnoseTerminal({ capture }: { capture: () => ReturnType<typeof incident> }) {
  const desk = useOptionalDesk();
  if (!desk) return null;
  return (
    <>
      <button
        type="button"
        className="toolbar-icon-button wb-terminal-action"
        aria-label={tx("关联日志与 API")}
        title={tx("从选区或最近输出中提取 Trace ID 和地址")}
        onClick={() => desk.edit({ kind: "terminalLinks", item: capture() })}
      >
        <WorkbenchIcon name="link" size={15} />
      </button>
      <button
        type="button"
        className="toolbar-icon-button wb-terminal-action"
        aria-label={tx("AI 排障")}
        title={tx("选择文本后排障，未选择时使用最近输出")}
        onClick={() => desk.diagnose(capture())}
      >
        <WorkbenchIcon name="diagnosis" size={15} />
      </button>
    </>
  );
}
export type SessionControls = Map<string, (suspend: boolean) => Promise<string | undefined>>;

export function TerminalView({
  existingOnly = false,
  takeCodexFork,
  logView = false,
  taskLogLanguage,
  onLogData,
  directory,
  allowSshCreate = false,
  onSshRestart,
  onStatus,
  controls,
  session,
  active,
  visible,
  frame,
  focusRequest,
  closeRequest,
  onFocus,
  onClosed,
  onAgentState,
  onAgentEvent,
  onDetectedAgent,
  agentState,
  dropEdge,
  onPaneDragStart,
}: {
  existingOnly?: boolean;
  takeCodexFork?: () => { thread: string; run: string } | undefined;
  logView?: boolean;
  taskLogLanguage?: RunLanguage;
  onLogData?: (text: string) => void;
  allowSshCreate?: boolean;
  onSshRestart?: () => void;
  onStatus?: (status: TerminalStatus | null) => void;
  controls?: SessionControls;
  agentState?: string;
  onPaneDragStart: PointerEventHandler<HTMLElement>;
  onAgentState: (state: string, initial: boolean, eventDriven?: boolean) => void;
  onAgentEvent?: (event: AgentActivityEvent) => void;
  onDetectedAgent: (agent: string | null) => void;
  dropEdge?: string;
  directory: string;
  session: SessionConfig;
  active: boolean;
  visible: boolean;
  frame?: PaneFrame;
  focusRequest: string;
  closeRequest: number;
  onFocus: () => void;
  onClosed: (replacement?: string) => void;
}) {
  const logData = useRef(onLogData);
  logData.current = onLogData;
  const uiLanguage = useUiLanguage();
  const [autoFollow, setAutoFollow] = useState(true);
  const followOutput = useRef(true);
  function followLogs(value: boolean) {
    followOutput.current = value;
    setAutoFollow(value);
    const term = terminal.current;
    if (value && term) {
      term.scrollToBottom();
      const viewport = restoreTaskReplayViewport(term);
      if (connection.current) connection.current.replayViewport = viewport;
    }
  }
  async function copyLogs() {
    const buffer = terminal.current?.buffer.active;
    if (!buffer) return;
    try {
      await navigator.clipboard.writeText(taskLogText(buffer));
    } catch (reason) {
      setError(String(reason));
    }
  }

  const { settings, light, resizeFont } = useSettings();
  const [fontError, setFontError] = useState("");
  const sessionDirectory = session.ssh
    ? `${session.ssh.host}${session.ssh.root ? `:${displayLocalPath(session.ssh.root)}` : ""}`
    : displayDirectory(directory);
  function adjustFontSize(delta: number) {
    try {
      resizeFont("fontSize", delta, navigator.platform.startsWith("Mac"));
      setFontError("");
    } catch (reason) {
      setFontError(tx("无法保存字号：{p0}", { p0: String(reason) }));
    }
  }
  const preferences = useRef(settings);
  preferences.current = settings;
  const agentStateRef = useRef(onAgentState);
  agentStateRef.current = onAgentState;
  const agentEventRef = useRef(onAgentEvent);
  agentEventRef.current = onAgentEvent;
  const detectedAgentRef = useRef(onDetectedAgent);
  detectedAgentRef.current = onDetectedAgent;
  const lastFrame = useRef<PaneFrame>({ x: 0, y: 0, width: 1, height: 1 });
  if (frame) lastFrame.current = frame;
  const position = lastFrame.current;
  const activeRef = useRef(active);
  activeRef.current = active;
  const container = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const logHighlighting = useRef<ReturnType<typeof attachTaskLogHighlighting> | null>(null);
  const renderer = useRef<ReturnType<typeof terminalRendererPool.register> | null>(null);
  const fitLayout = useRef<ReturnType<typeof attachTerminalFit> | null>(null);
  const connection = useRef<Connection | null>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  const search = useRef<SearchAddon | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [matches, setMatches] = useState({ resultIndex: -1, resultCount: 0 });
  function find(previous = false, incremental = false) {
    if (!query) {
      search.current?.clearDecorations();
      setMatches({ resultIndex: -1, resultCount: 0 });
      return;
    }
    const options = {
      caseSensitive: matchCase,
      incremental,
      decorations: {
        matchBackground: "#655326",
        activeMatchBackground: "#946c25",
        matchOverviewRuler: "#655326",
        activeMatchColorOverviewRuler: "#946c25",
      },
    };
    try {
      if (previous) search.current?.findPrevious(query, options);
      else search.current?.findNext(query, options);
    } catch (reason) {
      setError(tx("搜索失败：{p0}", { p0: String(reason) }));
    }
  }
  useEffect(() => {
    if (searchOpen) {
      searchInput.current?.focus();
      find(false, true);
    } else search.current?.clearDecorations();
  }, [searchOpen, query, matchCase]);
  const [status, setStatus] = useState<TerminalStatus>("idle");
  const statusCallback = useRef(onStatus);
  statusCallback.current = onStatus;
  useEffect(() => {
    statusCallback.current?.(status);
  }, [status]);
  useEffect(() => () => statusCallback.current?.(null), []);
  const [error, setError] = useState("");
  const capture = () => {
    const view = terminal.current;
    let text = view?.getSelection() ?? "";
    if (!text && view) {
      const buffer = view.buffer.active;
      for (let line = Math.max(0, buffer.length - 70); line < buffer.length; line++) {
        const row = buffer.getLine(line);
        if (row && !row.isWrapped && text) text += "\n";
        text += row?.translateToString(true) ?? "";
      }
    }
    return incident({
      title: session.name,
      page: logView ? "run" : session.ssh ? "ssh" : session.agent ? "sessions" : "terminal",
      body: (error + "\n" + text).trim(),
    });
  };
  useResource(logView ? "run" : session.ssh ? "ssh" : "terminal", !!active && !!visible, {
    attachment: () => {
      const item = capture();
      return { title: item.title, page: item.page, text: item.body };
    },
  });
  const [activityError, setActivityError] = useState("");

  useEffect(() => {
    if (!container.current) return;
    const term = new Terminal({
      allowTransparency: true,
      disableStdin: true,
      cursorBlink: true,
      screenReaderMode: visible,
      allowProposedApi: true,
      fontSize: 14,
      fontFamily: '"Cascadia Code", "SFMono-Regular", Consolas, monospace',
      fontWeight: settings.fontThicken ? 600 : "normal",
      scrollback: 3000,
      theme: { background: "#212121", foreground: "#c8cdd3" },
    });
    const fit = new FitAddon();
    const highlights = taskLogLanguage ? attachTaskLogHighlighting(term, taskLogLanguage) : null;
    logHighlighting.current = highlights;
    term.loadAddon(fit);
    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    search.current = searchAddon;
    const searchListener = searchAddon.onDidChangeResults(setMatches);
    const openLink = (event: MouseEvent, uri: string) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      void invoke("open_external", { url: uri }).catch((reason) => setError(String(reason)));
    };
    term.loadAddon(new WebLinksAddon(openLink));
    term.options.linkHandler = { activate: openLink, allowNonHttpProtocols: false };
    term.attachCustomKeyEventHandler((event) => {
      if (event.type === "keydown" || event.type === "keypress") {
        // Let the input method transform punctuation before accepting its committed text.
        // 先让输入法转换标点，再接收其提交的文本。
        if (terminalPunctuationKey(event)) return false;
      }
      if (event.type !== "keydown") return true;
      if (isBareShiftTab(event)) {
        event.preventDefault();
        event.stopPropagation();
        return true;
      }
      const clipboardAction = terminalClipboardAction(
        event,
        navigator.platform.startsWith("Mac"),
        term.hasSelection(),
      );
      if (clipboardAction) {
        event.preventDefault();
        event.stopPropagation();
        if (clipboardAction === "copy") {
          void navigator.clipboard
            .writeText(term.getSelection())
            .catch((reason) => setError(String(reason)));
        } else {
          const current = connection.current;
          if (
            !current ||
            current.closed ||
            current.exited ||
            current.replaying ||
            term.options.disableStdin
          )
            return false;
          // Clipboard reads may finish after reconnecting; never paste into another attachment.
          // 剪贴板读取可能在重连后才完成，不能将文本粘贴到另一个连接。
          void navigator.clipboard.readText().then(
            (text) => {
              if (
                connection.current !== current ||
                current.closed ||
                current.exited ||
                current.replaying ||
                term.options.disableStdin
              )
                return;
              term.paste(text);
            },
            (reason) => setError(String(reason)),
          );
        }
        return false;
      }
      return true;
    });
    term.open(container.current);
    terminal.current = term;
    const disposeAccessibility = attachTerminalAccessibilityLimit(container.current, () =>
      tx("输出过多，请移动到各行以读取。"),
    );
    const disposePunctuation = term.textarea
      ? attachTerminalPunctuationInput(
          term.textarea,
          (text) => term.input(text, true),
          () => !term.options.disableStdin,
        )
      : () => {};
    const send = (data: Uint8Array) => {
      if (logView) return;
      const current = connection.current;
      if (
        !current ||
        current.closed ||
        current.disconnected ||
        current.suspended ||
        current.replaying
      )
        return;
      if (current.bytes + data.length > 1024 * 1024) {
        setError(tx("输入过长，请分段粘贴。"));
        return;
      }
      current.bytes += data.length;
      current.queue = current.queue
        .then(async () => {
          await current.ready;
          for (
            let offset = 0;
            offset < data.length && !current.closed && !current.disconnected;
            offset += 16384
          )
            await action(current.id, "write", {
              data: Array.from(data.subarray(offset, offset + 16384)),
            });
        })
        .catch((reason: unknown) => {
          if (!current.closed) setError(session.ssh ? sshError(reason) : String(reason));
        })
        .finally(() => {
          current.bytes -= data.length;
        });
    };
    // The host answers these even while detached; suppress duplicate WebView replies.
    const queryHandlers = [
      term.parser.registerCsiHandler({ final: "n" }, (parameters) =>
        [5, 6].includes(Number(parameters[0])),
      ),
      term.parser.registerCsiHandler(
        { prefix: "?", final: "n" },
        (parameters) => Number(parameters[0]) === 6,
      ),
      term.parser.registerCsiHandler({ final: "c" }, () => true),
      term.parser.registerCsiHandler({ prefix: ">", final: "c" }, () => true),
      term.parser.registerCsiHandler({ prefix: "?", intermediates: "$", final: "p" }, () => true),
      term.parser.registerCsiHandler({ final: "t" }, (parameters) => Number(parameters[0]) === 18),
      ...[10, 11].map((code) => term.parser.registerOscHandler(code, (data) => data === "?")),
    ];
    const selection = term.onSelectionChange(() => {
      if (preferences.current.copyOnSelect && term.hasSelection())
        void navigator.clipboard
          .writeText(term.getSelection())
          .catch((reason) => setError(String(reason)));
    });
    const disposeScrollInput = attachTerminalScrollInput(term, send);
    const resize = term.onResize(({ rows, cols }) => {
      const current = connection.current;
      if (!current || current.replaying) return;
      current.resize.request({ rows, cols });
    });
    const layout = attachTerminalFit(
      term,
      container.current,
      () => fit.fit(),
      () => !connection.current?.replaying,
      (reason) => setError(String(reason)),
      () => {
        const current = connection.current;
        if (existingOnly && current && !current.replaying && (!logView || followOutput.current))
          current.replayViewport = followTaskReplayViewport(term, current.replayViewport);
      },
    );
    fitLayout.current = layout;
    return () => {
      const current = connection.current;
      connection.current = null;
      if (current) {
        current.closed = true;
        current.resize.dispose();
        // Unmounting releases the view, not the daemon-owned shell.
        // 视图卸载时仅释放连接，保留宿主管理的终端进程。
        releaseAttachment(current, detach).catch(console.error);
      }
      layout.dispose();
      fitLayout.current = null;
      searchListener.dispose();
      search.current = null;
      queryHandlers.forEach((handler) => handler.dispose());
      selection.dispose();
      disposeScrollInput();
      resize.dispose();
      disposePunctuation();
      disposeAccessibility();
      renderer.current?.dispose();
      renderer.current = null;
      highlights?.dispose();
      logHighlighting.current = null;
      term.dispose();
      terminal.current = null;
    };
  }, []);

  useEffect(() => {
    const term = terminal.current;
    if (!term) return;
    const theme =
      [...themes, ...settings.customThemes].find(
        (theme) => theme.id === (light ? settings.lightTheme : settings.darkTheme),
      ) ?? themes[0];
    Object.assign(term.options, {
      fontFamily: settings.fontFamily,
      fontWeight: settings.fontThicken ? 600 : "normal",
      fontSize: settings.fontSize,
      lineHeight: settings.lineHeight,
      cursorStyle: settings.cursorStyle,
      cursorBlink: settings.cursorBlink,
      scrollback: settings.scrollback,
      minimumContrastRatio: light ? 7 : 1,
      // Keep the selected background's RGB for xterm's contrast and inverse video while the pane supplies opacity.
      // 保留所选背景的 RGB 值供 xterm 计算对比度和反显，实际不透明度仍由窗格控制。
      theme: { ...theme, background: light ? `${theme.background}00` : "#00000000" },
    });
    logHighlighting.current?.setTheme(theme);
    fitLayout.current?.schedule();
    Terminal.strings.promptLabel = tx("终端输入");
    Terminal.strings.tooMuchOutput = tx("输出过多，请移动到各行以读取。");
    container.current?.querySelector("textarea")?.setAttribute("aria-label", tx("终端输入"));
  }, [settings, light, uiLanguage]);
  useEffect(() => {
    const term = terminal.current;
    if (!term) return;
    // Hidden sessions still consume output, but must not measure accessibility rows.
    // 隐藏会话仍消费输出，但不应测量无障碍文本行的布局。
    term.options.screenReaderMode = visible;
    // A small idle cache avoids rebuilding WebGL on every tab switch.
    // 小型空闲缓存避免每次切换标签都重建 WebGL。
    renderer.current ??= terminalRendererPool.register(term, () => new WebglAddon());
    renderer.current.setVisible(visible);
    logHighlighting.current?.setVisible(visible);
  }, [visible]);
  useEffect(() => {
    const find = (event: Event) => {
      const requested = (event as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (requested ? requested === session.id : activeRef.current && !existingOnly) {
        setSearchOpen(true);
        searchInput.current?.focus();
      }
    };
    window.addEventListener("uterm-search", find);
    return () => window.removeEventListener("uterm-search", find);
  }, []);
  useEffect(() => {
    void start();
  }, []);
  useEffect(() => {
    if (active) terminal.current?.focus();
  }, [active, focusRequest]);

  function disconnect(current: Connection, reason: unknown) {
    if (current.closed || current.disconnected || connection.current !== current) return;
    current.disconnected = true;
    current.resize.dispose();
    if (terminal.current) terminal.current.options.disableStdin = true;
    setStatus("disconnected");
    setError(session.ssh ? sshError(reason) : String(reason));
    void releaseAttachment(current, detach).catch((error) => {
      if (connection.current === current && !current.closed) setError(String(error));
    });
  }

  async function start(previous: Connection | null = null) {
    const term = terminal.current;
    if (!term || connection.current !== previous) return;
    detectedAgentRef.current(null);
    setError("");
    setStatus("starting");
    term.reset();
    const current: Connection = {
      id: crypto.randomUUID(),
      generation: previous?.generation,
      closed: false,
      exited: false,
      replaying: false,
      replayViewport: null,
      ready: Promise.resolve(),
      queue: Promise.resolve(),
      bytes: 0,
      resize: createTerminalResizeQueue(
        async ({ rows, cols }) => {
          await current.ready;
          if (
            !current.closed &&
            !current.suspended &&
            (!logView || !current.exited) &&
            !current.replaying &&
            connection.current === current &&
            term.rows === rows &&
            term.cols === cols
          )
            await action(current.id, "resize", { rows, cols });
        },
        (reason) => {
          if (!current.closed) setError(session.ssh ? sshError(reason) : String(reason));
        },
      ),
    };
    connection.current = current;
    const onFrame = (payload: ArrayBuffer) => {
      if (current.closed || current.disconnected || connection.current !== current) return;
      let decoded;
      try {
        decoded = decodeTerminalFrame(payload);
      } catch (reason) {
        disconnect(current, reason);
        return;
      }
      const { data, ...event } = decoded;
      setActivityError(event.agent_activity_error ?? "");
      if (event.agent_state)
        agentStateRef.current(event.agent_state, event.reset, Array.isArray(event.agent_events));
      if (!event.reset)
        for (const activity of event.agent_events ?? []) agentEventRef.current?.(activity);
      if (event.foreground_agent !== undefined) detectedAgentRef.current(event.foreground_agent);
      if (event.error) {
        setError(event.error);
        if (!data.length && event.sequence === 0) {
          disconnect(current, event.error);
          return;
        }
      }
      // Replay at the saved dimensions before fitting, so wrapped output stays intact.
      if (event.reset) {
        current.replaying = true;
        current.replayViewport = null;
        fitLayout.current?.cancel();
        term.reset();
        term.resize(event.cols, event.rows);
      }
      const retainedViewport =
        logView && !followOutput.current ? term.buffer.active.viewportY : null;
      logData.current?.(new TextDecoder().decode(data));
      term.write(data, () => {
        if (current.closed || current.disconnected || connection.current !== current) return;
        if (event.reset) {
          current.replaying = false;
          // A resized host buffer can replay logs into scrollback and leave the screen blank.
          // 宿主缓冲区调整尺寸后，回放可能把日志放入滚动历史并留下空白屏幕。
          if (existingOnly && (!logView || followOutput.current))
            current.replayViewport = restoreTaskReplayViewport(term);
          fitLayout.current?.schedule();
        } else if (existingOnly && data.length && (!logView || followOutput.current)) {
          current.replayViewport = followTaskReplayViewport(term, current.replayViewport);
        }
        if (retainedViewport !== null) term.scrollToLine(retainedViewport);
        if (event.exited) {
          current.exited = true;
          term.options.disableStdin = true;
          setStatus("exited");
          if (!autoCloseAgent(session.agent, event.code, session.agentTerminal))
            term.writeln(tx("\r\n[会话已退出：{p0}]", { p0: event.code ?? tx("未知") }));
        }
        // Acknowledge after xterm consumes the bytes to keep output backpressure bounded.
        current.ready
          .then(() => {
            if (!current.closed && !current.disconnected)
              return action(current.id, "ack", { sequence: event.sequence });
          })
          .then(() => {
            // Close agent chats only after consuming and acknowledging their final output.
            // 仅在消费并确认最后的输出后关闭 Agent 聊天。
            if (
              event.exited &&
              autoCloseAgent(session.agent, event.code, session.agentTerminal) &&
              !event.error &&
              !current.closed &&
              !current.disconnected &&
              connection.current === current
            )
              return closeRef.current();
          })
          .catch((reason: unknown) => {
            disconnect(current, reason);
          });
      });
    };
    try {
      await openAttachment(
        current,
        {
          session,
          directory,
          rows: term.rows,
          cols: term.cols,
          allowSshCreate,
          existingOnly,
          takeCodexFork,
        },
        onFrame,
      );
      if (!current.closed && !current.disconnected && connection.current === current) {
        term.options.disableStdin = logView || current.exited;
        setStatus((value) => (value === "starting" ? "running" : value));
        if (activeRef.current) term.focus();
      }
    } catch (reason) {
      if (!current.closed && connection.current === current) {
        current.resize.dispose();
        connection.current = previous;
        setStatus(previous ? "disconnected" : "idle");
        setError(session.ssh ? sshError(reason) : String(reason));
      }
    }
  }

  useEffect(() => {
    if (closeRequest > 0) void close();
  }, [closeRequest]);

  async function close(replacement?: string) {
    const current = connection.current;
    if (current?.closed) return;
    if (!current) {
      onClosed();
      return;
    }
    setStatus("closing");
    statusCallback.current?.("closing");
    if (terminal.current) terminal.current.options.disableStdin = true;
    try {
      if (!(await closeProcess(current, session.id))) return;
      if (connection.current !== current) return;
      current.resize.dispose();
      connection.current = null;
      setStatus("idle");
      onClosed(replacement);
    } catch (reason) {
      if (connection.current !== current) return;
      current.closed = false;
      if (current.generation) {
        disconnect(current, reason);
        setStatus("disconnected");
        statusCallback.current?.("disconnected");
      } else {
        current.resize.dispose();
        connection.current = null;
        setStatus("idle");
        statusCallback.current?.("idle");
      }
      setError(session.ssh ? sshError(reason) : String(reason));
    }
  }

  const [changingAttachment, setChangingAttachment] = useState(false);
  async function suspend(value: boolean) {
    const current = connection.current,
      term = terminal.current;
    if (!current || current.closed || current.exited || changingAttachment || !term)
      return tx("请等待当前操作结束。");
    setChangingAttachment(true);
    const old = !!current.suspended;
    current.suspended = true;
    term.options.disableStdin = true;
    try {
      await current.queue;
      if (current.closed || current.exited) return;
      await action(current.id, value ? "suspend" : "resume");
      if (current.closed || current.exited || connection.current !== current) return;
      current.suspended = value;
      setStatus((before) =>
        before === "running" || before === "suspended" ? (value ? "suspended" : "running") : before,
      );
      if (!value) {
        term.options.disableStdin = false;
        current.resize.request({ rows: term.rows, cols: term.cols });
        if (activeRef.current) term.focus();
      }
    } catch (reason) {
      if (current.closed || current.exited || connection.current !== current) return;
      current.suspended = old;
      term.options.disableStdin = old;
      const message = session.ssh ? sshError(reason) : String(reason);
      setError(message);
      return message;
    } finally {
      setChangingAttachment(false);
    }
  }

  const changeAttachment = useRef(suspend);
  changeAttachment.current = suspend;
  useEffect(() => {
    if (!controls) return;
    const change = (value: boolean) => changeAttachment.current(value);
    controls.set(session.id, change);
    return () => {
      if (controls.get(session.id) === change) controls.delete(session.id);
    };
  }, [session.id, controls]);

  async function reconnect() {
    try {
      await reconnectAttachment(connection, detach, start);
    } catch (reason) {
      setError(session.ssh ? sshError(reason) : String(reason));
    }
  }

  async function restart() {
    if (session.ssh) {
      onSshRestart?.();
      return;
    }
    const current = connection.current;
    if (current?.exited) await close(crypto.randomUUID());
    else if (!current) await start();
  }

  return (
    <section
      data-session-id={session.id}
      className={`local-session session-panel${visible ? " visible" : ""}${active ? " active" : ""}`}
      aria-label={session.name}
      aria-hidden={!visible}
      inert={!visible}
      style={{
        left: `${position.x * 100}%`,
        top: `${position.y * 100}%`,
        width: `${position.width * 100}%`,
        height: `${position.height * 100}%`,
      }}
      onFocusCapture={onFocus}
      onPointerDown={onFocus}
      onWheelCapture={(event) => {
        if (logView && event.deltaY < 0) followLogs(false);
      }}
      onPointerDownCapture={(event) => {
        if (logView && (event.target as HTMLElement).classList.contains("xterm-viewport"))
          followLogs(false);
      }}
      onKeyDownCapture={(event) => {
        if (logView && (event.key === "PageUp" || (event.ctrlKey && event.key === "Home")))
          followLogs(false);
      }}
    >
      {dropEdge && <div className={`pane-drop-target ${dropEdge}`} aria-hidden="true" />}
      <div className="session-controls">
        <span
          className="session-directory"
          onPointerDown={onPaneDragStart}
          onMouseDown={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (existingOnly) return;
            if (event.button !== 1) return;
            event.preventDefault();
            event.stopPropagation();
            void close();
          }}
          title={`${session.name} — ${sessionDirectory}`}
        >
          {logView ? tx("运行日志") : session.name}
        </span>
        <span className="session-working-directory" title={sessionDirectory}>
          {logView ? session.name : sessionDirectory}
        </span>
        {logView && (
          <>
            <label className="python-log-follow">
              <input
                type="checkbox"
                checked={autoFollow}
                onChange={(event) => followLogs(event.target.checked)}
              />
              {tx("自动跟随")}
            </label>
            <button
              type="button"
              aria-label={tx("清空日志")}
              title={tx("清空日志")}
              onClick={() => {
                terminal.current?.clear();
                logHighlighting.current?.schedule();
              }}
            >
              {tx("清空日志")}
            </button>
            <button
              type="button"
              className="toolbar-icon-button"
              aria-label={tx("复制日志")}
              title={tx("复制日志")}
              onClick={() => void copyLogs()}
            >
              <ToolbarIcon name="copy" />
            </button>
          </>
        )}
        <DiagnoseTerminal capture={capture} />
        <div
          className="terminal-font-controls editor-font-controls"
          role="group"
          aria-label={tx("终端字号")}
        >
          <button
            type="button"
            title={tx("减小终端字号")}
            aria-label={tx("减小终端字号")}
            disabled={settings.fontSize <= 10}
            onClick={() => adjustFontSize(-1)}
          >
            {tx("A−")}
          </button>
          <output aria-live="polite">{tx("{p0} px", { p0: settings.fontSize })}</output>
          <button
            type="button"
            title={tx("增大终端字号")}
            aria-label={tx("增大终端字号")}
            disabled={settings.fontSize >= 32}
            onClick={() => adjustFontSize(1)}
          >
            {tx("A+")}
          </button>
        </div>
        <button
          className="toolbar-icon-button"
          aria-label={tx("搜索")}
          onClick={() => setSearchOpen((value) => !value)}
          title={
            tx("搜索 · ") +
            shortcutLabel(
              binding(settings, "terminalSearch", navigator.platform.startsWith("Mac")),
              navigator.platform.startsWith("Mac"),
            )
          }
        >
          <ToolbarIcon name="search" />
        </button>
        {session.issue && (
          <button
            className="toolbar-icon-button"
            aria-label={tx("关联条目 ↗")}
            title={session.issue.title}
            onClick={() =>
              void invoke("open_external", { url: session.issue?.url }).catch((reason) =>
                setError(String(reason)),
              )
            }
          >
            <ToolbarIcon name="link" />
          </button>
        )}
        {session.agent && !takeCodexFork && status === "running" ? (
          <span className="terminal-status">
            <AgentStatusIndicator state={agentState} />
          </span>
        ) : (
          <span
            className={`terminal-status ${status}`}
            role="img"
            aria-label={
              {
                idle: tx("启动失败"),
                starting: tx("正在启动"),
                running: tx("运行中"),
                exited: tx("已退出"),
                closing: tx("正在关闭"),
                disconnected: tx("已断开"),
                suspended: tx("会话已分离"),
              }[status]
            }
            title={
              {
                idle: tx("启动失败"),
                starting: tx("正在启动"),
                running: tx("运行中"),
                exited: tx("已退出"),
                closing: tx("正在关闭"),
                disconnected: tx("已断开"),
                suspended: tx("会话已分离"),
              }[status]
            }
          >
            <span />
          </span>
        )}
        {!existingOnly && !logView && (status === "running" || status === "suspended") && (
          <button
            type="button"
            className="toolbar-icon-button wb-terminal-action"
            aria-label={status === "running" ? tx("分离会话") : tx("重新连接")}
            title={status === "running" ? tx("分离会话并保留后台进程") : tx("重新连接")}
            disabled={changingAttachment}
            onClick={() => void suspend(status === "running")}
          >
            <WorkbenchIcon name={status === "running" ? "pause" : "play"} size={15} />
          </button>
        )}
        {status === "disconnected" && (
          <button
            className="toolbar-icon-button"
            aria-label={tx("重新连接")}
            onClick={() => void reconnect()}
            title={tx("重新连接")}
          >
            <ToolbarIcon name="restart" />
          </button>
        )}
        {!existingOnly && !takeCodexFork && (status === "idle" || status === "exited") && (
          <button
            className="toolbar-icon-button"
            aria-label={tx("重新启动")}
            onClick={() => void restart()}
            title={tx("重新启动")}
          >
            <ToolbarIcon name="restart" />
          </button>
        )}
      </div>
      {searchOpen && (
        <form
          className="terminal-search"
          onSubmit={(event) => {
            event.preventDefault();
            find();
          }}
        >
          <input
            ref={searchInput}
            aria-label={tx("搜索终端")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setSearchOpen(false);
                terminal.current?.focus();
              }
              if (event.key === "Enter" && event.shiftKey) {
                event.preventDefault();
                find(true);
              }
            }}
          />
          <button
            type="button"
            aria-pressed={matchCase}
            title={tx("区分大小写")}
            onClick={() => setMatchCase((value) => !value)}
          >
            Aa
          </button>
          <span aria-live="polite">
            {query ? `${matches.resultIndex + 1} / ${matches.resultCount}` : ""}
          </span>
          <button type="button" aria-label={tx("上一个匹配")} onClick={() => find(true)}>
            ↑
          </button>
          <button aria-label={tx("下一个匹配")}>↓</button>
          <button
            type="button"
            aria-label={tx("关闭搜索")}
            onClick={() => {
              setSearchOpen(false);
              terminal.current?.focus();
            }}
          >
            <ToolbarIcon name="close" />
          </button>
        </form>
      )}
      {(fontError || error || activityError) && (
        <p role="alert">{localizeMessage(fontError || error || activityError)}</p>
      )}
      <div ref={container} className="terminal" aria-label={tx("本地终端")} />
    </section>
  );
}
