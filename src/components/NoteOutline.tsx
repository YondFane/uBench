import type { CSSProperties, KeyboardEvent, RefObject } from "react";
import { tx } from "../lib/i18n";
import type { MarkdownHeading } from "../lib/markdown-preview";

export function NoteOutline({
  headings,
  activeLine,
  disabled,
  overlay,
  navigation,
  onJump,
}: {
  headings: MarkdownHeading[];
  activeLine: number | undefined;
  disabled: boolean;
  overlay: boolean;
  navigation: RefObject<HTMLElement | null>;
  onJump: (line: number) => void;
}) {
  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled")];
    if (!buttons.length) return;
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    const index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : current === -1
            ? 0
            : Math.max(
                0,
                Math.min(buttons.length - 1, current + (event.key === "ArrowUp" ? -1 : 1)),
              );
    event.preventDefault();
    buttons[index].focus();
  }

  return (
    <nav
      id="notes-outline"
      ref={navigation}
      className="notes-outline"
      data-overlay={overlay || undefined}
      aria-labelledby="notes-outline-label"
      tabIndex={-1}
      onKeyDown={navigate}
    >
      <h2 id="notes-outline-label">{tx("目录")}</h2>
      {headings.length ? (
        <ul>
          {headings.map(({ line, level, title }) => (
            <li
              key={line}
              style={{ "--note-heading-indent": `${(level - 1) * 12}px` } as CSSProperties}
            >
              <button
                type="button"
                disabled={disabled}
                title={title}
                aria-current={activeLine === line ? "location" : undefined}
                onClick={() => onJump(line)}
              >
                {title}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{tx("暂无标题。")}</p>
      )}
    </nav>
  );
}
