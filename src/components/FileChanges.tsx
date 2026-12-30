import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { fileLanguage } from "../lib/file-code";
import type { GitTreeSnapshot } from "../lib/git-file-status";
import { gitReadError, type GitChange } from "../lib/git-snapshot";
import {
  compactDiffFileHeader,
  diffSourceLines,
  linkedDiffLayout,
  parseGitDiff,
} from "../lib/git-diff";
import { localizeMessage, tx } from "../lib/i18n";
import { GitDiffContent, type GitDiffContentHandle } from "./GitDiffContent";

export function useFileRepository(directory: string | null, revision: number) {
  const [root, setRoot] = useState<string>();
  useEffect(() => {
    if (!directory) return;
    let disposed = false;
    void invoke<string | null>("git_branch", { directory }).then(
      (branch) => {
        if (!disposed) setRoot(branch ? directory : undefined);
      },
      (reason) => {
        if (!disposed) setRoot(gitReadError(reason) ? directory : undefined);
      },
    );
    return () => {
      disposed = true;
    };
  }, [directory, revision]);
  return !!directory && root === directory;
}

type Patch = { text: string; truncated: boolean };
type Result = { change?: GitChange; patch?: Patch; mode?: "working" | "staged"; error?: string };

export function FileChanges({
  directory,
  path,
  version,
  repositoryRevision,
  dirty,
  light,
  wrap,
}: {
  directory: string;
  path: string;
  version: string;
  repositoryRevision: number;
  dirty: boolean;
  light: boolean;
  wrap: boolean;
}) {
  const [result, setResult] = useState<Result>();
  const [staged, setStaged] = useState(false);
  const [revision, refresh] = useState(0);
  const [active, setActive] = useState(0);
  const split = useRef(50);
  const content = useRef<GitDiffContentHandle>(null);
  useEffect(() => {
    let disposed = false;
    setResult(undefined);
    setActive(0);
    async function read(): Promise<Result> {
      // Query this file after each save. A tree request may predate the write or omit a later page.
      // 每次保存后单独查这个文件，目录树的请求可能早于写入或未包含后续分页。
      const snapshot = await invoke<GitTreeSnapshot | null>("git_file_status", { directory, path });
      if (!snapshot || disposed) return {};
      if (snapshot.truncated || snapshot.changes.length > 1)
        return { error: tx("无法确定此文件的变更，请刷新后重试。") };
      const change = snapshot.changes[0];
      if (!change) return {};
      const mode =
        (staged || change.working === " ") && change.index !== " " && change.index !== "?"
          ? "staged"
          : "working";
      try {
        const patch = await invoke<Patch>("git_diff", {
          directory,
          path: change.path,
          mode,
          reference: null,
          fullFile: true,
        });
        return { change, patch, mode };
      } catch (reason) {
        return { change, mode, error: String(reason) };
      }
    }
    void read().then(
      (value) => {
        if (!disposed) setResult(value);
      },
      (reason) => {
        if (!disposed) setResult({ error: String(reason) });
      },
    );
    return () => {
      disposed = true;
    };
  }, [path, directory, version, repositoryRevision, staged, revision]);
  const lines = useMemo(
    () => compactDiffFileHeader(parseGitDiff(result?.patch?.text ?? "")),
    [result],
  );
  const layout = useMemo(() => linkedDiffLayout(lines), [lines]);
  const sourceLines = useMemo(() => diffSourceLines(lines), [lines]);
  useEffect(() => {
    if (layout.blocks.length) content.current?.jump(0, "center");
  }, [layout]);
  const change = result?.change;
  const mixed = change && change.index !== " " && change.index !== "?" && change.working !== " ";
  return (
    <section className="git-diff editor-diff" aria-label={tx("查看变更")}>
      <header>
        {mixed ? (
          <>
            <button aria-pressed={result.mode === "working"} onClick={() => setStaged(false)}>
              {tx("未暂存")}
            </button>
            <button aria-pressed={result.mode === "staged"} onClick={() => setStaged(true)}>
              {tx("已暂存")}
            </button>
          </>
        ) : (
          result?.mode && <span>{result.mode === "staged" ? tx("已暂存") : tx("未暂存")}</span>
        )}
        <button onClick={() => refresh((r) => r + 1)} disabled={!result}>
          {tx("刷新")}
        </button>
      </header>
      {dirty && <p className="editor-notice">{tx("只显示已保存到磁盘的变更。")}</p>}
      {result?.patch?.truncated && (
        <p className="editor-notice">{tx("差异过长，仅显示部分内容。")}</p>
      )}
      {!result ? (
        <p role="status" className="inspector-message">
          {tx("正在读取文件变更…")}
        </p>
      ) : result.error ? (
        <p role="alert" className="editor-error">
          {localizeMessage(result.error)}
        </p>
      ) : !result.patch?.text ? (
        <p className="inspector-message">{tx("没有差异。")}</p>
      ) : (
        <GitDiffContent
          ref={content}
          lines={lines}
          language={fileLanguage(path)}
          originalLanguage={fileLanguage(change?.original || path)}
          folded={false}
          activeBlock={active}
          onJump={(index) => content.current?.jump(index, "center")}
          onActiveBlock={setActive}
          sideBySide={false}
          layout={layout}
          linked={false}
          sourceLines={sourceLines}
          split={split}
          wrap={wrap}
          light={light}
        />
      )}
    </section>
  );
}
