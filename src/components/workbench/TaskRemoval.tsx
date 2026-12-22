import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { localizeMessage, tx } from "../../lib/i18n";
import { isBusy, isMergingTask } from "../../lib/workbench/context";
import type { Task } from "../../lib/workbench/types";
import { useDesk } from "./Bridge";
import { Btn, Sheet, Status } from "./Common";
import { Icon } from "./Icons";

export type TaskMenuAnchor = { id: string; button: HTMLButtonElement; x: number; y: number };

export function TaskMenu({
  anchor,
  close,
  remove,
}: {
  anchor: TaskMenuAnchor;
  close: () => void;
  remove: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    const rect = node.getBoundingClientRect();
    node.style.left = Math.max(6, Math.min(anchor.x, innerWidth - rect.width - 6)) + "px";
    node.style.top = Math.max(6, Math.min(anchor.y, innerHeight - rect.height - 6)) + "px";
    node.querySelector("button")?.focus({ preventScroll: true });
  }, [anchor]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [close]);
  return createPortal(
    <div
      className="context-menu wb-delete-menu"
      ref={ref}
      role="menu"
      aria-label={tx("任务操作")}
      onBlur={close}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
          anchor.button.focus();
        }
      }}
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          close();
          anchor.button.focus({ preventScroll: true });
          remove();
        }}
      >
        <Icon name="trash" size={15} />
        {tx("删除任务")}
      </button>
    </div>,
    document.body,
  );
}

export function TaskRemoval({
  tasks,
  close,
  done,
}: {
  tasks: Task[];
  close: () => void;
  done: () => void;
}) {
  const { store, host } = useDesk();
  const [cleanup, setCleanup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = tasks.filter(isBusy).length;
  const trees = tasks.filter((task) => task.path);
  const blocked = tasks.some(isMergingTask);
  const remove = async () => {
    if (busy || blocked || !tasks.length) return;
    setBusy(true);
    setError("");
    try {
      await store.removeTasks(tasks, cleanup);
      done();
    } catch (err) {
      setError(localizeMessage(err));
    } finally {
      if (cleanup) host.changed();
      setBusy(false);
    }
  };
  return (
    <Sheet
      title={tasks.length === 1 ? tx("删除任务") : tx("删除 {n} 项任务", { n: tasks.length })}
      close={close}
      busy={busy}
      footer={
        <>
          <Btn disabled={busy} data-autofocus onClick={close}>
            {tx("取消")}
          </Btn>
          <Btn
            tone="danger"
            icon="trash"
            disabled={busy || blocked || !tasks.length}
            onClick={() => void remove()}
          >
            {busy
              ? running
                ? tx("正在停止任务…")
                : tx("正在处理…")
              : running
                ? tx("停止并删除")
                : cleanup
                  ? tx("删除并清理")
                  : tx("删除记录")}
          </Btn>
        </>
      }
    >
      <div className="wb-delete-list wb-scroll">
        {tasks.map((t) => (
          <div key={t.id}>
            <div className="wb-row">
              <strong className="wb-truncate" title={t.goal}>
                {t.goal.split("\n")[0]}
              </strong>
              <span className="wb-fill" />
              <Status task={t} />
            </div>
            <code>
              {t.id.slice(0, 8)} · {t.branch}
            </code>
            {cleanup && t.path && <small>{t.path}</small>}
          </div>
        ))}
      </div>
      <p>{tx("任务记录、执行日志和关联的验收及拖拽报告将永久删除。项目记忆会保留。")}</p>
      {blocked ? (
        <p className="wb-caution">{tx("合入中的任务暂时无法删除，请先完成或取消合入。")}</p>
      ) : (
        running > 0 && (
          <p className="wb-caution">
            {tx("将先停止 {n} 项运行中的任务。无法确认停止时，保留全部记录。", { n: running })}
          </p>
        )
      )}
      {trees.length > 0 && (
        <label className="wb-check">
          <input
            type="checkbox"
            checked={cleanup}
            disabled={busy || blocked}
            onChange={(e) => {
              setCleanup(e.target.checked);
              setError("");
            }}
          />
          {tx("同时清理 {n} 个独立工作目录和对应的本地任务分支", { n: trees.length })}
        </label>
      )}
      {cleanup ? (
        <p className="wb-caution">
          {tx("仅清理列表中已绑定、无改动且已合入原目标分支的工作目录。清理不可撤销。")}
        </p>
      ) : (
        <small>{tx("保留 Git 分支和工作目录。目录已失效也可以删除记录。")}</small>
      )}
      {error && (
        <div className="wb-error-text" role="alert">
          {error}
        </div>
      )}
    </Sheet>
  );
}
