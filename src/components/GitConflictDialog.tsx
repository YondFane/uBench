import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { useDialogBackdrop } from "../lib/useDialogBackdrop";
import { displayLocalPath } from "../lib/file-target";
import {
  normalized,
  scanConflicts,
  blockResult,
  conflictError,
  type BlockChoice,
  type ConflictFile,
  type ConflictList,
} from "../lib/git-conflicts";
import { Assist } from "./workbench/Bridge";
import { sensitivePath } from "../lib/workbench/context";
import type { GitConflictProps } from "./GitConflictLauncher";
import { MergeCode, type MergeHandle } from "./MergeCode";
import { ToolbarIcon } from "./SidebarIcon";
import "./git-conflict.css";

type Choice =
  | { action: "abort" | "continue" | "delete" | "stage" | "reload" | "close" | "ours" | "theirs" }
  | { action: "switch"; path: string };
function Side({
  label,
  value,
  path,
  action,
  choose,
  blocked,
}: {
  label: string;
  value: string | null;
  path: string;
  action: string;
  choose: () => void;
  blocked: boolean;
}) {
  return (
    <section className="merge-column">
      <div className="merge-heading">
        <strong>{label}</strong>
        <button disabled={blocked} onClick={choose}>
          {action}
        </button>
      </div>
      {value === null ? (
        <p className="merge-blank">{tx("此版本已删除文件")}</p>
      ) : value === "" ? (
        <p className="merge-blank">{tx("此处没有内容")}</p>
      ) : (
        <MergeCode initial={value} path={path} label={label} />
      )}
    </section>
  );
}
function confirmLabel(choice: Choice, cherryPick = false) {
  switch (choice.action) {
    case "continue":
      if (cherryPick) return tx("将提交以下全部暂存文件。确认继续拣选？");
      return tx("将使用合并消息提交以下全部暂存文件。确认继续合并？");
    case "abort":
      if (cherryPick) return tx("中止将丢弃本次拣选的暂存结果和冲突编辑。确认中止？");
      return tx("中止会撤销本次合并，当前冲突编辑和本次合并的暂存结果会丢失。确认中止？");
    case "delete":
      return tx("从工作区删除此文件并暂存删除操作？");
    case "stage":
      return tx("合并结果为空。确认保存并暂存空文件？");
    case "ours":
      return tx("用阶段 2 的完整文件覆盖当前合并结果？");
    case "theirs":
      return tx("用阶段 3 的完整文件覆盖当前合并结果？");
    default:
      return tx("当前合并结果尚未暂存。放弃本文件的编辑？");
  }
}

