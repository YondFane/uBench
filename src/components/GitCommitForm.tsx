import { useId, useRef } from "react";
import { localizeMessage, tx } from "../lib/i18n";
import type { GitCommitDraft } from "../lib/git-commit";

export function GitCommitForm({
  draft,
  branch,
  busy,
  blocked,
  onToggle,
  onMessage,
  onSubmit,
  onSync,
}: {
  draft: GitCommitDraft;
  branch: string;
  busy: boolean;
  blocked: string;
  onToggle: () => void;
  onMessage: (message: string) => void;
  onSubmit: () => void;
  onSync: () => void;
}) {
  const body = useId();
  const message = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const count = draft.choices.size;
  const indexError = draft.result?.index_error;
  const mixed = [...draft.choices.values()].some(
    ({ change, version }) => version === "working" && change.index !== " " && change.index !== "?",
  );
  return (
    <section className="git-commit-panel" aria-label={tx("本地提交")}>
      <button
        ref={toggle}
        type="button"
        className="git-commit-toggle"
        aria-expanded={draft.expanded}
        aria-controls={body}
        onClick={onToggle}
      >
        <span className="git-change-chevron" aria-hidden="true">
          {draft.expanded ? "▾" : "▴"}
        </span>
        <strong>{tx("提交")}</strong>
        <span className="git-commit-count">{tx("已选 {p0} 个文件", { p0: count })}</span>
      </button>
      {draft.expanded && (
        <form
          id={body}
          className="git-commit-form"
          aria-busy={busy}
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.stopPropagation();
              onToggle();
              toggle.current?.focus();
            }
          }}
        >
          <label htmlFor={message}>{tx("提交信息")}</label>
          <textarea
            id={message}
            rows={3}
            autoFocus
            disabled={busy || !!indexError}
            value={draft.message}
            placeholder={tx("输入提交信息…")}
            onChange={(event) => onMessage(event.target.value)}
          />
          {mixed && <p className="muted">{tx("工作目录版本包含该文件当前的全部磁盘内容。")}</p>}
          {draft.result && (
            <p role="status" className="git-commit-result">
              {tx("已提交 {p0}", { p0: draft.result.oid.slice(0, 8) })}
              {indexError && (
                <span className="muted">
                  {tx("暂存区同步失败：{p0}", { p0: localizeMessage(indexError) })}
                </span>
              )}
            </p>
          )}
          {(draft.error || blocked) && (
            <p className="git-commit-error" role={draft.error ? "alert" : "status"}>
              {draft.error ? localizeMessage(draft.error) : blocked}
            </p>
          )}
          <div className="git-commit-controls">
            <span title={branch} className="git-commit-branch">
              {branch}
            </span>
            {indexError ? (
              <button type="button" className="primary" disabled={busy} onClick={onSync}>
                {busy ? tx("正在同步暂存区…") : tx("重试同步暂存区")}
              </button>
            ) : (
              <button
                type="submit"
                className="primary"
                disabled={busy || !!blocked || !count || !draft.message.trim()}
              >
                {busy ? tx("正在提交…") : tx("提交 {p0} 个文件", { p0: count })}
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
