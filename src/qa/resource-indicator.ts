import { visibleControlBounds } from "./visible-bounds";

export function resourceIndicatorProof(
  row: HTMLElement | undefined,
  profileID: string,
  connected: boolean,
) {
  const icon = row?.querySelector<HTMLElement>(".sidebar-resource-icon");
  if (!row || !icon) return null;
  row.scrollIntoView({ block: "nearest" });
  const bounds = visibleControlBounds(icon);
  const style = getComputedStyle(icon, "::after");
  const ring =
    style.content !== "none" &&
    style.content !== "normal" &&
    style.display !== "none" &&
    style.visibility === "visible" &&
    Number.parseFloat(style.borderTopWidth) > 0;
  if (
    bounds.width <= 0 ||
    bounds.height <= 0 ||
    icon.hasAttribute("data-resource-active") !== connected ||
    ring !== connected
  )
    return null;
  return { profileID, actualSidebarRow: true, actualRingVisible: ring };
}