export function GitConflictDialog({
  directory,
  disabled,
  beforeMutation,
  onBusyChange,
  onChanged,
  close,
}: GitConflictProps & { close: () => void }) {
  useUiLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<MergeHandle>(null);
  const generation = useRef(0);
  const pending = useRef(false);
  const [list, setList] = useState<ConflictList>();
  const [path, setPath] = useState("");
  const [file, setFile] = useState<ConflictFile>();
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<Choice>();
  const [full, setFull] = useState(false);
  const [base, setBase] = useState(false);
  const [selected, setSelected] = useState(0);
  const value = useMemo(() => normalized(content), [content]);
  const { blocks, broken } = useMemo(
    () => scanConflicts(value, file?.markerSize, file),
    [value, file],
  );
  const index = Math.min(selected, Math.max(0, blocks.length - 1));
  const block = blocks[index];
  const chunk = !!block && !full;
  const locked = loading || busy || disabled;
  const dirty = !!file && content !== (file.working ?? "");
  const markers = broken || !!blocks.length;
  const canFinish = !!list?.merge && !list.blocked && !list.outside;
  const stagedMarkers = list?.markerPaths ?? [];
  const reviewPaths = list?.reviewPaths ?? [];
  const reviewCount = stagedMarkers.length + reviewPaths.length;
  async function readFile(target: string, ticket: number) {
    if (ticket !== generation.current) return;
    setFile(undefined);
    setPath(target);
    setContent("");
    setSelected(0);
    setBase(false);
    setFull(false);
    if (!target) return;
    const next = await invoke<ConflictFile>("git_conflict_file", { directory, path: target });
    if (ticket !== generation.current) return;
    setFile(next);
    setContent(next.working ?? "");
  }
  async function load(requested?: string, refresh = true) {
    const ticket = ++generation.current;
    setLoading(true);
    setError("");
    setConfirm(undefined);
    try {
      const next =
        refresh || !list ? await invoke<ConflictList>("git_conflicts", { directory }) : list;
      if (ticket !== generation.current) return;
      setList(next);
      const target =
        requested && next.conflicts.includes(requested) ? requested : (next.conflicts[0] ?? "");
      await readFile(target, ticket);
    } catch (e) {
      if (ticket === generation.current) setError(conflictError(e));
    } finally {
      if (ticket === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    void load();
    return () => {
      generation.current++;
      if (el?.open) el.close();
    };
  }, [directory]);
  function navigate(choice: Choice) {
    if (pending.current) return;
    if (dirty || !["switch", "reload", "close"].includes(choice.action)) {
      setConfirm(choice);
      return;
    }
    accept(choice);
  }
  function cancel() {
    if (confirm) setConfirm(undefined);
    else if (!busy) navigate({ action: "close" });
  }
  const backdrop = useDialogBackdrop(cancel);
  function accept(choice: Choice) {
    setConfirm(undefined);
    setNotice("");
    switch (choice.action) {
      case "close":
        return close();
      case "switch":
        return void load(choice.path, false);
      case "reload":
        return void load(path);
      case "ours":
      case "theirs": {
        const raw = file?.[choice.action];
        if (raw !== undefined && raw !== null)
          editor.current?.replace(0, value.length, normalized(raw));
        setSelected(0);
        return;
      }
      default:
        return mutate(choice.action);
    }
  }
  function mutate(action: "stage" | "delete" | "continue" | "abort") {
    if (!list || pending.current || locked) return;
    if ((action === "stage" && markers) || (action === "continue" && stagedMarkers.length)) return;
    const ticket = generation.current;
    beforeMutation(
      async () => {
        if (ticket !== generation.current || pending.current) return;
        pending.current = true;
        setBusy(true);
        setError("");
        setNotice("");
        onBusyChange?.(true);
        try {
          if (action === "abort" || action === "continue") {
            await invoke("git_merge_finish", { directory, action, token: list.token });
            onChanged?.();
            close();
          } else if (file) {
            const remove = action === "delete";
            await invoke("git_conflict_resolve", {
              directory,
              resolution: {
                path,
                token: file.token,
                result: remove ? null : content,
                delete: remove,
              },
            });
            onChanged?.();
            setNotice(tx("已解决并暂存 {p0}", { p0: path }));
            setFile(undefined);
            setContent("");
            await load();
          }
        } catch (e) {
          setError(conflictError(e));
        } finally {
          pending.current = false;
          setBusy(false);
          onBusyChange?.(false);
        }
      },
      { root: list.root },
    );
  }
  function jump(i: number) {
    if (!blocks.length) return;
    const next = (i + blocks.length) % blocks.length;
    setSelected(next);
    setFull(false);
    editor.current?.jump(blocks[next].from);
  }
  function apply(choice: BlockChoice) {
    if (!block || locked || !editor.current) return;
    const insert = blockResult(block, choice);
    editor.current.replace(block.from, block.to, insert);
    const target = blocks[index + 1] ?? (blocks.length > 1 ? blocks[0] : undefined);
    if (target) {
      const offset =
        target.from > block.from
          ? target.from + insert.length - (block.to - block.from)
          : target.from;
      setSelected(index + 1 < blocks.length ? index : 0);
      editor.current.jump(offset);
    }
  }
  function adopt(side: "ours" | "theirs") {
    if (chunk) apply(side);
    else navigate({ action: file?.[side] === null ? "delete" : side });
  }
  const stageDisabled = locked || markers || !file || !!confirm;
  function save() {
    if (stageDisabled) return;
    if (!content.length) navigate({ action: "stage" });
    else mutate("stage");
  }
  return createPortal(
    <dialog
      className="git-conflict-dialog"
      ref={dialog}
      aria-label={tx("解决 Git 冲突")}
      {...backdrop}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          e.stopPropagation();
          save();
        }
      }}
    >
      <header>
        <h2>{tx("解决 Git 冲突")}</h2>
        {list && (
          <span title={displayLocalPath(list.root)}>
            {list.branch || "HEAD"} · {list.head.slice(0, 8)}{" "}
            {list.merge && " ← " + list.merge.slice(0, 8)}
          </span>
        )}
        <button className="dialog-close" disabled={busy} aria-label={tx("关闭")} onClick={cancel}>
          <ToolbarIcon name="close" plain />
        </button>
      </header>
      <div className="merge-toolbar">
        <select
          aria-label={tx("冲突文件")}
          value={path}
          title={path}
          disabled={locked || !list?.conflicts.length || !!confirm}
          onChange={(e) => navigate({ action: "switch", path: e.target.value })}
        >
          {!list?.conflicts.length && (
            <option value="">
              {loading
                ? tx("正在读取…")
                : reviewCount || list?.markerError
                  ? tx("检查暂存区")
                  : tx("无未解决文件")}
            </option>
          )}
          {list?.conflicts.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <span>
          {list?.markerError
            ? tx("暂存区检查未完成")
            : reviewCount
              ? tx("需核对 {p0} 个文件", { p0: reviewCount })
              : tx("剩余 {p0} 个文件", {
                  p0: (list?.conflicts.length ?? 0) + (list?.outside ?? 0),
                })}
        </span>
        <button disabled={locked} onClick={() => navigate({ action: "reload" })}>
          {tx("重新读取")}
        </button>
        {file && (
          <>
            <button
              className="merge-spacer"
              aria-pressed={full}
              disabled={locked || !block}
              onClick={() => setFull(!full)}
            >
              {chunk ? tx("查看完整文件") : tx("查看当前冲突块")}
            </button>
            <button
              aria-pressed={base}
              disabled={locked || file.base === null}
              onClick={() => setBase(!base)}
            >
              {tx("共同祖先")}
            </button>
          </>
        )}
      </div>
      {notice && (
        <div className="merge-message" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="merge-message" role="alert">
          {error}
        </div>
      )}
      {list?.blocked && (
        <div className="merge-message" role="status">
          {conflictError(list.blocked)}
        </div>
      )}
      {loading ? (
        <div className="merge-blank">{tx("正在读取冲突文件…")}</div>
      ) : file ? (
        <div className="merge-workspace">
          <div className="merge-navigation">
            <button
              aria-label={tx("上一个冲突")}
              title={tx("上一个冲突")}
              disabled={locked || !block}
              onClick={() => jump(index - 1)}
            >
              <ToolbarIcon name="previous" />
            </button>
            <span role="status">
              {block
                ? tx("冲突 {p0} / {p1}", { p0: index + 1, p1: blocks.length })
                : broken
                  ? tx("请修复不完整的冲突标记")
                  : tx("未检测到冲突标记")}
            </span>
            <button
              aria-label={tx("下一个冲突")}
              title={tx("下一个冲突")}
              disabled={locked || !block}
              onClick={() => jump(index + 1)}
            >
              <ToolbarIcon name="next" />
            </button>
            {chunk && (
              <>
                <Assist
                  title={tx("AI 建议")}
                  disabled={locked || !!confirm || sensitivePath(path)}
                  request={() => ({
                    title: tx("合并冲突建议"),
                    instruction: tx(
                      "合并当前和传入的冲突块，保留双方意图。仅输出替代该冲突块的代码，不输出冲突标记或解释。",
                    ),
                    source: {
                      page: "conflicts",
                      title: path,
                      path,
                      text: value.slice(block.from, block.to),
                    },
                    plain: true,
                    action: tx("替换当前冲突块"),
                    apply: (result) => {
                      if (!editor.current) throw Error(tx("上下文已改变。请重新确认。"));
                      const insert = normalized(result);
                      editor.current.replace(
                        block.from,
                        block.to,
                        insert +
                          (value.slice(block.from, block.to).endsWith("\n") &&
                          !insert.endsWith("\n")
                            ? "\n"
                            : ""),
                      );
                    },
                  })}
                />
                <button disabled={locked || !!confirm} onClick={() => apply("both")}>
                  {tx("先当前后传入")}
                </button>
                <button disabled={locked || !!confirm} onClick={() => apply("reverse")}>
                  {tx("先传入后当前")}
                </button>
              </>
            )}
            <button
              className="merge-spacer"
              disabled={locked || !!confirm}
              onClick={() => editor.current?.history(true)}
            >
              {tx("撤销")}
            </button>
            <button disabled={locked || !!confirm} onClick={() => editor.current?.history(false)}>
              {tx("重做")}
            </button>
          </div>
          {base && file.base !== null && (
            <section className="merge-ancestor">
              <b>
                {chunk && block.base !== null
                  ? tx("共同祖先 · 当前冲突块")
                  : tx("共同祖先 · 完整文件")}
              </b>
              <MergeCode
                label={tx("共同祖先")}
                initial={chunk ? (block.base ?? file.base) : file.base}
                path={path}
              />
            </section>
          )}
          <div className="merge-panes">
            <Side
              label={tx("当前 · 阶段 2")}
              value={chunk ? block.ours : file.ours}
              path={path}
              action={
                chunk ? tx("采用当前") : file.ours === null ? tx("接受删除") : tx("使用整个文件")
              }
              choose={() => adopt("ours")}
              blocked={locked || !!confirm}
            />
            <section className="merge-column merge-result">
              <div className="merge-heading">
                <strong>
                  {tx("合并结果")}
                  {dirty ? " *" : ""}
                </strong>
                <span>{tx("可编辑")}</span>
              </div>
              <MergeCode
                key={file.token}
                ref={editor}
                label={tx("合并结果")}
                initial={file.working ?? ""}
                path={path}
                active={block}
                busy={locked || !!confirm}
                update={setContent}
              />
            </section>
            <Side
              label={tx("传入 · 阶段 3")}
              value={chunk ? block.theirs : file.theirs}
              path={path}
              action={
                chunk ? tx("采用传入") : file.theirs === null ? tx("接受删除") : tx("使用整个文件")
              }
              choose={() => adopt("theirs")}
              blocked={locked || !!confirm}
            />
          </div>
        </div>
      ) : (
        <div className="merge-overview">
          {list && !path && (
            <>
              <strong>
                {list.outside
                  ? tx("所选目录之外还有冲突")
                  : list.markerError
                    ? tx("暂存区检查未完成")
                    : stagedMarkers.length
                      ? tx("暂存区仍有冲突标记")
                      : reviewPaths.length
                        ? tx("请核对文档中的分隔线")
                        : tx("所有冲突已解决")}
              </strong>
              {list.markerError && (
                <div className="merge-message" role="alert">
                  {conflictError(list.markerError)}
                </div>
              )}
              {stagedMarkers.length > 0 && (
                <div className="merge-message" role="alert">
                  {tx("请修复以下文件中的标记，重新暂存后点击“重新读取”。")}
                  <ul>
                    {stagedMarkers.map((path) => (
                      <li key={path}>{path}</li>
                    ))}
                  </ul>
                </div>
              )}
              {reviewPaths.length > 0 && (
                <div className="merge-message" role="status">
                  {tx("以下文档新增了等号分隔线。请确认它们用于标题或正文，再继续合并。")}
                  <ul>
                    {reviewPaths.map((path) => (
                      <li key={path}>{path}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p>
                {list.merge
                  ? list.message
                  : tx("当前没有待继续的合并。其他 Git 操作请在终端完成。")}
              </p>
              {list.cherryPick && !list.staged.length && (
                <p>{tx("没有需要提交的差异。可以中止本次拣选。")}</p>
              )}
              <span>{tx("暂存文件（{p0}）", { p0: list.staged.length })}</span>
              <ul>
                {list.staged.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {confirm && (
        <div role="alert" className="merge-confirm">
          <div>
            {confirmLabel(confirm, list?.cherryPick)}
            {(confirm.action === "continue" || confirm.action === "abort") && list && (
              <pre>{[...list.conflicts, ...list.staged].join("\n")}</pre>
            )}
          </div>
          <button className="merge-spacer" onClick={() => setConfirm(undefined)}>
            {tx("取消")}
          </button>
          <button
            className={confirm.action === "continue" ? "primary" : "danger"}
            disabled={locked && confirm.action !== "close"}
            onClick={() => accept(confirm)}
          >
            {tx("确认")}
          </button>
        </div>
      )}
      <footer>
        {list?.merge && (
          <button
            className="merge-abort"
            disabled={locked || !canFinish || !!confirm}
            onClick={() => navigate({ action: "abort" })}
          >
            {list.cherryPick ? tx("中止拣选") : tx("中止合并")}
          </button>
        )}
        <small>
          {busy
            ? tx("正在执行 Git 操作…")
            : file
              ? markers
                ? tx("逐块选择或直接编辑中间的文件。")
                : tx("请检查完整结果，再保存并暂存。")
              : null}
        </small>
        <button className="merge-spacer" disabled={busy} onClick={cancel}>
          {tx("关闭")}
        </button>
        {file && (
          <button className="primary" disabled={stageDisabled} onClick={save}>
            {tx("保存并标记已解决")}
          </button>
        )}
        {list?.merge && (
          <button
            className="primary"
            disabled={
              locked ||
              !canFinish ||
              !!list.conflicts.length ||
              (list.cherryPick && !list.staged.length) ||
              !!stagedMarkers.length ||
              !!list.markerError ||
              !!confirm
            }
            onClick={() => navigate({ action: "continue" })}
          >
            {list.cherryPick ? tx("继续拣选") : tx("继续合并")}
          </button>
        )}
      </footer>
    </dialog>,
    document.body,
  );
}
