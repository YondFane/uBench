import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { EditorView } from "@codemirror/view";
import { CodeEditor } from "./FileEditor";
import { SidebarIcon } from "./SidebarIcon";
import { localizeMessage, tx } from "../lib/i18n";
import { renderMarkdownPreview } from "../lib/markdown-preview";
import { useUiLanguage } from "../lib/useUiLanguage";
import {
  configMessage,
  isSkill,
  resourceId,
  skillDestination,
  toolFor,
} from "../lib/useAgentConfig";
import type {
  AgentConfig,
  Area,
  ConfigNotice,
  Document,
  HistoryRecord,
  ResourceKey,
  Review,
} from "../lib/useAgentConfig";
import "./agent-config.css";

const toolLabel = (tool: "claude" | "codex") => (tool === "claude" ? "Claude Code" : "Codex");
const areas: Area[] = [
  "claudeSkill",
  "claudeMemory",
  "claudeRule",
  "codexSkill",
  "codexInstructions",
  "codexOverride",
];
function areaLabel(area: Area) {
  switch (area) {
    case "claudeSkill":
    case "codexSkill":
      return tx("技能");
    case "claudeDisabledSkill":
    case "codexDisabledSkill":
      return tx("已停用技能");
    case "claudeMemory":
      return "CLAUDE.md";
    case "claudeRule":
      return tx("规则");
    case "codexInstructions":
      return "AGENTS.md";
    case "codexOverride":
      return "AGENTS.override.md";
    case "claudeSyncedSkill":
      return tx("同步技能");
    case "codexLegacySkill":
      return tx("旧版技能");
  }
}

function noticeLabel(notice: ConfigNotice) {
  switch (notice) {
    case "enabled":
      return tx("技能已启用。请在新会话中使用。");
    case "disabled":
      return tx("技能已停用，文件已保留。");
    case "created":
      return tx("已创建全局资源。");
    case "saved":
      return tx("已保存全局资源。");
    case "deleted":
      return tx("已删除，原内容可从历史记录恢复。");
    case "restored":
      return tx("已应用备份。");
  }
}

const resourceAreaLabel = (area: Area) => (isSkill(area) ? areaLabel(area) : tx("规则"));

function operationLabel(action: HistoryRecord["action"]) {
  switch (action) {
    case "create":
      return tx("新建");
    case "save":
      return tx("保存");
    case "delete":
      return tx("删除");
    case "restore":
      return tx("恢复");
  }
}

function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="name-dialog agent-config-dialog"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

export function AgentConfigExit({ config }: { config: AgentConfig }) {
  return (
    <Dialog title={tx("全局配置有未保存的草稿")} close={() => void config.finishExit("cancel")}>
      <p>{tx("{p0} 个资源待保存", { p0: config.dirtyCount })}</p>
      <footer className="agent-config-actions">
        <button disabled={config.busy} onClick={() => void config.finishExit("cancel")}>
          {tx("取消")}
        </button>
        <button disabled={config.busy} onClick={() => void config.finishExit("discard")}>
          {tx("放弃草稿")}
        </button>
        <button disabled={config.busy} onClick={() => void config.finishExit("save")}>
          {tx("全部保存")}
        </button>
      </footer>
    </Dialog>
  );
}

