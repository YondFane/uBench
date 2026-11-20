import { tx } from "./i18n.ts";

export const projectColors = [
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
  "gray",
] as const;
export type ProjectColor = (typeof projectColors)[number];

export function isProjectColor(value: unknown): value is ProjectColor {
  return projectColors.some((color) => color === value);
}

const labels: Record<ProjectColor, () => string> = {
  red: () => tx("红色"),
  orange: () => tx("橙色"),
  yellow: () => tx("黄色"),
  green: () => tx("绿色"),
  cyan: () => tx("青色"),
  blue: () => tx("蓝色"),
  purple: () => tx("紫色"),
  gray: () => tx("灰色"),
};

export function projectColorLabel(color: ProjectColor) {
  return labels[color]();
}
