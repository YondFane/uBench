import type { IBufferCell, IBufferLine, IMarker, Terminal } from "@xterm/xterm";
import type { RunLanguage } from "./run-tabs";
import type { Theme } from "./themes";

type LogTone = "muted" | "info" | "warning" | "error" | "address";
type LogSpan = { start: number; end: number; tone: LogTone };
type CellColor = { x: number; width: number; foregroundColor: string };

const timestamp =
  /^(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?|\[\d{2}\/[A-Za-z]{3}\/\d{4} \d{2}:\d{2}:\d{2}\]|\d{1,2}:\d{2}:\d{2}(?: [AP]M)?)(?=\s)/;
const level =
  /^\s*(?:[✘×⚠]\s*)?\[?(?<level>TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\]?(?=\s|:|$)/di;
const frontendTool = /^\s*(?:\[(?:vite|webpack|esbuild|nuxt)\]|npm(?=\s))(?:\s+\([\w-]+\))?/i;
const springContext = /^\s+\d+\s+---\s+(?:\[[^\]\r\n]*\]\s*)*[\w.$]+(?=\s*:)/;
const javaException =
  /^\s*(?:Caused by:\s*|Suppressed:\s*|Exception in thread "[^"]*"\s*)?(?:[\w$]+\.)*\w*(?:Exception|Error|Throwable)(?=[:\s]|$)/;
const pythonException =
  /^(?:Traceback \(most recent call last\):|(?:[\w]+\.)*\w*(?:Error|Exception|Interrupt|Exit)(?=:|$))/;

