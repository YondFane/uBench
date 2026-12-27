export interface HistoryState<T> {
  items: T[];
  loading: boolean;
  more: boolean;
  truncated?: boolean;
  error: string;
}

/** Formats a commit timestamp with enough precision to distinguish nearby commits. */
export function formatCommitTimestamp(timestamp: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "medium",
    hour12: false,
  }).format(new Date(timestamp));
}

export interface HistoryPage<T, Cursor> {
  items: T[];
  next: Cursor | null;
  truncated?: boolean;
}

export class HistoryPager<T extends { id: string }, Cursor = number> {
  state: HistoryState<T> = { items: [], loading: false, more: true, error: "" };
  private generation = 0;
  private pending?: AbortController;
  private seen = new Set<string>();
  private cursor: Cursor | null = null;

  invalidate() {
    this.generation++;
    this.pending?.abort();
    this.pending = undefined;
    this.state = { ...this.state, loading: false };
  }

  load(
    this: HistoryPager<T, number>,
    fetchPage: (skip: number) => Promise<T[]>,
    publish: (state: HistoryState<T>) => void,
    reset = false,
  ): Promise<void> {
    return this.loadPage(
      async (cursor) => {
        const offset = cursor ?? 0;
        const items = await fetchPage(offset);
        return { items, next: items.length === 100 ? offset + items.length : null };
      },
      publish,
      reset,
    );
  }

  async loadPage(
    fetchPage: (cursor: Cursor | null, signal: AbortSignal) => Promise<HistoryPage<T, Cursor>>,
    publish: (state: HistoryState<T>) => void,
    reset = false,
  ): Promise<void> {
    if (!reset && (this.state.loading || !this.state.more)) return;
    const generation = ++this.generation;
    this.pending?.abort();
    const controller = new AbortController();
    this.pending = controller;
    if (reset) {
      this.cursor = null;
      this.seen.clear();
      this.state = { items: [], loading: false, more: true, error: "" };
    }
    this.state = { ...this.state, loading: true, error: "" };
    publish(this.state);
    try {
      const page = await fetchPage(this.cursor, controller.signal);
      if (generation !== this.generation) return;
      // New commits can shift page boundaries between requests; keep each commit once.
      const items = [...this.state.items];
      for (const item of page.items) {
        if (!this.seen.has(item.id)) items.push(item);
        this.seen.add(item.id);
      }
      this.cursor = page.next;
      this.state = {
        items,
        more: page.next !== null,
        loading: false,
        error: "",
        ...(page.truncated ? { truncated: true } : {}),
      };
    } catch (reason) {
      if (generation !== this.generation) return;
      this.state = { ...this.state, error: String(reason) };
    } finally {
      if (generation === this.generation) {
        this.pending = undefined;
        this.state = { ...this.state, loading: false };
        publish(this.state);
      }
    }
  }
}

export interface GraphCommit {
  id: string;
  parents: string[];
}

export type HistoryMode = "topo" | "linear" | "first";
export interface GraphRow {
  lane: number;
  color: number;
  incoming: boolean;
  width: number;
  continuations: { from: number; to: number; color: number }[];
  parents: { lane: number; color: number }[];
  up: string[];
  down: string[];
}

const longEdge = 30;
const blockSize = 64;
type Lane = { id: string; color: number };
type Frontier = { lanes: Lane[]; nextColor: number };

export class CommitGraphLayout {
  private items: readonly GraphCommit[] = [];
  private positions = new Map<string, number>();
  private projected: string[][] = [];
  private incoming = new Map<string, string[]>();
  private checkpoints = new Map<number, Frontier>();
  private blocks = new Map<number, GraphRow[]>();
  private main?: string;
  private reachable = new Set<string>();
  private mode: HistoryMode;
  private expanded: boolean;
  private more = false;
  reserve = 1;

  constructor(mode: HistoryMode = "topo", expanded = false) {
    this.mode = mode;
    this.expanded = expanded;
  }

  indexOf(id: string) {
    return this.positions.get(id);
  }

  // Follow only the contiguous incoming history. An unrelated tip starts its own track.
  // 只串联连续的合入历史。遇到无关的分支顶端时保留独立轨道。
  private project(i: number) {
    const { id, parents } = this.items[i];
    if (this.mode === "first") return parents.slice(0, 1);
    if (this.mode !== "linear") return parents;
    const next = this.items[i + 1].id;
    if (id === this.main || !this.reachable.delete(id)) {
      this.main = undefined;
      this.reachable.clear();
    }
    if (!this.main && parents.length > 1 && parents.slice(1).includes(next)) this.main = parents[0];
    if (this.main) {
      for (const parent of parents) this.reachable.add(parent);
      if (this.reachable.has(next)) return [next];
      this.main = undefined;
      this.reachable.clear();
    }
    return parents;
  }

