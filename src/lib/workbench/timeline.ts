import { tx } from "../i18n.ts";
import { sensitivePath } from "./context.ts";
import { looksLikeFile, type FileTarget } from "./thread-links.ts";

const kinds = ["command", "read", "files", "tool", "message", "plan", "retry"] as const;
export type Step = {
  id: number;
  kind: (typeof kinds)[number];
  state: "running" | "done" | "stopped" | "failed";
  title: string;
  paths?: string[];
  input: string;
  output: string;
  startedMs: number;
  durationMs: number | null;
  exitCode: number | null;
  truncated: boolean;
};
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function validSteps(steps: Step[]) {
  return (
    Array.isArray(steps) &&
    steps.length <= 160 &&
    steps.every(
      (s, i) =>
        s &&
        natural(s.id) &&
        (!i || steps[i - 1].id < s.id) &&
        kinds.includes(s.kind) &&
        ["running", "done", "stopped", "failed"].includes(s.state) &&
        [s.title, s.input, s.output].every((v) => typeof v === "string") &&
        (s.paths === undefined ||
          (Array.isArray(s.paths) &&
            s.paths.length <= 32 &&
            s.paths.every((p) => typeof p === "string" && p.length > 0 && p.length <= 4096))) &&
        natural(s.startedMs) &&
        (s.durationMs === null || natural(s.durationMs)) &&
        (s.exitCode === null || Number.isSafeInteger(s.exitCode)) &&
        typeof s.truncated === "boolean",
    )
  );
}

export function cleanStep(s: Step, clean: (value: string) => string): Step {
  const title = clean(s.title);
  const input = clean(s.input);
  const read =
    s.kind === "command" &&
    (input ||
      /^(?:(?:\S+\/)?(?:ba|z)?sh -[lc]+ ["']?)?(?:cat|head|tail|less|type|Get-Content)\s+[^|;&]+$/i.test(
        title,
      ));
  const paths = s.paths?.filter((path) => !sensitivePath(path) && clean(path) === path);
  const sensitive = [title, input, ...(s.paths ?? [])].some((v) =>
    v.split(/[\s"'=,;:(){}]+/).some(sensitivePath),
  );
  return {
    ...s,
    ...(paths ? { paths } : {}),
    kind: read ? "read" : s.kind,
    title,
    input,
    output: sensitive ? tx("敏感文件内容已排除。") : clean(s.output),
  };
}

function stepPaths(s: Step): string[] {
  if (s.paths) return s.paths;
  if (s.truncated) return [];
  if (s.kind === "files") return s.title && !s.title.includes(", ") ? [s.title] : [];
  if (s.kind !== "read") return [];
  if (s.input && !s.input.includes(", ")) return [s.input];
  const match =
    /^(?:(?:\S+\/)?(?:ba|z)?sh -[lc]+ ["']?)?(?:cat|head|tail|less|type|Get-Content)\s+(?:-n\s+\d+\s+|--\s+)?["']?([^\s"'|;&]+)["']?$/.exec(
      s.title,
    );
  return match ? [match[1]] : [];
}

export function stepFiles(s: Step): FileTarget[] {
  const paths = stepPaths(s)
    .filter((p) => !sensitivePath(p))
    .map((path) => ({ path }));
  if (paths.length || s.kind !== "command") return paths;
  // Limit diagnostic links to a few explicit source locations. Never run the displayed command.
  // 仅提取少量明确标有行号的源文件位置，绝不执行展示的命令。
  const files: FileTarget[] = [];
  const matches = s.output.matchAll(
    /(?:^|[\s("'[>])((?:[a-z]:[\\/])?[\p{L}\p{M}\p{N}_.@/\\+-]+\.[a-z0-9]+):([1-9]\d{0,7})(?=[:\s)\]]|$)/giu,
  );
  for (const [, path, n] of matches) {
    const line = Number(n);
    if (
      !looksLikeFile(path) ||
      sensitivePath(path) ||
      files.some((f) => f.path === path && f.line === line)
    )
      continue;
    files.push({ path, line });
    if (files.length === 8) break;
  }
  return files;
}

export function groupSteps(steps: Step[]) {
  const groups: Step[][] = [];
  for (const row of steps) {
    const prior = groups.at(-1);
    if (prior && row.kind === prior[0].kind && !["message", "plan", "retry"].includes(row.kind))
      prior.push(row);
    else groups.push([row]);
  }
  return groups;
}

export function duration(ms: number) {
  if (ms < 1000) return tx("{elapsed} 毫秒", { elapsed: ms });
  const seconds = Math.floor(ms / 1000);
  return seconds < 60
    ? tx("{count} 秒", { count: seconds })
    : tx("{m} 分 {s} 秒", { m: Math.floor(seconds / 60), s: seconds % 60 });
}

export function activeStep(steps: Step[]) {
  return (
    [...steps].reverse().find((s) => s.state === "running") ??
    (steps.at(-1)?.kind === "retry" ? steps.at(-1) : undefined)
  );
}

export function executionLog(steps: Step[] = [], log = "", error = "") {
  const commands = steps.filter((s) => s.kind !== "message" && s.kind !== "plan");
  return [...new Set([stepLog(commands), log, error].filter((s) => s.trim()))].join("\n\n");
}

export function stepLog(steps: Step[]) {
  return steps
    .map((s) =>
      [
        s.title,
        s.input,
        s.output,
        s.exitCode == null ? "" : tx("退出码 {code}", { code: s.exitCode }),
        s.truncated ? tx("输出已截断") : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}
