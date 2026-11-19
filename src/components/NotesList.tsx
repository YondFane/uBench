import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { localizeMessage, tx } from "../lib/i18n";
import type { Notes, NoteSummary } from "../lib/useNotes";
import { useUiLanguage } from "../lib/useUiLanguage";
import { SidebarIcon } from "./SidebarIcon";

type Menu =
  | { kind: "create"; trigger: HTMLButtonElement }
  | { kind: "shelf"; trigger: HTMLButtonElement }
  | {
      kind: "note";
      trigger: HTMLButtonElement;
      note: NoteSummary;
    };

export function NotesList({ notes }: { notes: Notes }) {
  const language = useUiLanguage();
  const [menu, setMenu] = useState<Menu | null>(null);
  const [purge, setPurge] = useState<NoteSummary | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    if (!menu || !popup.current) return;
    const from = menu.trigger.getBoundingClientRect();
    const { width, height } = popup.current.getBoundingClientRect();
    popup.current.style.left = `${Math.max(8, Math.min(from.right - width, window.innerWidth - width - 8))}px`;
    popup.current.style.top = `${Math.max(8, Math.min(from.bottom + 4, window.innerHeight - height - 8))}px`;
    const frame = requestAnimationFrame(() =>
      popup.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => {
      if (
        !popup.current?.contains(event.target as Node) &&
        !menu.trigger.contains(event.target as Node)
      )
        setMenu(null);
    };
    const dismiss = () => setMenu(null);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [menu]);

  useEffect(() => {
    if (purge) confirmation.current?.showModal();
  }, [purge]);

  function menuItem(label: string, action: () => void) {
    return (
      <button
        role="menuitem"
        disabled={notes.busy}
        onClick={() => {
          menu?.trigger.focus();
          setMenu(null);
          action();
        }}
      >
        {label}
      </button>
    );
  }

  const items = notes.listing?.notes ?? [];
  const date = new Intl.DateTimeFormat(language, { month: "short", day: "numeric" });
  const time = new Intl.DateTimeFormat(language, { hour: "numeric", minute: "2-digit" });
  const today = new Date().toDateString();
  function group(label: string, values: NoteSummary[]) {
    if (!values.length) return null;
    return (
      <section className="notes-list-group" aria-label={label}>
        <h3>{label}</h3>
        {values.map((item) => {
          const modified = new Date(item.updatedAt);
          const label = tx("笔记操作：{p0}", { p0: item.title });
          return (
            <div
              key={item.id}
              className="notes-list-row"
              data-selected={notes.note?.id === item.id || undefined}
            >
              <button
                className="notes-list-item"
                disabled={notes.busy}
                aria-current={notes.note?.id === item.id ? "true" : undefined}
                onClick={() => void notes.open(item.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  const trigger =
                    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                      ".notes-row-menu",
                    );
                  if (trigger && !notes.busy) setMenu({ kind: "note", trigger, note: item });
                }}
              >
                <span className="notes-item-top">
                  <span className="notes-type">{item.format.toUpperCase()}</span>
                  <strong title={item.title}>{item.title}</strong>
                </span>
                <span className="notes-item-bottom">
                  <span>{item.excerpt || tx("空白笔记")}</span>
                  <time dateTime={modified.toISOString()} title={modified.toLocaleString(language)}>
                    {modified.toDateString() === today
                      ? time.format(modified)
                      : date.format(modified)}
                  </time>
                </span>
              </button>
              <button
                className="toolbar-icon-button notes-row-menu"
                aria-label={label}
                title={label}
                aria-haspopup="menu"
                aria-expanded={menu?.kind === "note" && menu.note.id === item.id}
                disabled={notes.busy}
                onClick={(event) =>
                  setMenu(
                    menu?.kind === "note" && menu.note.id === item.id
                      ? null
                      : { kind: "note", trigger: event.currentTarget, note: item },
                  )
                }
              >
                <SidebarIcon name="more" />
              </button>
            </div>
          );
        })}
      </section>
    );
  }

  return (
    <section className="notes-sidebar" aria-label={tx("笔记列表")}>
      <div className="notes-list-header">
        <h2>{notes.trashed ? tx("回收站") : tx("笔记")}</h2>
        {notes.trashed ? (
          <button
            className="notes-back"
            disabled={notes.busy}
            onClick={() => void notes.showTrash(false)}
          >
            {tx("返回笔记")}
          </button>
        ) : (
          <>
            <button
              className="toolbar-icon-button"
              title={tx("新建笔记")}
              aria-label={tx("新建笔记")}
              aria-haspopup="menu"
              aria-expanded={menu?.kind === "create"}
              disabled={notes.busy}
              onClick={(event) =>
                setMenu(
                  menu?.kind === "create" ? null : { kind: "create", trigger: event.currentTarget },
                )
              }
            >
              <SidebarIcon name="plus" />
            </button>
            <button
              className="toolbar-icon-button"
              title={tx("列表操作")}
              aria-label={tx("列表操作")}
              aria-haspopup="menu"
              aria-expanded={menu?.kind === "shelf"}
              disabled={notes.busy}
              onClick={(event) =>
                setMenu(
                  menu?.kind === "shelf" ? null : { kind: "shelf", trigger: event.currentTarget },
                )
              }
            >
              <SidebarIcon name="more" />
            </button>
          </>
        )}
      </div>
      <input
        className="notes-search"
        type="search"
        aria-label={tx("搜索标题和正文")}
        placeholder={tx("搜索笔记")}
        value={notes.query}
        onChange={(event) => notes.setQuery(event.currentTarget.value)}
      />
      <div className="notes-scroll">
        {notes.listError ? (
          <div className="notes-list-notice" role="alert">
            {tx("无法读取笔记列表。")} {localizeMessage(notes.listError)}
            <button onClick={notes.refresh}>{tx("重试读取")}</button>
          </div>
        ) : !notes.listing ? (
          <p className="notes-list-notice" role="status">
            {tx("正在读取笔记…")}
          </p>
        ) : (
          <>
            {!!notes.listing.skipped && (
              <p className="notes-list-notice" role="status">
                {tx("有 {p0} 篇笔记无法读取。", { p0: notes.listing.skipped })}
              </p>
            )}
            {notes.trashed ? (
              group(tx("已删除的笔记"), items)
            ) : (
              <>
                {group(
                  tx("已置顶"),
                  items.filter((item) => item.pinned),
                )}
                {group(
                  tx("最近修改"),
                  items.filter((item) => !item.pinned),
                )}
              </>
            )}
            {!items.length && (
              <div className="notes-list-notice">
                {notes.query
                  ? tx("没有匹配的笔记。")
                  : notes.trashed
                    ? tx("回收站为空。")
                    : tx("暂无笔记。")}
                {!!notes.query && (
                  <button onClick={() => notes.setQuery("")}>{tx("清除搜索")}</button>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {menu &&
        createPortal(
          <div
            className="context-menu notes-menu"
            role="menu"
            aria-label={tx("笔记操作")}
            ref={popup}
            onKeyDown={(event) => {
              const buttons = Array.from(
                event.currentTarget.querySelectorAll("button:not(:disabled)"),
              );
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              if (event.key === "Tab" || event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setMenu(null);
                menu.trigger.focus();
              } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                const target =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? buttons.length - 1
                      : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                        buttons.length;
                (buttons[target] as HTMLButtonElement | undefined)?.focus();
              }
            }}
          >
            {menu.kind === "create" ? (
              <>
                {menuItem(tx("纯文本"), () => void notes.create("txt"))}
                {menuItem("Markdown", () => void notes.create("md"))}
                {menuItem(tx("导入文件…"), () => void notes.importNote())}
              </>
            ) : menu.kind === "shelf" ? (
              menuItem(tx("回收站"), () => void notes.showTrash(true))
            ) : notes.trashed ? (
              <>
                {menuItem(
                  tx("恢复笔记"),
                  () => void notes.update(menu.note.id, { kind: "restore" }),
                )}
                {menuItem(tx("彻底删除"), () => setPurge(menu.note))}
              </>
            ) : (
              <>
                {menuItem(tx("重命名"), () => void notes.open(menu.note.id, true))}
                {menuItem(
                  menu.note.pinned ? tx("取消置顶") : tx("置顶"),
                  () => void notes.update(menu.note.id, { kind: "pin", pinned: !menu.note.pinned }),
                )}
                {menuItem(tx("导出笔记"), () => void notes.exportNote(menu.note.id))}
                {menuItem(
                  tx("移至回收站"),
                  () => void notes.update(menu.note.id, { kind: "trash" }),
                )}
              </>
            )}
          </div>,
          document.body,
        )}
      {purge &&
        createPortal(
          <dialog
            ref={confirmation}
            className="database-confirm-dialog"
            aria-label={tx("彻底删除笔记")}
            onClose={() => setPurge(null)}
          >
            <p>{tx("彻底删除笔记「{p0}」？此操作无法撤销。", { p0: purge.title })}</p>
            <div className="dialog-actions">
              <button autoFocus onClick={() => confirmation.current?.close()}>
                {tx("取消")}
              </button>
              <button
                disabled={notes.busy}
                onClick={async () => {
                  const id = purge.id;
                  confirmation.current?.close();
                  await notes.update(id, { kind: "purge" });
                }}
              >
                {tx("确认删除")}
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </section>
  );
}
