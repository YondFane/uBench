import { panelCollapseWidth } from "./sidebar-layout.ts";
export const defaultInspectorRatio = 0.175;
const minimumContentWidth = 320;

export function inspectorDragLayout(available: number, requestedWidth: number, git = false) {
  const layout = inspectorLayout(available, 0, git);
  return {
    ...inspectorLayout(available, requestedWidth / layout.available, git),
    hidden: requestedWidth <= panelCollapseWidth,
  };
}

export function inspectorLayout(availableWidth: number, ratio: number, git = false) {
  const narrowGit = git && availableWidth < 560;
  const contentWidth = narrowGit ? 160 : minimumContentWidth;
  const available = Math.max(contentWidth + panelCollapseWidth, availableWidth);
  const maximum = Math.min(available - contentWidth, available * 0.6);
  const minimum = narrowGit ? Math.min(216, maximum) : panelCollapseWidth;
  const width = Math.max(minimum, Math.min(maximum, available * ratio));
  return { available, minimum, maximum, width, ratio: width / available };
}

export function hasInspectorContent(
  directory: string,
  project: boolean,
  panels: {
    files: boolean;
    directory: boolean;
    git: boolean;
    github: boolean;
  },
): boolean {
  return (
    !!directory && (panels.files || panels.directory || (project && (panels.git || panels.github)))
  );
}
