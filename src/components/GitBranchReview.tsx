import { useEffect, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { localizeMessage, tx } from "../lib/i18n";
import type { ReferenceCatalog } from "../lib/git-references";
import type { GitChange } from "../lib/git-snapshot";
import type { GitCommit } from "./GitHistoryDock";
import type { GitComparison } from "./GitPanel";
import { ToolbarIcon } from "./SidebarIcon";

type Review = {
  left: string;
  right: string;
  before: string;
  counts: [number, number];
  files: GitChange[];
};

function ExclusiveCommits({
  directory,
  include,
  exclude,
  count,
  name,
  selected,
  onPick,
}: {
  directory: string;
  include: string;
  exclude: string;
  count: number;
  name: string;
  selected?: string;
  onPick: (item: GitCommit) => void;
}) {
  const [items, setItems] = useState<GitCommit[]>([]);
  const [limit, setLimit] = useState(100);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const skip = items.length;
  useEffect(() => {
    if (skip >= Math.min(count, limit)) return;
    let active = true;
    invoke<GitCommit[]>("git_review_commits", { directory, include, exclude, skip })
      .then((page) => {
        if (!active) return;
        if (!page.length) setError(tx("提交列表已变化，请刷新。"));
        else setItems((prev) => [...prev, ...page]);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [directory, include, exclude, count, limit, skip, retry]);
  return (
    <section>
      <h4>
        {tx("仅 {p0}", { p0: name })} <b>{count}</b>
      </h4>
      <div
        onScroll={(event) => {
          const el = event.currentTarget;
          if (
            skip === limit &&
            skip < count &&
            el.scrollTop + el.clientHeight >= el.scrollHeight - 100
          )
            setLimit(limit + 100);
        }}
      >
        {!count && <span className="inspector-message">{tx("没有独有提交")}</span>}
        {items.map((item) => (
          <button
            key={item.id}
            aria-pressed={selected === item.id}
            title={item.message || item.subject}
            onClick={() => onPick(item)}
          >
            <span>{item.subject}</span>
            <small>{item.author}</small>
            <code>{item.id.slice(0, 8)}</code>
          </button>
        ))}
        {error ? (
          <p role="alert">
            {localizeMessage(error)}{" "}
            <button
              onClick={() => {
                setError("");
                setRetry(retry + 1);
              }}
            >
              {tx("重试")}
            </button>
          </p>
        ) : (
          skip < Math.min(count, limit) && (
            <span className="inspector-message">{tx("正在读取…")}</span>
          )
        )}
      </div>
    </section>
  );
}

export function GitBranchReview({
  directory,
  initial,
  revision,
  onClose,
  children,
}: {
  directory: string;
  initial: string;
  revision: number;
  onClose?: () => void;
  children: (comparison: GitComparison, header: ReactNode, root?: string) => ReactNode;
}) {
  const [base, setBase] = useState(initial);
  const [target, setTarget] = useState("HEAD");
  const [fromFork, setFork] = useState(true);
  const [reload, setReload] = useState(0);
  const [catalog, setCatalog] = useState<ReferenceCatalog>();
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [selected, setSelected] = useState<GitCommit>();
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    let active = true;
    setCatalogError("");
    invoke<ReferenceCatalog>("git_references", { directory })
      .then((next) => {
        if (active) setCatalog(next);
      })
      .catch((reason) => {
        if (active) setCatalogError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [directory, revision, reload]);
  useEffect(() => {
    let active = true;
    setReview(undefined);
    setError("");
    setSelected(undefined);
    invoke<Review>("git_branch_review", { directory, base, target, fromFork })
      .then((next) => {
        if (active) setReview(next);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [directory, base, target, fromFork, revision, reload]);
  const refs = catalog?.references ?? [];
  const name = (ref: string) =>
    ref === "HEAD"
      ? (refs.find((item) => item.current)?.name ?? "HEAD")
      : (refs.find((item) => item.full_name === ref)?.name ?? ref);
  function picker(label: string, value: string, change: (value: string) => void) {
    return (
      <label>
        {label}
        <select
          aria-label={label}
          value={value}
          title={value}
          onChange={(e) => change(e.target.value)}
        >
          {!refs.some((ref) => ref.full_name === value) && <option value={value}>{value}</option>}
          {refs.map((ref) => (
            <option key={ref.full_name} value={ref.full_name}>
              {ref.kind === "head"
                ? name("HEAD") + " (HEAD)"
                : ref.kind === "tag"
                  ? "# " + ref.name
                  : ref.name}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const comparison = useMemo<GitComparison | undefined>(() => {
    if (!review) return;
    if (selected) return { mode: "commit", reference: selected.id, title: selected.id.slice(0, 8) };
    return {
      mode: "commit",
      reference: review.right,
      title: target,
      selectionFiles: review.files.map((change) => ({
        ...change,
        before: review.before,
        after: review.right,
      })),
    };
  }, [selected, review, target]);
  const totals = useMemo(
    () =>
      review?.files.reduce(
        ([a, d], file) => [a + (file.stats?.[0] ?? 0), d + (file.stats?.[1] ?? 0)],
        [0, 0],
      ),
    [review],
  );
  return (
    <section className="git-branch-review" aria-label={tx("分支对比")}>
      <div className="git-review-pickers">
        {picker(tx("基准"), base, setBase)}
        <button
          aria-label={tx("交换对比分支")}
          title={tx("交换对比分支")}
          onClick={() => {
            setBase(target);
            setTarget(base);
          }}
        >
          ⇄
        </button>
        {picker(tx("对比"), target, setTarget)}
        <div className="git-review-modes">
          <button aria-pressed={fromFork} onClick={() => setFork(true)}>
            {tx("从共同祖先")}
          </button>
          <button aria-pressed={!fromFork} onClick={() => setFork(false)}>
            {tx("两个分支最新版本")}
          </button>
        </div>
        <button
          className="toolbar-icon-button"
          aria-label={tx("刷新对比")}
          title={tx("刷新对比")}
          onClick={() => setReload((n) => n + 1)}
        >
          <ToolbarIcon name="restart" />
        </button>
        <button className="toolbar-icon-button" aria-label={tx("关闭分支对比")} onClick={onClose}>
          <ToolbarIcon name="close" />
        </button>
      </div>
      {catalogError && (
        <p role="alert" className="inspector-message">
          {localizeMessage(catalogError)}
        </p>
      )}
      {error ? (
        <p role="alert" className="inspector-message">
          {localizeMessage(error)}
        </p>
      ) : !review || !comparison ? (
        <p className="inspector-message">{tx("正在读取…")}</p>
      ) : (
        <>
          {children(
            comparison,
            selected ? (
              <>
                <button onClick={() => setSelected(undefined)}>‹ {tx("返回分支对比")}</button>
                <strong title={selected.subject}>
                  {selected.id.slice(0, 8)} · {selected.subject}
                </strong>
              </>
            ) : (
              <>
                <strong title={review.before + " → " + review.right}>
                  {fromFork ? tx("共同祖先") : name(base)} · {review.before.slice(0, 7)} →{" "}
                  {name(target)}
                </strong>
                <small>{tx("仅含已提交的改动")}</small>
                {totals && (
                  <span className="git-line-stats">
                    <span>+{totals[0]}</span>
                    <span>−{totals[1]}</span>
                  </span>
                )}
              </>
            ),
            catalog?.root,
          )}
          <button
            className="git-exclusive-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? "▸" : "▾"} {tx("分支独有提交")} · {review.counts[0]} / {review.counts[1]}
          </button>
          {!collapsed && (
            <div className="git-exclusive">
              {([0, 1] as const).map((i) => (
                <ExclusiveCommits
                  key={i}
                  directory={directory}
                  name={name(i ? target : base)}
                  count={review.counts[i]}
                  include={i ? review.right : review.left}
                  exclude={i ? review.left : review.right}
                  selected={selected?.id}
                  onPick={setSelected}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