function NewResource({ config, close }: { config: AgentConfig; close: () => void }) {
  const [area, setArea] = useState<Area>("claudeSkill");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [attempted, setAttempted] = useState(false);
  const fixed = area === "claudeMemory" || area === "codexInstructions" || area === "codexOverride";
  const key = {
    area,
    name: fixed
      ? areaLabel(area)
      : area === "claudeRule" && !/\.md$/i.test(name)
        ? `${name}.md`
        : name,
  };
  const location = config.inventory?.locations.find((item) => item.area === area);
  const existing = config.inventory?.resources.some(
    (item) => resourceId(item.key) === resourceId(key),
  );
  const canOpen = config.dirty(key) || existing || (attempted && config.error?.code === "exists");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (canOpen) {
      if (await config.openExisting(key)) close();
      return;
    }
    const markdown = isSkill(area)
      ? `---\nname: ${JSON.stringify(key.name)}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${key.name}\n`
      : "";
    if (await config.create(key, markdown)) close();
  }
  return (
    <Dialog title={tx("新建全局资源")} close={close}>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          {tx("资源类型")}
          <select
            disabled={config.busy}
            value={area}
            onChange={(event) => {
              setArea(event.target.value as Area);
              setAttempted(false);
            }}
          >
            {areas.map((area) => (
              <option key={area} value={area}>
                {toolLabel(toolFor(area))} · {areaLabel(area)}
              </option>
            ))}
          </select>
        </label>
        {!fixed && (
          <label>
            {tx("名称")}
            <input
              required
              value={name}
              maxLength={120}
              disabled={config.busy}
              placeholder={isSkill(area) ? "my-skill" : "example.md"}
              onChange={(event) => {
                setName(event.target.value);
                setAttempted(false);
              }}
            />
          </label>
        )}
        {isSkill(area) && !canOpen && (
          <label>
            {tx("描述")}
            <input
              required
              maxLength={1024}
              value={description}
              disabled={config.busy}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
        )}
        {location && <code className="agent-config-path">{location.path}</code>}
        {canOpen && <p>{configMessage({ code: "exists" })}</p>}
        {attempted && config.error && config.error.code !== "exists" && (
          <p role="alert">{configMessage(config.error)}</p>
        )}
        <footer className="agent-config-actions">
          <button type="button" disabled={config.busy} onClick={close}>
            {tx("取消")}
          </button>
          <button disabled={config.busy}>{canOpen ? tx("打开现有资源") : tx("新建")}</button>
        </footer>
      </form>
    </Dialog>
  );
}

type Preview =
  | { kind: "delete"; key: ResourceKey; review: Review; expected: string }
  | {
      kind: "restore";
      key: ResourceKey;
      review: Review;
      expected: string | null;
      record: HistoryRecord;
    }
  | {
      kind: "draft";
      key: ResourceKey;
      review: Review;
      file: string;
      original: string;
      text: string;
    };

function PreviewText({ document, file }: { document: Document | null; file: string }) {
  if (!document?.files.some((entry) => entry.path === file)) return <p>{tx("文件不存在")}</p>;
  if (document.selectedFile !== file || document.content === null) {
    return <p>{tx("二进制文件或超过文本读取上限。")}</p>;
  }
  return <pre>{document.content}</pre>;
}

function ResourcePreview({
  config,
  preview,
  update,
  close,
}: {
  config: AgentConfig;
  preview: Preview;
  update: (preview: Preview) => void;
  close: () => void;
}) {
  const isRestore = preview.kind === "restore";
  const isDraft = preview.kind === "draft";
  const files = new Set([
    ...(preview.review.before?.files.map((entry) => entry.path) ?? []),
    ...(preview.review.after?.files.map((entry) => entry.path) ?? []),
  ]);
  const file = isDraft
    ? preview.file
    : preview.review.before?.selectedFile || preview.review.after?.selectedFile || "";
  const [chosen, setChosen] = useState(file);
  const canApply =
    preview.kind === "draft" ||
    (preview.expected === (preview.review.before?.fingerprint ?? null) &&
      !config.dirty(preview.key));
  function selectFile(path: string) {
    void config.review(preview.key, path, isRestore ? preview.record.id : undefined, (review) => {
      setChosen(path);
      update({ ...preview, review });
    });
  }
  async function apply() {
    if (preview.kind === "draft") return;
    const done =
      preview.kind === "delete"
        ? await config.delete(preview.key, preview.expected)
        : await config.restore(preview.record, preview.expected);
    if (done) close();
  }
  const title = isDraft ? tx("查看差异") : isRestore ? tx("预览恢复") : tx("预览删除");
  return (
    <Dialog title={title} close={close}>
      <p className="agent-config-path">{preview.key.name}</p>
      {!isDraft && files.size > 1 && (
        <label>
          {tx("资源文件")}
          <select
            value={chosen}
            disabled={config.busy}
            onChange={(event) => selectFile(event.target.value)}
          >
            {[...files].sort().map((path) => {
              const before = preview.review.before?.files.find((entry) => entry.path === path);
              const after = preview.review.after?.files.find((entry) => entry.path === path);
              const status = !before
                ? "+"
                : !after
                  ? "−"
                  : before.fingerprint !== after.fingerprint
                    ? "~"
                    : "";
              return (
                <option key={path} value={path}>
                  {status ? `${status} ` : ""}
                  {path}
                </option>
              );
            })}
          </select>
        </label>
      )}
      <div className="agent-config-comparison">
        {isDraft && (
          <section>
            <h3>{tx("编辑前")}</h3>
            <pre>{preview.original}</pre>
          </section>
        )}
        <section>
          <h3>{tx("当前磁盘")}</h3>
          <PreviewText document={preview.review.before} file={chosen} />
        </section>
        <section>
          <h3>{isDraft ? tx("草稿") : isRestore ? tx("备份内容") : tx("删除后")}</h3>
          {isDraft ? (
            <pre>{preview.text}</pre>
          ) : (
            <PreviewText document={preview.review.after} file={chosen} />
          )}
        </section>
      </div>
      {!canApply && <p role="alert">{tx("请处理草稿或重新打开预览后继续。")}</p>}
      {config.error && <p role="alert">{configMessage(config.error)}</p>}
      <footer className="agent-config-actions">
        <button disabled={config.busy} onClick={close}>
          {isDraft ? tx("关闭") : tx("取消")}
        </button>
        {!isDraft && (
          <button disabled={!canApply || config.busy} onClick={() => void apply()}>
            {isRestore ? tx("恢复此版本") : tx("确认删除")}
          </button>
        )}
      </footer>
    </Dialog>
  );
}

