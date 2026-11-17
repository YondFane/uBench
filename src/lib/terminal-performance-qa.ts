import { displayLocalPath } from "./file-target.ts";

export interface TerminalLayoutTraceSnapshot {
  events: Record<string, unknown>[];
  encodedBytes: number;
  truncated: boolean;
}

export function createTerminalLayoutTrace(maximumEvents = 512, maximumBytes = 512 * 1024) {
  const events: Record<string, unknown>[] = [];
  let encodedBytes = 0;
  let truncated = false;
  return {
    record(produce: () => Record<string, unknown>) {
      if (truncated) return;
      if (events.length >= maximumEvents) {
        truncated = true;
        return;
      }
      const serialized = JSON.stringify(produce());
      const length = new TextEncoder().encode(serialized).byteLength;
      if (encodedBytes + length > maximumBytes) {
        truncated = true;
        return;
      }
      events.push(JSON.parse(serialized));
      encodedBytes += length;
    },
    snapshot(): TerminalLayoutTraceSnapshot {
      return { events: JSON.parse(JSON.stringify(events)), encodedBytes, truncated };
    },
  };
}

export interface TerminalViewportSnapshot {
  proposedColumns: number;
  proposedRows: number;
  viewportWidth: number;
  viewportHeight: number;
  screenWidth: number;
  screenHeight: number;
  cellWidth: number;
  cellHeight: number;
  backingScale: number;
}

export interface TerminalPerformanceSnapshot {
  text: string;
  frames: number;
  bytes: number;
  acknowledgedFrames: number;
  resets: number;
  sequence: string;
  lastAckMilliseconds: number;
  columns: number;
  rows: number;
  writable: boolean;
  receivedFrames: number;
  waitingToRender: boolean;
  largestFrameBytes: number;
  alternateScreen: boolean;
  layoutTrace?: TerminalLayoutTraceSnapshot;
  logicalText?: string;
  viewport?: TerminalViewportSnapshot;
  cursorLine: string;
  parserState?: {
    replaying: boolean;
    renderingFrame: boolean;
    closed: boolean;
    inputOwned: boolean | null;
    hostColumns: number | null;
    hostRows: number | null;
  };
}

export function terminalPerformanceGridAdjustment(
  viewport: TerminalViewportSnapshot,
  bounds: { width: number; height: number },
  target: { columns: number; rows: number },
) {
  return {
    width:
      viewport.proposedColumns !== target.columns
        ? bounds.width + (target.columns - viewport.proposedColumns + 0.25) * viewport.cellWidth
        : undefined,
    height:
      viewport.proposedRows !== target.rows
        ? bounds.height + (target.rows - viewport.proposedRows + 0.25) * viewport.cellHeight
        : undefined,
  };
}

export function terminalPerformanceGridReady(
  sample: TerminalPerformanceSnapshot,
  target: { columns: number; rows: number },
) {
  const state = sample.parserState;
  return (
    sample.columns === target.columns &&
    sample.rows === target.rows &&
    sample.viewport?.proposedColumns === target.columns &&
    sample.viewport.proposedRows === target.rows &&
    state?.hostColumns === target.columns &&
    state.hostRows === target.rows &&
    !state.replaying &&
    !state.renderingFrame &&
    !state.closed &&
    sample.writable &&
    sample.receivedFrames === sample.frames &&
    sample.frames === sample.acknowledgedFrames
  );
}

export function windowsPerformancePromptReady(
  snapshot:
    | Pick<TerminalPerformanceSnapshot, "cursorLine" | "writable" | "frames" | "acknowledgedFrames">
    | undefined,
  directory: string,
): boolean {
  return (
    !!snapshot &&
    snapshot.writable &&
    snapshot.frames === snapshot.acknowledgedFrames &&
    snapshot.cursorLine.toLowerCase() === (displayLocalPath(directory) + ">").toLowerCase()
  );
}

const probes = new Map<
  string,
  {
    read: (tailOnly?: boolean, measureViewport?: boolean) => TerminalPerformanceSnapshot;
    reconnect?: () => Promise<void>;
    delay?: (milliseconds: number) => void;
    pause?: (paused: boolean) => void;
  }
>();

export function registerTerminalPerformanceProbe(
  session: string,
  read: (tailOnly?: boolean, measureViewport?: boolean) => TerminalPerformanceSnapshot,
  reconnect?: () => Promise<void>,
  delay?: (milliseconds: number) => void,
  pause?: (paused: boolean) => void,
) {
  const probe = { read, reconnect, delay, pause };
  probes.set(session, probe);
  return () => {
    // A disposed older view must not remove the replacement view's probe.
    // 旧视图的清理不能移除替换视图的探针。
    if (probes.get(session) === probe) probes.delete(session);
  };
}

export function delayTerminalPerformanceConsumer(session: string, milliseconds: number) {
  const probe = probes.get(session);
  if (!probe?.delay || !Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > 1000)
    throw Error("Invalid measured consumer delay");
  probe.delay(milliseconds);
}

export function pauseTerminalPerformanceConsumer(session: string, paused: boolean) {
  const probe = probes.get(session);
  if (!probe?.pause) throw Error("Missing measured consumer pause control");
  probe.pause(paused);
}

export function terminalPerformanceSnapshot(
  session: string,
  tailOnly = false,
  measureViewport = false,
) {
  return probes.get(session)?.read(tailOnly, measureViewport);
}

export async function reconnectTerminalPerformanceProbe(session: string) {
  const probe = probes.get(session);
  if (!probe?.reconnect) throw Error("Measured terminal is no longer attached");
  await probe.reconnect();
}
