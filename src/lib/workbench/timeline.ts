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
  action?: "search" | "listFiles";
  retryGroup?: number;
  summaryOnly?: boolean;
  input: string;
  output: string;
  startedMs: number;
  durationMs: number | null;
  exitCode: number | null;
  commandIssue?: "declined" | "error";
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
        (s.action === undefined || ["search", "listFiles"].includes(s.action)) &&
        (s.retryGroup === undefined || (natural(s.retryGroup) && s.retryGroup <= s.id)) &&
        (s.summaryOnly === undefined || typeof s.summaryOnly === "boolean") &&
        natural(s.startedMs) &&
        (s.durationMs === null || natural(s.durationMs)) &&
        (s.exitCode === null || Number.isSafeInteger(s.exitCode)) &&
        (s.commandIssue === undefined || ["declined", "error"].includes(s.commandIssue)) &&
        typeof s.truncated === "boolean",
    )
  );
}

export function cleanStep(s: Step, clean: (value: string) => string): Step {
  const title = clean(s.title);
  const input = clean(s.input);
  const read =
    s.kind === "command" &&
    !s.action &&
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

function commandBody(title: string) {
  const raw = title.trim();
  const ps = /^["']?(?:(?:[a-z]:)?[^"'\r\n;|]*[\\/])?(?:powershell|pwsh)(?:\.exe)?["']?\s+/i.exec(
    raw,
  );
  const script = ps
    ? raw
        .slice(ps[0].length)
        .replace(
          /^(?:(?:-(?:NoProfile|NoLogo|NonInteractive|STA|MTA)|-(?:ExecutionPolicy|WindowStyle|InputFormat|OutputFormat|Version)\s+[\w.-]+)\s+)*-(?:command|c)\s+/i,
          "",
        )
    : raw.replace(/^(?:\S+\/)?(?:ba|z)?sh -[lc]+\s+/, "");
  const body = script.replace(/^(["'])([\s\S]*)\1$/, "$2").trim();
  // Codex prepends these literal UTF-8 settings on Windows. Keep the original in the details.
  // Codex 在 Windows 上会加上固定的 UTF-8 设置，原文仍保留在详情中。
  return {
    ps: !!ps,
    body: ps
      ? body.replace(
          /^(?:(?:\[Console\]::OutputEncoding|\$OutputEncoding)\s*=\s*\[(?:System\.)?Text\.Encoding\]::UTF8\s*;\s*){1,2}/i,
          "",
        )
      : body,
  };
}

// A changed HEAD alone does not establish who switched branches. Match a literal destination.
// 仅凭 HEAD 变化无法判断谁切换了分支，需匹配命令明确指定的目标。
export function switchedToBranch(steps: Step[], branch: string) {
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step.kind !== "command") continue;
    const { body } = commandBody(step.title);
    if (!/^git(?:\.exe)?\s+(?:switch|checkout)\s/.test(body)) continue;
    if (step.state !== "done" || step.exitCode !== 0 || step.commandIssue || step.truncated)
      return false;
    const command = body.replace(/\s*&&\s*git(?:\.exe)?\s+status(?:\s+[-\w]+)*$/, "");
    const match =
      /^git(?:\.exe)?\s+(?:switch(?:\s+(?:-[cC]|--create|--force-create))?|checkout(?:\s+-[bB])?)\s+(["']?)([^\s"';&|<>`$]+)\1$/.exec(
        command,
      );
    return match?.[2] === branch;
  }
  return false;
}

// Only interpret a single, complete command. A pipeline or script has one shared exit code.
// 只解读单条完整命令。管道或复合脚本的退出码不能归给其中某一条命令。
export function stepOutcome(s: Step) {
  if (s.state !== "failed" || (s.kind !== "command" && s.kind !== "read")) return s.state;
  if (s.commandIssue === "declined") return "declined";
  if (s.commandIssue || s.truncated || s.summaryOnly || (s.exitCode !== 1 && s.exitCode !== 2))
    return "failed";
  const { body } = commandBody(s.title);
  if (/[\r\n;|&<>`$(){}#]|\\["']/.test(body)) return "failed";
  const words = body.replace(/"[^"]*"|'[^']*'/g, "_");
  if (/["']/.test(words)) return "failed";
  const output = s.output.trim();
  if (
    s.exitCode === 1 &&
    !output &&
    (/^(?:[\w.:/\\-]+[\\/])?(?:rg|grep|egrep|fgrep|findstr)(?:\.exe)?\s+\S/i.test(words) ||
      /^git(?:\.exe)?\s+grep\s+\S/i.test(words) ||
      (s.action === "search" && !words))
  )
    return "noMatch";
  const git = /^git(?:\.exe)?\s+(?:-C\s+\S+\s+)?(diff|ls-remote)\s+(.+)$/i.exec(words);
  if (!git) return "failed";
  const options = git[2].split(/\s+--(?:\s|$)/, 1)[0].split(/\s+/);
  if (options[0] === "--") return "failed";
  if (git[1] === "ls-remote" && options.includes("--exit-code") && s.exitCode === 2 && !output)
    return "noMatch";
  if (
    git[1] === "diff" &&
    s.exitCode === 1 &&
    !options.includes("--check") &&
    options.some((v) => v === "--quiet" || v === "--exit-code" || v === "--no-index") &&
    (!output || (/^diff --git /.test(output) && !/^(?:fatal|error):/im.test(output)))
  )
    return "different";
  return "failed";
}

export const pnpmCopyInstall =
  "pnpm install --frozen-lockfile --ignore-scripts --config.package-import-method=copy";

export function pnpmReadError(s: Step) {
  if (
    s.state !== "failed" ||
    (s.kind !== "command" && s.kind !== "read") ||
    s.summaryOnly ||
    s.commandIssue === "declined"
  )
    return;
  const error =
    /\b(EPERM|EACCES)\b[\s\S]{0,150}?\bopen\b(?:['"],\s*path:)?\s*['"]([^\r\n'"]+)['"]/i.exec(
      s.output,
    );
  if (!error || !/(?:^|[\\/])node_modules[\\/]+\.pnpm[\\/]+/i.test(error[2])) return;
  return error[1].toUpperCase();
}

export function commandDiagnostic(s: Step, outcome = stepOutcome(s)) {
  if (outcome === "declined") return tx("执行请求被拒绝");
  if (outcome === "noMatch") return tx("没有匹配结果");
  if (outcome === "different") return tx("检测到差异");
  if (outcome !== "failed" || (s.kind !== "command" && s.kind !== "read") || s.summaryOnly)
    return "";
  const text = s.output;
  const code = pnpmReadError(s);
  if (code) return tx("{code} · 无法读取 pnpm 依赖", { code });
  const denied = /\b(EPERM|EACCES)\b/.exec(text);
  if (denied) return tx("{code} · 访问被拒绝", { code: denied[1] });
  if (
    /CommandNotFoundException|is not recognized as (?:the name|an internal)|command not found|无法将.+识别为 (?:cmdlet|命令)|不是内部或外部命令/i.test(
      text,
    )
  )
    return tx("找不到命令，请检查安装和 PATH");
  if (
    /running scripts is disabled|execution of scripts is disabled|禁止运行脚本|无法加载文件.+未进行数字签名/i.test(
      text,
    )
  )
    return tx("PowerShell 执行策略阻止了脚本");
  if (
    /ParserError|UnexpectedToken|MissingEndCurlyBrace|表达式或语句中包含意外的标记/i.test(text) &&
    commandBody(s.title).ps
  )
    return tx("PowerShell 语法错误");
  if (
    /PathNotFound|Cannot find path|No such file or directory|找不到路径|系统找不到指定的文件/i.test(
      text,
    )
  )
    return tx("找不到文件或目录");
  if (
    /UnauthorizedAccessException|Permission denied|Access (?:is )?denied|拒绝访问|访问被拒绝/i.test(
      text,
    )
  )
    return tx("访问被拒绝");
  if (
    /command timed out|operation timed out|connection timed out|命令执行超时|连接超时/i.test(text)
  )
    return tx("操作超时");
  return "";
}

export function summarizeSteps(steps: Step[]) {
  const latest = new Map(steps.map((s) => [s.id, s]));
  const counts = {
    total: latest.size,
    running: 0,
    done: 0,
    failed: 0,
    stopped: 0,
    noMatch: 0,
    different: 0,
    declined: 0,
  };
  for (const step of latest.values()) counts[stepOutcome(step)]++;
  return counts;
}

export function retryProgress(step: Step) {
  const m = /^Reconnecting(?:\.{3}|…)?\s+([1-9]\d{0,3})\s*\/\s*([1-9]\d{0,3})\b/i.exec(
    step.output.trim(),
  );
  return m && Number(m[1]) <= Number(m[2]) ? m[1] + "/" + m[2] : "";
}

// Only describe unambiguous commands. Never interpret shell quoting or execute a script.
// 只描述明确的命令，绝不求值 Shell 引号内容或执行脚本。
export function commandTitle(s: Step) {
  const name = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
  if (s.action === "search")
    return s.input ? tx("搜索 {query}", { query: s.input }) : tx("搜索文件");
  if (s.action === "listFiles")
    return s.input ? tx("列出目录 {path}", { path: name(s.input) }) : tx("列出目录");
  if (s.kind === "read" && s.input)
    return tx("读取 {file}", { file: s.input.includes(", ") ? s.input : name(s.input) });
  if (s.kind !== "read" && s.kind !== "command") return s.title;
  const raw = s.title.trim();
  const { ps, body } = commandBody(raw);
  if (ps && body.startsWith("-")) return tx("执行 PowerShell 脚本");
  if (ps && /^@(["'])\s*\r?\n/.test(body)) {
    if (/\n["']@\s*\|\s*node(?:\.exe)?(?:\s|$)/i.test(body)) return tx("运行 Node.js 脚本");
    return tx("执行 PowerShell 脚本");
  }
  const file =
    /^(?:cat|head|tail|less|type|Get-Content)\s+(?:-n\s+\d+\s+|--\s+)?["']?([^"'|;&\r\n]+?)["']?$/i.exec(
      body,
    );
  if (file && (!file[1].includes(" ") || /["']/.test(body)))
    return tx("读取 {file}", { file: name(file[1]) });
  const parts = body
    .replace(/"[^"\n]*"|'[^'\n]*'/g, "_")
    .split(/(?:[;\n]|&&|\|\|)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  const compound = parts.length > 1;
  if (
    parts.some((p) =>
      /^(?:node(?:\.exe)?\s+--test(?:\s|$)|(?:pnpm|npm|yarn)\s+(?:run\s+)?test(?:\s|$))/i.test(p),
    )
  )
    return compound ? tx("检查项目并运行 Node 测试") : tx("运行 Node 测试");
  if (
    parts.some((p) =>
      /^(?:(?:pnpm|npm|yarn)\s+(?:run\s+)?test:backend|cargo(?:\.exe)?\s+test)(?:\s|$)/i.test(p),
    )
  )
    return tx("运行 Rust 后端测试");
  if (ps && (compound || /[|{}\r\n$]/.test(body))) {
    const lines = body
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter((v) => v && !v.startsWith("#"));
    const first = lines[0]?.replace(
      /^\$ErrorActionPreference\s*=\s*['"](?:Stop|Continue|SilentlyContinue)['"]\s*;\s*/i,
      "",
    );
    return first ? first + (lines.length > 1 ? " …" : "") : tx("执行 PowerShell 脚本");
  }
  return body || raw;
}

export function groupSteps(steps: Step[]) {
  const groups: Step[][] = [];
  const retries = new Map<number, Step[]>();
  for (const row of steps) {
    if (row.kind === "retry" && row.retryGroup !== undefined) {
      const group = retries.get(row.retryGroup);
      if (group) group.push(row);
      else {
        const next = [row];
        retries.set(row.retryGroup, next);
        groups.push(next);
      }
      continue;
    }
    const prior = groups.at(-1);
    if (
      prior &&
      row.kind === prior[0].kind &&
      !["message", "plan"].includes(row.kind) &&
      prior[0].retryGroup === undefined
    )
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
  return [...steps].reverse().find((s) => s.state === "running");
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
        commandDiagnostic(s),
        s.exitCode == null ? "" : tx("退出码 {code}", { code: s.exitCode }),
        s.truncated ? tx("输出已截断") : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}
