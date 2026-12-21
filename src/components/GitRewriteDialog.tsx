import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { localizeMessage, tx } from "../lib/i18n";

export type ResetMode = "soft" | "mixed" | "hard";
export type ResetTarget = { reference: string; head: string; commit: string };
export type ResetPreview = {
  root: string;
  target: ResetTarget;
  removed: number;
  hard_block: string | null;
  changed_paths: string[];
};
export type ResetResult = { backup: string; upstream: boolean };
export type PushSource = { reference: string; oid: string };

type PushPreview = {
  target: {
    root: string;
    local_reference: string;
    local_oid: string;
    remote: string;
    remote_reference: string;
    remote_oid: string;
    destination_id: string;
  };
  removed: number;
  commits: string[];
};

const branchName = (reference: string) => reference.replace(/^refs\/heads\//, "");
export const shortCommit = (oid: string) => oid.slice(0, 8);

function usePreview<T>(load: (attempt: number) => Promise<T>) {
  const [state, setState] = useState<{ value?: T; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    setState({});
    void load(attempt).then(
      (value) => {
        if (!disposed) setState({ value });
      },
      (error) => {
        if (!disposed) setState({ error: String(error) });
      },
    );
    return () => {
      disposed = true;
    };
  }, [load, attempt]);
  return {
    ...state,
    reload: () => {
      setState({});
      setAttempt((value) => value + 1);
    },
  };
}

function RewriteDialog({
  title,
  busy,
  onClose,
  children,
}: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={id}
      className="name-dialog git-rewrite-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>,
    document.body,
  );
}

export type PickPreview = { root: string; target: ResetTarget; paths: string[]; subject: string };
export function GitPickDialog({
  directory,
  target,
  hasDraft,
  onPick,
  onClose,
}: {
  directory: string;
  target: ResetTarget;
  hasDraft: (root: string) => boolean;
  onPick: (item: PickPreview) => void;
  onClose: () => void;
}) {
  const load = useCallback(
    () => invoke<PickPreview>("git_pick_preview", { directory, target }),
    [directory, target],
  );
  const { value, error } = usePreview(load);
  const dirty = !!value && hasDraft(value.root);
  return (
    <RewriteDialog title={tx("拣选提交")} onClose={onClose}>
      <div className="git-rewrite-target">
        <strong>{branchName(target.reference)}</strong>
        <code title={target.head}>{shortCommit(target.head)}</code>
      </div>
      <p>
        {tx(
          "把 {hash} 的改动应用到当前分支并新建本地提交。若有冲突，请在冲突编辑器中继续或中止。",
          { hash: shortCommit(target.commit) },
        )}
      </p>
      {error ? (
        <p className="git-rewrite-warning" role="alert">
          {localizeMessage(error)}
        </p>
      ) : value ? (
        <>
          <strong>{value.subject}</strong>
          <p>{tx("提交涉及 {n} 个文件", { n: value.paths.length })}</p>
          <pre className="git-pick-paths">{value.paths.join("\n")}</pre>
          {dirty && (
            <p className="git-rewrite-warning" role="alert">
              {tx("请先保存或关闭未保存的文件。")}
            </p>
          )}
        </>
      ) : (
        <p role="status">{tx("正在检查工作目录…")}</p>
      )}
      <div className="git-rollback-actions">
        <button type="button" autoFocus onClick={onClose}>
          {tx("取消")}
        </button>
        <button
          className="primary"
          type="button"
          disabled={!value || dirty}
          onClick={() => value && onPick(value)}
        >
          {tx("确认拣选")}
        </button>
      </div>
    </RewriteDialog>
  );
}

