import { useLayoutEffect, useRef, useState } from "react";
import { tx } from "../lib/i18n";
import { useDialogBackdrop } from "../lib/useDialogBackdrop";
import { removeWorkspace, type Workspace, type WorkspaceProjectAction } from "../lib/workspace";

type Props = {
  id: string;
  workspace: Workspace;
  block: (state: Workspace, id: string) => string | undefined;
  update: (change: (state: Workspace) => Workspace) => boolean | void;
  close: () => void;
};

export function WorkspaceRemovalDialog({ id, workspace, block, update, close }: Props) {
  const group = workspace.groups?.find((g) => g.id === id);
  const targets = workspace.groups?.filter((g) => g.id !== id && !g.directoryRoot) ?? [];
  const [original] = useState(() => ({
    root: group?.directoryRoot,
    projects: new Set(workspace.projects.filter((p) => p.workspaceId === id).map((p) => p.id)),
  }));
  const choose = !original.root && original.projects.size > 0;
  const [target, setTarget] = useState(targets[0]?.id ?? "");
  const [move, setMove] = useState(targets.length > 0);
  const [failure, setFailure] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const backdrop = useDialogBackdrop(close);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    cancel.current?.focus();
    return () => modal.close();
  }, []);

  function reason(state: Workspace) {
    const guard = block(state, id);
    if (guard) return guard;
    const projects = state.projects.filter((p) => p.workspaceId === id);
    if (
      state.groups?.find((g) => g.id === id)?.directoryRoot !== original.root ||
      projects.length !== original.projects.size ||
      projects.some((p) => !original.projects.has(p.id))
    )
      return tx("工作区内容已变化，请取消并重新确认。");
    if (
      choose &&
      move &&
      !state.groups?.some((g) => g.id === target && g.id !== id && !g.directoryRoot)
    )
      return tx("请选择其他逻辑工作区。");
  }
  const blocked = reason(workspace);
  function confirm() {
    if (blocked) return;
    const action: WorkspaceProjectAction | undefined = !choose
      ? undefined
      : move
        ? { kind: "move", target }
        : { kind: "unlink" };
    let changed = false;
    const saved = update((previous) => {
      if (reason(previous)) return previous;
      const next = removeWorkspace(previous, id, action);
      changed = next !== previous;
      return next;
    });
    if (saved === false) setFailure(tx("无法保存工作区，请重试。"));
    else if (!changed) setFailure(tx("工作区内容已变化，请取消并重新确认。"));
    else close();
  }
  return (
    <dialog
      {...backdrop}
      ref={dialog}
      className="name-dialog workspace-removal"
      aria-labelledby="workspace-removal-title"
      aria-describedby="workspace-removal-description"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <h2 id="workspace-removal-title">{tx("确认删除工作区")}</h2>
      <p id="workspace-removal-description">
        {tx("删除工作区“{p0}”？不会删除磁盘文件。", { p0: group?.name ?? "" })}
      </p>
      {choose && (
        <fieldset>
          <legend>{tx("关联项目 · {count}", { count: original.projects.size })}</legend>
          <label>
            <input
              type="radio"
              name="project-disposition"
              value="move"
              checked={move}
              disabled={!targets.length}
              onChange={() => setMove(true)}
            />
            {tx("移至其他工作区")}
          </label>
          {targets.length ? (
            <select
              aria-label={tx("目标工作区")}
              disabled={!move}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              {!targets.some((t) => t.id === target) && (
                <option value={target} disabled>
                  {tx("请选择其他逻辑工作区。")}
                </option>
              )}
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          ) : (
            <small>{tx("没有其他逻辑工作区。若要迁移项目，请先新建一个。")}</small>
          )}
          <label>
            <input
              type="radio"
              name="project-disposition"
              value="unlink"
              checked={!move}
              onChange={() => setMove(false)}
            />
            {tx("仅移除项目关联")}
          </label>
          <small>{tx("项目将从列表中移除，之后可从原目录重新添加。")}</small>
        </fieldset>
      )}
      {(blocked || failure) && <p role="alert">{blocked || failure}</p>}
      <div className="dialog-actions">
        <button ref={cancel} onClick={close}>
          {tx("取消")}
        </button>
        <button className="danger" disabled={!!blocked} onClick={confirm}>
          {tx("删除工作区")}
        </button>
      </div>
    </dialog>
  );
}
