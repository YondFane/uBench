import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { jobTime } from "../lib/hosting";
import { localizeMessage, tx } from "../lib/i18n";
import { githubStatus } from "../lib/github-i18n";
import { useOptionalDesk } from "./workbench/Bridge";

type Run = {
  number: number;
  title: string;
  status: string;
  branch: string;
  sha: string;
  event: string;
  message?: string;
  updated: string;
  url: string;
};
type Job = { title: string; status: string; start?: string; end?: string; url: string };

export function HostingRuns({
  directory,
  repository,
  gitlab,
  open,
  revision,
}: {
  directory: string;
  repository: string;
  gitlab: boolean;
  open: (url: string) => void;
  revision: number;
}) {
  const desk = useOptionalDesk();
  const [items, setItems] = useState<Run[]>([]);
  const [selected, setSelected] = useState<number>();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const current = items.find((item) => item.number === selected);
  useEffect(() => {
    if (!repository) return;
    let active = true;
    setError("");
    setLoading(true);
    setJobs([]);
    void (async () => {
      try {
        const args = { directory, repository, gitlab };
        const data = await invoke<Run[]>("hosting_runs", args);
        if (!active) return;
        setItems(data);
        if (!data.some((job) => job.number === selected)) {
          setSelected(undefined);
          return;
        }
        const rows = await invoke<Job[]>("hosting_runs", { ...args, number: selected });
        if (active) setJobs(rows);
      } catch (reason) {
        if (active) setError(String(reason));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [directory, repository, gitlab, revision, selected]);
  if (!repository) return null;
  return (
    <section className="github-items hosting-runs" aria-label={tx("最近的工作流")}>
      {error && <p role="alert">{localizeMessage(error)}</p>}
      {loading && <p role="status">{tx("正在读取…")}</p>}
      {current ? (
        <>
          <button onClick={() => setSelected(undefined)}>{tx("‹ 返回列表")}</button>
          <h3>
            {current.title} · #{current.number}
          </h3>
          <p>{current.message}</p>
          <p>
            {current.branch} · {current.sha?.slice(0, 10)} · {githubStatus(current.status)}
          </p>
          <div className="agent-buttons">
            <button onClick={() => open(current.url)}>{tx("打开工作流")}</button>
            {desk && (
              <>
                <button onClick={() => desk.go("branches")}>{tx("查看分支")}</button>
                <button onClick={() => desk.go("delivery")}>{tx("进入发布中心")}</button>
              </>
            )}
          </div>
          {jobs.map((job) => (
            <button key={job.url} className="git-commit" onClick={() => open(job.url)}>
              <span>{job.title}</span>
              <small>
                {githubStatus(job.status)} {jobTime(job.start, job.end)}
              </small>
            </button>
          ))}
          {jobs.length >= 100 && <small>{tx("已显示前 100 项，请在浏览器中查看完整记录。")}</small>}
          {!loading && !error && !jobs.length && <p>{tx("暂无构建任务。")}</p>}
        </>
      ) : (
        <>
          {items.map((run) => (
            <button key={run.number} className="git-commit" onClick={() => setSelected(run.number)}>
              <span>
                {run.title} · #{run.number}
              </span>
              <small>
                {githubStatus(run.status)} · {run.branch} · {run.sha?.slice(0, 8)}
              </small>
              <small>
                {run.event} · {run.updated ? new Date(run.updated).toLocaleString() : ""}
              </small>
            </button>
          ))}
          {!loading && !error && !items.length && <p>{tx("暂无工作流记录。")}</p>}
        </>
      )}
    </section>
  );
}