function ResourceFileEditor({
  config,
  draft,
  text,
  onCompare,
}: {
  config: AgentConfig;
  draft: NonNullable<AgentConfig["draft"]>;
  text: string | null;
  onCompare: () => void;
}) {
  const language = useUiLanguage();
  const controls = useRef<EditorView>(null);
  const [preview, setPreview] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const { document, edits, revision } = draft;
  const file = document.selectedFile;
  const markdown = text !== null && /\.(md|markdown|mdown)$/i.test(file);
  const rendered = useMemo(
    () =>
      preview && markdown
        ? renderMarkdownPreview(text.replace(/^\uFEFF/, ""), { tasks: true })
        : null,
    [preview, markdown, text, language],
  );

  return (
    <>
      <div className="agent-config-file">
        <label>
          {tx("资源文件")}
          <select
            disabled={config.busy}
            value={file}
            onChange={(event) => void config.openFile(event.target.value)}
          >
            {document.files.map((entry) => (
              <option key={entry.path} value={entry.path}>
                {entry.path}
                {edits.has(entry.path) ? " •" : ""}
              </option>
            ))}
          </select>
        </label>
        <div className="agent-config-actions agent-config-file-actions">
          {markdown && (
            <div className="agent-config-filters" role="group" aria-label={tx("Markdown 显示方式")}>
              <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
                {tx("编辑")}
              </button>
              <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
                {tx("预览")}
              </button>
            </div>
          )}
          <button disabled={config.busy || text === null} onClick={onCompare}>
            {tx("查看差异")}
          </button>
        </div>
      </div>
      {rendered && previewError && (
        <p className="agent-config-message" role="alert">
          {localizeMessage(previewError)}
        </p>
      )}
      <div className="agent-config-editor">
        {text !== null ? (
          <>
            <div className={`editor-code${rendered ? " concealed" : ""}`} inert={!!rendered}>
              <CodeEditor
                key={revision}
                document={{
                  id: 0,
                  jump: 0,
                  text,
                  path: file,
                  readonly: !!config.selected?.readOnly,
                  line_ending: (document.content ?? "").match(/\r\n|\r|\n/)?.[0] ?? "\n",
                  bom: text.startsWith("\uFEFF"),
                }}
                blocked={config.busy}
                controls={controls}
                save={() => void config.save()}
                change={config.edit}
                autoFocus={false}
                filePresentation
              />
            </div>
            {rendered && (
              <article
                className="markdown-preview"
                aria-label={tx("Markdown 预览")}
                tabIndex={0}
                onClick={(event) => {
                  const link = (event.target as HTMLElement).closest("a");
                  if (!link) return;
                  event.preventDefault();
                  const href = link.getAttribute("href") ?? "";
                  if (/^https?:\/\//i.test(href)) {
                    setPreviewError("");
                    void invoke("open_external", { url: href }).catch((reason) =>
                      setPreviewError(String(reason)),
                    );
                  }
                }}
                onAuxClick={(event) => event.preventDefault()}
                dangerouslySetInnerHTML={rendered.markup}
              />
            )}
          </>
        ) : (
          <p>{tx("二进制文件或超过文本读取上限。")}</p>
        )}
      </div>
    </>
  );
}

