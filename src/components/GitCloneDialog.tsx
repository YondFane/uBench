import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { displayLocalPath } from "../lib/file-target";
import { localizeMessage, tx } from "../lib/i18n";
import type { DirectoryProject, WorkspaceGroup } from "../lib/workspace";

function folderName(source: string) {
  const path = source.split(/[?#]/, 1)[0].replace(/[\\/]+$/, "");
  if (/^\w+:\/\/[^/]*$/.test(path)) return "";
  const tail = path.split(/[\\/:]/).at(-1) ?? "";
  return tail.includes("@") ? "" : tail.replace(/\.git$/i, "");
}

export function GitCloneDialog({
  workspace,
  register,
  close,
}: {
  workspace: WorkspaceGroup;
  register: (project: DirectoryProject) => Promise<boolean>;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const job = useRef("");
  const [address, setAddress] = useState("");
  const [customName, setCustomName] = useState<string>();
  const [parent, setParent] = useState("");
  const [phase, setPhase] = useState<"choosing" | "cloning" | "cancelling" | "adding">();
  const [cloned, setCloned] = useState<DirectoryProject>();
  const [error, setError] = useState("");
  const source = address.trim().replace(/^git\s+clone\s+/, "");
  const name = customName ?? folderName(source);
  const invalidName =
    !!name && (/^[.]|[.]$|[\\/:<>"|?*\x00-\x1f]/.test(name) || name.trim() !== name);
  const root = workspace.directoryRoot ?? parent.trim();
  const destination =
    root && name && !invalidName
      ? displayLocalPath(root).replace(/[\\/]+$/, "") + (root.startsWith("/") ? "/" : "\\") + name
      : displayLocalPath(root);
  const ready = !!source && !!root && !!name && !invalidName;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function choose() {
    setError("");
    setPhase("choosing");
    try {
      const paths = await invoke<string[] | null>("select_project_directory", {
        directory: parent.trim(),
        single: true,
        title: tx("选择克隆位置"),
      });
      if (paths?.[0]) setParent(displayLocalPath(paths[0]));
    } catch (reason) {
      setError(localizeMessage(reason));
    } finally {
      setPhase(undefined);
    }
  }

  async function cancel() {
    if (!phase) return close();
    if (phase !== "cloning" || !job.current) return;
    const id = job.current;
    setPhase("cancelling");
    try {
      const stopped = await invoke<boolean>("directory_project_cancel", { id });
      if (!stopped && job.current === id) setPhase("cloning");
    } catch (reason) {
      if (job.current === id) {
        setError(localizeMessage(reason));
        setPhase("cloning");
      }
    }
  }

  async function submit() {
    if (phase || job.current || (!cloned && !ready)) return;
    job.current = crypto.randomUUID();
    setError("");
    try {
      let project = cloned;
      if (!project) {
        setPhase("adding");
        const targetRoot =
          workspace.directoryRoot ??
          (await invoke<string>("project_directory", { directory: root }));
        setPhase("cloning");
        project = await invoke<DirectoryProject>("directory_project_clone", {
          id: job.current,
          source,
          targetRoot,
          name,
        });
        job.current = "";
        setCloned(project);
      }
      setPhase("adding");
      if (!(await register(project))) setError(tx("仓库已克隆，未能加入工作区。请重试添加。"));
    } catch (reason) {
      setError(localizeMessage(reason));
    } finally {
      job.current = "";
      setPhase(undefined);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="name-dialog directory-workspace-dialog git-clone-dialog"
      aria-labelledby="git-clone-title"
      onCancel={(event) => {
        event.preventDefault();
        void cancel();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id="git-clone-title">{tx("克隆 Git 仓库")}</h2>
        <p className="workspace-directory-path">
          {tx("目标工作区")} · {workspace.name}
        </p>
        {!cloned && (
          <>
            <label>
              {tx("仓库地址")}
              <input
                autoFocus
                required
                autoComplete="off"
                spellCheck={false}
                disabled={!!phase}
                value={address}
                placeholder={tx("HTTPS、SSH 或本地仓库绝对路径")}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setError("");
                }}
              />
            </label>
            {!workspace.directoryRoot && (
              <section>
                <label htmlFor="git-clone-parent">{tx("保存到")}</label>
                <span className="clone-parent">
                  <input
                    id="git-clone-parent"
                    required
                    spellCheck={false}
                    disabled={!!phase}
                    value={parent}
                    placeholder={tx("输入父目录绝对路径")}
                    onChange={(event) => {
                      setParent(event.target.value);
                      setError("");
                    }}
                  />
                  <button disabled={!!phase} type="button" onClick={() => void choose()}>
                    {phase === "choosing" ? tx("正在选择…") : tx("选择文件夹…")}
                  </button>
                </span>
              </section>
            )}
            <label>
              {tx("项目目录名")}
              <input
                required
                disabled={!!phase}
                spellCheck={false}
                value={name}
                aria-invalid={invalidName}
                onChange={(event) => {
                  setCustomName(event.target.value);
                  setError("");
                }}
              />
            </label>
          </>
        )}
        {(cloned || destination) && (
          <p className="workspace-directory-path clone-destination">
            {cloned ? displayLocalPath(cloned.directory) : destination}
          </p>
        )}
        {(phase === "cloning" || phase === "cancelling") && (
          <progress aria-label={tx("正在克隆")} />
        )}
        {(invalidName || error) && (
          <p role="alert" className="error">
            {invalidName ? tx("请输入有效的项目目录名。") : error}
          </p>
        )}
        <div>
          <button
            type="button"
            disabled={!!phase && phase !== "cloning"}
            onClick={() => void cancel()}
          >
            {phase === "cancelling" ? tx("正在取消") : cloned ? tx("关闭") : tx("取消")}
          </button>
          <button className="primary" type="submit" disabled={!!phase || (!cloned && !ready)}>
            {phase === "adding"
              ? tx("正在添加")
              : phase === "cloning" || phase === "cancelling"
                ? tx("正在克隆")
                : cloned
                  ? tx("重试添加")
                  : tx("克隆并添加")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
