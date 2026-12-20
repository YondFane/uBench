import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const version = execFileSync("rustc", ["--version"], { encoding: "utf8" }).trim();
console.log(version);
assert.ok(
  process.platform === "linux" && version.startsWith("rustc 1.99.1 "),
  "Use Rust 1.99.1 on Linux for the warning baseline",
);

// Count each primary location once across normal and test builds.
// 普通构建和测试构建中的同一主位置只统计一次。
const limits = new Map([
  ["src-tauri/src/taskbar.rs dead_code", 6],
  ["src-tauri/src/frontend.rs clippy::too_many_arguments", 1],
  ["src-tauri/src/ssh.rs clippy::too_many_arguments", 2],
  ["src-tauri/src/global_agent_config/mod.rs clippy::manual_async_fn", 1],
]);
let exceeded = false;
for (const project of ["crates/ubenchd-local", "src-tauri"]) {
  const output = execFileSync(
    "cargo",
    [
      "clippy",
      "--manifest-path",
      project + "/Cargo.toml",
      "--all-targets",
      "--locked",
      "--no-deps",
      "--message-format=json",
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  const locations = new Set();
  for (const line of output.trim().split("\n")) {
    const { reason, message } = JSON.parse(line);
    if (reason !== "compiler-message" || message.level !== "warning") continue;
    const span = message.spans.find((s) => s.is_primary);
    const key = `${project}/${span?.file_name} ${message.code?.code}`;
    const location = `${key} ${span?.line_start}:${span?.column_start}`;
    if (locations.has(location)) continue;
    locations.add(location);
    const remaining = (limits.get(key) ?? 0) - 1;
    limits.set(key, remaining);
    if (remaining < 0) exceeded = true;
    console.log(location, message.message);
  }
  console.log(project, locations.size, "warning locations");
}
if (exceeded)
  throw Error("Unexpected Clippy warnings. Review changes to the baseline by file and lint.");
