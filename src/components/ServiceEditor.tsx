import { useEffect, useEffectEvent, useState } from "react";
import { tx } from "../lib/i18n";
import { displayLocalPath } from "../lib/file-target";
import { runLanguages, runLabel, type RunLanguage } from "../lib/run-tabs";
import { useRunCapabilities } from "../lib/useRunCapabilities";
import { serviceError, type Selection, type Service } from "../lib/service-groups";
import { frontendInfo, savedLaunch, type FrontendInfo } from "../lib/service-runtime";

export function ServiceEditor({
  services,
  service,
  roots,
  active,
  locked,
  variables,
  setVariables,
  update,
  configure,
}: {
  services: Service[];
  service: Service;
  roots: Selection[];
  active: boolean;
  locked: boolean;
  variables: string;
  setVariables: (text: string) => void;
  update: (patch: Partial<Service>) => void;
  configure: (service: Service) => void;
}) {
  const s = service;
  const valid = roots.some((p) => p.directory === s.directory);
  const scan = useRunCapabilities(s.directory, active && valid);
  const [info, setInfo] = useState<FrontendInfo>();
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");
  const [revision, reload] = useState(0);
  const frontend = s.language === "frontend";
  const folders = scan.packagesFor(s.directory)?.directories ?? [];
  // A slow scan must use the latest edits, including dependencies entered while it was running.
  // 扫描可能较慢，填入默认值时要保留扫描期间填写的依赖等更改。
  const fillDefaults = useEffectEvent((next: FrontendInfo) => {
    if (!active || locked || !frontend || (s.manager && s.script)) return;
    const manager = next.managers.includes(next.manager) ? next.manager : next.managers[0];
    const script = ["dev", "start"].find((key) => Object.hasOwn(next.scripts, key));
    if ((!s.manager && manager) || (!s.script && script))
      update({ manager: s.manager || manager, script: s.script || script || "" });
  });
  useEffect(() => {
    if (!active || !valid) return;
    let stopped = false;
    setInfo(undefined);
    setDetail("");
    setError("");
    async function read() {
      try {
        if (frontend) {
          const next = await frontendInfo(s);
          if (stopped) return;
          setInfo(next);
          if (!next.managers.length) throw Error("FRONTEND_MANAGER_MISSING");
          if (!Object.keys(next.scripts).length) throw Error("FRONTEND_SCRIPT_INVALID");
          fillDefaults(next);
        } else {
          const value = await savedLaunch(s);
          if (!stopped) setDetail(value.detail);
        }
      } catch (e) {
        if (!stopped) setError(serviceError(e));
      }
    }
    void read();
    return () => {
      stopped = true;
    };
  }, [active, valid, s.language, s.directory, s.folder, revision]);
  const changeProject = (directory: string) => {
    const root = roots.find((r) => r.directory === directory);
    const previous = roots.find((r) => r.directory === s.directory);
    update({
      directory,
      folder: ".",
      script: "",
      manager: "",
      name: root && s.name === previous?.label ? root.label : s.name,
    });
  };
  const command = info && Object.hasOwn(info.scripts, s.script) ? info.scripts[s.script] : "";
  return (
    <section className="service-editor">
      <div className="flow-line">
        <strong>{tx("服务配置")}</strong>
        <button className="push-end" disabled={!valid} onClick={() => configure(s)}>
          {tx("打开运行面板")}
        </button>
      </div>
      <fieldset disabled={locked}>
        <div className="service-grid">
          <label>
            {tx("服务名称")}
            <input
              maxLength={80}
              value={s.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <label>
            {tx("运行类型")}
            <select
              value={s.language}
              onChange={(e) =>
                update({
                  language: e.target.value as RunLanguage,
                  folder: folders[0] ?? ".",
                  script: "",
                  manager: "",
                })
              }
            >
              {runLanguages.map((l) => (
                <option key={l} value={l}>
                  {runLabel(l)}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            {tx("项目目录")}
            <select
              value={s.directory}
              title={displayLocalPath(s.directory)}
              onChange={(e) => changeProject(e.target.value)}
            >
              {!valid && (
                <option value={s.directory} disabled>
                  {tx("目录不可用")}
                </option>
              )}
              {roots.map((r) => (
                <option key={r.directory} value={r.directory}>
                  {r.label} · {displayLocalPath(r.directory)}
                </option>
              ))}
            </select>
          </label>
          {frontend && (
            <>
              <label className="wide">
                {tx("前端目录")}
                <select
                  value={s.folder}
                  onChange={(e) => update({ folder: e.target.value, script: "", manager: "" })}
                >
                  {[...new Set([...folders, s.folder])].map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {tx("包管理器")}
                <select value={s.manager} onChange={(e) => update({ manager: e.target.value })}>
                  {!info?.managers.includes(s.manager) && (
                    <option value={s.manager} disabled>
                      {s.manager || "—"}
                    </option>
                  )}
                  {info?.managers.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {tx("运行脚本")}
                <select value={s.script} onChange={(e) => update({ script: e.target.value })}>
                  {(!info || !Object.hasOwn(info.scripts, s.script)) && (
                    <option value={s.script} disabled>
                      {s.script || tx("选择脚本")}
                    </option>
                  )}
                  {Object.keys(info?.scripts ?? {}).map((key) => (
                    <option key={key}>{key}</option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
        <div className="flow-line service-hint">
          {error ? (
            <span data-status="error">{error}</span>
          ) : (
            <code title={command || detail}>
              {command || detail || (frontend ? tx("选择脚本") : tx("读取配置中…"))}
            </code>
          )}
          <button
            disabled={!valid}
            className="push-end"
            onClick={() => {
              scan.rescan();
              reload((n) => n + 1);
            }}
          >
            {tx("重新检测")}
          </button>
        </div>
        {services.length > 1 && (
          <div className="service-dependencies">
            <b>{tx("等待以下服务就绪")}</b>
            <div className="flow-line">
              {services
                .filter((d) => d !== s)
                .map((other) => (
                  <label key={other.id}>
                    <input
                      type="checkbox"
                      checked={s.dependsOn.includes(other.id)}
                      onChange={(e) =>
                        update({
                          dependsOn: e.target.checked
                            ? [...s.dependsOn, other.id]
                            : s.dependsOn.filter((id) => id !== other.id),
                        })
                      }
                    />
                    {other.name}
                  </label>
                ))}
            </div>
          </div>
        )}
        <div className="service-grid service-checks">
          <label>
            {tx("监听端口")}
            <input
              type="number"
              min={1}
              max={65535}
              placeholder={tx("可选")}
              value={s.port || ""}
              onChange={(e) => update({ port: Number(e.target.value) })}
            />
          </label>
          <label>
            {tx("健康检查路径")}
            <input
              spellCheck={false}
              placeholder={"/health"}
              maxLength={512}
              value={s.path}
              onChange={(e) => update({ path: e.target.value })}
            />
          </label>
          <label>
            {tx("超时（秒）")}
            <input
              type="number"
              min={1}
              max={600}
              disabled={!s.port}
              value={s.timeout || ""}
              onChange={(e) => update({ timeout: Number(e.target.value) })}
            />
          </label>
        </div>
        <small>
          {s.path
            ? tx("使用本机 HTTP GET，收到 2xx 后继续。端口仅用于检测。")
            : s.port
              ? tx("等待本机 TCP 端口可连接。端口仅用于检测。")
              : tx("留空仅检查进程是否仍在运行。需要等待就绪时请填写端口。")}
        </small>
        <label>
          {tx("当前环境的临时变量")}
          <textarea
            rows={3}
            placeholder={"KEY=value"}
            autoComplete="off"
            spellCheck={false}
            value={variables}
            onChange={(e) => setVariables(e.target.value)}
          />
        </label>
        <small>{tx("逐行填写，仅在本次运行期间保留。切换环境会切换这组变量。")}</small>
      </fieldset>
    </section>
  );
}