export default function AgentConfigPanel({ config }: { config: AgentConfig }) {
  const language = useUiLanguage();
  const [tools, setTools] = useState<"all" | "claude" | "codex">("all");
  const [kind, setKind] = useState<"all" | "skills" | "rules">("all");
  const [query, setQuery] = useState("");
  const [showEditor, setShowEditor] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [toggle, setToggle] = useState<{
    key: ResourceKey;
    expected: string;
    enabled: boolean;
    path: string;
    directory: string;
  } | null>(null);
  const [history, setHistory] = useState<HistoryRecord[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const queryText = query.trim().toLowerCase();
  const { draft, selected } = config;
  const notice = config.notice ? noticeLabel(config.notice) : "";
  const visible =
    config.inventory?.resources.filter(
      ({ key, path }) =>
        (tools === "all" || toolFor(key.area) === tools) &&
        (kind === "all" || isSkill(key.area) === (kind === "skills")) &&
        (!queryText ||
          [key.name, path, toolLabel(toolFor(key.area))].some((value) =>
            value.toLowerCase().includes(queryText),
          )),
    ) ?? [];
  const outsideFilter =
    selected && !visible.some((item) => resourceId(item.key) === resourceId(selected.key));
  const document = draft?.document;
  const file = document?.selectedFile ?? "";
  const edit = draft?.edits.get(file);
  const text = edit?.text ?? document?.content;
  const readonly = selected?.readOnly;
  const draftCount = draft?.edits.size ?? 0;
  const target = selected && !readonly ? skillDestination(selected.key) : undefined;
  const destination =
    target && config.inventory?.locations.find((item) => item.area === target.area);
  const enable = target?.area === "claudeSkill" || target?.area === "codexSkill";
  const toggleDirty = !!draftCount || !!(target && config.dirty(target));

  function clearFilters() {
    setTools("all");
    setKind("all");
    setQuery("");
  }
  function seeDifference() {
    if (!selected || !document || document.content === null) return;
    const { key } = selected;
    void config.review(key, file, undefined, (review) =>
      setPreview({
        kind: "draft",
        key,
        review,
        file,
        original: document.content ?? "",
        text: text ?? "",
      }),
    );
  }
  function previewDelete() {
    if (!selected || !document) return;
    const expected = document.fingerprint;
    const { key } = selected;
    void config.review(key, file, undefined, (review) =>
      setPreview({ kind: "delete", key, review, expected }),
    );
  }
  function previewRestore(record: HistoryRecord) {
    void config.review(record.key, undefined, record.id, (review) => {
      setHistory(null);
      setPreview({
        kind: "restore",
        key: record.key,
        record,
        review,
        expected: review.before?.fingerprint ?? null,
      });
    });
  }
  return (
    <section id="agent-config" className="agent-config" aria-label={tx("全局配置")}>
      <div className="agent-config-toolbar">
        <div className="agent-config-filters" role="group" aria-label={tx("按工具筛选")}>
          {(["all", "claude", "codex"] as const).map((tool) => (
            <button key={tool} aria-pressed={tool === tools} onClick={() => setTools(tool)}>
              {tool === "all" ? tx("全部工具") : toolLabel(tool)}
            </button>
          ))}
        </div>
        <div className="agent-config-actions">
          <button
            onClick={() => void config.refresh()}
            disabled={config.busy}
            title={tx("刷新")}
            aria-label={tx("刷新")}
          >
            <SidebarIcon name="refresh" />
          </button>
          <button onClick={() => void config.history(setHistory)} disabled={config.busy}>
            {tx("历史记录")}
          </button>
          <button onClick={() => setCreating(true)} disabled={config.busy}>
            <SidebarIcon name="plus" />
            {tx("新建")}
          </button>
        </div>
      </div>
      {config.error && (
        <p role="alert" className="agent-config-message">
          {configMessage(config.error)}
        </p>
      )}
      {config.inventory && config.inventory.warnings.length > 0 && (
        <details className="agent-config-message">
          <summary>{tx("部分全局位置需要检查")}</summary>
          <ul>
            {config.inventory.warnings.map((warning, index) => (
              <li key={index}>{configMessage(warning)}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="agent-config-panes" data-show-editor={showEditor && !!selected}>
        <aside className="agent-config-list">
          <input
            type="search"
            aria-label={tx("搜索技能与规则")}
            placeholder={tx("搜索技能与规则")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="agent-config-filters" role="group" aria-label={tx("按资源类型筛选")}>
            {(["all", "skills", "rules"] as const).map((value) => (
              <button key={value} aria-pressed={value === kind} onClick={() => setKind(value)}>
                {value === "all" ? tx("全部") : value === "skills" ? tx("技能") : tx("规则")}
              </button>
            ))}
            <span>{tx("{p0} 项", { p0: visible.length })}</span>
          </div>
          <ul>
            {visible.map((resource) => {
              const id = resourceId(resource.key);
              const active = selected && resourceId(selected.key) === id;
              const dirty = config.dirty(resource.key);
              return (
                <li key={id}>
                  <button
                    className="agent-config-resource"
                    aria-current={active ? "true" : undefined}
                    disabled={config.busy}
                    title={resource.path}
                    onClick={() => {
                      setShowEditor(true);
                      void config.open(resource);
                    }}
                  >
                    <SidebarIcon name={isSkill(resource.key.area) ? "folder" : "file"} />
                    <span>
                      <strong>{resource.key.name}</strong>
                      <small>
                        {toolLabel(toolFor(resource.key.area))} ·{" "}
                        {resourceAreaLabel(resource.key.area)}
                      </small>
                    </span>
                    {dirty && <span className="agent-config-dirty">{tx("未保存")}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {visible.length === 0 && (
            <p>{config.busy ? tx("正在读取全局配置…") : tx("没有匹配的资源")}</p>
          )}
          <footer>{tx("{p0} 个资源待保存", { p0: config.dirtyCount })}</footer>
        </aside>
        <article className="agent-config-detail">
          {selected ? (
            <>
              {outsideFilter && (
                <div className="agent-config-message">
                  {tx("当前资源不在筛选结果中，仍可继续编辑。")}
                  <button onClick={clearFilters}>{tx("清除筛选")}</button>
                </div>
              )}
              <header>
                <button className="agent-config-back" onClick={() => setShowEditor(false)}>
                  {tx("返回资源列表")}
                </button>
                <div>
                  <h2>{selected.key.name}</h2>
                  <small>
                    {toolLabel(toolFor(selected.key.area))} · {resourceAreaLabel(selected.key.area)}
                  </small>
                </div>
                <div className="agent-config-actions">
                  {document && !readonly && (
                    <>
                      <button
                        disabled={config.busy}
                        onClick={() => (draftCount ? setConfirmReload(true) : void config.reload())}
                      >
                        {tx("从磁盘重新读取")}
                      </button>
                      {destination && (
                        <button
                          disabled={config.busy || toggleDirty}
                          title={
                            toggleDirty ? tx("请先保存或放弃此技能的草稿。") : destination.path
                          }
                          onClick={() =>
                            setToggle({
                              key: selected.key,
                              expected: document.fingerprint,
                              enabled: enable,
                              path: selected.path,
                              directory: destination.path,
                            })
                          }
                        >
                          {enable ? tx("启用技能") : tx("停用技能")}
                        </button>
                      )}
                      <button disabled={config.busy || !!draftCount} onClick={previewDelete}>
                        {tx("删除")}
                      </button>
                    </>
                  )}
                </div>
              </header>
              <details className="agent-config-path">
                <summary>{tx("资源详情")}</summary>
                <code>{selected.path}</code>
              </details>
              {readonly && (
                <p className="agent-config-message">{configMessage({ code: readonly })}</p>
              )}
              {draft && (
                <>
                  <ResourceFileEditor
                    key={JSON.stringify([resourceId(selected.key), file])}
                    config={config}
                    draft={draft}
                    text={text ?? null}
                    onCompare={seeDifference}
                  />
                  <footer>
                    <span role="status">
                      {notice || (draftCount ? tx("有未保存的变更") : tx("已保存"))}
                    </span>
                    <button
                      disabled={!draftCount || config.busy || !!readonly}
                      onClick={() => void config.save()}
                    >
                      {tx("保存")}
                    </button>
                  </footer>
                </>
              )}
            </>
          ) : (
            <div className="agent-config-empty">{notice || tx("选择技能或规则开始编辑。")}</div>
          )}
        </article>
      </div>
      {creating && (
        <NewResource
          config={config}
          close={() => {
            if (config.busy) return;
            setCreating(false);
            setShowEditor(true);
          }}
        />
      )}
      {toggle && (
        <Dialog
          title={toggle.enabled ? tx("启用技能") : tx("停用技能")}
          close={() => {
            if (!config.busy) setToggle(null);
          }}
        >
          <p>
            {toggle.enabled
              ? tx("将整个技能目录移回全局技能目录。请在新会话中使用。")
              : tx("将整个技能目录移出全局技能目录。正在运行的会话可能仍会使用已加载的技能。")}
          </p>
          <p className="agent-config-path">
            <code>{toggle.path}</code>
          </p>
          <p>{tx("移至目录")}</p>
          <p className="agent-config-path">
            <code>{toggle.directory}</code>
          </p>
          {config.error && <p role="alert">{configMessage(config.error)}</p>}
          <footer className="agent-config-actions">
            <button disabled={config.busy} onClick={() => setToggle(null)}>
              {tx("取消")}
            </button>
            <button
              disabled={config.busy}
              onClick={async () => {
                if (await config.setSkillEnabled(toggle.key, toggle.expected, toggle.enabled))
                  setToggle(null);
              }}
            >
              {toggle.enabled ? tx("启用技能") : tx("停用技能")}
            </button>
          </footer>
        </Dialog>
      )}
      {confirmReload && (
        <Dialog title={tx("放弃此资源的草稿？")} close={() => setConfirmReload(false)}>
          <footer className="agent-config-actions">
            <button onClick={() => setConfirmReload(false)}>{tx("取消")}</button>
            <button
              disabled={config.busy}
              onClick={async () => {
                if (await config.reload()) setConfirmReload(false);
              }}
            >
              {tx("从磁盘重新读取")}
            </button>
          </footer>
        </Dialog>
      )}
      {history && (
        <Dialog title={tx("全局配置历史记录")} close={() => setHistory(null)}>
          {history.length ? (
            <ul className="agent-config-history">
              {history.map((record) => (
                <li key={record.id}>
                  <span>
                    <strong>{record.key.name}</strong>
                    <small>
                      {operationLabel(record.action)} ·{" "}
                      {new Date(record.timestamp).toLocaleString(language)} ·{" "}
                      {toolLabel(toolFor(record.key.area))}
                    </small>
                  </span>
                  <button disabled={config.busy} onClick={() => previewRestore(record)}>
                    {record.before ? tx("预览恢复") : tx("预览撤销创建")}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>{tx("暂无本地备份。")}</p>
          )}
          {config.error && <p role="alert">{configMessage(config.error)}</p>}
          <footer className="agent-config-actions">
            <button onClick={() => setHistory(null)}>{tx("关闭")}</button>
          </footer>
        </Dialog>
      )}
      {preview && (
        <ResourcePreview
          config={config}
          preview={preview}
          update={setPreview}
          close={() => {
            if (!config.busy) setPreview(null);
          }}
        />
      )}
    </section>
  );
}
