import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx, translate, localizeMessage, getUiLanguage } from "../../lib/i18n";
import { redact } from "../../lib/workbench/context";
import { useDesk } from "./Bridge";
import { Btn, CardTitle, Empty, Field, Head, Picker, Sheet, time, useActions } from "./Common";
import { Icon, type SymbolName } from "./Icons";
type Candidate = {
  repo: string | null;
  branch: string;
  head: string;
  clean: boolean;
  managed: boolean;
  workflowOk: boolean;
  version: string;
  versions: [string, string][];
  tag: string;
  versionOk: boolean;
  path: string;
  notes: string;
  notesOk: boolean;
  previous: string;
  commits: string[];
};
type Artifact = {
  name: string;
  digest?: string;
  bytes: number;
  url?: string;
  version?: string;
  verifiedAt?: number;
};
type Remote = {
  ci: boolean;
  sourceOk: boolean;
  tagOk: boolean;
  busy: boolean;
  published: boolean;
  mode: "tag" | "dispatch" | "create";
  canPublish: boolean;
  history: { tag: string; url: string; date: string | null; draft: boolean }[];
  workflows: {
    id: number;
    event: string;
    name: string;
    url: string;
    branch: string;
    date: string;
    updated: string;
    status: string;
    conclusion?: string;
    release: boolean;
  }[];
  assets: Artifact[];
};
type Result = { candidate: Candidate; remote: Remote | null };
type Receipt = { mode: Remote["mode"]; lastRun: number; run?: number; uncertain: boolean };
const releaseKey = ({ repo, tag, head }: Candidate) => JSON.stringify([repo, tag, head]);
function releaseRun(
  candidate: Candidate,
  remote: Remote | null | undefined,
  mode?: Remote["mode"],
) {
  if (mode !== "tag" && mode !== "dispatch") return;
  return remote?.workflows.find(
    (run) =>
      run.release &&
      (mode === "tag"
        ? run.event === "push" && run.branch === candidate.tag
        : run.event === "workflow_dispatch" && run.branch === candidate.branch),
  );
}
function github(url?: string) {
  if (!url || !url.startsWith("https://github.com/")) throw Error(tx("无效的 GitHub 链接。"));
  return invoke("open_external", { url });
}
function publishLabel(mode: Remote["mode"]) {
  return mode === "tag"
    ? tx("创建远程稳定标签并触发发布工作流")
    : mode === "dispatch"
      ? tx("重新运行标签发布工作流")
      : tx("在 GitHub 创建公开发布版本");
}
type Dialog =
  "versions" | "ci" | "verify" | "publish" | "notes" | "commits" | "versionsCheck" | "artifact";
