import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { tx } from "../../lib/i18n";
import { catalogStatus, efforts, validSettings } from "../../lib/workbench/agent-diagnostics";
import { modelAgents, type Thread } from "../../lib/workbench/threads";
import type { Catalog, CodexSettings } from "../../lib/workbench/types";
import { SessionIcon } from "../SidebarIcon";
import { useDesk } from "./Bridge";
import { Icon } from "./Icons";

export const effortLabel = (effort: string): string =>
  (
    ({
      none: tx("关闭推理"),
      minimal: tx("最低"),
      low: tx("低"),
      medium: tx("中"),
      high: tx("高"),
      xhigh: tx("极高"),
      max: tx("最大"),
      ultra: tx("超高"),
    }) as Record<string, string>
  )[effort] ?? tx("默认强度");

export function ThreadModels({
  thread,
  threads,
  pick,
  change,
  manage,
  catalog,
  setCatalog,
}: {
  thread: Thread;
  catalog?: Catalog;
  setCatalog: (catalog?: Catalog) => void;
  threads: Thread[];
  pick: (agent: string, value: CodexSettings) => void;
  change: (settings: CodexSettings) => void;
  manage: () => void;
}) {
  const { host, store } = useDesk();
  const agents = host.agents;
  const [selected, select] = useState(thread.agent);
  const [query, search] = useState("");

  const [cursor, move] = useState<number>();
  const list = useRef<HTMLDivElement>(null);
  const hasCodex = agents.some((a) => a.id === "codex");
  useEffect(() => {
    if (!hasCodex || catalog) return;
    const job = crypto.randomUUID();
    const signal = new AbortController();
    let pending = true;
    void store
      .catalog(job, null, signal)
      .then((data) => {
        if (pending) setCatalog(data);
      })
      .catch((e) => {
        if (pending) {
          setCatalog({ models: [], warning: "unavailable" });
          store.showError(e);
        }
      })
      .finally(() => {
        pending = false;
      });
    return () => {
      if (pending) {
        pending = false;
        signal.abort();
        void store.cancel(job);
      }
    };
  }, [store, hasCodex, catalog, setCatalog]);

  const text = query.trim();
  const [extra, put] = useState<Record<string, string[]>>({});
  const [unavailable, fail] = useState<string[]>([]);
  const [refresh, again] = useState(0);
  const wanted = agents
    .filter((a) => a.id !== "codex" && modelAgents.has(a.id) && (!!text || selected === a.id))
    .map((a) => a.id)
    .join(",");
  useEffect(() => {
    if (!wanted || !isTauri()) return;
    let active = true;
    const pending = new Set<string>();
    const timer = setTimeout(() => {
      for (const agent of wanted.split(",")) {
        const id = crypto.randomUUID();
        pending.add(id);
        void invoke<string[]>("workbench_agent_models", { id, agent })
          .then((models) => {
            if (active) {
              put((old) => ({ ...old, [agent]: models }));
              fail((old) => old.filter((a) => a !== agent));
            }
          })
          .catch(() => {
            if (active) fail((old) => [...old.filter((a) => a !== agent), agent]);
          })
          .finally(() => pending.delete(id));
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      active = false;
      for (const id of pending) void store.cancel(id);
    };
  }, [wanted, refresh, store]);
  const contains = (v: string) => v.toLowerCase().includes(text.toLowerCase());
  const options = agents.flatMap((a) => {
    if (!text && selected !== a.id) return [];
    const models = new Map<string, string>();
    if (!thread.settings.model || selected !== thread.agent) models.set("", tx("CLI 默认模型"));
    if (a.id === "codex")
      for (const model of catalog?.models ?? []) models.set(model.slug, model.name || model.slug);
    for (const id of extra[a.id] ?? []) models.set(id, id);
    if (modelAgents.has(a.id))
      for (const t of threads) {
        if (t.agent === a.id && t.settings.model && !models.has(t.settings.model))
          models.set(t.settings.model, t.settings.model);
      }
    if (!models.has("")) models.set("", tx("CLI 默认模型"));
    return [...models]
      .filter(([slug, name]) => contains([a.name, a.id, slug, name].join(" ")))
      .map(([slug, name]) => ({ agent: a.id, slug, name }));
  });
  if (
    text &&
    modelAgents.has(selected) &&
    validSettings({ model: text, effort: "" }) &&
    !options.some((o) => o.agent === selected && o.slug === text)
  ) {
    options.push({ agent: selected, slug: text, name: tx("使用模型 {model}", { model: text }) });
  }
  const choose = (agent: string, model: string) => {
    if (agent === thread.agent && model === thread.settings.model) {
      pick(agent, thread.settings);
      return;
    }
    const entry = agent === "codex" ? catalog?.models.find((m) => m.slug === model) : undefined;
    const effort =
      thread.agent === agent && entry?.efforts.some((l) => l.effort === thread.settings.effort)
        ? thread.settings.effort
        : "";
    pick(agent, {
      model,
      effort,
      ...(agent === "codex"
        ? { fast: !!entry?.fast && thread.agent === "codex" && thread.settings.fast === true }
        : {}),
    });
  };
  const value = thread.settings;
  const current = options.findIndex((o) => o.agent === thread.agent && o.slug === value.model);
  const index = cursor !== undefined && cursor < options.length ? cursor : Math.max(0, current);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, text, selected, catalog]);
  const chosen = catalog?.models.find((m) => m.slug === value.model);
  const levels = [
    "",
    ...new Set(chosen?.efforts.length ? chosen.efforts.map((e) => e.effort) : efforts),
  ];
  const pos = Math.max(0, levels.indexOf(value.effort));
  const warning = catalog && catalogStatus(catalog, thread.agent === "codex" ? value : undefined);
  function advance(i: number) {
    if (!options.length) return;
    const next = (i + options.length) % options.length;
    move(next);
  }
  return (
    <>
      <div className="tw-model-search">
        <Icon name="search" size={15} />
        <input
          autoFocus
          placeholder={tx("搜索所有模型和智能体…")}
          aria-label={tx("搜索所有模型和智能体…")}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            move(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              advance(index + (e.key === "ArrowDown" ? 1 : -1));
            }
            if (e.key === "Enter" && options[index]) {
              e.preventDefault();
              choose(options[index].agent, options[index].slug);
            }
          }}
        />
        {(hasCodex || wanted) && (
          <button
            disabled={hasCodex && !catalog}
            title={tx("刷新模型列表")}
            onClick={() => {
              setCatalog(undefined);
              again((v) => v + 1);
            }}
          >
            {catalog || !hasCodex ? <Icon name="refresh" size={14} /> : <i className="tw-spin" />}
          </button>
        )}
      </div>
      <div className="tw-catalog">
        <div className="tw-providers">
          {agents.map((a) => (
            <button
              key={a.id}
              title={a.name}
              aria-label={a.name}
              aria-pressed={a.id === selected}
              onClick={() => {
                select(a.id);
                search("");
                move(undefined);
              }}
            >
              <SessionIcon agent={a.id} />
            </button>
          ))}
          <button title={tx("Agent 管理")} onClick={manage}>
            <Icon name="settings" size={15} />
          </button>
        </div>
        <div className="tw-model-list" ref={list}>
          {options.map(({ agent, slug, name }, i) => (
            <button
              key={agent + "/" + slug}
              data-current={(i === index && (cursor !== undefined || !!text)) || undefined}
              aria-pressed={agent === thread.agent && slug === value.model}
              title={slug || name}
              onClick={() => choose(agent, slug)}
            >
              {text && <SessionIcon agent={agent} />}
              <span>{name}</span>
              {text && <small>{agents.find((a) => a.id === agent)?.name}</small>}
              {agent === thread.agent && slug === value.model && <Icon name="check" size={14} />}
            </button>
          ))}
          {!options.length && <small>{tx("没有匹配的模型")}</small>}
          {!text && modelAgents.has(selected) && (
            <small>{tx("输入完整模型名称可手动选择。")}</small>
          )}
          {unavailable.includes(selected) && (
            <small>{tx("模型列表暂不可用，请输入完整模型名称。")}</small>
          )}
          {selected === "codex" && warning && <small>{warning}</small>}
        </div>
      </div>
      {selected === "codex" && thread.agent === "codex" && (
        <div className="tw-effort">
          <span>{effortLabel(value.effort)}</span>
          <div className="tw-slider">
            {levels.map((level, i) => (
              <i key={level} data-on={i <= pos} />
            ))}
            <input
              type="range"
              min={0}
              max={levels.length - 1}
              step={1}
              value={pos}
              title={tx("推理强度")}
              aria-label={tx("推理强度")}
              aria-valuetext={effortLabel(value.effort)}
              onChange={(e) => change({ ...value, effort: levels[e.target.valueAsNumber] })}
            />
          </div>
          {(chosen?.fast || value.fast) && (
            <button
              title={tx("快速模式可能增加用量")}
              aria-pressed={!!value.fast}
              onClick={() => change({ ...value, fast: !value.fast })}
            >
              <Icon name="bolt" size={14} />
              {"Fast"}
            </button>
          )}
        </div>
      )}
    </>
  );
}
