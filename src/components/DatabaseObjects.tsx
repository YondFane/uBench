import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ToolbarIcon } from "./SidebarIcon";
import { createPortal } from "react-dom";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import {
  databaseObjects,
  databaseObjectKey,
  type DatabaseKind,
  type DatabaseObject,
  type DatabaseResult,
} from "../lib/database";

export const DatabaseObjects = memo(function DatabaseObjects({
  kind,
  scopes,
  disabled,
  load,
  perform,
  open,
  generate,
  refresh,
  loaded,
  visible = true,
}: {
  kind: DatabaseKind;
  scopes: DatabaseResult | null;
  disabled: boolean;
  load: (request: Record<string, unknown>) => Promise<DatabaseResult>;
  perform: (action: () => Promise<void>) => void;
  open: (object: DatabaseObject, view: "data" | "columns") => void;
  generate: (object: DatabaseObject) => void;
  refresh: () => void;
  loaded?: (namespace: string, objects: DatabaseObject[]) => void;
  visible?: boolean;
}) {
  useUiLanguage();
  const [filter, setFilter] = useState("");
  const [tables, setTables] = useState<Record<string, DatabaseResult>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [system, setSystem] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState("");
  const [menu, setMenu] = useState<{
    object: DatabaseObject;
    trigger: HTMLButtonElement;
  } | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  function closeMenu(focus = false) {
    if (focus) menu?.trigger.focus();
    setMenu(null);
  }
  useLayoutEffect(() => {
    if (!menu || !popup.current) return;
    if (!menu.trigger.isConnected || disabled || !visible) {
      closeMenu();
      return;
    }
    const anchor = menu.trigger.getBoundingClientRect();
    const bounds = popup.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - bounds.width - 8));
    const top = Math.max(
      8,
      Math.min(
        anchor.bottom + bounds.height <= window.innerHeight - 8
          ? anchor.bottom
          : anchor.top - bounds.height,
        window.innerHeight - bounds.height - 8,
      ),
    );
    popup.current.style.left = `${left}px`;
    popup.current.style.top = `${top}px`;
  });
  useEffect(() => {
    if (!menu) return;
    popup.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const dismiss = (event: PointerEvent | KeyboardEvent) => {
      if ("key" in event && event.key !== "Escape") return;
      if (
        "key" in event ||
        (!popup.current?.contains(event.target as Node) &&
          !menu.trigger.contains(event.target as Node))
      ) {
        if ("key" in event) {
          event.preventDefault();
          event.stopPropagation();
        }
        closeMenu("key" in event);
      }
    };
    const dismissOnMove = (event: Event) => {
      if (event.type !== "scroll" || !popup.current?.contains(event.target as Node)) closeMenu();
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", dismiss, true);
    document.addEventListener("scroll", dismissOnMove, true);
    window.addEventListener("resize", dismissOnMove);
    window.addEventListener("blur", dismissOnMove);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", dismiss, true);
      document.removeEventListener("scroll", dismissOnMove, true);
      window.removeEventListener("resize", dismissOnMove);
      window.removeEventListener("blur", dismissOnMove);
    };
  }, [menu]);
  const names = databaseObjects(scopes ?? {});
  const isSystem = (object: DatabaseObject) =>
    /SYSTEM/i.test(object.type) ||
    /^(information_schema|mysql|performance_schema|sys|pg_catalog|pg_toast|SYS|SYSTEM)$/.test(
      object.name,
    );
  function toggle(scope: DatabaseObject) {
    const key = databaseObjectKey(scope);
    if (expanded[key]) {
      setExpanded((previous) => ({ ...previous, [key]: false }));
      return;
    }
    perform(async () => {
      if (!tables[key]) {
        const result = await load({
          op: "browse",
          view: "tables",
          catalog: kind === "mysql" ? scope.name : "",
          schema: kind === "mysql" ? "" : scope.name,
        });
        setTables((previous) =>
          Object.fromEntries([...Object.entries(previous).slice(-7), [key, result]]),
        );
        setExpanded((previous) =>
          Object.fromEntries([
            ...Object.entries(previous)
              .filter(([entry]) => entry in tables)
              .slice(-7),
            [key, true],
          ]),
        );
        loaded?.(scope.name, databaseObjects(result));
      }
      setExpanded((previous) => ({ ...previous, [key]: true }));
    });
  }
  const search = filter.trim().toLocaleLowerCase();
  const matches = (object: DatabaseObject) => object.name.toLocaleLowerCase().includes(search);
  const scopesWithObjects = names.map((scope) => {
    const key = databaseObjectKey(scope);
    const result = tables[key];
    const objects = databaseObjects(result ?? {}).filter(matches);
    return { key, scope, result, objects };
  });
  const filtered = scopesWithObjects.filter(
    ({ scope, objects }) => matches(scope) || objects.length,
  );
  const hits = search ? filtered.flatMap(({ objects }) => objects) : [];
  function viewData(object: DatabaseObject) {
    setSelected(databaseObjectKey(object));
    open(object, "data");
  }
  const renderObject = (object: DatabaseObject) => {
    const key = databaseObjectKey(object);
    return (
      <div
        className="database-browser-row"
        key={key}
        data-selected={selected === key || undefined}
        onContextMenu={(event) => {
          event.preventDefault();
          const trigger =
            event.currentTarget.querySelector<HTMLButtonElement>(".database-object-menu");
          if (disabled || !trigger) return;
          setSelected(key);
          setMenu({ object, trigger });
        }}
      >
        <button
          disabled={disabled}
          title={object.name}
          onClick={() => setSelected(key)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              viewData(object);
            }
          }}
          onDoubleClick={() => viewData(object)}
        >
          <ToolbarIcon name={/VIEW/i.test(object.type) ? "viewTable" : "table"} />
          {object.name}
        </button>
        <button
          className="database-object-menu"
          disabled={disabled}
          aria-label={tx("对象操作：{name}", { name: object.name })}
          aria-haspopup="menu"
          aria-expanded={!!menu && databaseObjectKey(menu.object) === key}
          onClick={(event) => {
            setSelected(key);
            setMenu(
              menu?.trigger === event.currentTarget
                ? null
                : { object, trigger: event.currentTarget },
            );
          }}
        >
          ⋯
        </button>
      </div>
    );
  };
  const renderScope = ({ key, scope, objects, result }: (typeof scopesWithObjects)[number]) => {
    const searching = !!search && objects.length > 0;
    const show = searching || !!expanded[key];
    const groups = [
      {
        label: tx("表"),
        entries: objects.filter((object) => !/VIEW/i.test(object.type) && !isSystem(object)),
      },
      {
        label: tx("视图"),
        entries: objects.filter((object) => /VIEW/i.test(object.type) && !isSystem(object)),
      },
    ];
    const systemObjects = objects.filter(isSystem);
    return (
      <div key={key} className="database-object-scope">
        <button
          className="database-tree-scope"
          disabled={disabled || searching}
          aria-expanded={show}
          onClick={() => toggle(scope)}
          title={scope.name}
        >
          <span aria-hidden="true">{show ? "⌄" : "›"}</span>
          <span>{scope.name}</span>
        </button>
        {show && (
          <>
            {groups.map(
              ({ label, entries }) =>
                entries.length > 0 && (
                  <div key={label} className="database-tree-group">
                    <div className="database-tree-label">
                      {label}
                      <span>{entries.length}</span>
                    </div>
                    {entries.map(renderObject)}
                  </div>
                ),
            )}
            {systemObjects.length > 0 && (
              <details key={searching ? "matches" : "system"} open={searching || undefined}>
                <summary>{tx("系统对象")}</summary>
                {systemObjects.map(renderObject)}
              </details>
            )}
            {result?.more && <p>{tx("元数据超过 500 项，请缩小库或模式范围。")}</p>}
            {!objects.length && (
              <p className="database-empty">{search ? tx("没有匹配的条目。") : tx("没有对象")}</p>
            )}
          </>
        )}
      </div>
    );
  };
  const systemScopes = filtered.filter(({ scope }) => isSystem(scope));
  return (
    <>
      <div className="database-object-header">
        <strong>{tx("对象")}</strong>
        <button
          disabled={disabled}
          onClick={() => {
            setSelected("");
            setFilter("");
            setTables({});
            setExpanded({});
            refresh();
          }}
        >
          {tx("刷新")}
        </button>
      </div>
      <input
        type="search"
        onKeyDown={(event) => {
          if (event.key === "Escape" && filter) {
            event.preventDefault();
            event.stopPropagation();
            setFilter("");
          }
          if (
            event.key === "Enter" &&
            !event.nativeEvent.isComposing &&
            !disabled &&
            hits.length === 1
          ) {
            event.preventDefault();
            viewData(hits[0]);
          }
        }}
        aria-label={tx("筛选已加载对象")}
        placeholder={tx("筛选已加载对象")}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <div className="database-object-tree" aria-label={tx("数据库对象")}>
        {filtered.filter(({ scope }) => !isSystem(scope)).map(renderScope)}
        {systemScopes.length > 0 && (
          <details
            key={search ? "search" : "root"}
            open={!!search || (system.root ?? false)}
            onToggle={(event) => {
              if (!search) setSystem({ root: event.currentTarget.open });
            }}
          >
            <summary>{tx("系统对象")}</summary>
            {systemScopes.map(renderScope)}
          </details>
        )}
        {!filtered.length && (
          <p className="database-empty">
            {!scopes
              ? tx("连接后浏览对象")
              : search
                ? tx("没有匹配的已加载对象。请清除筛选后展开库或模式。")
                : tx("没有对象")}
          </p>
        )}
        {scopes?.more && <p>{tx("元数据超过 500 项，请缩小库或模式范围。")}</p>}
      </div>
      {menu &&
        createPortal(
          <div
            ref={popup}
            className="context-menu database-object-popup"
            role="menu"
            aria-label={tx("对象操作：{name}", { name: menu.object.name })}
            onKeyDown={(event) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const buttons = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
              );
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              buttons[
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                      buttons.length
              ]?.focus();
            }}
          >
            <button
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                closeMenu(true);
                open(menu.object, "data");
              }}
            >
              {tx("查看数据")}
            </button>
            <button
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                closeMenu(true);
                open(menu.object, "columns");
              }}
            >
              {tx("查看结构")}
            </button>
            <button
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                closeMenu(true);
                generate(menu.object);
              }}
            >
              {tx("生成 SELECT")}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
});