function displayNotes(notes: string, lang: "zh" | "en") {
  const parts = notes.trim().match(/^(# .+)\n+## 中文\n+([\s\S]+?)\n+## English\n+([\s\S]+)$/);
  return parts ? parts[1] + "\n\n" + parts[lang === "zh" ? 2 : 3].trim() : notes;
}
function FileSize({ artifact }: { artifact: Artifact }) {
  return (
    <code title={String(artifact.bytes)}>
      {(artifact.bytes / (1024 * 1024)).toFixed(2)}
      {" MiB"}
    </code>
  );
}

export default function Delivery() {
  const { host, store, ask, page, go } = useDesk();
  const { copy, exportFile } = useActions();
  const [data, setData] = useState<Result>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [notes, setNotes] = useState<{ head: string; text: string }>();
  const [lang, setLang] = useState<"zh" | "en">(getUiLanguage() === "en" ? "en" : "zh");
  const [dialog, setDialog] = useState<Dialog>();
  const [confirmation, setConfirmation] = useState("");
  const [artifact, select] = useState<Artifact>();
  const [requests, setRequests] = useState(() => new Map<string, Receipt>());
  const [path, setPath] = useState("");
  const [key, setKey] = useState("");
  const [verified, setVerified] = useState<Artifact[]>([]);
  const ticket = useRef(0);
  const { directory } = host;
  const value = data?.candidate,
    remote = data?.remote;
  const draft = notes && notes.head === value?.head ? notes.text : undefined;
  const content = draft ?? value?.notes ?? "";
  const unsaved = draft !== undefined && content !== value?.notes;
  const close = () => {
    setDialog(undefined);
    setConfirmation("");
    setKey("");
    setError("");
  };
  const open = (name: Dialog) => {
    setError("");
    setDialog(name);
  };
  const inspect = async (online = false) => {
    const id = ++ticket.current;
    // A verification describes bytes read during one inspection. Never carry it to a refreshed build.
    // 验签结果只对应本次检查读取的文件内容，不沿用到刷新后的构建。
    setVerified([]);
    setConfirmation("");
    setError("");
    setPending(true);
    try {
      const result = await invoke<Result>("workbench_delivery", {
        directory,
        operation: { action: online ? "remote" : "inspect" },
      });
      if (id !== ticket.current) return;
      setData(result);
      // Pin the first new run. A delayed reply or a later unrelated run cannot unlock it.
      // 绑定首次出现的新运行，旧响应或后续无关运行均不能解锁重试。
      const key = releaseKey(result.candidate);
      setRequests((old) => {
        const receipt = old.get(key);
        if (!receipt || receipt.run !== undefined) return old;
        const run = releaseRun(result.candidate, result.remote, receipt.mode);
        if (!run || !Number.isSafeInteger(run.id) || run.id <= receipt.lastRun) return old;
        return new Map(old).set(key, { ...receipt, run: run.id, uncertain: false });
      });
    } catch (err) {
      if (id === ticket.current) {
        setError(redact(localizeMessage(err)));
        setData((old) => (online && old ? { ...old, remote: null } : undefined));
      }
    } finally {
      if (id === ticket.current) setPending(false);
    }
  };
  useEffect(() => {
    if (page === "delivery" && host.active) void inspect();
    return () => {
      ticket.current++;
    };
  }, [directory, host.active, page, host.branch]);
  if (!value)
    return (
      <>
        <Head page="delivery">
          <Btn icon="refresh" disabled={pending} onClick={() => void inspect()}>
            {tx("刷新")}
          </Btn>
        </Head>
        <div className="wb-card wb-grow">
          <Empty
            title={pending ? tx("正在读取…") : error || tx("请选择有效的 Git 仓库。")}
            icon="delivery"
          >
            <Btn icon="git" disabled={pending} onClick={() => go("git")}>
              {tx("Git 变更")}
            </Btn>
          </Empty>
        </div>
      </>
    );
  const verify = async () => {
    if (pending) return;
    setPending(true);
    setError("");
    const identity = (name: string) => {
      const norm = name
        .replaceAll("\\", "/")
        .split("/")
        .filter((v) => v && v !== ".")
        .join("/")
        .normalize();
      return host.windows || host.mac ? norm.toLowerCase() : norm;
    };
    const candidate = identity(path.trim());
    setVerified((items) => items.filter((a) => identity(a.name) !== candidate));
    try {
      const result = await invoke<Artifact>("workbench_delivery", {
        directory,
        operation: { action: "verify", path: path.trim(), key: key.trim(), version: value.version },
      });
      setVerified((prev) => [{ ...result, verifiedAt: Date.now() }, ...prev].slice(0, 20));
      setPath("");
      close();
    } catch (err) {
      setError(localizeMessage(err));
    } finally {
      setPending(false);
    }
  };
  const save = () => {
    close();
    host.protect(async () => {
      try {
        await invoke("workbench_delivery", {
          directory,
          operation: { action: "save", notes: content, head: value.head, tag: value.tag },
        });
        setNotes(undefined);
        store.tell(tx("发布说明已写入本地文件。请在 Git 中审查并提交。"));
        return () => host.openFile(value.path);
      } catch (err) {
        store.showError(err);
        setError(localizeMessage(err));
      }
    });
  };
  const target = value.repo + "@" + value.tag;
  const requestKey = releaseKey(value);
  const receipt = requests.get(requestKey);
  const latest = releaseRun(value, remote, receipt?.mode);
  const failed =
    !!latest &&
    latest.id === receipt?.run &&
    latest.status === "completed" &&
    ["failure", "timed_out", "cancelled", "startup_failure", "action_required"].includes(
      latest.conclusion ?? "",
    );
  const locked =
    !!receipt &&
    !(
      failed &&
      remote?.mode === "dispatch" &&
      remote.canPublish &&
      !remote.published &&
      !remote.busy
    );
  const canPublish =
    !!remote?.canPublish &&
    !remote.busy &&
    !remote.published &&
    !!value.repo &&
    !locked &&
    !unsaved &&
    !pending;
  const publish = async () => {
    if (!canPublish || confirmation !== target || !remote) return;
    setConfirmation("");
    setPending(true);
    setError("");
    try {
      const result = await invoke<{ submitted: boolean; lastRun: number; error?: string }>(
        "workbench_delivery",
        {
          directory,
          operation: {
            action: "publish",
            head: value.head,
            repository: value.repo,
            mode: remote.mode,
            confirmation,
          },
        },
      );
      const lastRun = Math.max(
        result.lastRun ?? 0,
        receipt?.lastRun ?? 0,
        ...remote.workflows
          .filter((run) => run.release && Number.isSafeInteger(run.id))
          .map((run) => run.id),
      );
      setRequests((old) =>
        new Map(old).set(requestKey, { mode: remote.mode, lastRun, uncertain: !result.submitted }),
      );
      if (!result.submitted) {
        setError(
          redact(
            localizeMessage(
              result.error || tx("无法确认发布请求是否送达。请先在 GitHub 核对运行记录。"),
            ),
          ),
        );
        return;
      }
      close();
      store.tell(tx("发布请求已提交。请刷新远程状态核对结果。"));
      await inspect(true);
    } catch (err) {
      setData((old) => (old ? { ...old, remote: null } : old));
      setError(redact(localizeMessage(err)));
    } finally {
      setPending(false);
    }
  };
  const notesTemplate = value.managed
    ? `# uBench ${value.version}\n\n## ` + translate("zh-Hans", "中文") + "\n\n\n## English\n\n"
    : `# ${value.tag}\n\n`;
  const artifacts = remote?.assets ?? [];
  const local = verified.filter((a) => a.version === value.version);
  const gates = [
    [tx("版本号一致"), value.versionOk, () => open("versionsCheck")],
    ...(value.managed
      ? [[tx("发布工作流已配置"), value.workflowOk, () => go("git")] as const]
      : []),
    [tx("发布说明已提交"), value.notesOk && !unsaved, () => open("notes")],
    [tx("工作目录干净"), value.clean, () => go("git")],
    [tx("分支来源正确"), remote?.sourceOk, () => go("branches")],
    [tx("回归通过"), remote?.ci, () => open("ci")],
    [tx("远程标签无冲突"), remote?.tagOk, () => open("versions")],
  ] as const;
  const steps: [string, SymbolName, boolean | undefined, Dialog][] = [
    [tx("版本检查"), "file", value.versionOk && value.notesOk, "versionsCheck"],
    [tx("自动回归"), "checks", remote?.ci, "ci"],
    [tx("本地验签"), "shield", local.length ? true : undefined, "verify"],
    [
      tx("人工确认"),
      "review",
      (locked && !receipt?.uncertain) || remote?.published || undefined,
      "publish",
    ],
    [tx("正式发布"), "delivery", remote?.published, "versions"],
  ];
  const link = (url?: string) => {
    try {
      void github(url).catch((err) => setError(localizeMessage(err)));
    } catch (err) {
      setError(localizeMessage(err));
    }
  };
  const showDraft = () => {
    setNotes({ head: value.head, text: draft ?? (value.notes || notesTemplate) });
    open("notes");
  };
  return (
    <>
      <Head page="delivery" detail={value.repo ?? tx("本地项目")}>
        <Btn icon="refresh" disabled={pending} onClick={() => void inspect()}>
          {tx("本地检查")}
        </Btn>
        <Btn icon="hosting" disabled={!value.repo || pending} onClick={() => void inspect(true)}>
          {pending ? tx("正在检查…") : tx("读取 GitHub")}
        </Btn>
        <Btn icon="history" onClick={() => open("versions")}>
          {tx("历史版本")}
        </Btn>
        <Btn icon="delivery" tone="primary" disabled={pending} onClick={() => open("publish")}>
          {remote?.published ? tx("发布摘要") : tx("确认发布")}
        </Btn>
      </Head>
      {error && !dialog && (
        <div role="alert" className="wb-error-text">
          {error}
        </div>
      )}
      <div className="wb-delivery wb-scroll">
        <div className="wb-card">
          <div className="wb-row wb-pad wb-wrap wb-release-title">
            <span className="wb-tile">
              <Icon name="delivery" size={20} />
            </span>
            <h3>{value.tag || tx("未识别稳定版本")}</h3>
            <span className="wb-status" data-status={remote?.published ? "ok" : "warn"}>
              {remote?.published
                ? tx("已发布")
                : remote?.busy
                  ? tx("构建中")
                  : locked
                    ? receipt?.uncertain
                      ? tx("待核对")
                      : tx("已提交请求")
                    : canPublish
                      ? tx("待确认")
                      : tx("待检查")}
            </span>
            <Icon name="branches" />
            <span>{value.branch || "HEAD"}</span>
            <code title={value.head}>{value.head.slice(0, 10)}</code>
            <span className="wb-fill" />
            <Btn tone="bare" icon="git" onClick={() => open("commits")}>
              {tx("变更来源")}
            </Btn>
          </div>
          <div className="wb-release-stages">
            {steps.map(([name, icon, passed, action]) => (
              <button type="button" key={name} data-ok={passed} onClick={() => open(action)}>
                <span>
                  <Icon name={icon} size={20} />
                  {passed && <i>✓</i>}
                </span>
                <b>{name}</b>
                <small>
                  {passed === undefined ? tx("未核验") : passed ? tx("已完成") : tx("未完成")}
                </small>
              </button>
            ))}
          </div>
        </div>
        <div className="wb-split wb-deliver-grid">
          <div className="wb-stack">
            <div className="wb-card wb-assets">
              <CardTitle
                title={tx("构建产物")}
                actions={
                  <>
                    <Btn icon="checks" tone="bare" onClick={() => open("ci")}>
                      {tx("构建记录")}
                    </Btn>
                    <Btn tone="soft" icon="shield" onClick={() => open("verify")}>
                      {tx("验证更新包")}
                    </Btn>
                  </>
                }
              />
              {artifacts.length + local.length === 0 ? (
                <div className="wb-pad wb-muted">
                  {remote
                    ? tx("此版本暂无远程产物。")
                    : tx("使用已登录的 GitHub CLI 读取远程产物，或验证项目内的本地更新包。")}
                </div>
              ) : (
                <div className="wb-scroll">
                  {[...local, ...artifacts].map((a, i) => (
                    <button
                      type="button"
                      key={i}
                      onClick={() => {
                        select(a);
                        open("artifact");
                      }}
                    >
                      <Icon name="file" />
                      <span title={a.name}>{a.name}</span>
                      <FileSize artifact={a} />
                      <small>
                        {!a.url
                          ? tx("本机已验签")
                          : artifacts.some((s) => s.name === a.name + ".sig")
                            ? tx("已附签名")
                            : tx("远程")}
                      </small>
                      <Icon name="next" size={14} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="wb-card">
              <CardTitle
                title={tx("发布前检查")}
                actions={
                  <small>
                    {gates.filter(([, passed]) => passed).length} / {gates.length}
                  </small>
                }
              />
              <div className="wb-gates">
                {gates.map(([name, passed, click]) => (
                  <button type="button" key={name} data-ok={passed} onClick={click}>
                    <Icon name={passed === undefined ? "clock" : passed ? "check" : "warning"} />
                    {name}
                  </button>
                ))}
              </div>
              <p className="wb-pad wb-muted">
                {value.managed
                  ? tx("uBench 仅从 release 已推送的提交发版。构建与签名校验由发布工作流执行。")
                  : tx(
                      "需要已提交的稳定版本和发布说明、远程分支一致，并通过对应的 GitHub Actions 推送检查。",
                    )}
              </p>
            </div>
          </div>
          <div className="wb-card wb-release-notes">
            <CardTitle
              title={tx("发布说明")}
              actions={
                <Picker
                  label={tx("语言")}
                  value={lang}
                  choose={setLang}
                  values={[
                    ["zh", tx("中文")],
                    ["en", "English"],
                  ]}
                />
              }
            />
            <div className="wb-pad wb-scroll">
              <pre>{displayNotes(content, lang) || tx("暂无发布说明")}</pre>
            </div>
            <div className="wb-row wb-wrap wb-pad">
              <Btn
                tone="bare"
                icon="sparkle"
                disabled={!value.commits.length}
                onClick={() =>
                  ask({
                    title: tx("起草发布说明"),
                    source: {
                      title: value.tag,
                      page: "delivery",
                      text: [value.tag, ...value.commits].join("\n"),
                    },
                    instruction:
                      tx(
                        "按提交概括本版真实可见的功能和使用步骤，避免未经验证的结论。输出 Markdown，中英双语。请遵循下方的标题格式。",
                      ) +
                      "\n" +
                      notesTemplate,
                    action: tx("填入草稿"),
                    apply: (text) => {
                      setNotes({ head: value.head, text });
                      open("notes");
                    },
                  })
                }
              >
                {tx("AI 草稿")}
              </Btn>
              <span className="wb-fill" />
              <Btn icon="edit" onClick={showDraft}>
                {tx("编辑说明")}
              </Btn>
            </div>
          </div>
        </div>
      </div>

      {dialog === "notes" && (
        <Sheet
          title={tx("编辑说明")}
          subtitle={value.path}
          wide
          close={close}
          footer={
            <>
              <Btn onClick={close}>{tx("保留草稿")}</Btn>
              <Btn icon="download" onClick={() => void exportFile("release", content)}>
                {tx("导出")}
              </Btn>
              <span className="wb-fill" />
              {value.notes && (
                <Btn
                  icon="file"
                  onClick={() => {
                    close();
                    host.openFile(value.path);
                  }}
                >
                  {tx("打开文件")}
                </Btn>
              )}
              <Btn tone="primary" disabled={!value.versionOk || !unsaved} onClick={save}>
                {tx("写入本地文件")}
              </Btn>
            </>
          }
        >
          <textarea
            className="wb-mono"
            rows={16}
            maxLength={100000}
            value={content}
            onChange={(e) => setNotes({ head: value.head, text: e.target.value })}
          />
          <div className="wb-caution">
            {tx("写入后需自行审查、提交并推送。发布工作流仅使用提交中的说明。")}
          </div>
          {unsaved && (
            <Btn tone="bare" onClick={() => setNotes(undefined)}>
              {tx("恢复已提交内容")}
            </Btn>
          )}
        </Sheet>
      )}
      {dialog === "verify" && (
        <Sheet
          title={tx("验证更新包")}
          close={close}
          busy={pending}
          footer={
            <>
              <Btn disabled={pending} onClick={close}>
                {tx("取消")}
              </Btn>
              <Btn
                tone="primary"
                disabled={pending || !key.trim() || !path.trim() || !value.versionOk}
                icon="shield"
                onClick={() => void verify()}
              >
                {tx("验证")}
              </Btn>
            </>
          }
        >
          <Field label={tx("项目内的更新包路径")}>
            <input value={path} onChange={(e) => setPath(e.target.value)} />
          </Field>
          <Field label={tx("受信任的更新公钥（Base64）")}>
            <textarea
              rows={4}
              className="wb-mono"
              maxLength={8192}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </Field>
          <small>
            {tx("读取同目录下同名的 .sig 文件，验证更新包及签名中的版本 {version}。", {
              version: value.version,
            })}
          </small>
          {error && <div className="wb-error-text">{error}</div>}
        </Sheet>
      )}
      {dialog === "artifact" && artifact && (
        <Sheet
          title={artifact.name}
          close={close}
          footer={
            <>
              <Btn onClick={close}>{tx("关闭")}</Btn>
              {artifact.url && (
                <Btn icon="open" onClick={() => link(artifact.url)}>
                  {tx("打开下载链接")}
                </Btn>
              )}
            </>
          }
        >
          <FileSize artifact={artifact} />
          <code>{artifact.digest ?? "—"}</code>
          {artifact.verifiedAt && (
            <small>
              {tx("验证时间")} · {new Date(artifact.verifiedAt).toLocaleString()} ·{" "}
              {tx("文件改变后请重新验证。")}
            </small>
          )}
          <p>
            {artifact.url
              ? tx("远程摘要来自 GitHub。签名文件的存在不代表本机已验证。")
              : tx("本地文件已通过公钥和签名版本验证。")}
          </p>
          {artifact.digest && (
            <Btn icon="copy" onClick={() => void copy(artifact.digest!)}>
              {tx("复制摘要")}
            </Btn>
          )}
          {error && <div className="wb-error-text">{error}</div>}
        </Sheet>
      )}
      {dialog === "versionsCheck" && (
        <Sheet title={tx("版本检查")} close={close}>
          {value.versions.map(([name, version]) => (
            <div key={name} className="wb-row">
              <code>{name}</code>
              <span className="wb-fill" />
              <strong>{version || "—"}</strong>
            </div>
          ))}
          <div className="wb-row">
            <code>{value.path}</code>
            <span className="wb-fill" />
            <Icon name={value.notesOk ? "check" : "warning"} />
          </div>
          {!value.versionOk && (
            <div className="wb-caution">
              {tx(
                "未识别到一致的稳定版本。请在项目根目录检查 package.json、Cargo.toml 或 Tauri 配置。",
              )}
            </div>
          )}
        </Sheet>
      )}
      {dialog === "commits" && (
        <Sheet
          title={tx("变更来源")}
          subtitle={(value.previous || "…") + " → " + value.head.slice(0, 10)}
          close={close}
        >
          <small>{tx("最多显示 60 条提交摘要。")}</small>
          <pre className="wb-output">{value.commits.join("\n")}</pre>
        </Sheet>
      )}
      {(dialog === "versions" || dialog === "ci") && (
        <Sheet
          title={dialog === "ci" ? tx("构建记录") : tx("历史版本")}
          close={close}
          footer={
            <>
              <Btn
                icon="refresh"
                disabled={pending || !value.repo}
                onClick={() => void inspect(true)}
              >
                {tx("读取 GitHub")}
              </Btn>
              <Btn onClick={close}>{tx("关闭")}</Btn>
            </>
          }
        >
          {error && <div className="wb-error-text">{error}</div>}
          {!remote ? (
            <p>{tx("需要 github.com 的 origin 远程仓库以及已登录的 GitHub CLI。")}</p>
          ) : (
            <div className="wb-selection">
              {dialog === "ci"
                ? remote.workflows.map((run, i) => (
                    <button type="button" key={i} onClick={() => link(run.url)}>
                      <Icon
                        name={
                          run.conclusion === "success"
                            ? "check"
                            : run.status === "completed"
                              ? "warning"
                              : "clock"
                        }
                      />
                      <span>
                        {run.name}
                        <small>
                          {run.branch} · {time(Date.parse(run.date), true)}
                        </small>
                      </span>
                      <span>{run.conclusion ?? run.status}</span>
                      <Icon name="open" />
                    </button>
                  ))
                : remote.history.map((r) => (
                    <button type="button" key={r.tag} onClick={() => link(r.url)}>
                      <Icon name="delivery" />
                      <span>
                        {r.tag}
                        <small>{r.date ? time(Date.parse(r.date), true) : tx("草稿")}</small>
                      </span>
                      <Icon name="open" />
                    </button>
                  ))}
              {!(dialog === "ci" ? remote.workflows : remote.history).length && (
                <Empty icon="history" title={tx("没有匹配结果")} />
              )}
            </div>
          )}
        </Sheet>
      )}
      {dialog === "publish" && (
        <Sheet
          title={remote?.published ? tx("发布摘要") : tx("确认发布")}
          busy={pending}
          close={close}
          footer={
            <>
              <Btn disabled={pending} onClick={close}>
                {tx("关闭")}
              </Btn>
              {!remote?.published && (
                <>
                  <Btn
                    icon="refresh"
                    disabled={!value.repo || pending}
                    onClick={() => void inspect(true)}
                  >
                    {tx("读取 GitHub")}
                  </Btn>
                  <Btn
                    tone="danger"
                    disabled={!canPublish || confirmation !== target}
                    icon="delivery"
                    onClick={() => void publish()}
                  >
                    {tx("确认发布")}
                  </Btn>
                </>
              )}
            </>
          }
        >
          <strong>{target}</strong>
          <code>
            {value.branch} · {value.head}
          </code>
          {gates.map(([name, passed]) => (
            <div key={name} className="wb-row" data-ok={passed}>
              <Icon name={passed === undefined ? "clock" : passed ? "check" : "warning"} />
              {name}
            </div>
          ))}
          {remote?.published ? (
            <div className="wb-success">{tx("该标签已有正式发布记录。")}</div>
          ) : !canPublish ? (
            <div className="wb-caution">
              {locked
                ? receipt?.uncertain
                  ? tx("无法确认发布请求是否送达。请先在 GitHub 核对运行记录。")
                  : tx("发布请求已提交。请刷新远程状态核对结果。")
                : tx("请完成检查并刷新远程状态。未通过时无法提交发布请求。")}
            </div>
          ) : (
            remote && (
              <>
                <div className="wb-caution">
                  <Icon name="warning" />
                  {publishLabel(remote.mode)}
                  {tx("。操作会永久改变远程仓库，并可能立即对外发布。")}
                </div>
                <Field label={tx("输入 {target} 确认", { target })}>
                  <input
                    autoComplete="off"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                  />
                </Field>
              </>
            )
          )}
          {error && (
            <div role="alert" className="wb-error-text">
              {error}
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}