export function taskLogSpans(text: string, language: RunLanguage): LogSpan[] {
  const spans: LogSpan[] = [];
  const stamp = timestamp.exec(text)?.[0];
  const offset = stamp?.length ?? 0;
  if (stamp) spans.push({ start: 0, end: offset, tone: "muted" });

  const tool = language === "frontend" ? frontendTool.exec(text.slice(offset))?.[0] : undefined;
  const prefix = offset + (tool?.length ?? 0);
  if (tool) spans.push({ start: offset, end: prefix, tone: "muted" });
  const message = text.slice(prefix);
  const match = level.exec(message);
  const index = match?.indices?.groups?.level;
  if (match && index) {
    const value = match[1].toUpperCase();
    const tone =
      value === "INFO"
        ? "info"
        : value.startsWith("WARN")
          ? "warning"
          : value === "DEBUG" || value === "TRACE"
            ? "muted"
            : "error";
    spans.push({ start: prefix + index[0], end: prefix + index[1], tone });
    const end = prefix + match[0].length;
    const context = language === "java" && stamp && springContext.exec(text.slice(end))?.[0];
    if (context) spans.push({ start: end, end: end + context.length, tone: "muted" });
  } else {
    const exception = (language === "java" ? javaException : pythonException).exec(message)?.[0];
    const viteError = tool && /(?:Pre-transform|Internal server) error(?=:)/i.exec(message);
    if (exception) spans.push({ start: prefix, end: prefix + exception.length, tone: "error" });
    else if (viteError) {
      const start = prefix + viteError.index;
      spans.push({ start, end: start + viteError[0].length, tone: "error" });
    }
  }

  for (const address of text.matchAll(
    /\bhttps?:\/\/(?:\[[\da-f:]+\]|[\w.-]+)(?::\d+)?(?:[\/?#][^\s<>"']*)?/gi,
  )) {
    const length = address[0].replace(/[),.;]+$/, "").length;
    spans.push({ start: address.index, end: address.index + length, tone: "address" });
  }
  return spans.sort((left, right) => left.start - right.start);
}

function cellColors(
  line: IBufferLine,
  columns: number,
  offset: number,
  cell: IBufferCell,
  spans: readonly LogSpan[],
  palette: Record<LogTone, string>,
) {
  const colors: CellColor[] = [];
  let spanIndex = 0;
  for (let x = 0; x < Math.min(columns, line.length) && spanIndex < spans.length;) {
    const value = line.getCell(x, cell);
    if (!value) break;
    const width = value.getWidth() || 1;
    while (spanIndex < spans.length && spans[spanIndex].end <= offset) spanIndex++;
    const span = spans[spanIndex];
    if (
      span &&
      offset >= span.start &&
      value.isFgDefault() &&
      value.isBgDefault() &&
      !value.isInverse() &&
      !value.isInvisible()
    ) {
      const foregroundColor = palette[span.tone];
      const previous = colors.at(-1);
      if (previous?.foregroundColor === foregroundColor && previous.x + previous.width === x)
        previous.width += width;
      else colors.push({ x, width, foregroundColor });
    }
    offset += value.getChars().length || 1;
    x += width;
  }
  return colors;
}

const maximumRecordColumns = 8192;
function visibleColors(
  terminal: Terminal,
  language: RunLanguage,
  palette: Record<LogTone, string>,
) {
  const buffer = terminal.buffer.active;
  const desired = new Map<number, CellColor[]>();
  if (buffer.type !== "normal") return desired;
  const { cols, rows } = terminal;
  const first = buffer.viewportY;
  const end = Math.min(buffer.length, first + rows);
  const maxRows = Math.max(1, Math.floor(maximumRecordColumns / Math.max(1, cols)));
  const cell = buffer.getNullCell();
  let row = first;
  while (row > Math.max(0, first - maxRows + 1) && buffer.getLine(row)?.isWrapped) row--;
  while (row < end) {
    const firstLine = buffer.getLine(row);
    if (!firstLine) break;
    const visible: { row: number; offset: number; line: IBufferLine; length: number }[] = [];
    let text = "";
    let line: IBufferLine | undefined = firstLine;
    for (let count = 0; line && count < maxRows; count++) {
      const next = buffer.getLine(row + 1);
      const wrap = next?.isWrapped;
      const content = line.translateToString(!wrap, 0, cols);
      if (row >= first && row < end)
        visible.push({ row, offset: text.length, line, length: content.length });
      text += content;
      row++;
      line = wrap ? next : undefined;
    }
    if (firstLine.isWrapped || !visible.length) continue;
    const spans = taskLogSpans(text, language);
    for (const part of visible) {
      const matched = spans.filter(
        (span) => span.start < part.offset + part.length && span.end > part.offset,
      );
      if (!matched.length) continue;
      const colors = cellColors(part.line, cols, part.offset, cell, matched, palette);
      if (colors.length) desired.set(part.row, colors);
    }
  }
  return desired;
}

export function attachTaskLogHighlighting(terminal: Terminal, language: RunLanguage) {
  const decorated = new Map<IMarker, string>();
  let palette: Record<LogTone, string> | undefined;
  let visible = false;
  let frame: number | undefined;
  function render() {
    frame = undefined;
    if (!visible || !palette) return;
    const colors = visibleColors(terminal, language, palette);
    for (const [marker, previous] of decorated) {
      const next = colors.get(marker.line);
      if (!marker.isDisposed && next && previous === JSON.stringify(next)) {
        colors.delete(marker.line);
      } else {
        marker.dispose();
        decorated.delete(marker);
      }
    }
    const { baseY, cursorY } = terminal.buffer.active;
    for (const [row, ranges] of colors) {
      const marker = terminal.registerMarker(row - baseY - cursorY);
      if (!marker) continue;
      for (const range of ranges) terminal.registerDecoration({ marker, ...range });
      decorated.set(marker, JSON.stringify(ranges));
    }
  }
  function schedule() {
    if (visible && frame === undefined) frame = requestAnimationFrame(render);
  }
  function clear() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    for (const marker of decorated.keys()) marker.dispose();
    decorated.clear();
  }
  const subscriptions = [
    terminal.onWriteParsed(schedule),
    terminal.onScroll(schedule),
    terminal.onResize(schedule),
    terminal.buffer.onBufferChange(schedule),
  ];
  return {
    setTheme(theme: Theme) {
      palette = {
        muted: theme.brightBlack,
        info: theme.cyan,
        warning: theme.yellow,
        error: theme.red,
        address: theme.green,
      };
      schedule();
    },
    setVisible(value: boolean) {
      visible = value;
      if (value) schedule();
      else clear();
    },
    schedule,
    dispose() {
      clear();
      subscriptions.forEach((subscription) => subscription.dispose());
    },
  };
}
