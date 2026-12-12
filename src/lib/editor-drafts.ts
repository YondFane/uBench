import { ChangeSet, Text } from "@codemirror/state";
import { useEffect, useState } from "react";

const maxDeltaLength = 65536;

export type DocumentEdit = {
  before: Text;
  doc: Text;
  changes: ChangeSet;
  separator: string;
  prefix?: string;
};

export function removeRecovery(key: string) {
  localStorage.removeItem(key);
  localStorage.removeItem(key + ".changes");
}

export function recoverText(key: string, base: string, anchor: unknown): string {
  if (typeof anchor !== "string") return base;
  const raw = localStorage.getItem(key + ".changes");
  if (!raw) return base;
  if (raw.length > maxDeltaLength) throw new RangeError("Invalid draft length");
  const delta = JSON.parse(raw);
  if (delta.anchor !== anchor) return base;
  if (
    !["\r\n", "\n", "\r"].includes(delta.separator) ||
    !["", "\uFEFF"].includes(delta.prefix) ||
    !base.startsWith(delta.prefix)
  )
    throw new RangeError("Invalid draft");
  const original = Text.of(base.slice(delta.prefix.length).split(/\r\n?|\n/));
  const changes = ChangeSet.fromJSON(delta.changes);
  // A failed disk save can leave a valid oversized draft. Limit growth to the stored delta.
  // 磁盘保存失败时，超限草稿仍有恢复价值。新增文本长度不能超过已存增量的长度。
  if (changes.length !== original.length || changes.newLength > original.length + raw.length)
    throw new RangeError("Invalid draft length");
  const doc = changes.apply(original);
  return delta.prefix + doc.sliceString(0, doc.length, delta.separator);
}

// Persist each edit immediately. Only materialize the full text for consumers at bounded intervals.
// 每次输入立即保存恢复信息，仅按有限频率为其他视图生成全文。
export class DraftBuffer {
  private base?: { key: string; anchor: string; doc: Text; changes?: ChangeSet };
  private pending?: () => void;
  private timer?: ReturnType<typeof setTimeout>;

  checkpoint(key: string, value: object | null, doc?: Text) {
    this.base = undefined;
    if (!value) {
      removeRecovery(key);
      return;
    }
    const anchor = doc ? crypto.randomUUID() : undefined;
    localStorage.setItem(key, JSON.stringify({ ...value, anchor }));
    localStorage.removeItem(key + ".changes");
    if (doc && anchor) this.base = { key, anchor, doc };
  }

  push(edit: DocumentEdit, publish: (text: string, checkpoint: boolean) => void) {
    const { before, doc, changes, separator, prefix = "" } = edit;
    const materialize = () => prefix + doc.sliceString(0, doc.length, separator);
    const base = this.base;
    if (base?.doc === before) {
      const composed = base.changes ? base.changes.compose(changes) : changes;
      const delta = JSON.stringify({
        anchor: base.anchor,
        separator,
        prefix,
        changes: composed.toJSON(),
      });
      if (delta.length <= maxDeltaLength) {
        let written = false;
        try {
          localStorage.setItem(base.key + ".changes", delta);
          written = true;
        } catch {
          // A full checkpoint can still succeed after a quota error on the separate delta.
          // 增量写入超过配额时，覆盖原有完整草稿仍可能成功。
        }
        if (written) {
          base.changes = composed;
          base.doc = doc;
          this.pending = () => publish(materialize(), false);
          this.timer ??= setTimeout(() => this.flush(), 150);
          return;
        }
      }
    }
    this.cancel();
    publish(materialize(), true);
  }

  flush() {
    const publish = this.pending;
    this.cancel();
    publish?.();
  }

  cancel() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
  }
}

export function useDraftBuffer() {
  const [buffer] = useState(() => new DraftBuffer());
  useEffect(() => () => buffer.cancel(), [buffer]);
  return buffer;
}
