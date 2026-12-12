// uBench activity hooks v1 / uBench 活动 Hooks v1
import { execFile } from "node:child_process";

const reporter = __UTERM_REPORTER__;

function report(state) {
  const prefix = process.env.UBENCH_DESKTOP_HOST ? "UBENCH" : "UTERM";
  if (["HOST", "SESSION", "GENERATION"].some((key) => !process.env[prefix + "_DESKTOP_" + key]))
    return;
  return new Promise((resolve, reject) => {
    const child = execFile(
      reporter,
      ["--agent-report", state],
      { timeout: 10000, windowsHide: true },
      (error) => (error ? reject(error) : resolve()),
    );
    // The reporter drains hook input before sending its authenticated state update.
    // 上报程序读完 Hook 输入后才发送认证状态更新。
    child.stdin?.end();
  });
}

export default function (pi) {
  pi.on("session_start", () => report("idle"));
  pi.on("agent_start", () => report("working"));
  pi.on("tool_execution_start", () => report("working"));
  pi.on("agent_settled", () => report("done"));
}
