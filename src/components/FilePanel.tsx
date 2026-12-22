import { localizeMessage, tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import type { ReactNode } from "react";
import { ToolbarIcon } from "./SidebarIcon";
import { FileTypeIcon } from "./FileTypeIcon";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fileInvoke, isRemoteDirectory, displayDirectory } from "../lib/file-target";
import { invoke } from "@tauri-apps/api/core";
import { clipboardPath } from "../lib/file-document";
import { setFileClipboard, useFileClipboard } from "../lib/file-clipboard";
import { gitFileKey, type GitFileState } from "../lib/git-file-status";
import { useGitFileStatus } from "../lib/useGitFileStatus";
import { DialogHeader } from "./DialogHeader";
const gitSymbols: Record<GitFileState, string> = {
  modified: "M",
  added: "A",
  untracked: "?",
  deleted: "D",
  renamed: "R",
  conflict: "U",
};
function gitLabel(state: GitFileState, directory: boolean) {
  const labels: Record<GitFileState, string> = {
    modified: tx("已修改"),
    added: tx("已新增"),
    untracked: tx("未跟踪"),
    deleted: tx("已删除"),
    renamed: tx("已重命名"),
    conflict: tx("存在冲突"),
  };
  return directory
    ? tx("包含 Git 变更：{status}", { status: labels[state] })
    : tx("Git 状态：{status}", { status: labels[state] });
}
interface Entry {
  path: string;
  name: string;
  directory: boolean;
  symlink: boolean;
}
interface Listing {
  entries: Entry[];
  partial: boolean;
  skipped: number;
}
interface Matches {
  matches: { path: string }[];
  partial: boolean;
  skipped: number;
}
export type FileMode = "tree" | "quick";

interface FileReveal {
  directory: string;
  target: string;
  folder: string;
  remaining: string[];
}

