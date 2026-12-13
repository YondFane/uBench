import { useEffect, useRef } from "react";
import { displayLocalPath } from "../lib/file-target";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";

export function WorktreeUnlockDialog({
  project,
  path,
  orca,
  cancel,
  confirm,
}: {
  project: string;
  path: string;
  orca: boolean;
  cancel: () => void;
  confirm: () => void;
}) {
  useUiLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancelButton.current?.focus();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="worktree-unlock-dialog"
      aria-labelledby="worktree-unlock-title"
      aria-describedby="worktree-unlock-message"
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      <h2 id="worktree-unlock-title">{tx("清理已锁定的 Worktree")}</h2>
      <p>{tx("此 Worktree 的目录已不存在，但 Git 仍保留锁。")}</p>
      <dl>
        <dt>{tx("锁定来源")}</dt>
        <dd>{orca ? "Orca" : tx("未知")}</dd>
        <dt>{tx("所属项目")}</dt>
        <dd>{project}</dd>
        <dt>{tx("Worktree 目录")}</dt>
        <dd>{displayLocalPath(path)}</dd>
      </dl>
      <p id="worktree-unlock-message">
        {tx("请确认目录已删除且相关工具已停止使用。清理仅移除此登记，保留本地分支和提交记录。")}
      </p>
      <footer className="dialog-actions">
        <button ref={cancelButton} onClick={cancel}>
          {tx("取消")}
        </button>
        <button className="danger" onClick={confirm}>
          {tx("解锁并清理")}
        </button>
      </footer>
    </dialog>
  );
}
