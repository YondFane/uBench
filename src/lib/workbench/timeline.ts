import { tx } from "../i18n.ts";
import { sensitivePath } from "./context.ts";

const kinds = ["command", "read", "files", "tool", "message", "plan", "retry"] as const;
export type Step = {
  id: number;
  kind: (typeof kinds)[number];
  state: "running" | "done" | "stopped" | "failed";
  title: string;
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
  const sensitive = [title, input].some((v) => v.split(/[\s"'=,;:(){}]+/).some(sensitivePath));
  return {
    ...s,
    kind: read ? "read" : s.kind,
    title,
    input,
    output: sensitive ? tx("敏感文件内容已排除。") : clean(s.output),
  };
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