export function GitResetDialog({
  directory,
  target,
  hasDraft,
  onReset,
  onClose,
}: {
  directory: string;
  target: ResetTarget;
  hasDraft: (root: string) => boolean;
  onReset: (preview: ResetPreview, mode: ResetMode) => void;
  onClose: () => void;
}) {
  const load = useCallback(
    () => invoke<ResetPreview>("git_reset_preview", { directory, target }),
    [directory, target],
  );
  const { value, error } = usePreview(load);
  const [mode, setMode] = useState<ResetMode>("mixed");
  const hardBlocked =
    value &&
    (value.hard_block
      ? localizeMessage(value.hard_block)
      : hasDraft(value.root)
        ? tx("此工作目录有未保存的文件，无法硬重置。")
        : "");
  const modes = [
    { mode: "soft", label: tx("软重置"), detail: tx("保留暂存区和工作目录。") },
    { mode: "mixed", label: tx("混合重置"), detail: tx("保留工作目录，取消全部暂存。") },
    { mode: "hard", label: tx("硬重置"), detail: tx("将暂存区和工作目录恢复到目标提交。") },
  ] as const;
  return (
    <RewriteDialog title={tx("重置当前分支")} onClose={onClose}>
      <div className="git-rewrite-target">
        <strong>{branchName(target.reference)}</strong>
        <code title={`${target.head} → ${target.commit}`}>
          {shortCommit(target.head)} → {shortCommit(target.commit)}
        </code>
      </div>
      {error ? (
        <p role="alert" className="git-rewrite-warning">
          {localizeMessage(error)}
        </p>
      ) : value ? (
        <>
          <p>{tx("将从本地分支历史移出 {p0} 个提交。", { p0: value.removed })}</p>
          <fieldset className="git-reset-modes" aria-label={tx("重置方式")}>
            {modes.map((choice) => (
              <label className="git-rewrite-choice" key={choice.mode}>
                <input
                  type="radio"
                  name="git-reset-mode"
                  checked={mode === choice.mode}
                  disabled={choice.mode === "hard" && !!hardBlocked}
                  onChange={() => setMode(choice.mode)}
                />
                <span>
                  <strong>{choice.label}</strong>
                  <small>
                    {choice.mode === "hard" && hardBlocked ? hardBlocked : choice.detail}
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
          <p>{tx("重置前会创建本地备份分支。")}</p>
        </>
      ) : (
        <p role="status">{tx("正在检查重置目标…")}</p>
      )}
      <div className="git-rollback-actions">
        <button type="button" autoFocus onClick={onClose}>
          {tx("取消")}
        </button>
        <button
          type="button"
          className={mode === "hard" ? "git-rewrite-destructive" : undefined}
          disabled={!value || (mode === "hard" && !!hardBlocked)}
          onClick={() => {
            if (value) onReset(value, mode);
          }}
        >
          {mode === "hard" ? tx("硬重置本地分支") : tx("重置本地分支")}
        </button>
      </div>
    </RewriteDialog>
  );
}

export function GitForcePushDialog({
  directory,
  source,
  onBusyChange,
  onChanged,
  onSuccess,
  onClose,
}: {
  directory: string;
  source: PushSource;
  onBusyChange?: (busy: boolean) => void;
  onChanged?: () => void;
  onSuccess: (message: string) => void;
  onClose: () => void;
}) {
  const load = useCallback(
    (attempt: number) =>
      invoke<PushPreview>("git_force_push_preview", {
        directory,
        reference: source.reference,
        oid: attempt === 0 ? source.oid : null,
      }),
    [directory, source],
  );
  const { value, error, reload } = usePreview(load);
  const [confirmed, setConfirmed] = useState(false);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const remote = value && `${value.target.remote}/${branchName(value.target.remote_reference)}`;
  const force = !!value?.removed;
  const upToDate = value && value.target.local_oid === value.target.remote_oid;

  async function push() {
    if (!value || sending.current || failure || upToDate || (force && !confirmed)) return;
    sending.current = true;
    setBusy(true);
    onBusyChange?.(true);
    try {
      await invoke("git_force_push_apply", { directory, target: value.target, force });
      onSuccess(tx("已推送到 {p0}。", { p0: remote ?? "" }));
      onClose();
    } catch (reason) {
      setFailure(String(reason));
      setConfirmed(false);
    } finally {
      sending.current = false;
      setBusy(false);
      onBusyChange?.(false);
      onChanged?.();
    }
  }

  return (
    <RewriteDialog
      title={tx(force || !value ? "强制推送" : "推送分支")}
      busy={busy}
      onClose={onClose}
    >
      <div className="git-rewrite-target">
        <strong>
          {branchName(source.reference)}
          {remote && ` → ${remote}`}
        </strong>
      </div>
      {value ? (
        <>
          <dl className="git-push-commits">
            <dt>{tx("远端当前")}</dt>
            <dd>
              <code title={value.target.remote_oid}>{shortCommit(value.target.remote_oid)}</code>
            </dd>
            <dt>{tx("推送后")}</dt>
            <dd>
              <code title={value.target.local_oid}>{shortCommit(value.target.local_oid)}</code>
            </dd>
          </dl>
          {force ? (
            <>
              <div className="git-rewrite-warning">
                <strong>{tx("将从远端分支历史移出 {p0} 个提交。", { p0: value.removed })}</strong>
                <p>{tx("远端分支与预览不一致时，推送会被拒绝。")}</p>
                {value.commits.length > 0 && (
                  <ul>
                    {value.commits.map((commit, index) => (
                      <li key={index} title={commit}>
                        {commit}
                      </li>
                    ))}
                  </ul>
                )}
                {value.removed > value.commits.length && (
                  <p>{tx("另有 {p0} 个提交。", { p0: value.removed - value.commits.length })}</p>
                )}
              </div>
              <label className="git-rewrite-choice">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy || !!failure}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                <span>{tx("我确认要改写该远端分支的历史。")}</span>
              </label>
            </>
          ) : (
            <p>{upToDate ? tx("本地和远端已同步。") : tx("此分支可以普通推送。")}</p>
          )}
        </>
      ) : (
        !error && <p role="status">{tx("正在检查推送目标…")}</p>
      )}
      {(error || failure) && (
        <p role="alert" className="git-rewrite-warning">
          {localizeMessage(error || failure)}
        </p>
      )}
      {busy && <p role="status">{tx("正在执行 Git 操作…")}</p>}
      <div className="git-rollback-actions">
        <button type="button" autoFocus disabled={busy} onClick={onClose}>
          {tx("取消")}
        </button>
        {error || failure ? (
          <button
            type="button"
            onClick={() => {
              setFailure("");
              setConfirmed(false);
              reload();
            }}
          >
            {tx("重新预览")}
          </button>
        ) : (
          <button
            type="button"
            className={force ? "git-rewrite-destructive" : undefined}
            disabled={!value || busy || !!upToDate || (force && !confirmed)}
            onClick={() => void push()}
          >
            {tx(force || !value ? "强制推送" : "推送分支")}
          </button>
        )}
      </div>
    </RewriteDialog>
  );
}
