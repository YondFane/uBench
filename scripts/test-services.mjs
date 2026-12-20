import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

function capture(program, args, env = process.env) {
  const result = spawnSync(program, args, {
    env,
    encoding: "utf8",
    timeout: program === process.execPath ? 180000 : undefined,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout);
    throw Error(`${program} failed (${result.signal ?? result.status})`);
  }
  return result.stdout.trim();
}

function probes(pattern, files, env) {
  const output = capture(
    process.execPath,
    [
      "--experimental-strip-types",
      "--test",
      "--test-reporter=tap",
      "--test-name-pattern=" + pattern,
      ...files,
    ],
    { ...process.env, ...env },
  );
  console.log(output);
  assert.match(output, /^# pass 3$/m, "Expected all three selected probes to run");
  assert.match(output, /^# skipped 0$/m, "A selected probe was skipped");
}

const bridge = "tests/database-bridge.test.mjs";

async function mysql() {
  const driver = JSON.parse(readFileSync("components/database/catalog.json", "utf8")).drivers.mysql;
  const dir = mkdtempSync(join(tmpdir(), "ubench-mysql-"));
  const jar = join(dir, "mysql.jar");
  const suffix = randomBytes(8).toString("hex");
  const env = {
    ...process.env,
    MYSQL_DATABASE: "uterm_" + suffix,
    MYSQL_USER: "qa",
    MYSQL_PASSWORD: randomBytes(20).toString("hex"),
    MYSQL_RANDOM_ROOT_PASSWORD: "yes",
  };
  const docker = (...args) => capture("docker", args, env);
  let container;
  function cleanup() {
    try {
      if (container) {
        docker("rm", "-f", "-v", container);
        container = undefined;
        console.log("Removed disposable MySQL container and volumes.");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  function cancel() {
    try {
      cleanup();
    } finally {
      process.exit(1);
    }
  }
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    capture("curl", [
      "--fail",
      "--silent",
      "--show-error",
      "--retry",
      "2",
      "--max-time",
      "90",
      "--output",
      jar,
      driver.url,
    ]);
    const bytes = readFileSync(jar);
    assert.equal(bytes.length, driver.size);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), driver.sha256);
    container = docker(
      "run",
      "--detach",
      "--rm",
      "--publish",
      "127.0.0.1::3306",
      "--env",
      "MYSQL_DATABASE",
      "--env",
      "MYSQL_USER",
      "--env",
      "MYSQL_PASSWORD",
      "--env",
      "MYSQL_RANDOM_ROOT_PASSWORD",
      "mysql:8.4@sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac",
    );
    const port = docker("port", container, "3306/tcp").match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    assert.ok(port && port !== "3306", "Expected a disposable loopback port");
    const deadline = Date.now() + 120000;
    // Authenticate over TCP to wait for bootstrap and prime the caching_sha2_password cache.
    // 通过 TCP 认证，等待初始化完成并预热 caching_sha2_password 缓存。
    while (
      spawnSync(
        "docker",
        [
          "exec",
          "--env",
          "MYSQL_PWD",
          container,
          "mysql",
          "--protocol=TCP",
          "--user=qa",
          env.MYSQL_DATABASE,
          "-e",
          "SELECT 1",
        ],
        { stdio: "ignore", env: { ...env, MYSQL_PWD: env.MYSQL_PASSWORD } },
      ).status !== 0
    ) {
      if (Date.now() >= deadline) throw Error("MySQL did not become ready");
      await wait(1000);
    }
    probes(
      "^(real MySQL worker|table drafts use)",
      [bridge, "tests/database-maintenance.test.mjs"],
      {
        UTERM_MYSQL_TEST: "1",
        UTERM_DATABASE_WRITE_TEST: "1",
        UTERM_MYSQL_HOST: "127.0.0.1",
        UTERM_MYSQL_PORT: port,
        UTERM_MYSQL_USER: env.MYSQL_USER,
        UTERM_MYSQL_PASSWORD: env.MYSQL_PASSWORD,
        UTERM_MYSQL_DATABASE: env.MYSQL_DATABASE,
        UTERM_MYSQL_TLS: "0",
        UTERM_MYSQL_CA: "",
        UTERM_MYSQL_DRIVER: jar,
      },
    );
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
    cleanup();
  }
}

switch (process.argv[2]) {
  case "java":
    probes("^(read-only table paging|backend SQL guards|bundled JSON)", [bridge], {
      UTERM_DATABASE_JAVA_TEST: "1",
    });
    break;
  case "mysql":
    await mysql();
    break;
  case "redis": {
    const output = capture("cargo", [
      "test",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--locked",
      "redis::tests",
      "--",
      "--ignored",
    ]);
    console.log(output);
    const passed = output.match(/^test redis::tests::\S+ \.\.\. ok$/gm) ?? [];
    assert.ok(
      passed.length >= 8 &&
        passed.some((name) => name.includes("tls_checks_ca_and_original_server_name")),
      "Expected Redis service and TLS tests to run",
    );
    break;
  }
  default:
    throw Error("Expected java, mysql or redis");
}
