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
