export const panelCollapseWidth = 30;
export const workspaceBarSize = 42;

export function sidebarLayout(available: number, requested: number) {
  const maximum = Math.max(180, Math.min(320, available * 0.3));
  const minimum = workspaceBarSize;
  const collapseWidth = panelCollapseWidth + minimum;
  return {
    width: Math.max(minimum, Math.min(maximum, requested)),
    minimum,
    maximum,
    collapseWidth,
    hidden: requested <= collapseWidth,
  };
}

// Set grid tracks directly. Changing custom properties on the shell can restyle every diff token in WebKit.
// 直接设置网格轨道，避免 WebKit 因外壳自定义属性变化而重新计算全部差异标记的样式。
export function workspaceColumns(sidebar: number, inspector: number | null, toolRail: boolean) {
  const main = inspector !== null && !toolRail ? "minmax(320px, 1fr)" : "minmax(0, 1fr)";
  return `${sidebar}px ${main}${inspector === null ? "" : " " + inspector + "px"}${toolRail ? " " + workspaceBarSize + "px" : ""}`;
}
