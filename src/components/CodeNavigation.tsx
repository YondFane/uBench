import { useEffect, useRef, type KeyboardEvent } from "react";
import { tx } from "../lib/i18n";
import type { CodePosition } from "../lib/file-document";
import type { NavigationQuery, useCodeNavigation } from "../lib/code-navigation";

type Navigation = ReturnType<typeof useCodeNavigation>;
export type NavigationAnchor = { x: number; y: number; position: CodePosition };

function title(query: NavigationQuery) {
  if (query === "definition") return tx("跳转到定义");
  if (query === "implementation") return tx("跳转到实现");
  return tx("查找用法");
}

export function NavigationMenu({
  navigation,
  anchor,
  copySelection,
  copyContext,
  explain,
  close,
}: {
  navigation?: Navigation;
  copySelection?: () => void;
  copyContext?: () => void;
  explain?: () => void;
  anchor: NavigationAnchor;
  close: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.querySelector("button")?.focus();
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) close();
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [anchor]);
  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = [...(menu.current?.querySelectorAll("button") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape" || event.key === "Tab") close();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      buttons[(index + direction + buttons.length) % buttons.length]?.focus();
    }
  }
  const queries: NavigationQuery[] = !navigation?.language
    ? []
    : navigation.language === "java"
      ? ["definition", "implementation", "references"]
      : ["definition", "references"];
  const shortcuts = {
    definition: "F12",
    implementation: navigator.platform.startsWith("Mac") ? "⌘ F12" : "Ctrl+F12",
    references: "Shift+F12",
  };
  return (
    <div
      className="code-navigation-menu"
      role="menu"
      aria-label={tx("代码导航")}
      ref={menu}
      style={{
        left: Math.max(0, Math.min(anchor.x, window.innerWidth - 245)),
        top: Math.max(
          0,
          Math.min(
            anchor.y,
            window.innerHeight -
              (queries.length +
                Number(!!copySelection) +
                Number(!!copyContext) +
                Number(!!explain)) *
                36 -
              18,
          ),
        ),
      }}
      onKeyDown={keyboard}
    >
      {copySelection && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            copySelection();
            close();
          }}
        >
          {tx("复制")}
        </button>
      )}
      {copyContext && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            copyContext();
            close();
          }}
        >
          {tx("复制上下文")}
        </button>
      )}
      {explain && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            close();
            explain();
          }}
        >
          {tx("解释代码")}
        </button>
      )}
      {queries.map((query) => (
        <button
          key={query}
          type="button"
          role="menuitem"
          onClick={() => {
            close();
            navigation?.runQuery(query, anchor.position);
          }}
        >
          <span>{title(query)}</span>
          <kbd>{shortcuts[query]}</kbd>
        </button>
      ))}
    </div>
  );
}

export function NavigationToolbar({ navigation }: { navigation: Navigation }) {
  const { language, status } = navigation;
  if (!language && !navigation.back && !navigation.forward) return null;
  return (
    <>
      {(navigation.back || navigation.forward) && (
        <>
          <button
            type="button"
            disabled={!navigation.back}
            aria-label={tx("返回上一处代码")}
            title={tx("返回上一处代码")}
            onClick={() => navigation.travel(-1)}
          >
            ←
          </button>
          <button
            type="button"
            disabled={!navigation.forward}
            aria-label={tx("前往下一处代码")}
            title={tx("前往下一处代码")}
            onClick={() => navigation.travel(1)}
          >
            →
          </button>
        </>
      )}
      {language && (status === "indexing" || status === "querying") && (
        <>
          <span className="code-navigation-status" role="status">
            {status === "indexing" ? tx("正在初始化语言服务…") : tx("正在查找符号…")}
          </span>
          <button type="button" onClick={navigation.cancel}>
            {tx("取消")}
          </button>
        </>
      )}
      {language && status === "off" && (
        <button type="button" onClick={navigation.error ? navigation.reindex : navigation.start}>
          {navigation.error
            ? tx("重新索引")
            : navigation.allowed
              ? tx("启动代码导航")
              : tx("启用代码导航")}
        </button>
      )}
      {language && status === "ready" && (
        <button type="button" onClick={navigation.reindex} title={tx("语言服务已就绪")}>
          {tx("重新索引")}
        </button>
      )}
    </>
  );
}

export function NavigationNotice({ navigation }: { navigation: Navigation }) {
  const { confirmation, missing, language, openSettings } = navigation;
  if (!language || (!confirmation && !missing)) return null;
  const tool = language === "java" ? "Eclipse JDT LS" : "Pyright";
  return (
    <section className="code-navigation-confirm" aria-label={tx("代码导航")}>
      <div role="status">
        {missing
          ? tx("尚未安装 {p0}，安装后可使用代码导航。", { p0: tool })
          : confirmation && (
              <>
                <strong title={confirmation.root}>{confirmation.root}</strong>
                <span>
                  {tx("信任后允许 Pyright 使用项目解释器，允许 JDT LS 通过 Maven 解析依赖。")}
                </span>
              </>
            )}
      </div>
      <div>
        <button type="button" onClick={navigation.cancel}>
          {tx("暂不启用")}
        </button>
        {missing ? (
          <button type="button" onClick={openSettings}>
            {tx("前往安装")}
          </button>
        ) : (
          <button type="button" onClick={navigation.confirm}>
            {tx("信任项目并启用")}
          </button>
        )}
      </div>
    </section>
  );
}

export function NavigationDialogs({ navigation }: { navigation: Navigation }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { results } = navigation;
  const open = !!results;
  useEffect(() => {
    if (open && !dialog.current?.open) {
      dialog.current?.showModal();
      dialog.current?.querySelector<HTMLElement>(".code-navigation-results button")?.focus();
    }
  }, [open]);
  if (!results) return null;
  const heading = title(results.title);
  const groups = new Map<string, NonNullable<typeof results>["locations"]>();
  for (const location of results?.locations ?? []) {
    const existing = groups.get(location.path);
    if (existing) existing.push(location);
    else groups.set(location.path, [location]);
  }
  return (
    <dialog
      ref={dialog}
      className="code-navigation-dialog"
      aria-label={heading}
      onCancel={(event) => {
        event.preventDefault();
        navigation.cancel();
      }}
    >
      <header>
        <strong>{heading}</strong>
        <button type="button" onClick={navigation.cancel}>
          {tx("关闭")}
        </button>
      </header>
      {results && (
        <div className="code-navigation-results">
          {results.truncated && <p role="status">{tx("结果较多，已显示前 1,500 处。")}</p>}
          {[...groups].map(([path, locations]) => (
            <section key={path} aria-label={path}>
              <h3 title={path}>{path}</h3>
              {locations.map((location) => (
                <button
                  type="button"
                  key={JSON.stringify(location.range.start)}
                  onClick={() => navigation.choose(location)}
                >
                  <span>
                    {location.range.start.line + 1}:{location.range.start.character + 1}
                  </span>
                  {location.preview && <code title={location.preview}>{location.preview}</code>}
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
    </dialog>
  );
}
