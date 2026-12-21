import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx, localizeMessage } from "../lib/i18n";
import { displayLocalPath } from "../lib/file-target";
import { pythonError, type PythonInterpreter } from "../lib/python-run";
import { frontendError } from "../lib/frontend-run";
import {
  blankTools,
  inheritTools,
  managers,
  parseTools,
  saveTools,
  toolRecord,
  type ToolDefaults,
  type ToolRecord,
} from "../lib/runtime-defaults";

function initial(directory: string) {
  try {
    return { global: toolRecord(), project: directory ? toolRecord(directory) : null, error: "" };
  } catch (reason) {
    return { global: null, project: null, error: localizeMessage(reason) };
  }
}

export function RuntimeDefaults({
  directory,
  busyChanged,
}: {
  directory: string;
  busyChanged: (value: boolean) => void;
}) {
  const [store, setStore] = useState(() => initial(directory));
  const [scope, setScope] = useState<"project" | "global">("global");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const record = store[scope];
  if (!record)
    return (
      <p className="settings-error" role="alert">
        {store.error}
      </p>
    );
  const global = scope === "project" ? store.global!.value : blankTools;
  const draft = record.value;
  function update(next: ToolRecord) {
    setStore((current) => ({ ...current, [scope]: next }));
    setFeedback("");
    setError("");
  }
  function input(field: keyof ToolDefaults, label: string, placeholder: string) {
    return (
      <label>
        {label}
        <input
          name={field}
          value={draft[field]}
          maxLength={4096}
          placeholder={global[field] || placeholder}
          spellCheck={false}
          onChange={(e) => update({ ...record!, value: { ...draft, [field]: e.target.value } })}
        />
      </label>
    );
  }
  async function apply(save: boolean) {
    if (busy || !record) return;
    busyChanged(true);
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const next = parseTools(draft);
      const merged = inheritTools(next, global);
      const node = await invoke<{ node: string | null; managers: string[] }>("frontend_tools", {
        node: merged.node || null,
      }).catch((reason) => {
        throw Error(frontendError(reason));
      });
      if (merged.manager && !node.managers.includes(merged.manager))
        throw Error(tx("未找到包管理器，请安装后重启 uBench。"));
      let python: PythonInterpreter | undefined;
      if (merged.python) {
        python = await invoke<PythonInterpreter>("python_tool", { path: merged.python }).catch(
          (reason) => {
            throw Error(pythonError(reason));
          },
        );
        if (next.python) next.python = python.path;
      }
      if (save) update(saveTools(scope === "project" ? directory : "", record.raw, next));
      setFeedback(
        [
          save ? tx("已保存开发工具设置。") : tx("检测完成"),
          node.node ? displayLocalPath(node.node) : tx("未检测到 Node.js"),
          ...node.managers,
          python
            ? "Python " +
              python.version +
              (python.virtual_environment ? " · " + tx("虚拟环境") : "")
            : "",
        ]
          .filter(Boolean)
          .join(" · "),
      );
    } catch (reason) {
      setError(localizeMessage(reason));
    } finally {
      busyChanged(false);
      setBusy(false);
    }
  }
  return (
    <fieldset className="runtime-defaults settings-field-group" disabled={busy}>
      <div className="java-scope-tabs" role="group" aria-label={tx("工具配置范围")}>
        {(["global", "project"] as const).map((value) => (
          <button
            key={value}
            type="button"
            disabled={!store[value]}
            aria-pressed={scope === value}
            onClick={() => {
              setScope(value);
              setError("");
              setFeedback("");
            }}
          >
            {value === "global" ? tx("系统全局配置") : tx("仅当前项目")}
          </button>
        ))}
      </div>
      {scope === "project" && <code className="settings-path">{displayLocalPath(directory)}</code>}
      <p>{tx("项目中留空的字段继承全局值。已有的运行配置优先，工作目录相对于项目根目录。")}</p>
      <h4>{"Node.js"}</h4>
      {input("node", tx("Node.js 路径"), tx("自动检测"))}
      <label>
        {tx("包管理器")}
        <select
          name="manager"
          value={draft.manager}
          onChange={(e) => update({ ...record, value: { ...draft, manager: e.target.value } })}
        >
          <option value="">{global.manager || tx("自动检测")}</option>
          {managers.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      {input("folder", tx("前端工作目录"), tx("自动检测"))}
      <h4>{"Python"}</h4>
      {input("python", tx("解释器或虚拟环境目录"), tx("自动检测"))}
      {input("pythonFolder", tx("Python 工作目录"), tx("自动检测"))}
      <p>
        {tx(
          "检测和保存会运行填写的 Python 解释器以读取版本，请仅选择可信路径。设置对下一次打开的运行配置生效。",
        )}
      </p>
      {error && (
        <p role="alert" className="settings-error">
          {error}
        </p>
      )}
      {feedback && <p role="status">{feedback}</p>}
      <div className="java-form-actions">
        <button type="button" onClick={() => update({ ...record, value: { ...blankTools } })}>
          {scope === "project" ? tx("恢复继承全局") : tx("恢复自动检测")}
        </button>
        <button type="button" onClick={() => void apply(false)}>
          {tx("检测")}
        </button>
        <button type="button" className="primary" onClick={() => void apply(true)}>
          {tx("保存设置")}
        </button>
      </div>
    </fieldset>
  );
}
