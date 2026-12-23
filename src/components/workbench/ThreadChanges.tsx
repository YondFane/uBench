import { invoke } from "@tauri-apps/api/core";
import { lazy, memo, Suspense, useEffect, useRef, useState } from "react";
import { localizeMessage, tx } from "../../lib/i18n";
import {
  gitFilePath,
  gitReadError,
  sameGitSnapshot,
  type GitChange,
  type GitSnapshot,
} from "../../lib/git-snapshot";
import { changeStatus, groupChanges, isUntrackedChange } from "../../lib/git-changes";
import { sensitivePath } from "../../lib/workbench/context";
import { FileTypeIcon } from "../FileTypeIcon";
import { Sheet } from "./Common";
import { Icon } from "./Icons";

const CodeDiff = lazy(() => import("./Review").then(({ CodeDiff }) => ({ default: CodeDiff })));
type Selection = { change: GitChange; mode: "staged" | "working"; relative: string };
type Diff = { text: string; truncated: boolean; full_file: boolean };

function Preview({
  directory,
  item,
  close,
}: {
  directory: string;
  item: Selection;
  close: () => void;
}) {
  const [data, set] = useState<Diff>();
  const [error, fail] = useState("");
  const { mode, change, relative } = item;
  useEffect(() => {
    let live = true;
    void invoke<Diff>("git_diff", {
      directory,
      path: change.path,
      original: change.original,
      mode,
      fullFile: false,
    })
      .then((diff) => {
        if (live) set(diff);
      })
      .catch((e) => {
        if (live) fail(localizeMessage(e));
      });
    return () => {
      live = false;
    };
  }, [directory, change, mode]);
  const loading = <p>{tx("正在加载…")}</p>;
  return (
    <Sheet
      wide
      close={close}
      title={relative}
      subtitle={
        isUntrackedChange(change) ? tx("未跟踪") : mode === "staged" ? tx("已暂存") : tx("未暂存")
      }
    >
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        loading
      ) : !data.text ? (
        <p>{tx("没有可显示的差异")}</p>
      ) : (
        <div className="tw-git-diff">
          <Suspense fallback={loading}>
            <CodeDiff diff={data} change={change} />
          </Suspense>
        </div>
      )}
    </Sheet>
  );
}

export const ThreadChanges = memo(function ThreadChanges({
  directory,
  revision,
  visible,
}: {
  directory: string;
  revision?: string;
  visible: boolean;
}) {
  const [snapshot, set] = useState<GitSnapshot | null>(null);
  const [error, fail] = useState("");
  const [page, go] = useState(0);
  const [version, refresh] = useState(0);
  const [item, select] = useState<Selection>();
  const reading = useRef<Promise<GitSnapshot> | null>(null);
  useEffect(() => {
    if (!directory || !visible) return;
    let live = true,
      pending = false;
    const load = async () => {
      if (!live || pending || document.hidden) return;
      pending = true;
      try {
        // A refresh can replace this effect, but the previous Git process still owns its read.
        // 刷新会替换副作用，但上一次 Git 读取仍可能在执行。
        if (reading.current) await reading.current.catch(() => null);
        if (!live || document.hidden) return;
        reading.current = invoke<GitSnapshot>("git_snapshot", {
          directory,
          selectedOnly: true,
          page,
        });
        const next = await reading.current;
        if (live) {
          set((prev) => (sameGitSnapshot(prev, next) ? prev : next));
          fail("");
          go(next.page?.index ?? 0);
        }
      } catch (e) {
        if (live) {
          set(null);
          fail(localizeMessage(gitReadError(e)) || tx("当前目录不是 Git 仓库"));
        }
      } finally {
        if (live) reading.current = null;
        pending = false;
      }
    };
    void load();
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    const timer = setInterval(load, 6000);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [directory, revision, page, version, visible]);
  const info = snapshot?.page;
  if (!directory)
    return (
      <div className="tw-history" id="tw-side-content" role="tabpanel" aria-label={tx("变更文件")}>
        <p>{tx("工作目录已失效，请选择其他目录新建会话。")}</p>
      </div>
    );
  return (
    <div
      className="tw-history tw-git"
      id="tw-side-content"
      role="tabpanel"
      aria-label={tx("变更文件")}
    >
      <div className="tw-tree-bar">
        <Icon name="branches" size={14} />
        <strong title={directory}>{snapshot?.branch || directory.split(/[\\/]/).at(-1)}</strong>
        {snapshot && <small>{info?.total ?? snapshot.changes.length}</small>}
        <button title={tx("刷新")} onClick={() => refresh((v) => v + 1)}>
          <Icon name="refresh" size={14} />
        </button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !snapshot ? (
        <p>{tx("正在加载…")}</p>
      ) : (
        <>
          {!snapshot.changes.length && <p>{tx("工作目录没有变更")}</p>}
          {snapshot.truncated && <p>{tx("仅显示部分 Git 状态")}</p>}
          {(["staged", "working", "new"] as const).map((group) => {
            const mode = group === "staged" ? "staged" : "working";
            const changes = groupChanges(snapshot.changes, mode).filter((f) =>
              group === "new" ? isUntrackedChange(f) : !isUntrackedChange(f),
            );
            if (!changes.length) return null;
            return (
              <details open key={group}>
                <summary>
                  {group === "new"
                    ? tx("未跟踪")
                    : group === "working"
                      ? tx("未暂存")
                      : tx("已暂存")}{" "}
                  · {changes.length}
                </summary>
                {changes.map((change) => {
                  const relative = gitFilePath(directory, snapshot.root, change.path);
                  const restricted =
                    !relative ||
                    sensitivePath(relative) ||
                    !!(
                      change.original &&
                      (!gitFilePath(directory, snapshot.root, change.original) ||
                        sensitivePath(change.original))
                    );
                  const status = changeStatus(change, mode);
                  const stats = snapshot.stats?.[mode]?.[change.path];
                  return (
                    <button
                      key={change.path}
                      className="tw-git-file"
                      title={restricted ? tx("文件不在可预览范围内。") : change.path}
                      disabled={restricted}
                      onClick={() => {
                        if (relative && !restricted) select({ change, mode, relative });
                      }}
                    >
                      <FileTypeIcon filename={change.path} directory={false} />
                      <span>{relative || change.path}</span>
                      {stats && (
                        <small className="tw-count">
                          <span>+{stats[0]}</span>
                          <span>−{stats[1]}</span>
                        </small>
                      )}
                      <b data-change={status.state}>{status.letter}</b>
                    </button>
                  );
                })}
              </details>
            );
          })}
          {info && info.count > 1 && (
            <div className="tw-pages">
              <button
                title={tx("上一页")}
                disabled={!page}
                onClick={() => {
                  set(null);
                  go(page - 1);
                }}
              >
                <Icon name="back" />
              </button>
              {page + 1} / {info.count}
              <button
                title={tx("下一页")}
                disabled={page + 1 >= info.count}
                onClick={() => {
                  set(null);
                  go(page + 1);
                }}
              >
                <Icon name="next" />
              </button>
            </div>
          )}
        </>
      )}
      {item && <Preview directory={directory} item={item} close={() => select(undefined)} />}
    </div>
  );
});