  update(items: readonly GraphCommit[], more = false): this {
    if (items === this.items && this.more === more) return this;
    this.more = more;
    const old = this.items.length;
    if (
      old &&
      (items.length < old || items[0] !== this.items[0] || items[old - 1] !== this.items[old - 1])
    ) {
      this.positions.clear();
      this.incoming.clear();
      this.projected = [];
      this.main = undefined;
      this.reachable.clear();
      this.items = [];
      this.checkpoints.clear();
      this.blocks.clear();
      return this.update(items, more);
    }
    this.items = items;
    for (let i = old; i < items.length; i++) this.positions.set(items[i].id, i);
    // Leave the last projection open until the next page supplies its successor.
    // 保留最后一行，等下一页提供后继行后再确定展示关系。
    for (let i = this.projected.length; i + 1 < items.length; i++) {
      const parents = [...new Set(this.project(i))];
      this.projected.push(parents);
    }
    // An unresolved edge near the old tail may become a long edge as more rows arrive.
    // 旧页末尾未解析的连线可能随新行到达而变成长线。
    const start = Math.max(0, old - longEdge + 1);
    const boundary = start - (start % blockSize);
    for (const key of this.blocks.keys()) if (key >= boundary) this.blocks.delete(key);
    for (let key = boundary + blockSize; this.checkpoints.has(key); key += blockSize)
      this.checkpoints.delete(key);
    if (!this.expanded) {
      for (let i = Math.max(0, old - longEdge + 1); i + longEdge <= items.length; i++) {
        for (const id of this.projected[i]) {
          if ((this.positions.get(id) ?? items.length) - i < longEdge) continue;
          const children = this.incoming.get(id) ?? [];
          children.push(items[i].id);
          this.incoming.set(id, children);
        }
      }
    }
    if (boundary === 0) {
      const sample = this.block(0);
      this.reserve = sample.length
        ? Math.min(
            6,
            Math.round(
              sample.reduce((sum, row) => sum + Math.min(row.width, 6), 0) / sample.length,
            ),
          )
        : 1;
    }
    return this;
  }

  row(index: number): GraphRow {
    return this.block(index - (index % blockSize))[index % blockSize];
  }

  private block(start: number) {
    const cached = this.blocks.get(start);
    if (cached) return cached;
    let base = start;
    while (base && !this.checkpoints.has(base)) base -= blockSize;
    const saved = this.checkpoints.get(base);
    const state: Frontier = { lanes: saved?.lanes.slice() ?? [], nextColor: saved?.nextColor ?? 0 };
    const rows: GraphRow[] = [];
    const end = Math.min(this.items.length, start + blockSize);
    for (let i = base; i < end; i++) {
      const row = this.advance(i, state);
      if (i >= start) rows.push(row);
      if ((i + 1) % blockSize === 0)
        this.checkpoints.set(i + 1, { ...state, lanes: state.lanes.slice() });
    }
    // Checkpoints are compact. Keep detailed SVG paths for only a few viewports.
    // 检查点只存轨道状态，仅为最近的几个视口保留 SVG 路径明细。
    if (this.blocks.size >= 4) this.blocks.delete(this.blocks.keys().next().value!);
    this.blocks.set(start, rows);
    return rows;
  }

  private advance(i: number, state: Frontier): GraphRow {
    const commit = this.items[i];
    const lanes = state.lanes;
    let lane = lanes.findIndex((item) => item.id === commit.id);
    const incoming = lane >= 0;
    if (!incoming) {
      lane = lanes.length;
      lanes.push({ id: commit.id, color: state.nextColor++ });
    }
    const color = lanes[lane].color;
    const before = lanes.slice();
    lanes.splice(lane, 1);
    const down: string[] = [];
    const visible: string[] = [];
    const parents = this.projected[i] ?? [
      ...new Set(this.mode === "first" ? commit.parents.slice(0, 1) : commit.parents),
    ];
    const existing = new Set(lanes.map((item) => item.id));
    for (const id of parents) {
      const destination = this.positions.get(id);
      if (
        !this.expanded &&
        ((destination ?? this.items.length) - i >= longEdge ||
          (destination === undefined && this.more && i + 1 < this.items.length))
      ) {
        down.push(id);
        continue;
      }
      if (!existing.has(id)) {
        const reuse = visible.length === 0;
        lanes.splice(reuse ? lane : lanes.length, 0, {
          id,
          color: reuse ? color : state.nextColor++,
        });
        existing.add(id);
      }
      visible.push(id);
    }
    const targets = new Map(lanes.map((item, index) => [item.id, index]));
    const continuations: GraphRow["continuations"] = [];
    before.forEach((item, from) => {
      if (from !== lane) continuations.push({ from, to: targets.get(item.id)!, color: item.color });
    });
    return {
      lane,
      color,
      incoming,
      width: Math.max(before.length, lanes.length),
      continuations,
      parents: visible.map((id) => {
        const target = targets.get(id)!;
        return { lane: target, color: lanes[target].color };
      }),
      up: this.incoming.get(commit.id) ?? [],
      down,
    };
  }
}

export function commitGraph(commits: GraphCommit[]): GraphRow[] {
  const graph = new CommitGraphLayout().update(commits);
  return commits.map((_, i) => graph.row(i));
}
