import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { displayLocalPath } from "../lib/file-target";
import { localizeMessage, tx } from "../lib/i18n";
import type { DirectoryScan } from "../lib/useDirectoryWorkspaces";
import type { DirectoryProject, WorkspaceGroup } from "../lib/workspace";

export function DirectoryWorkspaceDialog({
  scan,
  confirm,
  close,
}: {
  scan: DirectoryScan;
  confirm: (name: string) => void;
  close: () => void;
}) {
  const [name, setName] = useState(
    displayLocalPath(scan.root).split(/[\\/]/).filter(Boolean).at(-1) ?? tx("目录工作区"),
  );
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="name-dialog directory-workspace-dialog"
      aria-labelledby="directory-workspace-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) confirm(name.trim());
        }}
      >
        <h2 id="directory-workspace-title">{tx("添加目录工作区")}</h2>
        <label>
          {tx("工作区名称")}
          <input
            value={name}
            autoFocus
            required
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p className="workspace-directory-path">{displayLocalPath(scan.root)}</p>
        <p className="muted">{tx("将导入 {count} 个一级目录", { count: scan.projects.length })}</p>
        <div>
          <button type="button" onClick={close}>
            {tx("取消")}
          </button>
          <button type="submit" disabled={!name.trim()}>
            {tx("添加")}
          </button>
        </div>
      </form>
    </dialog>
  );
}

interface CopyProgress {
  files: number;
  bytes: number;
  skipped: number;
}
interface CopyResult {
  project: DirectoryProject;
  progress: CopyProgress;
}

export function DirectoryCopyDialog({
  source,
  workspaceId,
  targets,
  worktree = false,
  refresh,
  open,
  close,
}: {
  source: string;
  workspaceId: string;
  targets: WorkspaceGroup[];
  worktree?: boolean;
  refresh: (id: string) => Promise<boolean>;
  open: (id: string, directory: string) => void;
  close: () => void;
}) {
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const [name, setName] = useState(
    displayLocalPath(source).split(/[\\/]/).filter(Boolean).at(-1) ?? "",
  );
  const [filesOnly, setFilesOnly] = useState(worktree);
  const [skipDependencies, setSkipDependencies] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<CopyProgress>();
  const [copying, setCopying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [result, setResult] = useState<CopyResult>();
  const [registered, setRegistered] = useState(false);
  const copyId = useRef("");
  const dialog = useRef<HTMLDialogElement>(null);
  const targetRoot = targets.find(
    (group) => group.id === targetId && group.id !== workspaceId,
  )?.directoryRoot;
  const destination = targetRoot
    ? `${displayLocalPath(targetRoot).replace(/[\\/]+$/, "")}${targetRoot.startsWith("/") ? "/" : "\\"}${name}`
    : "";
  useEffect(() => dialog.current?.showModal(), []);

  async function cancel() {
    if (!progress || !copyId.current || cancelling) return;
    setCancelling(true);
    try {
      await invoke("directory_project_cancel", { id: copyId.current });
    } catch (error) {
      setError(localizeMessage(String(error)));
      setCancelling(false);
    }
  }

  async function copy() {
    if (!targetRoot || !name.trim() || copyId.current || result) return;
    const id = crypto.randomUUID();
    copyId.current = id;
    setProgress(undefined);
    setError("");
    setCopying(true);
    const channel = new Channel<CopyProgress>();
    channel.onmessage = (value) => {
      if (copyId.current === id) setProgress(value);
    };
    try {
      const result = await invoke<CopyResult>("directory_project_copy", {
        id,
        request: { source, targetRoot, name, filesOnly, skipDependencies },
        progress: channel,
      });
      setResult(result);
      const refreshed = await refresh(targetId);
      setRegistered(refreshed);
      if (!refreshed) setError(tx("项目已复制。请打开目标工作区并刷新目录。"));
    } catch (error) {
      setError(localizeMessage(String(error)));
    } finally {
      copyId.current = "";
      channel.onmessage = () => {};
      setCopying(false);
      setCancelling(false);
    }
  }

  const counts = result?.progress ?? progress;
  return (
    <dialog
      ref={dialog}
      className="name-dialog directory-workspace-dialog"
      aria-labelledby="directory-copy-title"
      onCancel={(event) => {
        event.preventDefault();
        if (copyId.current) void cancel();
        else close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void copy();
        }}
      >
        <h2 id="directory-copy-title">{tx("复制到目录工作区")}</h2>
        <p className="workspace-directory-path">{displayLocalPath(source)}</p>
        {!result && (
          <>
            <label>
              {tx("目标工作区")}
              <select
                value={targetId}
                disabled={copying}
                onChange={(event) => setTargetId(event.target.value)}
              >
                {targets.map((group) => (
                  <option value={group.id} key={group.id}>
                    {group.name} · {displayLocalPath(group.directoryRoot ?? "")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tx("项目目录名")}
              <input
                autoFocus
                required
                value={name}
                disabled={copying}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <p className="workspace-directory-path">{destination}</p>
            <label className="directory-copy-option">
              <input
                type="checkbox"
                checked={filesOnly}
                disabled={copying || worktree}
                onChange={(event) => setFilesOnly(event.target.checked)}
              />
              {tx("复制当前文件（作为普通目录打开）")}
            </label>
            <label className="directory-copy-option">
              <input
                type="checkbox"
                checked={skipDependencies}
                disabled={copying}
                onChange={(event) => setSkipDependencies(event.target.checked)}
              />
              {tx("跳过依赖与缓存目录")}
            </label>
          </>
        )}
        {copying && <progress aria-label={tx("复制进度")} />}
        {result && (
          <p role="status">
            {tx("项目已复制到 {path}", { path: displayLocalPath(result.project.directory) })}
          </p>
        )}
        {counts && (
          <p className="muted" aria-live={copying ? "off" : "polite"}>
            {tx("{files} 个文件 · {size} MiB · 跳过 {skipped} 项", {
              files: counts.files,
              size: (counts.bytes / 1024 / 1024).toFixed(1),
              skipped: counts.skipped,
            })}
          </p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div>
          {result ? (
            <>
              <button type="button" disabled={copying} onClick={close}>
                {tx("完成")}
              </button>
              <button
                type="button"
                disabled={copying || !registered}
                onClick={() => open(targetId, result.project.directory)}
              >
                {tx("打开项目")}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={copying && (!progress || cancelling)}
                onClick={() => (copying ? void cancel() : close())}
              >
                {cancelling ? tx("正在取消") : tx("取消")}
              </button>
              <button type="submit" disabled={copying || !targetRoot || !name.trim()}>
                {tx("复制项目")}
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}
