import { tx } from "./i18n.ts";

export type Hosting = "github" | "gitlab";
export type Association = { provider: Hosting; repository: string };
export function validRepository(provider: Hosting, value: unknown): value is string {
  if (typeof value !== "string" || value.length > 255) return false;
  const parts = value.split("/");
  return (
    parts.length >= 2 &&
    parts.length <= (provider === "gitlab" ? 24 : 2) &&
    parts.every((s) => /^[a-z0-9_.][a-z0-9_.-]*$/i.test(s) && s !== "." && s !== "..")
  );
}
export function validIssueUrl(url: unknown) {
  if (typeof url !== "string") return false;
  const match =
    /^https:\/\/(github|gitlab)\.com\/(.+?)\/((?:issues|pull)|-\/(?:issues|merge_requests))\/[1-9]\d*$/.exec(
      url,
    );
  return (
    !!match &&
    (match[1] === "gitlab") === match[3].startsWith("-/") &&
    validRepository(match[1] as Hosting, match[2])
  );
}
export const associationKey = (directory: string) => "ubench.hosting.v1:" + directory;
export function loadAssociation(directory: string): Association & { error?: string } {
  const fallback: Association = { provider: "github", repository: "" };
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(associationKey(directory));
    if (raw === null) return fallback;
    const saved = JSON.parse(raw);
    if (
      (saved?.provider === "gitlab" || saved?.provider === "github") &&
      validRepository(saved.provider, saved.repository)
    )
      return { provider: saved.provider, repository: saved.repository };
  } catch {
    // Keep the original association intact until the user resets it.
    // 用户主动重置前保留原有的关联数据。
  }
  return { ...fallback, error: tx("无法读取仓库关联，原有数据已保留。") };
}
export function jobTime(start?: string, end?: string) {
  if (!start || !end) return "";
  const seconds = Math.round((Date.parse(end) - Date.parse(start)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  return Math.floor(seconds / 60) + "m " + String(seconds % 60).padStart(2, "0") + "s";
}