interface TreeNavigation {
  expanded: ReadonlySet<string>;
  toggle: (path: string) => void;
  selectedPath?: string;
  reveal: FileReveal | null;
  advance: (entry: Entry | undefined, row: HTMLButtonElement | null) => void;
}
function Folder({
  directory,
  path,
  depth,
  hidden,
  open,
  manage,
  select,
  edit,
  revision,
  gitStates,
  navigation,
}: {
  directory: string;
  path: string;
  depth: number;
  hidden: boolean;
  open: (path: string) => void;
  manage: (entry: Entry, x: number, y: number) => void;
  select: (entry: Entry) => void;
  edit: { path: string; rename: boolean; node: ReactNode } | null;
  revision: number;
  gitStates: ReadonlyMap<string, GitFileState>;
  navigation: TreeNavigation;
}) {
  useUiLanguage();

  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState("");
  const { expanded, toggle, selectedPath, advance } = navigation;
  const reveal = navigation.reveal?.folder === path ? navigation.reveal : null;
  const revealRow = useRef<HTMLButtonElement>(null);
  const revealPath = reveal && (path ? `${path}/${reveal.remaining[0]}` : reveal.remaining[0]);
  const revealEntry = revealPath
    ? listing?.entries.find(
        (entry) => gitFileKey(directory, entry.path) === gitFileKey(directory, revealPath),
      )
    : undefined;
  useLayoutEffect(() => {
    if (!reveal || (!listing && !error)) return;
    if (error) advance(undefined, null);
    else if (reveal.remaining.length > 1)
      advance(depth < 30 && revealEntry?.directory ? revealEntry : undefined, null);
    else advance(revealRow.current ? revealEntry : undefined, revealRow.current);
  }, [reveal, listing, error, depth, revealEntry, advance]);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const result = await fileInvoke<Listing>("files_list", { directory, path, hidden });
        if (!disposed) {
          setListing(result);
          setError("");
        }
      } catch (reason) {
        if (!disposed) setError(String(reason));
      } finally {
        // Schedule after completion so slow directory reads cannot overlap.
        // 读取完成后再安排下一次刷新，避免慢目录读取请求重叠。
        if (!disposed) timer = setTimeout(refresh, 5000);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [directory, path, hidden, revision]);
  return (
    <ul className="file-tree" aria-label={path || tx("项目文件")}>
      {error && <li role="alert">{localizeMessage(error)}</li>}
      {!listing && !error && <li className="muted">{tx("正在读取…")}</li>}
      {edit?.node && !edit.rename && edit.path === path && (
        <li style={{ paddingLeft: 12 + depth * 15 }}>{edit.node}</li>
      )}
      {listing?.entries.map((entry) => {
        const gitState = gitStates.get(gitFileKey(directory, entry.path));
        const description = gitState ? gitLabel(gitState, entry.directory) : "";
        return (
          <li key={entry.path}>
            {edit?.rename && edit.path === entry.path ? (
              <div style={{ paddingLeft: 12 + depth * 15 }}>{edit.node}</div>
            ) : (
              <button
                className="file-row"
                ref={revealEntry === entry && !entry.directory ? revealRow : undefined}
                data-path={entry.path}
                data-selected={selectedPath === entry.path ? "true" : undefined}
                data-git-status={gitState}
                style={{ paddingLeft: 12 + depth * 15 }}
                title={description ? `${entry.path}\n${description}` : entry.path}
                aria-label={description ? `${entry.name} · ${description}` : undefined}
                onFocus={() => select(entry)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  select(entry);
                  manage(entry, event.clientX, event.clientY);
                }}
                aria-expanded={entry.directory ? expanded.has(entry.path) : undefined}
                onClick={() => {
                  select(entry);
                  if (entry.directory) toggle(entry.path);
                  else open(entry.path);
                }}
              >
                <span className="file-chevron">
                  {entry.directory ? (expanded.has(entry.path) ? "⌄" : "›") : ""}
                </span>
                <FileTypeIcon filename={entry.name} directory={entry.directory} />
                <span className="file-row-name">
                  {entry.name}
                  {entry.symlink ? " ↗" : ""}
                </span>
                {gitState && (
                  <span className="file-git-status" aria-hidden="true">
                    {gitSymbols[gitState]}
                  </span>
                )}
              </button>
            )}
            {entry.directory &&
              expanded.has(entry.path) &&
              (depth < 30 ? (
                <Folder
                  directory={directory}
                  path={entry.path}
                  depth={depth + 1}
                  hidden={hidden}
                  open={open}
                  manage={manage}
                  select={select}
                  edit={edit}
                  revision={revision}
                  gitStates={gitStates}
                  navigation={navigation}
                />
              ) : (
                <p className="inspector-message">{tx("目录层级过深。")}</p>
              ))}
          </li>
        );
      })}
      {listing?.partial && <li className="inspector-message">{tx("仅显示前 2,000 项。")}</li>}
      {!!listing?.skipped && (
        <li className="inspector-message">{tx("{p0} 项无法读取。", { p0: listing.skipped })}</li>
      )}
    </ul>
  );
}
export function FilePanel({
  resizeHandle,
  headerActions,
  transfer,
  directory,
  activeFilePath,
  mode,
  request,
  setMode,
  openProjectSearch,
  projectSearchEnabled,
  open,
  beforeMutation,
  beforeDelete,
  onFilesChanged,
  importRevision = 0,
  dropEnabled = false,
  dropActive = false,
}: {
  resizeHandle: ReactNode;
  headerActions: ReactNode;
  transfer?: (path: string, direction: "upload" | "download") => void;
  directory: string;
  activeFilePath?: string;
  mode: FileMode;
  request: number;
  setMode: (mode: FileMode) => void;
  openProjectSearch?: () => void;
  projectSearchEnabled?: boolean;
  open: (path: string, line?: number) => void;
  beforeMutation: (action: () => void) => void;
  beforeDelete?: (action: () => void) => void;
  onFilesChanged?: () => void;
  importRevision?: number;
  dropEnabled?: boolean;
  dropActive?: boolean;
}) {
  useUiLanguage();

  const hidden = true;
  const [localRevision, setRevision] = useState(0);
  const revision = localRevision + importRevision;
  const [target, setTarget] = useState<Entry | null>(null);
  const [action, setAction] = useState("file");
  const [name, setName] = useState("");
  const [mutating, setMutating] = useState(false);
  const mutationDialog = useRef<HTMLDialogElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const mutationTitle = useId();
  const mutationAttempt = useRef(0);
  const mutationInFlight = useRef(false);
  const confirmingDelete = action === "delete" && !!target;
  const creatingFile = action === "file" && !!target;
  const hasMutationDialog = confirmingDelete || creatingFile;
  const showMutationDialog = creatingFile || (confirmingDelete && !mutating);
  const [menu, setMenu] = useState<{ entry: Entry; x: number; y: number; quick?: boolean } | null>(
    null,
  );
  const menuElement = useRef<HTMLDivElement>(null);
  const fileClipboard = useFileClipboard();
  const [focusedEntry, setFocusedEntry] = useState<Entry | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [reveal, setReveal] = useState<FileReveal | null>(null);
  const [revealError, setRevealError] = useState("");
  useEffect(() => {
    setExpanded(new Set());
    setFocusedEntry(null);
  }, [directory, mode]);
  useLayoutEffect(() => {
    setReveal(null);
    setRevealError("");
  }, [directory, mode, activeFilePath]);
  useEffect(() => {
    if (!target?.path || (action !== "file" && action !== "directory")) return;
    const parts = target.path.split("/");
    setExpanded((previous) => {
      const next = new Set(previous);
      parts.forEach((_, index) => next.add(parts.slice(0, index + 1).join("/")));
      return next;
    });
  }, [target, action]);
  const copying = useRef(false);
  const remote = isRemoteDirectory(directory);
  const showTreeActions = mode === "tree" && !remote;
  const gitStatus = useGitFileStatus(directory, mode === "tree" && !remote, revision);
  const currentDirectory = useRef(directory);
  currentDirectory.current = directory;
  useEffect(() => {
    // A draft belongs to its selected root and must not follow a project switch.
    // 输入草稿属于所选根目录，不能随项目切换应用到另一个目录。
    setTarget(null);
    mutationAttempt.current++;
    setMenu(null);
    setName("");
    setFocusedEntry(null);
    setError("");
  }, [directory]);
  useLayoutEffect(() => {
    return () => {
      mutationAttempt.current++;
    };
  }, []);
  useEffect(() => {
    if (!showMutationDialog) return;
    const dialog = mutationDialog.current;
    dialog?.showModal();
    if (creatingFile) dialog?.querySelector("input")?.focus();
    else cancelDelete.current?.focus();
    return () => dialog?.close();
  }, [showMutationDialog, target, creatingFile]);
  function dismissMutation() {
    mutationAttempt.current++;
    mutationDialog.current?.close();
    setTarget(null);
    const row = [...(results.current?.querySelectorAll<HTMLButtonElement>(".file-row") ?? [])].find(
      (entry) => entry.dataset.path === target?.path,
    );
    (row ?? results.current)?.focus();
  }
  function expandFolder(path: string) {
    setExpanded((previous) => (previous.has(path) ? previous : new Set([...previous, path])));
  }
  function toggleFolder(path: string) {
    setReveal(null);
    setExpanded((previous) =>
      previous.has(path)
        ? new Set([...previous].filter((entry) => entry !== path && !entry.startsWith(`${path}/`)))
        : new Set([...previous, path]),
    );
  }
  function collapseFolders() {
    setReveal(null);
    setRevealError("");
    setExpanded(new Set());
    if (focusedEntry?.path.includes("/")) setFocusedEntry(null);
  }
  function locateFile() {
    if (!activeFilePath) return;
    setRevealError("");
    setReveal({
      directory,
      target: activeFilePath,
      folder: "",
      remaining: activeFilePath.split("/"),
    });
  }
  function advanceReveal(entry: Entry | undefined, row: HTMLButtonElement | null) {
    if (!reveal) return;
    if (!entry) {
      setReveal(null);
      setRevealError(tx("无法在文件树中定位：{p0}", { p0: reveal.target }));
    } else if (row) {
      setReveal(null);
      setFocusedEntry(entry);
      row.focus({ preventScroll: true });
      row.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    } else {
      expandFolder(entry.path);
      setReveal({ ...reveal, folder: entry.path, remaining: reveal.remaining.slice(1) });
    }
  }
  const rootEntry: Entry = { path: "", name: tx("项目根目录"), directory: true, symlink: false };
  function resultMenu(path: string, index: number, x: number, y: number) {
    if (mode !== "quick" || mutating) return;
    const entry = {
      path,
      name: path.split(/[\\/]/).at(-1) ?? path,
      directory: false,
      symlink: false,
    };
    setSelected(index);
    setFocusedEntry(entry);
    setMenu({ entry, x, y, quick: true });
  }
  const copyFile = (entry: Entry) => {
    if (remote) return;
    if (!entry.path || entry.symlink || mutating) return;
    setFileClipboard({ directory, path: entry.path });
    setMenu(null);
    results.current?.focus();
  };
  const pasteFile = async (entry: Entry) => {
    if (remote) return;
    if (!fileClipboard || entry.symlink || mutating || copying.current) return;
    copying.current = true;
    setMutating(true);
    setMenu(null);
    setError("");
    const destination = entry.directory ? entry.path : entry.path.split("/").slice(0, -1).join("/");
    try {
      await invoke("file_copy", {
        directory,
        sourceDirectory: fileClipboard.directory,
        path: fileClipboard.path,
        destination,
      });
      if (currentDirectory.current === directory) {
        setRevision((value) => value + 1);
        onFilesChanged?.();
      }
    } catch (reason) {
      if (currentDirectory.current === directory) {
        setError(
          tx("粘贴失败，请检查目标目录（可能有未完成的副本）：{p0}", {
            p0: localizeMessage(String(reason)),
          }),
          true,
        );
        setRevision((value) => value + 1);
      }
    } finally {
      copying.current = false;
      setMutating(false);
    }
  };
  const manage = (entry: Entry, operation: string) => {
    setMenu(null);
    if (mutating) return;
    mutationAttempt.current++;
    if ((operation === "file" || operation === "directory") && !entry.directory) {
      const parent = entry.path.split("/").slice(0, -1).join("/");
      entry = { path: parent, name: parent || tx("项目根目录"), directory: true, symlink: false };
    }
    setMode("tree");
    setTarget(entry);
    setAction(operation);
    setName(operation === "rename" ? entry.name : "");
    setError("");
  };
  useLayoutEffect(() => {
    const popup = menuElement.current;
    if (!menu || !popup) return;
    const bounds = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - bounds.width - 8))}px`;
    popup.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - bounds.height - 8))}px`;
  });
  useEffect(() => {
    if (!menu) return;
    menuElement.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!menuElement.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenu(null);
        if (menu.quick)
          results.current?.querySelector<HTMLButtonElement>(".file-hit.selected")?.focus();
      }
    };
    const scroll = () => setMenu(null);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", scroll);
    results.current?.addEventListener("scroll", scroll);
    const area = results.current;
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", scroll);
      area?.removeEventListener("scroll", scroll);
    };
  }, [menu]);
  async function copyEntry(entry: Entry, fullPath: boolean) {
    setMenu(null);
    try {
      const base = remote ? displayDirectory(directory) : directory;
      const path = `${base.replace(/[\\/]+$/, "")}/${entry.path}`;
      await navigator.clipboard.writeText(fullPath ? clipboardPath(path) : entry.name);
    } catch (reason) {
      setError(tx("复制失败：{p0}", { p0: String(reason) }), true);
    }
  }
  const [query, setQuery] = useState("");
  useEffect(() => setMenu(null), [mode, query]);
  const [result, setResult] = useState<Matches | null>(null);
  const [notice, setNotice] = useState({ message: "", transient: false });
  const error = notice.message;
  const setError = (message: string, transient = false) => setNotice({ message, transient });
  useEffect(() => {
    if (!notice.message || !notice.transient) return;
    // Each failed action gets a fresh timer, including repeated identical errors.
    // 每次操作失败都重新计时，包括重复出现的相同错误。
    const timer = setTimeout(() => setNotice({ message: "", transient: false }), 3000);
    return () => clearTimeout(timer);
  }, [notice, directory]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const searching = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (mode !== "tree") input.current?.focus();
  }, [mode, request]);
  useEffect(() => {
    results.current?.querySelector(".file-hit.selected")?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  useEffect(() => {
    if (mode === "tree") return;
    let disposed = false;
    setLoading(true);
    setError("");
    setResult(null);
    setSelected(0);
    const timer = setTimeout(() => {
      searching.current = searching.current.then(async () => {
        if (disposed) return;
        await invoke<Matches>("files_search", {
          directory,
          query,
          content: false,
          sensitive: false,
          hidden,
        })
          .then((value) => {
            if (!disposed) setResult(value);
          })
          .catch((reason) => {
            if (!disposed) setError(String(reason));
          })
          .finally(() => {
            if (!disposed) setLoading(false);
          });
      });
    }, 250);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [directory, query, mode, hidden, revision]);
  const cancelMutation = (
    <button
      ref={confirmingDelete ? cancelDelete : undefined}
      type="button"
      disabled={mutating}
      onClick={dismissMutation}
    >
      {tx("取消")}
    </button>
  );
  const confirmMutation = (
    <button
      className={confirmingDelete ? "danger" : creatingFile ? "primary" : undefined}
      disabled={mutating || target?.symlink || (action !== "delete" && !name.trim())}
    >
      {confirmingDelete ? tx("确认删除") : creatingFile ? tx("创建") : tx("确定")}
    </button>
  );
  const mutationForm = target && (
    <form
      className={
        confirmingDelete ? "file-management" : creatingFile ? undefined : "file-inline-edit"
      }
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !mutating) {
          event.preventDefault();
          dismissMutation();
        }
        if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (
          mutating ||
          mutationInFlight.current ||
          target.symlink ||
          (action !== "delete" && !name.trim())
        )
          return;
        const attempt = ++mutationAttempt.current;
        // Release the modal before editor save protection opens its own dialog.
        // 在编辑器保存保护打开自身窗口前，先关闭当前模态窗口。
        if (confirmingDelete) mutationDialog.current?.close();
        const mutate = () => {
          if (
            attempt !== mutationAttempt.current ||
            currentDirectory.current !== directory ||
            mutationInFlight.current
          )
            return;
          const operation = ++mutationAttempt.current;
          mutationInFlight.current = true;
          setMutating(true);
          setError("");
          void fileInvoke("file_mutate", { directory, path: target.path, action, name })
            .then(() => {
              if (operation !== mutationAttempt.current || currentDirectory.current !== directory)
                return;
              setTarget(null);
              if (!remote) onFilesChanged?.();
              setRevision((value) => value + 1);
              if (creatingFile) {
                mutationDialog.current?.close();
                open(target.path ? `${target.path}/${name}` : name);
              }
            })
            .catch((reason) => {
              if (operation !== mutationAttempt.current || currentDirectory.current !== directory)
                return;
              setError(
                action === "delete" && remote
                  ? tx("删除失败，部分内容可能已删除：{error}", {
                      error: localizeMessage(String(reason)),
                    })
                  : String(reason),
                !creatingFile,
              );
              if (action === "delete") setRevision((value) => value + 1);
            })
            .finally(() => {
              mutationInFlight.current = false;
              setMutating(false);
            });
        };
        // Creation cannot overwrite an open file. Opening the new tab uses the editor's save guard.
        // 新建操作不会覆盖已打开的文件，打开新标签时会经过编辑器的保存保护。
        if (action === "file" || action === "directory") mutate();
        else if (action === "delete") (beforeDelete ?? beforeMutation)(mutate);
        else beforeMutation(mutate);
      }}
    >
      {hasMutationDialog && (
        <DialogHeader id={mutationTitle} close={dismissMutation} disabled={mutating}>
          {tx(creatingFile ? "新建文件" : target.directory ? "删除目录" : "删除文件")}
        </DialogHeader>
      )}
      {action === "delete" ? (
        <section className="dialog-warning">
          <span className="dialog-warning-icon" aria-hidden="true">
            !
          </span>
          <div>
            <p className="file-delete-path">
              {clipboardPath(
                `${displayDirectory(directory).replace(/[\\/]+$/, "")}/${target.path}`,
              )}
            </p>
            <p id={`${mutationTitle}-warning`}>
              {tx(
                target.directory
                  ? "永久删除目录“{p0}”及其全部子目录和文件？此操作无法撤销。"
                  : "永久删除文件“{p0}”？此操作无法撤销。",
                { p0: target.path },
              )}
            </p>
          </div>
        </section>
      ) : (
        <input
          autoFocus={!creatingFile}
          key={`${action}:${target.path}`}
          onFocus={(event) => event.currentTarget.select()}
          disabled={mutating && !creatingFile}
          readOnly={mutating && creatingFile}
          aria-label={tx(creatingFile ? "文件名" : "文件或目录名称")}
          placeholder={creatingFile ? tx("文件名") : undefined}
          required
          maxLength={255}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }}
        />
      )}
      {hasMutationDialog && error && <p role="alert">{localizeMessage(error)}</p>}
      {target.symlink && <p>{tx("链接不能在此修改。")}</p>}
      {hasMutationDialog ? (
        <footer>
          {cancelMutation}
          {confirmMutation}
        </footer>
      ) : (
        <>
          {confirmMutation}
          {cancelMutation}
        </>
      )}
    </form>
  );
  return (
    <aside
      className="file-panel"
      aria-label={tx("文件面板")}
      data-file-drop-target={dropEnabled ? "import" : undefined}
      data-file-drop-active={dropEnabled && dropActive ? "true" : undefined}
    >
      {resizeHandle}
      <header className="inspector-header">{headerActions}</header>
      <div className="inspector-tabs">
        <div role="tablist" aria-label={tx("文件视图")} className="file-view-modes">
          {(
            [
              ["tree", tx("文件树")],
              ["quick", tx("快速打开")],
            ] as const
          )
            .filter(([value]) => !remote || value === "tree")
            .map(([value, label]) => (
              <button
                className="toolbar-icon-button"
                title={label}
                aria-label={label}
                key={value}
                role="tab"
                aria-selected={mode === value}
                onClick={() => setMode(value)}
              >
                <ToolbarIcon name={value === "tree" ? "tree" : "quick"} />
              </button>
            ))}
        </div>
        {!remote && openProjectSearch && (
          <button
            className="toolbar-icon-button"
            title={tx("项目搜索")}
            aria-label={tx("项目搜索")}
            aria-haspopup="dialog"
            disabled={!projectSearchEnabled}
            onClick={openProjectSearch}
          >
            <ToolbarIcon name="search" />
          </button>
        )}
      </div>
      <div className={`file-options${showTreeActions ? " with-tree-actions" : ""}`}>
        {transfer && (
          <button
            disabled={mutating}
            onClick={() => transfer(focusedEntry?.directory ? focusedEntry.path : "", "upload")}
          >
            {tx("上传文件")}
          </button>
        )}

        <button
          className="toolbar-icon-button"
          title={tx("新建文件")}
          aria-label={tx("新建文件")}
          disabled={mutating}
          onClick={() => manage(rootEntry, "file")}
        >
          <ToolbarIcon name="newFile" />
        </button>
        <button
          className="toolbar-icon-button"
          title={tx("新建目录")}
          aria-label={tx("新建目录")}
          disabled={mutating}
          onClick={() => manage(rootEntry, "directory")}
        >
          <ToolbarIcon name="newFolder" />
        </button>
        <button
          className="toolbar-icon-button"
          title={tx("刷新文件列表")}
          aria-label={tx("刷新文件列表")}
          disabled={mutating}
          onClick={() => setRevision((value) => value + 1)}
        >
          <ToolbarIcon name="restart" />
        </button>
        {showTreeActions && (
          <>
            <button
              className="toolbar-icon-button"
              title={tx("定位当前文件")}
              aria-label={tx("定位当前文件")}
              disabled={!activeFilePath || mutating || !!target}
              onClick={locateFile}
            >
              <ToolbarIcon name="locateFile" />
            </button>
            <button
              className="toolbar-icon-button"
              title={tx("展开所选")}
              aria-label={tx("展开所选")}
              disabled={!focusedEntry?.directory || mutating || !!target}
              onClick={() => {
                if (focusedEntry?.directory) expandFolder(focusedEntry.path);
              }}
            >
              <ToolbarIcon name="expandSelected" />
            </button>
            <button
              className="toolbar-icon-button"
              title={tx("全部折叠")}
              aria-label={tx("全部折叠")}
              disabled={mutating || !!target}
              onClick={collapseFolders}
            >
              <ToolbarIcon name="collapseAll" />
            </button>
          </>
        )}
      </div>
      {hasMutationDialog &&
        createPortal(
          <dialog
            ref={mutationDialog}
            className={
              confirmingDelete ? "name-dialog file-delete-dialog" : "name-dialog file-create-dialog"
            }
            aria-labelledby={mutationTitle}
            aria-describedby={confirmingDelete ? `${mutationTitle}-warning` : undefined}
            onCancel={(event) => {
              event.preventDefault();
              if (!mutating) dismissMutation();
            }}
          >
            {mutationForm}
          </dialog>,
          document.body,
        )}
      {error && mode === "tree" && !hasMutationDialog && (
        <p role="alert">{localizeMessage(error)}</p>
      )}
      {mode === "tree" && revealError && (
        <p className="inspector-message" role="status">
          {revealError}
        </p>
      )}
      {gitStatus.error && (
        <p className="inspector-message" role="alert">
          {tx("无法读取 Git 文件状态：{p0}", { p0: localizeMessage(gitStatus.error) })}
        </p>
      )}
      {gitStatus.truncated && (
        <p className="inspector-message" role="status">
          {tx("仅标记前 2,000 项 Git 变更，可在 Git 面板翻页查看全部。")}
        </p>
      )}
      {mode !== "tree" && (
        <input
          ref={input}
          className="file-query"
          aria-label={tx("搜索文件路径")}
          placeholder={tx("输入文件名或路径")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setSelected((value) =>
                Math.max(
                  0,
                  Math.min(
                    (result?.matches.length ?? 1) - 1,
                    value + (event.key === "ArrowDown" ? 1 : -1),
                  ),
                ),
              );
            }
            if (event.key === "Enter") {
              event.preventDefault();
              const hit = result?.matches[selected];
              if (hit) open(hit.path);
            }
          }}
        />
      )}
      <div
        className="file-results"
        ref={results}
        tabIndex={0}
        onContextMenu={(event) => {
          if (
            mode !== "tree" ||
            mutating ||
            (event.target as HTMLElement).closest("input,textarea")
          )
            return;
          event.preventDefault();
          setFocusedEntry(null);
          setMenu({ entry: rootEntry, x: event.clientX, y: event.clientY });
        }}
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest("button,input,textarea"))
            setFocusedEntry(null);
        }}
        onKeyDown={(event) => {
          if (
            mode !== "tree" ||
            event.altKey ||
            event.nativeEvent.isComposing ||
            !(event.ctrlKey || event.metaKey) ||
            (event.target as HTMLElement).closest("input,textarea,[contenteditable=true]")
          )
            return;
          const key = event.key.toLowerCase();
          if (key !== "c" && key !== "v") return;
          event.preventDefault();
          event.stopPropagation();
          if (key === "c" && focusedEntry) copyFile(focusedEntry);
          if (key === "v") void pasteFile(focusedEntry || rootEntry);
        }}
      >
        {mode === "tree" ? (
          <Folder
            key={directory}
            directory={directory}
            path=""
            depth={0}
            hidden={hidden}
            revision={revision}
            gitStates={gitStatus.states}
            navigation={{
              expanded,
              toggle: toggleFolder,
              selectedPath: remote ? undefined : focusedEntry?.path,
              reveal:
                !target && reveal?.directory === directory && reveal.target === activeFilePath
                  ? reveal
                  : null,
              advance: advanceReveal,
            }}
            edit={
              target && action !== "delete"
                ? {
                    path: target.path,
                    rename: action === "rename",
                    node: creatingFile ? null : mutationForm,
                  }
                : null
            }
            open={open}
            manage={(entry, x, y) => {
              if (!mutating) setMenu({ entry, x, y });
            }}
            select={setFocusedEntry}
          />
        ) : (
          <>
            {loading && <p className="inspector-message">{tx("正在搜索…")}</p>}
            {error && (
              <p role="alert" className="inspector-message">
                {localizeMessage(error)}
              </p>
            )}
            {result?.matches.map((hit, index) => (
              <button
                className={`file-hit${index === selected ? " selected" : ""}`}
                key={hit.path}
                title={hit.path}
                onFocus={() => setSelected(index)}
                aria-haspopup="menu"
                onContextMenu={(event) => {
                  if (mutating) return;
                  event.preventDefault();
                  event.stopPropagation();
                  resultMenu(hit.path, index, event.clientX, event.clientY);
                }}
                onKeyDown={(event) => {
                  if (mutating) return;
                  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                    event.preventDefault();
                    const bounds = event.currentTarget.getBoundingClientRect();
                    resultMenu(hit.path, index, bounds.left, bounds.bottom);
                  }
                }}
                onClick={() => open(hit.path)}
              >
                <span>{hit.path}</span>
              </button>
            ))}
            {result && !result.matches.length && (
              <p className="inspector-message">{tx("没有匹配的文件。")}</p>
            )}
            {result?.partial && (
              <p className="inspector-message">{tx("已达到搜索上限，请缩小搜索范围。")}</p>
            )}
            {!!result?.skipped && (
              <p className="inspector-message">
                {tx("已跳过 {p0} 个过大或无法读取的文件。", { p0: result.skipped })}
              </p>
            )}
          </>
        )}
      </div>
      <footer className="file-panel-footer" title={clipboardPath(directory)}>
        {clipboardPath(directory)}
      </footer>
      {menu && (
        <div
          ref={menuElement}
          className="context-menu"
          role="menu"
          aria-label={tx("文件操作")}
          style={{
            left: menu.x,
            top: menu.y,
            maxWidth: "calc(100vw - 16px)",
            maxHeight: "calc(100vh - 16px)",
          }}
          onKeyDown={(event) => {
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
            );
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              buttons[
                (index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length
              ]?.focus();
            }
            if (event.key === "Tab") setMenu(null);
          }}
        >
          <button
            role="menuitem"
            disabled={remote || !menu.entry.path || menu.entry.symlink || mutating}
            onClick={() => copyFile(menu.entry)}
          >
            {tx("复制")}
          </button>
          {!menu.quick && (
            <>
              <button
                role="menuitem"
                disabled={remote || !fileClipboard || menu.entry.symlink || mutating}
                onClick={() => void pasteFile(menu.entry)}
              >
                {tx("粘贴")}
              </button>
              <button
                role="menuitem"
                disabled={!menu.entry.path || menu.entry.symlink || mutating}
                onClick={() => manage(menu.entry, "rename")}
              >
                {tx("重命名")}
              </button>
              <button
                role="menuitem"
                disabled={!menu.entry.path || menu.entry.symlink || mutating}
                onClick={() => manage(menu.entry, "delete")}
              >
                {tx("删除")}
              </button>
              <button
                role="menuitem"
                disabled={menu.entry.directory && menu.entry.symlink}
                onClick={() => manage(menu.entry, "file")}
              >
                {tx("新建文件")}
              </button>
              <button
                role="menuitem"
                disabled={menu.entry.directory && menu.entry.symlink}
                onClick={() => manage(menu.entry, "directory")}
              >
                {tx("新建目录")}
              </button>
              {transfer && !menu.entry.directory && !menu.entry.symlink && (
                <button
                  role="menuitem"
                  onClick={() => {
                    transfer(menu.entry.path, "download");
                    setMenu(null);
                  }}
                >
                  {tx("下载文件")}
                </button>
              )}
              {transfer && (
                <button
                  role="menuitem"
                  onClick={() => {
                    transfer(
                      menu.entry.directory
                        ? menu.entry.path
                        : menu.entry.path.split("/").slice(0, -1).join("/"),
                      "upload",
                    );
                    setMenu(null);
                  }}
                >
                  {tx("上传文件")}
                </button>
              )}
            </>
          )}
          {menu.quick && (
            <button role="menuitem" onClick={() => void copyEntry(menu.entry, false)}>
              {tx("复制文件名")}
            </button>
          )}
          <button role="menuitem" onClick={() => void copyEntry(menu.entry, true)}>
            {menu.quick ? tx("复制文件路径") : tx("复制路径")}
          </button>
          <button
            role="menuitem"
            disabled={remote}
            onClick={() => {
              const path = menu.entry.path;
              setMenu(null);
              if (remote) return;
              void invoke("file_reveal", { directory, path }).catch((reason) =>
                setError(String(reason), true),
              );
            }}
          >
            {tx("在文件管理器中打开")}
          </button>
          {!menu.quick && (
            <button role="menuitem" onClick={() => void copyEntry(menu.entry, false)}>
              {tx("复制文件名")}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
