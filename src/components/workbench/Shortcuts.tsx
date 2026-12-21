import { getUiLanguage, tx } from "../../lib/i18n";
import { useDesk } from "./Bridge";
import { Icon, pageName } from "./Icons";

export function RailHandoff() {
  const { go, assign, diagnose } = useDesk();
  const english = getUiLanguage() === "en";
  const actions = [
    ["sparkle", tx("派任务"), english ? "Assign" : tx("派任务"), () => assign()],
    ["diagnosis", tx("AI 排障"), english ? "Debug" : tx("排障"), () => diagnose()],
    ["review", tx("AI 审查"), tx("审查"), () => go("review", null)],
    ["checks", pageName("checks"), tx("验收"), () => go("checks", null)],
    ["delivery", pageName("delivery"), tx("发布"), () => go("delivery")],
  ] as const;
  return (
    <div className="wb-rail-ai">
      {actions.map(([icon, title, caption, action]) => (
        <button
          type="button"
          className="toolbar-icon-button"
          key={icon}
          aria-label={title}
          title={title}
          data-caption={caption}
          onClick={action}
        >
          <Icon name={icon} size={16} />
        </button>
      ))}
    </div>
  );
}
