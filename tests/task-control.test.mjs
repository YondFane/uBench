import test from "node:test";
import assert from "node:assert/strict";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { launchPanelTask } from "../src/lib/task-control.ts";

const target = { spec: { id: "running" }, generation: "one", running: true };
const launch = {
  directory: "/repo",
  environment: { PROFILE: "test" },
  config: { module: "api" },
  action: "test",
};

function harness(context, reply) {
  globalThis.window = {};
  const calls = [];
  mockIPC((cmd, args) => {
    calls.push([cmd, args]);
    return reply(cmd, args);
  });
  context.after(() => {
    clearMocks();
    delete globalThis.window;
  });
  return calls;
}

for (const language of ["java", "python", "frontend"]) {
  test(
    language + " preflights the same payload before stopping and waits for that generation to exit",
    async (context) => {
      const next = { spec: { id: "new" }, generation: "two" };
      const calls = harness(context, (cmd) => {
        if (cmd.endsWith("_tasks") || cmd === "project_task_list")
          return [{ ...target, running: false }];
        if (cmd.endsWith("_start")) return next;
      });
      const stopped = [];
      const params =
        language === "java"
          ? launch
          : {
              directory: "/repo",
              environment: {},
              ...(language === "python" ? { config: { target: "main.py" } } : { script: "dev" }),
            };
      assert.deepEqual(
        await launchPanelTask(language, params, target, {
          active: () => true,
          stopped: (t) => stopped.push(t),
        }),
        next,
      );
      assert.deepEqual(
        calls.map(([cmd]) => cmd),
        [
          language + "_check_launch",
          language === "java" ? "java_stop" : "python_stop",
          language === "frontend" ? "project_task_list" : language + "_tasks",
          language + "_start",
        ],
      );
      assert.deepEqual(calls[1][1], {
        id: "running",
        generation: "one",
        force: language === "frontend",
      });
      assert.deepEqual(stopped, [{ id: "running", generation: "one" }]);
      assert.deepEqual(calls[0][1], params);
      assert.deepEqual(calls[3][1], params);
    },
  );
}

test("a replacement generation cancels the launch instead of stopping the new process", async (context) => {
  const calls = harness(context, (cmd) =>
    cmd === "java_tasks" ? [{ ...target, generation: "two" }] : undefined,
  );
  await assert.rejects(
    launchPanelTask("java", launch, target, {
      active: () => true,
      stopped: () => assert.fail("stale stop"),
    }),
  );
  assert.deepEqual(
    calls.map(([cmd]) => cmd),
    ["java_check_launch", "java_stop", "java_tasks"],
  );
});

test("unmount during a slow preflight preserves the running service", async (context) => {
  const pending = Promise.withResolvers();
  const calls = harness(context, () => pending.promise);
  let active = true;
  const start = launchPanelTask("java", launch, target, {
    active: () => active,
    stopped: () => assert.fail("stale stop"),
  });
  active = false;
  pending.resolve();
  assert.equal(await start, undefined);
  assert.deepEqual(
    calls.map(([cmd]) => cmd),
    ["java_check_launch"],
  );
});

test("a late start failure makes a fresh start available without stopping twice", async (context) => {
  let stopped = false;
  const calls = harness(context, (cmd) => {
    if (cmd === "java_tasks") return [];
    if (cmd === "java_start") throw Error("MISSING_JDK");
  });
  const hooks = {
    active: () => true,
    stopped: () => {
      stopped = true;
    },
  };
  await assert.rejects(launchPanelTask("java", launch, target, hooks), /MISSING_JDK/);
  assert.equal(stopped, true);
  await assert.rejects(launchPanelTask("java", launch, undefined, hooks), /MISSING_JDK/);
  assert.deepEqual(
    calls.map(([cmd]) => cmd),
    ["java_check_launch", "java_stop", "java_tasks", "java_start", "java_start"],
  );
});
