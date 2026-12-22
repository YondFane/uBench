import test from "node:test";
import assert from "node:assert/strict";
import { catalogStatus, validSettings } from "../src/lib/workbench/agent-diagnostics.ts";
import { ProjectStore } from "../src/lib/workbench/store.ts";
import { defaultFlow } from "../src/lib/workbench/task-flow.ts";
import { matchesReview } from "../src/lib/workbench/reports.ts";
import { taskSeed } from "../src/lib/workbench/context.ts";
import { readBook, emptyBook } from "../src/lib/workbench/book.ts";

const start = { token: "base", branch: "release" };
const outcome = (changes = {}) => ({
  success: true,
  timedOut: false,
  cancelled: false,
  code: 0,
  stdout: "OK",
  stderr: "",
  elapsedMs: 12,
  truncated: false,
  ...changes,
});
const fixture = async (overrides = {}) => {
  const data = new Map();
  const branches = new Map();
  const jobs = [],
    writes = [],
    git = [];
  const api = {
    async read(dir) {
      return data.get(dir) ?? { data: null, revision: "" };
    },
    async save(dir, revision, next) {
      writes.push(revision);
      const prev = await this.read(dir);
      if (prev.revision !== revision) throw Error("newer data in another window");
      const row = { revision: String(Number(revision) + 1), data: next };
      data.set(dir, row);
      return row.revision;
    },
    async git(dir, op) {
      git.push(op);
      if (op.action === "create") branches.set(op.id, op.branch);
      const branch = branches.get(op.id) ?? "ai/task";
      return {
        checkout: {
          id: op.id,
          path: dir + "/.test/" + op.id,
          sourceBranch: "release",
          branch,
          base: "base",
        },
        token: "token-1",
        head: "abc123",
        branch,
        base: "base",
        integration: { target: "release", pending: false, included: op.action === "integrate" },
        pending: [],
        merge: false,
        detached: false,
        files: [],
      };
    },
    async run(job, emit) {
      jobs.push(job);
      emit({ stream: "stdout", text: "OK", elapsedMs: 10 });
      return outcome();
    },
    async cancel() {
      throw Error("no previous job");
    },
    ...overrides,
  };
  const store = new ProjectStore("/app", api);
  await store.load();
  return { store, api, data, jobs, writes, git };
};
const seed = (goal = "Fix order tests") => taskSeed("codex", "files", goal, "src/order.ts");
const check = { kind: "check", program: "node", arguments: ["--test"] };
const runTask = async (store) => {
  const task = store.draft(seed());
  await store.launch(task.id, store.prompt(task, false), false, start);
  return task.id;
};

test("project snapshots serialize rapid updates, detect stale writes and keep unsaved drafts", async () => {
  const { store, api, data, writes } = await fixture();
  const other = new ProjectStore("/app", api);
  const second = new ProjectStore("/other", api);
  await Promise.all([other.load(), second.load()]);
  store.draft(seed("first"));
  store.draft(seed("second"));
  store.draft(seed("third"));
  assert.equal(await store.flush(), true);
  assert.deepEqual(writes, ["", "1"]);
  other.draft(seed("stale"));
  assert.equal(await other.flush(), false);
  assert.match(other.get().error, /another window/);
  assert.equal(other.get().book.tasks[0].goal, "stale");
  assert.equal(other.get().dirty, true);
  assert.deepEqual(
    readBook(data.get("/app").data).tasks.map((t) => t.goal),
    ["third", "second", "first"],
  );
  second.draft(seed("other"));
  await second.flush();
  assert.equal(readBook(data.get("/other").data).tasks.length, 1);
  await other.load(true);
  assert.equal(other.get().book.tasks.length, 3);
  assert.equal(other.get().dirty, false);
});
test("invalid saved data blocks edits, commands and writes without overwriting the original", async () => {
  const { store, writes, jobs } = await fixture({
    read: async () => ({ data: "{", revision: "bad" }),
  });
  assert.equal(store.get().ready, false);
  assert.ok(store.get().error);
  assert.throws(() => store.draft(seed()));
  await assert.rejects(store.check(null, check, "node --test", "Linux", 60));
  assert.equal(writes.length + jobs.length, 0);
});
test("a one-shot command is not attached on restart, the task and worktree are recoverable", async () => {
  const { store } = await fixture();
  const id = await runTask(store);
  const saved = structuredClone(store.get().book);
  const task = saved.tasks[0];
  task.approved = "old-hash";
  for (const phase of ["creating", "running", "stopping", "checking"]) {
    task.phase = phase;
    const recovered = readBook(JSON.stringify(saved)).tasks[0];
    assert.equal(recovered.phase, "paused");
    assert.equal(recovered.approved, "");
    assert.equal(recovered.path, store.task(id).path);
    assert.equal(recovered.steps.at(-1).phase, "paused");
  }
});
test("execution uses the reviewed prompt only, refreshes its snapshot and requires human approval to merge", async () => {
  const { store, jobs, git } = await fixture();
  const draft = store.draft(seed("fix order token=private-data"));
  const id = draft.id;
  assert.doesNotMatch(draft.goal, /private-data/);
  const prompt = store.prompt(draft, false);
  await assert.rejects(store.launch(id, prompt + "changed", false, start));
  assert.equal(jobs.length + git.length, 0);
  await store.launch(id, prompt, false, start);
  const task = store.task(id);
  assert.equal(task.phase, "review");
  assert.equal(task.target, "release");
  assert.equal(jobs[0].task, id);
  assert.equal(jobs[0].command.prompt, prompt);
  await assert.rejects(store.removeTasks([draft]), /任务状态已改变/);
  const token = "token-1",
    integrate = { action: "integrate", id, token, target: "release", expected: "abc" };
  await assert.rejects(store.act(integrate));
  await assert.rejects(store.act({ action: "approve", id, token: "old" }));
  await store.act({ action: "approve", id, token });
  assert.equal(store.task(id).approved, token);
  const report = await store.check(id, check, "node --test", "Linux", 30);
  assert.equal(report.token, token);
  assert.equal(store.task(id).phase, "passed");
  assert.equal(store.task(id).approved, "");
  await assert.rejects(store.act(integrate));
  await store.act({ action: "approve", id, token });
  await store.act(integrate);
  assert.equal(store.task(id).phase, "integrated");
  assert.equal(store.revise(id, seed()), false);
  await assert.rejects(store.act(integrate));
});
test("successful checks do not pass a checkout changed during verification", async () => {
  const { store, api } = await fixture();
  const id = await runTask(store);
  let calls = 0;
  const read = api.git;
  api.git = async (...args) => ({
    ...(await read(...args)),
    token: ++calls === 1 ? "before" : "after",
  });
  const report = await store.check(id, check, "node --test", "test", 20);
  assert.equal(report.outcome.success, true);
  assert.equal(report.token, undefined);
  assert.equal(matchesReview(store.get().book.reports[0], id, "before"), false);
  assert.equal(store.task(id).phase, "review");
});
test("local checks only bind a verified unchanged revision and retain non-Git reports", async () => {
  const { store, git, api } = await fixture();
  const run = () => store.check(null, check, "node --test", "linux", 30);
  const stable = await run();
  assert.equal(matchesReview(stable, null, "token-1"), true);
  assert.equal(matchesReview(stable, null, "other"), false);
  assert.equal(git.filter((g) => g.action === "review" && g.id === null).length, 2);
  const read = api.git;
  let calls = 0;
  api.git = async (...args) => ({ ...(await read(...args)), token: ++calls === 1 ? "A" : "B" });
  assert.equal(matchesReview(await run(), null, "A"), false);
  api.git = async () => {
    throw Error("no repository");
  };
  const plain = await run();
  assert.equal(plain.outcome.success, true);
  assert.equal(plain.token, undefined);
});
test("a rejected save never starts a CLI or creates a checkout", async () => {
  const { store, jobs, git } = await fixture({
    save: async () => {
      throw Error("read only");
    },
  });
  const task = store.draft(seed());
  await assert.rejects(store.launch(task.id, store.prompt(task, false), false, start), /read only/);
  assert.equal(jobs.length + git.length, 0);
  assert.ok(store.get().dirty);
});
test("one active job per task, pause and resume keep the existing checkout", async () => {
  const running = Promise.withResolvers(),
    cancelled = Promise.withResolvers();
  const { store, api, git } = await fixture({
    async run(job) {
      running.resolve(job);
      return cancelled.promise;
    },
    async cancel(id) {
      assert.equal(id, (await running.promise).id);
    },
  });
  const task = store.draft(seed()),
    id = task.id;
  const prompt = store.prompt(task, false);
  const started = store.launch(id, prompt, false, start);
  const current = await running.promise;
  await assert.rejects(store.launch(id, prompt, false, start));
  await assert.rejects(store.check(id, check, "node --test", "linux", 60));
  assert.equal(store.revise(id, seed()), false);
  assert.equal(store.getLive()[0].id, current.id);
  await store.pause(id);
  assert.equal(store.task(id).phase, "stopping");
  cancelled.resolve(outcome({ success: false, cancelled: true, stdout: "partial" }));
  await started;
  const paused = store.task(id);
  assert.equal(paused.phase, "paused");
  assert.equal(store.getLive().length, 0);
  api.run = async (job) => {
    assert.match(job.command.prompt, /partial/);
    return outcome();
  };
  await store.launch(id, store.prompt(paused, false, paused), false, {
    token: "token-1",
    branch: store.task(id).branch,
  });
  assert.equal(store.task(id).path, paused.path);
  assert.equal(git.filter((c) => c.action === "create").length, 1);
});
test("consultations are separate from code runs and sensitive output never enters history", async () => {
  const { store, api } = await fixture();
  api.run = async (job) => {
    assert.equal(job.command.kind, "consult");
    assert.doesNotMatch(job.command.prompt, /secret-text/);
    assert.equal(job.task, null);
    return outcome({ stdout: "Order 17, password=never-log" });
  };
  const result = await store.consult(
    crypto.randomUUID(),
    "diagnosis",
    "codex",
    "token=secret-text",
    "api",
  );
  assert.match(result, /Order 17/);
  assert.doesNotMatch(JSON.stringify(store.get().book), /never-log|secret-text/);
  const transient = new ProjectStore("", api);
  await transient.consult(crypto.randomUUID(), "diagnosis", "codex", "token=secret-text", "api");
  assert.deepEqual(transient.get().book, emptyBook());
});
test("test credentials do not enter command or history, report storage stays bounded", async () => {
  const { store, jobs } = await fixture();
  await assert.rejects(
    store.check(
      null,
      { ...check, arguments: ["--test", "--token", "secret"] },
      "check",
      "test",
      10,
    ),
  );
  assert.equal(jobs.length, 0);
  for (let i = 0; i < 27; i++) await store.check(null, check, "node --test", "test", 10);
  await store.flush();
  assert.equal(store.get().book.reports.length, 24);
});

test("pause during checkout keeps the new directory without launching an agent", async () => {
  const prepared = Promise.withResolvers(),
    release = Promise.withResolvers();
  const { store, api, jobs } = await fixture();
  const git = api.git;
  api.git = async (dir, op) => {
    if (op.action === "create") {
      prepared.resolve();
      await release.promise;
    }
    return git(dir, op);
  };
  const task = store.draft(seed());
  const started = store.launch(task.id, store.prompt(task, false), false, start);
  await prepared.promise;
  await store.pause(task.id);
  assert.equal(store.task(task.id).phase, "stopping");
  release.resolve();
  assert.equal((await started).cancelled, true);
  assert.equal(jobs.length, 0);
  assert.equal(store.task(task.id).phase, "paused");
  assert.ok(store.task(task.id).path);
});

test("recovery binds only a verified matching checkout after a creation interruption", async () => {
  const { store, api, data } = await fixture();
  const task = store.draft(seed());
  await store.flush();
  const book = {
    ...emptyBook(),
    tasks: [
      {
        ...task,
        base: "base",
        phase: "creating",
        steps: [...task.steps, { at: 12, phase: "creating", note: "creating" }],
      },
    ],
  };
  const reset = () => data.set("/app", { data: JSON.stringify(book), revision: "3" });
  const git = api.git;
  api.git = async (dir, op) => {
    const r = await git(dir, op);
    r.checkout.base = "base";
    r.checkout.branch = task.branch;
    return r;
  };
  reset();
  await store.load(true);
  assert.equal(store.task(task.id).phase, "paused");
  assert.equal(store.task(task.id).path, "/app/.test/" + task.id);
  assert.equal(store.task(task.id).target, "release");
  assert.equal(readBook(data.get("/app").data).tasks[0].path, store.task(task.id).path);
  for (const change of [{ id: "other" }, { base: "other" }, { branch: "other" }]) {
    reset();
    const next = await api.git("/app", { id: task.id });
    const before = api.git;
    api.git = async () => ({ ...next, checkout: { ...next.checkout, ...change } });
    await store.load(true);
    assert.equal(store.task(task.id).path, "");
    const paused = JSON.parse(data.get("/app").data).tasks[0];
    assert.equal(data.get("/app").revision, "4");
    assert.equal(paused.phase, "paused");
    assert.equal(paused.base, "base");
    assert.equal(paused.branch, task.branch);
    assert.equal(paused.path, "");
    assert.ok(store.get().notice);
    api.git = before;
  }
});

test("revoking memory while creating a checkout invalidates the approved prompt", async () => {
  const { store, api, jobs } = await fixture();
  const git = api.git;
  api.git = async (dir, op) => {
    store.change((b) => ({ ...b, memories: [] }));
    return git(dir, op);
  };
  const task = store.draft(seed());
  store.change((b) => ({
    ...b,
    memories: [
      {
        id: "memo",
        source: "tasks",
        title: "policy",
        body: "order",
        at: 12,
        version: 1,
        category: "rule",
        agents: [task.agent],
        shared: true,
      },
    ],
  }));
  const preview = store.prompt(task, true);
  assert.match(preview, /policy/);
  await assert.rejects(store.launch(task.id, preview, true, start));
  assert.equal(jobs.length, 0);
  assert.equal(store.task(task.id).phase, "failed");
});

test("log tail clipping cannot leave the orphaned end of a password in the saved report", async () => {
  const { store } = await fixture({
    async run(job, emit) {
      emit({ stream: "stdout", text: "password=", elapsedMs: 1 });
      for (let i = 0; i < 479; i++) emit({ stream: "stderr", text: "other\n", elapsedMs: i });
      emit({ stream: "stdout", text: "not-for-the-log\npassed\n", elapsedMs: 481 });
      return outcome();
    },
  });
  const report = await store.check(null, check, "node --test", "linux", 60);
  assert.doesNotMatch(JSON.stringify(report), /not-for-the-log/);
  assert.match(JSON.stringify(report.frames), /passed/);
});

test("a pending merge recovers after restart and never completes on abort or a different branch", async () => {
  for (const [result, phase] of [
    ["merged", "integrated"],
    ["aborted", "approved"],
    ["changed", "review"],
  ]) {
    const { store, api } = await fixture();
    const id = await runTask(store);
    const token = "token-1";
    const read = api.git;
    let flags = { pending: true, included: false, target: "release" };
    await store.act({ id, action: "approve", token });
    api.git = async (...args) => ({ ...(await read(...args)), integration: flags });
    await store.act({ id, action: "integrate", target: "release", token, expected: "abc123" });
    assert.equal(store.task(id).phase, "review");
    assert.equal(store.task(id).merging, "release");
    await assert.rejects(store.act({ id, action: "rollback", token }));
    await store.flush();
    const reloaded = new ProjectStore("/app", api);
    await reloaded.load();
    flags = { target: "another", included: true, pending: false };
    await reloaded.refreshMerges();
    assert.equal(reloaded.task(id).merging, "release");
    flags = { target: "release", included: result !== "aborted", pending: false };
    if (result === "changed")
      api.git = async (...args) => ({
        ...(await read(...args)),
        integration: flags,
        token: "changed",
      });
    await reloaded.refreshMerges();
    assert.equal(reloaded.task(id).phase, phase);
    assert.equal(reloaded.task(id).merging, undefined);
  }
});

test("a missing or inconsistent integration result cannot complete an approved task", async () => {
  const accepted = { pending: false, included: true, target: "release" };
  for (const fields of [
    { integration: undefined },
    { integration: { ...accepted, target: "other" } },
    { integration: { ...accepted, included: false } },
    { integration: { ...accepted, pending: true } },
    { token: "changed" },
    { checkout: { id: "someone-else" } },
    { detached: true },
  ]) {
    const { store, api } = await fixture();
    const id = await runTask(store);
    const token = "token-1";
    const read = api.git;
    await store.act({ id, action: "approve", token });
    api.git = async (...args) => ({ ...(await read(...args)), ...fields });
    await assert.rejects(
      store.act({ id, action: "integrate", target: "release", token, expected: "abc123" }),
    );
    assert.equal(store.task(id).phase, "review");
    assert.equal(store.task(id).approved, "");
  }
});

test("CLI prompt echoes and diagnostic output do not become a task's next prompt", async () => {
  const { store } = await fixture({
    run: async ({ command }) =>
      outcome({
        stdout: "Verified the fix.\n",
        stderr: "session identifier\n" + command.prompt + "\ninternal details\n".repeat(1000),
      }),
  });
  const id = await runTask(store);
  const task = store.task(id);
  assert.equal(task.summary, "Verified the fix.");
  assert.doesNotMatch(store.prompt(task, false, task), /session identifier|internal details/);
  const failed = await fixture({
    run: async ({ command }) =>
      outcome({
        success: false,
        code: 1,
        stdout: "",
        stderr: "user\n" + command.prompt + "\nError: service unavailable",
      }),
  });
  const failure = failed.store.task(await runTask(failed.store));
  assert.match(failure.summary, /service unavailable/);
  assert.doesNotMatch(failure.summary, /Fix order tests/);
});

test("reopening a task and running checks reject a mismatched checkout before spawning a CLI", async () => {
  const { store, api, jobs } = await fixture();
  const id = await runTask(store);
  const real = api.git;
  for (const bad of [
    { id: "different" },
    { branch: "ai/other" },
    { sourceBranch: "other" },
    { path: "/other" },
    { base: "new" },
  ]) {
    api.git = async (...args) => {
      const current = await real(...args);
      return { ...current, checkout: { ...current.checkout, ...bad } };
    };
    const task = store.task(id);
    await assert.rejects(
      store.launch(id, store.prompt(task, false, task), false, {
        token: "token-1",
        branch: store.task(id).branch,
      }),
    );
    await assert.rejects(store.check(id, check, "node --test", "test", 20));
    assert.equal(jobs.length, 1);
  }
});

test("recovery persists the paused state once without running a command", async () => {
  const { store, api, data, jobs, writes } = await fixture();
  const id = await runTask(store);
  await store.flush();
  const path = store.task(id).path;
  const saved = structuredClone(store.get().book);
  const task = saved.tasks[0];
  task.phase = "checking";
  task.steps = Array.from({ length: 100 }, (_, n) => ({
    at: n,
    phase: "checking",
    note: "checking",
  }));
  task.approved = "stale";
  await api.save("/app", data.get("/app").revision, JSON.stringify(saved));
  const before = writes.length;
  const restart = new ProjectStore("/app", api);
  await restart.load();
  const [paused] = JSON.parse(data.get("/app").data).tasks;
  assert.equal(paused.phase, "paused");
  assert.equal(paused.approved, "");
  assert.equal(paused.path, path);
  assert.equal(paused.steps.length, 100);
  assert.equal(paused.steps.at(-1).phase, "paused");
  assert.equal(paused.steps.at(-2).phase, "checking");
  assert.equal(paused.updated, paused.steps.at(-1).at);
  await restart.load(true);
  assert.equal(writes.length, before + 1);
  assert.equal(jobs.length, 1);
});

test("editing a task keeps its current checkout, lineage, and execution records", async () => {
  const { store } = await fixture();
  const task = store.draft({ ...seed(), group: "batch", parent: "parent" });
  await store.launch(task.id, store.prompt(task, false), false, start);
  const current = store.task(task.id);
  const stale = {
    ...current,
    goal: "revise the result",
    context: "new notes",
    agent: "claude",
    id: "other",
    parent: "other",
    origin: "logs",
    group: "other",
    created: 0,
    summary: "old",
    steps: [],
    path: "wrong",
    base: "wrong",
    target: "wrong",
    branch: "ai/other",
    merging: "release",
    approved: "stale",
  };
  assert.ok(store.revise(task.id, stale));
  const result = store.task(task.id);
  for (const key of [
    "id",
    "parent",
    "origin",
    "group",
    "created",
    "summary",
    "path",
    "base",
    "target",
    "branch",
    "merging",
  ])
    assert.equal(result[key], current[key]);
  assert.equal(result.approved, "");
  assert.equal(result.agent, "claude");
  assert.equal(result.context, "new notes");
  assert.equal(result.goal, "revise the result");
  assert.equal(result.steps.length, current.steps.length + 1);
  assert.deepEqual(result.steps.slice(0, -1), current.steps);
  assert.throws(() => store.revise(task.id, { ...stale, goal: "a".repeat(12001) }), /12000|12,000/);
  assert.throws(() => store.draft({ ...seed(), context: "a".repeat(24001) }), /24000|24,000/);
  assert.deepEqual(store.task(task.id), result);
  assert.equal(store.get().book.tasks.length, 1);
});

const sharedNote = {
  id: "private-rule",
  title: "project",
  body: "AUDIT-ONLY-FOR-CODEX",
  version: 1,
  at: 1,
  shared: true,
  category: "rule",
  source: "tasks",
  agents: ["codex"],
};

test("successful and failed prompt echoes, revoked memories and agent changes cannot leak into continuations", async () => {
  for (const success of [true, false]) {
    const { store, api, data, git } = await fixture();
    store.change((b) => ({ ...b, memories: [sharedNote] }));
    const task = store.draft(seed());
    const preview = store.prompt(task, true);
    assert.ok(preview.includes(sharedNote.body));
    api.run = async ({ command }) =>
      outcome({
        success,
        stdout: command.prompt.replaceAll("\n", "\r\n") + "\nlocal result",
        stderr: command.prompt,
      });
    await store.launch(task.id, preview, true, start);
    assert.equal(git[0].sourceBranch, "release");
    await store.flush();
    const previous = readBook(data.get("/app").data).tasks[0];
    assert.equal(previous.summary, "local result");
    assert.match(store.prompt(previous, true, previous), /local result/);
    assert.doesNotMatch(store.prompt(previous, false, previous), /local result|AUDIT-ONLY/);
    const other = { ...previous, agent: "alt" };
    assert.doesNotMatch(store.prompt(other, true, previous), /local result|AUDIT-ONLY/);
    assert.doesNotMatch(
      store.prompt(previous, true, { ...previous, summarySource: undefined }),
      /local result/,
    );
    store.change((b) => ({ ...b, memories: [{ ...sharedNote, version: 2, body: "changed" }] }));
    assert.doesNotMatch(store.prompt(previous, true, previous), /local result|AUDIT-ONLY/);
    store.change((b) => ({ ...b, memories: [{ ...sharedNote, shared: false }] }));
    assert.doesNotMatch(store.prompt(previous, true, previous), /local result|AUDIT-ONLY/);
    assert(store.revise(task.id, other));
    api.run = async ({ command }) => {
      assert.equal(command.agent, "alt");
      assert.doesNotMatch(command.prompt, /local result|AUDIT-ONLY/);
      return outcome({ stdout: "partial output", truncated: true });
    };
    await store.launch(task.id, store.prompt(other, false, previous), false, {
      token: "token-1",
      branch: task.branch,
    });
    const ended = store.task(task.id);
    assert.doesNotMatch(store.prompt(ended, false, ended), /partial output/);
  }
});

test("UTF-8 prompt limit is checked before worktree creation, including shared memory", async () => {
  const { store, git, jobs } = await fixture();
  const draft = store.draft(taskSeed("codex", "files", "目".repeat(12000), "参".repeat(24000)));
  store.change((b) => ({ ...b, memories: [{ ...sharedNote, body: "研".repeat(11500) }] }));
  const preview = store.prompt(draft, true);
  assert(Buffer.byteLength(preview) > 128 * 1024);
  await assert.rejects(store.launch(draft.id, preview, true, start), /128 KiB/);
  assert.equal(store.task(draft.id).phase, "draft");
  assert.equal(git.length, 0);
  assert.equal(jobs.length, 0);
  await store.launch(draft.id, store.prompt(draft, false), false, start);
  assert.equal(jobs.length, 1);
});

const limit = 12 * 1024 * 1024;
function padBook(book, bytes) {
  const tasks = book.tasks.slice();
  const size = Buffer.byteLength(JSON.stringify(book));
  tasks[0] = { ...tasks[0], summary: tasks[0].summary + "x".repeat(bytes - size) };
  return { ...book, tasks };
}

test("UTF-8 book budget accepts the exact limit and rejects a one-byte overflow before mutation", async () => {
  const { store, api, jobs, writes, git } = await fixture();
  const draft = store.draft(seed());
  const tasks = Array.from({ length: 83 }, (_, i) => ({
    ...draft,
    phase: "done",
    id: "task-" + i,
    branch: "ai/sample-" + i,
    path: "/fixture/wt/" + i,
    goal: "修".repeat(12000),
    context: "文".repeat(24000),
    summary: "图".repeat(14000),
  }));
  const book = { ...emptyBook(), tasks };
  assert.equal(
    store.change(() => padBook(book, limit - 1)),
    true,
  );
  assert.equal(await store.flush(), true);
  assert.equal(
    store.change(() => padBook(book, limit)),
    true,
  );
  assert.equal(await store.flush(), true);
  const before = store.get().book;
  const saved = writes.length;
  assert.equal(
    store.change(() => padBook(book, limit + 1)),
    false,
  );
  assert.equal(
    store.change((b) => ({ ...b, tasks: [...tasks, { ...tasks[2], id: "task-83" }] })),
    false,
  );
  assert.equal(store.get().book, before);
  assert.match(store.get().notice, /12 MiB/);
  assert.equal(store.get().dirty, false);
  assert.throws(() => store.drafts([seed("first"), seed("second")], true), /12 MiB/);
  await assert.rejects(store.check(null, check, "node --test", "linux", 60), /12 MiB/);
  assert.equal(git.length + jobs.length, 0);
  assert.equal(writes.length, saved);
  const backup = [];
  assert.ok(
    await store.archive("task-0", async (raw) => {
      backup.push(JSON.parse(raw));
      return true;
    }),
  );
  assert.deepEqual(backup[0].task, JSON.parse(JSON.stringify(before.tasks[0])));
  assert.equal(git.length, 0);
  const reopened = new ProjectStore("/app", api);
  await reopened.load();
  assert.equal(reopened.get().book.tasks.length, 82);
  assert.ok((await reopened.check(null, check, "node --test", "linux", 60)).outcome.success);
  assert.equal(await reopened.flush(), true);
});

test("archive waits for an export and a successful revision-checked save, preserving unrelated data", async () => {
  const { store, api, git } = await fixture();
  const id = await runTask(store);
  await assert.rejects(store.archive(id, async () => true));
  const checkResult = await store.check(id, check, "node --test", "linux", 60);
  await store.act({ action: "finish", id, token: "token-1" });
  const local = await store.check(null, check, "node --test", "linux", 60);
  await store.flush();
  const original = store.task(id);
  const saved = git.length;
  assert.equal(await store.archive(id, async () => false), false);
  await assert.rejects(
    store.archive(id, async () => {
      throw Error("disk full");
    }),
    /disk full/,
  );
  await assert.rejects(
    store.archive(id, async () => {
      store.draft(seed("another"));
      return true;
    }),
  );
  assert.equal(store.task(id), original);
  assert.equal(await store.flush(), true);
  const save = api.save;
  api.save = async () => {
    throw Error("another window");
  };
  await assert.rejects(
    store.archive(id, async () => true),
    /another window/,
  );
  assert.equal(store.task(id), original);
  const writing = Promise.withResolvers(),
    complete = Promise.withResolvers();
  api.save = async (...args) => {
    writing.resolve();
    await complete.promise;
    return save.apply(api, args);
  };
  const pending = store.archive(id, async () => true);
  await writing.promise;
  const recent = store.draft(seed("during save"));
  complete.resolve();
  await assert.rejects(pending);
  assert.ok(await store.flush());
  const records = readBook((await api.read("/app")).data);
  assert.ok(records.tasks.some((t) => t.id === id));
  assert.ok(records.tasks.some((t) => t.id === recent.id));
  api.save = save;
  let snapshot;
  assert.equal(
    await store.archive(id, async (raw) => {
      snapshot = JSON.parse(raw);
      return true;
    }),
    true,
  );
  assert.equal(snapshot.task.path, original.path);
  assert.deepEqual(
    snapshot.reports.map((r) => r.id),
    [checkResult.id],
  );
  assert.deepEqual(
    store.get().book.reports.map((r) => r.id),
    [local.id],
  );
  assert.deepEqual(
    store.get().book.tasks.map((t) => t.goal),
    ["during save", "another"],
  );
  assert.equal(git.length, saved);
});

test("parallel outputs reserve their own bytes while capacity blocks extra drafts and launches", async () => {
  const started = Promise.withResolvers(),
    release = Promise.withResolvers();
  let count = 0;
  const { store, git, api } = await fixture({
    async run() {
      if (++count === 2) started.resolve();
      await release.promise;
      return outcome({ stdout: "\x01".repeat(14000) });
    },
  });
  const [one, two, three] = store.drafts([seed("one"), seed("two"), seed("three")]);
  const filler = { ...one, id: "padding", phase: "done", path: "/fixture" };
  assert.ok(
    store.change((book) =>
      padBook({ ...book, tasks: [filler, ...book.tasks] }, limit - 315 * 1024),
    ),
  );
  const launch = (task) => store.launch(task.id, store.prompt(task, false), false, start);
  const both = Promise.all([launch(one), launch(two)]);
  await started.promise;
  await assert.rejects(launch(three), /12 MiB/);
  assert.throws(() => store.drafts([seed("文".repeat(12000)), seed()]), /12 MiB/);
  assert.equal(store.get().book.tasks.length, 4);
  assert.equal(git.filter((op) => op.action === "create").length, 2);
  release.resolve();
  await both;
  assert.equal(await store.flush(), true);
  const reopened = new ProjectStore("/app", api);
  await reopened.load();
  for (const task of [one, two]) {
    assert.equal(reopened.task(task.id).summary.length, 14000);
    assert.equal(reopened.task(task.id).phase, "review");
  }
  assert.equal(reopened.task(three.id).phase, "draft");
  assert.ok(Buffer.byteLength(JSON.stringify(reopened.get().book)) <= limit);
});

const smartOptions = { mode: "smart", check: "node --test", minutes: 5 };
async function smartFixture({
  codex,
  target = "release",
  path = "order.ts",
  patch = "+validation",
  approved = true,
  conflict = false,
  failed = false,
  regression = false,
  malformed = false,
} = {}) {
  const test = await fixture();
  const { api, store, git, jobs } = test;
  const original = api.git;
  let tip = "base",
    token = "draft1",
    local = "base";
  api.git = async (dir, op) => {
    if (op.id === null) {
      git.push(op);
      return { branch: target, head: local, pending: [], files: [], token: "root-" + local };
    }
    const row = await original(dir, op);
    row.checkout.sourceBranch = target;
    const change = { path, original: null, index: "?", working: "?" };
    if (op.action === "accept") {
      assert.equal(op.expected, local);
      assert.equal(op.token, token);
      assert.equal(op.message, op.manual ? "docs: manual" : "feat: add validation");
      assert.equal(op.merged, "merged-tree");
      assert.deepEqual(op.resolutions, conflict ? ["both"] : []);
      tip = "committed";
      local = "final";
      token = "committed1";
      row.integratedHead = local;
      row.integration = { included: true, pending: false, target };
    }
    if (op.action === "prepare") {
      row.proposal = {
        tree: "tree",
        merged: !conflict || op.resolutions.length ? "merged-tree" : "",
        patch,
        conflicts: conflict ? [{ target: "first", task: "second", path }] : [],
      };
    }
    return {
      ...row,
      tip,
      head: tip,
      token,
      pending: path && tip === "base" ? [change] : [],
      files: path ? [change] : [],
    };
  };
  api.run = async (job) => {
    jobs.push(job);
    if (job.command.kind === "check") return outcome({ success: job.task ? !failed : !regression });
    if (job.command.kind === "agent") return outcome({ stdout: "Implemented" });
    assert.equal(job.task, null);
    if (job.command.prompt.includes('"resolutions"'))
      return outcome({ stdout: '{"resolutions":["both"]}' });
    if (!job.command.prompt.includes('"lowRisk"')) return outcome({ stdout: "Plan A" });
    return outcome({
      stdout: malformed
        ? "ok"
        : JSON.stringify({
            approved,
            review: "Reviewed",
            summary: "Done",
            message: "feat: add validation",
            lowRisk: true,
          }),
    });
  };
  const task = store.draft({ ...seed(), codex });
  await store.launch(
    task.id,
    store.prompt(task, false),
    false,
    { ...start, branch: target },
    300,
    "plan",
  );
  return {
    ...test,
    id: task.id,
    changeFiles: () => {
      token = "edited";
    },
    changeTarget: () => {
      local = "moved";
    },
  };
}
test("default delivery only checks until a person approves the local patch once", async () => {
  const { store, id, git, jobs } = await smartFixture();
  assert.equal(store.flowOptions.mode, "confirm");
  await store.assess(id, defaultFlow, "linux");
  const task = store.task(id);
  assert.equal(task.phase, "passed");
  assert.ok(!task.result);
  const preview = await store.previewManual(task, "draft1", defaultFlow);
  assert.ok(preview.passed);
  assert.equal(preview.patch, "+validation");
  assert.equal(preview.expected, "base");
  assert.ok(!git.some((g) => g.action === "accept"));
  const merge = await preview.confirm("docs: manual", "linux");
  await (
    await merge()
  ).verification;
  assert.equal(store.task(id).result.status, "verified");
  await assert.rejects(merge());
  assert.deepEqual(
    jobs.map((j) => j.command.kind),
    ["consult", "agent", "check", "check"],
  );
  assert.deepEqual(
    git.filter((g) => g.manual).map((g) => g.action),
    ["prepare", "accept"],
  );
});
test("blocked or unreadable AI advice does not need a second model call to merge manually", async () => {
  for (const opts of [{ approved: false }, { malformed: true }]) {
    const { store, id, jobs } = await smartFixture(opts);
    await store.assess(id, smartOptions, "linux");
    const before = jobs.length;
    const preview = await store.previewManual(store.task(id), "draft1", smartOptions);
    assert.ok(preview.passed);
    const merge = await preview.confirm("docs: manual", "linux");
    await (
      await merge()
    ).verification;
    assert.deepEqual(
      jobs.slice(before).map((j) => j.command.kind),
      ["check"],
    );
    assert.equal(store.task(id).result.status, "verified");
  }
});
test("manual confirmation refuses conflicts, stale files, changed target and failed checks", async () => {
  for (const problem of ["conflict", "files", "target", "failed"]) {
    const { store, id, git, jobs, changeFiles, changeTarget } = await smartFixture({
      conflict: problem === "conflict",
      failed: problem === "failed",
    });
    const preview = store.previewManual(store.task(id), "draft1", defaultFlow);
    if (problem === "conflict") await assert.rejects(preview);
    else {
      const result = await preview;
      if (problem === "files") changeFiles();
      if (problem === "target") changeTarget();
      await assert.rejects(result.confirm("docs: manual", "linux"));
    }
    assert.deepEqual(
      jobs.slice(2).map((j) => j.command.kind),
      problem === "failed" ? ["check"] : [],
    );
    assert.ok(!git.some((g) => g.action === "accept"));
  }
});
test("a different check requires fresh evidence, then a post-merge failure stays visible", async () => {
  const { store, id, jobs } = await smartFixture({ regression: true });
  await store.assess(id, defaultFlow, "linux");
  const preview = await store.previewManual(store.task(id), "draft1", smartOptions);
  assert.ok(!preview.passed);
  const merge = await preview.confirm("docs: manual", "linux");
  await (
    await merge()
  ).verification;
  assert.equal(store.task(id).result.status, "regression");
  assert.deepEqual(
    jobs.slice(2).map((j) => j.command.program),
    ["git", "node", "node"],
  );
});
test("finish only checkpoints pending files on the task branch and rechecks the snapshot", async () => {
  for (const dirtyAgain of [false, true]) {
    const { store, api, git } = await fixture();
    const id = await runTask(store);
    const original = api.git;
    let committed = false;
    api.git = async (dir, op) => {
      const row = await original(dir, op);
      if (op.action === "commit") {
        assert.equal(op.token, "token-1");
        assert.equal(op.message, "docs: notes");
        committed = true;
      }
      if (committed) row.token = "checkpoint";
      if (!committed || (dirtyAgain && op.action === "review"))
        row.pending = [{ path: "notes.md" }];
      return row;
    };
    const task = store.task(id);
    await assert.rejects(store.finishOnly(task, "token-1", " "));
    await assert.rejects(store.finishOnly(task, "old", "docs: notes"));
    const finish = store.finishOnly(task, "token-1", "docs: notes");
    if (dirtyAgain) await assert.rejects(finish);
    else await finish;
    assert.equal(store.task(id).phase === "done", !dirtyAgain);
    assert.equal(git.filter((g) => g.action === "commit").length, 1);
    assert.ok(!git.some((g) => ["integrate", "accept"].includes(g.action)));
  }
});
test("guided task plans once, verifies the result, then merges and rechecks locally", async () => {
  const { store, id, jobs, git } = await smartFixture({ conflict: true });
  assert.equal(jobs[0].owner, id);
  assert.match(jobs[1].command.prompt, /Plan A/);
  const plan = await store.assess(id, smartOptions, "linux");
  assert.equal(plan.result.conflicts, 1);
  assert.equal(plan.auto, false);
  assert.equal(
    git.some((g) => g.action === "accept"),
    false,
  );
  const task = store.task(id);
  assert.equal(store.proposal(task), plan);
  const { verification } = await store.acceptResult(task, "linux");
  assert.equal(store.task(id).result.status, "merged");
  await verification;
  assert.equal(store.task(id).result.postReport, store.get().book.reports[0].id);
  assert.equal(store.task(id).phase, "integrated");
  assert.equal(store.task(id).result.status, "verified");
  assert.deepEqual(
    jobs.map((j) => j.command.kind),
    ["consult", "agent", "check", "consult", "consult", "check"],
  );
  assert.equal(jobs.at(-1).task, null);
  await assert.rejects(store.acceptResult(task, "linux"));
  assert.equal(git.filter((g) => g.action === "accept").length, 1);
});
test("analysis with no files or commits can finish without another job or merge", async () => {
  const { store, id, jobs, git } = await smartFixture({ path: "" });
  await store.assess(id, smartOptions, "linux");
  const task = store.task(id);
  assert.equal(task.result.status, "unchanged");
  await store.act({ action: "finish", id, token: task.result.token });
  assert.equal(store.task(id).phase, "done");
  assert.equal(jobs.length, 2);
  assert.equal(
    git.some((g) => ["prepare", "accept", "commit"].includes(g.action)),
    false,
  );
});
test("review, check, sensitive file and branch guards block unintended approvals", async () => {
  for (const options of [
    { approved: false },
    { malformed: true },
    { failed: true },
    { path: ".env" },
    { patch: "+password=hidden" },
    { patch: "-token=hidden" },
  ]) {
    const { store, id, git, jobs } = await smartFixture(options);
    await store.assess(id, smartOptions, "linux");
    assert.equal(store.proposal(store.task(id)), undefined);
    await assert.rejects(store.acceptResult(store.task(id), "linux"));
    assert.ok(!git.some((g) => g.action === "accept"));
    if (options.path || options.patch)
      assert.equal(jobs.filter((j) => j.command.kind === "consult").length, 1);
  }
});
test("automatic merges are limited to preauthorized small docs outside protected targets", async () => {
  for (const [target, path, expected] of [
    ["release", "README.md", false],
    ["main", "docs/help.md", false],
    ["Release-v2", "README.md", false],
    ["feature", "src/app.ts", false],
    ["feature", "docs/help.md", true],
  ]) {
    const { store, id } = await smartFixture({ target, path });
    const plan = await store.assess(id, { ...smartOptions, mode: "auto" }, "linux");
    assert.equal(plan.auto, expected);
    if (expected) await (await store.acceptResult(store.task(id), "linux", true)).verification;
    else await assert.rejects(store.acceptResult(store.task(id), "linux", true));
  }
});
test("stale target, reloaded history and post-merge failures cannot show a new approval", async () => {
  const { store, id, api, changeTarget } = await smartFixture();
  await store.assess(id, smartOptions, "linux");
  const other = new ProjectStore("/app", api);
  await other.load();
  await assert.rejects(other.acceptResult(other.task(id), "linux"));
  changeTarget();
  await assert.rejects(store.acceptResult(store.task(id), "linux"));
  assert.equal(store.task(id).phase, "review");
  const post = await smartFixture({ regression: true });
  await post.store.assess(post.id, smartOptions, "linux");
  await (
    await post.store.acceptResult(post.store.task(post.id), "linux")
  ).verification;
  assert.equal(post.store.task(post.id).phase, "integrated");
  assert.equal(post.store.task(post.id).result.status, "regression");
});

test("a timed-out checkout retries the same identity and clears transient progress", async () => {
  const { store, api, jobs, git } = await fixture();
  const task = store.draft(seed());
  const launch = (startAt = start) => {
    const current = store.task(task.id);
    return store.launch(current.id, store.prompt(current, false, current), false, startAt);
  };
  const original = api.git;
  const ready = Promise.withResolvers(),
    release = Promise.withResolvers();
  let stale;
  api.git = async (dir, op, report) => {
    assert.equal(op.retry, false);
    stale = report;
    report({ stage: "checkout", percent: 37 });
    ready.resolve();
    await release.promise;
    throw Error("Git 检出超时。已保留现场，请重试以检查并恢复工作目录。");
  };
  const failed = launch();
  await ready.promise;
  assert.deepEqual(store.getLive()[0].checkout, { stage: "checkout", percent: 37 });
  assert.equal(store.getLive()[0].task, task.id);
  release.resolve();
  await assert.rejects(failed, /Git 检出超时/);
  assert.equal(store.task(task.id).phase, "failed");
  assert.equal(store.task(task.id).path, "");
  assert.equal(store.getLive().length, 0);
  assert.equal(jobs.length, 0);
  await store.flush();
  await store.load(true);
  await assert.rejects(launch({ ...start, token: "moved" }), /起始提交已改变/);
  assert.equal(store.task(task.id).base, start.token);
  api.git = async (dir, op, report) => {
    assert.equal(op.retry, true);
    assert.equal(op.id, task.id);
    assert.equal(op.branch, task.branch);
    report({ stage: "recovering" });
    stale({ stage: "checkout", percent: 95 });
    assert.equal(store.getLive()[0].checkout.stage, "recovering");
    return { ...(await original(dir, op)), recovered: true, head: start.token, tip: start.token };
  };
  assert.equal((await launch()).success, true);
  assert.equal(jobs.length, 1);
  assert.equal(git.length, 1);
  assert.ok(store.task(task.id).steps.some((s) => s.note.includes("已恢复独立工作目录")));
  assert.equal(store.getLive().length, 0);
});

test("recovery shows existing work without running the agent or overwriting files", async () => {
  const { store, api, jobs } = await fixture();
  const task = store.draft(seed());
  const original = api.git;
  const launch = () => {
    const current = store.task(task.id);
    return store.launch(
      current.id,
      store.prompt(current, false, current),
      false,
      start,
      1800,
      "plan",
    );
  };
  api.git = async () => {
    throw Error("timeout");
  };
  await assert.rejects(launch(), /timeout/);
  api.git = async (dir, op) => ({
    ...(await original(dir, op)),
    recovered: true,
    pending: [{ path: "report.md" }],
  });
  assert.equal((await launch()).success, false);
  const recovered = store.task(task.id);
  assert.equal(recovered.phase, "review");
  assert.equal(recovered.path, "/app/.test/" + task.id);
  assert.match(recovered.steps.at(-1).note, /已保留工作目录中的改动/);
  assert.equal(jobs.length, 0);
  await store.flush();
  await store.load(true);
  assert.equal(store.task(task.id).path, recovered.path);
});

test("pausing Git checkout cancels the right job and leaves a retryable task", async () => {
  const started = Promise.withResolvers(),
    done = Promise.withResolvers();
  const { store, jobs } = await fixture({
    async git(dir, op) {
      started.resolve(op);
      await done.promise;
      throw Error("已取消任务。");
    },
    async cancel(id) {
      assert.equal(id, (await started.promise).id);
      done.resolve();
    },
  });
  const task = store.draft(seed());
  const running = store.launch(task.id, store.prompt(task, false), false, start);
  await started.promise;
  await store.pause(task.id);
  assert.equal((await running).cancelled, true);
  assert.equal(store.task(task.id).phase, "paused");
  assert.equal(store.task(task.id).base, start.token);
  assert.equal(store.getLive().length, 0);
  assert.equal(jobs.length, 0);
});

const chosenModel = { model: "qa-model", effort: "high" };
const discovery = { models: [{ slug: "qa-model", efforts: [{ effort: "high" }] }], warning: null };
const noisyStartup = [
  "ERROR codex_models_manager::manager: failed to refresh available models: request timed out",
  "warning: Model metadata for `qa-model` not found. Defaulting to fallback metadata",
  "ERROR rmcp::transport::worker: worker quit with fatal: AuthRequired mcp.notion.com",
].join("\n");
test("a failed plan preserves the redacted log, final cause and checkout across a restart", async () => {
  const { store, api, data, git } = await fixture();
  const task = store.draft({ ...seed(), codex: chosenModel });
  const calls = [];
  api.codexModels = async () => {
    calls.push("catalog");
    return { ...discovery, warning: "timeout" };
  };
  api.run = async ({ command }) => {
    calls.push(command.kind);
    assert.deepEqual(command.codex, chosenModel);
    return outcome({
      success: false,
      code: 7,
      stdout: "",
      stderr: [
        noisyStartup,
        "session id: PRIVATE_SESSION",
        command.prompt.replaceAll("\n", "\r\n"),
        "Authorization: Bearer PRIVATE_HEADER",
        "password=PRIVATE_PASSWORD",
        "progress\n".repeat(1800),
        "ERROR: model_not_found FINAL_REASON",
      ].join("\n"),
    });
  };
  await assert.rejects(
    store.launch(task.id, store.prompt(task, false), false, start, 300, "plan"),
    /FINAL_REASON/,
  );
  assert.deepEqual(calls, ["catalog", "consult"]);
  assert.equal(await store.flush(), true);
  const restored = new ProjectStore("/app", api);
  await restored.load();
  const failed = restored.task(task.id);
  assert.ok(failed.needsPlan);
  assert.equal(failed.phase, "failed");
  assert.equal(failed.failureLog.stage, "plan");
  assert.equal(failed.failureLog.code, 7);
  assert.match(failed.failureLog.text, /refresh available models/);
  assert.match(failed.failureLog.text, /FINAL_REASON/);
  assert.ok(failed.failureLog.text.length > 14000);
  assert.doesNotMatch(failed.failureLog.text, /PRIVATE_|Fix order tests/);
  assert.doesNotMatch(data.get("/app").data, /PRIVATE_/);
  assert.match(failed.steps.at(-1).note, /模型或推理强度/);
  assert.match(failed.steps.at(-1).note, /FINAL_REASON/);
  assert.doesNotMatch(failed.steps.at(-1).note, /AuthRequired/);
  assert.equal(failed.steps.at(-1).at, failed.failureLog.at);
  const changed = { ...failed, codex: { model: "replacement", effort: "medium" } };
  assert.ok(restored.revise(task.id, changed, true));
  api.run = async ({ command }) => {
    calls.push(command.kind);
    assert.deepEqual(command.codex, changed.codex);
    assert.doesNotMatch(command.prompt, /FINAL_REASON|AuthRequired|progress/);
    if (command.kind === "consult")
      return outcome({
        stdout: "New plan",
        stderr: noisyStartup,
        truncated: true,
        stdoutIncomplete: false,
      });
    assert.match(command.prompt, /New plan/);
    return outcome({ stdout: "Finished" });
  };
  await restored.launch(
    task.id,
    restored.prompt(changed, false, failed),
    false,
    { branch: task.branch, token: "token-1" },
    300,
    "plan",
  );
  const done = restored.task(task.id);
  assert.equal(done.path, failed.path);
  assert.equal(done.branch, failed.branch);
  assert.equal(done.phase, "review");
  assert.equal(done.plan, "New plan");
  assert.equal(done.needsPlan, false);
  assert.deepEqual(done.failureLog, failed.failureLog);
  assert.ok(done.steps.some((s) => s.note.includes("MCP 授权未完成")));
  assert.deepEqual(calls, ["catalog", "consult", "catalog", "consult", "agent"]);
  assert.equal(git.filter((g) => g.action === "create").length, 1);
});
test("optional MCP warnings do not override a valid result or hide required server failures", async () => {
  const { store, api } = await fixture();
  api.run = async () => outcome({ stdout: "Plan OK", stderr: noisyStartup });
  assert.equal(
    await store.consult(crypto.randomUUID(), "plan", "codex", "generate", "tasks"),
    "Plan OK",
  );
  for (const [values, pattern] of [
    [
      {
        success: false,
        code: 1,
        stderr: noisyStartup + "\nrequired MCP servers failed to initialize: notion",
      },
      /必需的 MCP/,
    ],
    [
      { success: false, code: 1, stderr: noisyStartup + "\nERROR: 401 Unauthorized" },
      /模型服务授权失败/,
    ],
    [
      { success: false, code: 1, stderr: noisyStartup + "\nERROR: connection refused" },
      /网络连接失败/,
    ],
    [{ success: false, code: 1, stderr: noisyStartup + "\nERROR: request timed out" }, /请求超时/],
    [{ success: false, code: 1, stderr: noisyStartup }, /MCP 授权提示/],
    [{ success: false, timedOut: true, stderr: noisyStartup }, /运行超时/],
    [{ stdout: "", stderr: noisyStartup }, /Agent 没有输出/],
    [{ truncated: true, stdoutIncomplete: true, stderr: noisyStartup }, /输出不完整/],
    [{ success: false, cancelled: true, stderr: noisyStartup }, /已取消任务/],
  ]) {
    api.run = async () => outcome(values);
    await assert.rejects(
      store.consult(crypto.randomUUID(), "plan", "codex", "generate", "tasks"),
      pattern,
    );
  }
});
test("model checks are cancellable before checkout and never launch another agent", async () => {
  const checking = Promise.withResolvers(),
    finish = Promise.withResolvers();
  const { store, git, jobs } = await fixture({
    codexModels: async (id) => {
      checking.resolve(id);
      return finish.promise;
    },
    cancel: async (id) => {
      assert.equal(id, await checking.promise);
      finish.resolve(discovery);
    },
  });
  const task = store.draft(seed());
  const running = store.launch(task.id, store.prompt(task, false), false, start, 300, "plan");
  await checking.promise;
  await store.pause(task.id);
  assert.ok((await running).cancelled);
  assert.equal(git.length + jobs.length, 0);
  assert.equal(store.task(task.id).phase, "paused");
  assert.equal(store.getLive().length, 0);
  const other = store.draft({ ...seed(), agent: "claude", codex: chosenModel });
  await store.launch(other.id, store.prompt(other, false), false, start);
  assert.equal(jobs[0].command.codex, undefined);
});
test("catalog errors never change configured model, selected effort or task identity", async () => {
  const { store, api, jobs } = await fixture();
  for (const codex of [
    { model: "--help", effort: "high" },
    { model: "abc", effort: "high\nfoo=1" },
  ]) {
    assert.throws(() => store.draft({ ...seed(), codex }), /模型名称/);
  }
  api.codexModels = async () => {
    throw Error("unsupported debug command");
  };
  const task = store.draft({ ...seed(), codex: chosenModel });
  await store.launch(task.id, store.prompt(task, false), false, start, 300, "plan");
  assert.ok(store.task(task.id).steps.some((s) => s.note.includes("无法读取模型列表")));
  assert.equal(jobs.length, 2);
  assert.ok(
    jobs.every(
      (j) => j.command.codex.model === chosenModel.model && j.command.codex.effort === "high",
    ),
  );
});
test("a failed agent stores diagnostics separately from the next execution prompt", async () => {
  const { store, api } = await fixture();
  api.run = async () =>
    outcome({
      success: false,
      code: 1,
      stdout: "partial work",
      stderr: noisyStartup + "\nERROR: model_not_found HIDDEN_LOG",
    });
  const t = store.task(await runTask(store));
  assert.equal(t.failureLog.stage, "develop");
  assert.match(t.failureLog.text, /HIDDEN_LOG/);
  assert.equal(t.summary, "partial work");
  const prompt = store.prompt(t, false, t);
  assert.match(prompt, /partial work/);
  assert.doesNotMatch(prompt, /HIDDEN_LOG|AuthRequired/);
});

test("model discovery warns about missing models and mismatched efforts without overriding CLI defaults", () => {
  assert.equal(catalogStatus(discovery), "");
  assert.equal(catalogStatus(discovery, chosenModel), "");
  assert.match(catalogStatus(discovery, { ...chosenModel, model: "other" }), /other/);
  assert.match(catalogStatus(discovery, { ...chosenModel, effort: "low" }), /推理强度/);
  assert.ok(validSettings({ ...chosenModel, effort: "ultra" }));
  assert.match(catalogStatus({ ...discovery, warning: "auth" }, chosenModel), /codex login status/);
  assert.match(catalogStatus({ ...discovery, warning: "network" }), /网络/);
});
test("a saved legacy planning error retries planning without misclassifying development errors", async () => {
  const { store } = await fixture();
  const task = store.draft(seed());
  for (const label of [
    "AI 正在制定开发计划。",
    "The AI is preparing a development plan.",
    "已交给 codex 执行。",
  ]) {
    const steps = [
      { at: 1, phase: "creating", note: label },
      { at: 2, phase: "failed", note: "previously clipped output" },
    ];
    const saved = { ...emptyBook(), tasks: [{ ...task, phase: "failed", steps }] };
    assert.equal(!!readBook(JSON.stringify(saved)).tasks[0].needsPlan, !label.includes("codex"));
  }
});
test("a failed review keeps the development output and retries just the review with the selected model", async () => {
  const { store, api, id, jobs } = await smartFixture({ codex: chosenModel });
  const send = api.run;
  api.run = async (job) =>
    job.command.kind === "consult"
      ? outcome({
          success: false,
          code: 1,
          stderr: noisyStartup + "\nERROR: 401 Unauthorized",
          stdout: "",
        })
      : send(job);
  assert.equal(await store.assess(id, smartOptions, "linux"), undefined);
  const failed = store.task(id);
  assert.equal(failed.failureLog.stage, "review");
  assert.match(failed.steps.at(-1).note, /模型服务授权失败/);
  assert.equal(failed.summary, "Implemented");
  api.run = send;
  const updated = { ...chosenModel, model: "new-model" };
  assert.ok(store.revise(id, { ...failed, codex: updated }, true));
  assert.equal((await store.assess(id, smartOptions, "linux")).result.status, "clear");
  assert.deepEqual(jobs.at(-1).command.codex, updated);
  assert.equal(jobs.filter((j) => j.command.kind === "agent").length, 1);
});
test("diagnostics fit the remaining book capacity and retain the final error", async () => {
  const { store, api } = await fixture();
  const task = store.draft(seed());
  const filler = { ...task, id: "padding", phase: "done", path: "/fixture" };
  assert.ok(
    store.change((book) =>
      padBook({ ...book, tasks: [filler, ...book.tasks] }, limit - 172 * 1024),
    ),
  );
  api.run = async () =>
    outcome({
      success: false,
      code: 1,
      stdout: "",
      stderr: "test message\n".repeat(17500) + "ERROR: connection refused FINAL",
    });
  await store.launch(task.id, store.prompt(task, false), false, start);
  assert.ok(await store.flush());
  const log = store.task(task.id).failureLog;
  assert.ok(log.truncated);
  assert.match(log.text, /FINAL$/);
  assert.ok(Buffer.byteLength((await api.read("/app")).data) <= limit);
});

test("Codex session startup failures stay identifiable after masking session values", async () => {
  const { store, api } = await fixture();
  api.run = async () =>
    outcome({
      success: false,
      code: 1,
      stdout: "",
      stderr:
        noisyStartup +
        "\nError: thread/start failed: Failed to initialize session: required MCP servers failed to initialize: notion: handshaking with MCP server failed: Auth required",
    });
  await assert.rejects(
    store.consult(crypto.randomUUID(), "plan", "codex", "generate", "tasks"),
    /必需的 MCP 服务启动失败/,
  );
});

test("bulk deletion removes only selected tasks and linked reports even if the checkout is gone", async () => {
  const { store, api, git } = await fixture();
  const id = await runTask(store);
  await store.check(id, check, "node --test", "Linux", 10);
  const local = await store.check(null, check, "node --test", "Linux", 10);
  const done = store.draft(seed("completed")),
    paused = store.draft(seed("stopped"));
  const keep = store.draft({ ...seed("child"), parent: id });
  const drag = {
    id: "drag",
    at: 100,
    platform: "linux",
    task: id,
    title: "layout",
    source: "local",
    duration: 120,
    steps: [{ panel: "left", start: 0, end: 120, from: 10, to: 12, settle: 1, frames: [16] }],
  };
  assert.ok(
    store.change((b) => ({
      ...b,
      tasks: b.tasks.map((t) =>
        t.id === id
          ? { ...t, phase: "failed", path: "/missing" }
          : t.id === done.id
            ? { ...t, phase: "done" }
            : t.id === paused.id
              ? { ...t, phase: "paused" }
              : t,
      ),
      memories: [sharedNote],
      drags: [drag, { ...drag, id: "other", task: null }],
    })),
  );
  await store.flush();
  const size = git.length;
  api.git = async () => {
    throw Error("unavailable");
  };
  const save = api.save;
  let selected;
  api.save = async (dir, rev, raw, cleanup) => {
    selected = cleanup;
    return save.call(api, dir, rev, raw);
  };
  await store.removeTasks([id, done.id, paused.id].map((key) => store.task(key)));
  assert.deepEqual(selected, []);
  assert.equal(git.length, size);
  await store.load(true);
  const book = store.get().book;
  assert.deepEqual(
    book.tasks.map((t) => t.id),
    [keep.id],
  );
  assert.equal(book.tasks[0].parent, undefined);
  assert.deepEqual(
    book.reports.map((r) => r.id),
    [local.id],
  );
  assert.deepEqual(
    book.drags.map((r) => r.id),
    ["other"],
  );
  assert.deepEqual(book.memories, [sharedNote]);
});

test("delete stops the matching process and waits for its final output before removing the task", async () => {
  const started = Promise.withResolvers(),
    stopping = Promise.withResolvers(),
    release = Promise.withResolvers();
  const { store, api } = await fixture({
    run: async (job) => {
      started.resolve(job);
      await release.promise;
      return outcome({ success: false, code: null, cancelled: true });
    },
    cancel: async (id) => {
      stopping.resolve(id);
    },
  });
  const draft = store.draft(seed());
  const running = store.launch(draft.id, store.prompt(draft, false), false, start);
  const job = await started.promise;
  const task = store.task(draft.id);
  const pending = store.removeTasks([task], true);
  assert.equal(await stopping.promise, job.id);
  assert.ok(store.task(draft.id));
  await assert.rejects(store.removeTasks([store.task(draft.id)]));
  const save = api.save;
  let chosen;
  api.save = async (dir, rev, raw, cleanup) => {
    if (cleanup) chosen = cleanup;
    return save.call(api, dir, rev, raw);
  };
  release.resolve();
  assert.equal((await running).cancelled, true);
  await pending;
  assert.deepEqual(chosen, [draft.id]);
  assert.equal(store.getLive().length, 0);
  assert.equal(store.get().book.tasks.length, 0);
});

test("deletion can retry a stalled cancellation and ignores a late result after native exit", async (t) => {
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  const stop = Promise.withResolvers();
  const cancellations = [];
  let active = true;
  let probes = 0;
  const { store } = await fixture({
    run: (job) => {
      started.resolve(job);
      return result.promise;
    },
    cancel: (id) => {
      cancellations.push(id);
      return stop.promise;
    },
    taskActive: async (id, run) => {
      assert.equal(id, live.id);
      assert.equal(run, job.id);
      probes++;
      return active;
    },
  });
  const [live, keep] = store.drafts([seed(), seed("keep")]);
  const launched = store.launch(live.id, store.prompt(live, false), false, start);
  const job = await started.promise;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const pending = store.removeTasks([store.task(live.id), keep]);
  await advance(800);
  assert.equal(probes, 1);
  const timeout = assert.rejects(pending, /记录已保留/);
  await advance(14200);
  await timeout;
  assert.equal(store.get().book.tasks.length, 2);
  assert.equal(store.getLive()[0].stopping, true);
  active = false;
  const retry = store.removeTasks([store.task(live.id)]);
  await advance(800);
  await advance(60);
  await retry;
  assert.deepEqual(cancellations, [job.id, job.id]);
  assert.equal((await launched).cancelled, true);
  assert.equal(store.getLive().length, 0);
  result.resolve(outcome());
  stop.resolve();
  await advance(50);
  await store.load(true);
  assert.deepEqual(
    store.get().book.tasks.map((task) => task.id),
    [keep.id],
  );
});

test("a task without a local controller requires a confirmed idle backend before removal", async () => {
  const { store, api } = await fixture();
  const task = store.draft(seed());
  store.change((b) => ({ ...b, tasks: [{ ...task, phase: "running" }] }));
  const remove = () => store.removeTasks([store.task(task.id)]);
  await assert.rejects(remove(), /无法确认/);
  api.taskActive = async () => true;
  await assert.rejects(remove(), /原窗口暂停/);
  assert.equal(store.task(task.id).phase, "running");
  await store.flush();
  await store.load(true);
  assert.equal(store.task(task.id).phase, "paused");
  await assert.rejects(remove(), /原窗口暂停/);
  api.taskActive = async () => false;
  await remove();
  assert.equal(store.get().book.tasks.length, 0);
});

test("a stale stopping state can be removed without cancelling a different job", async () => {
  const { store, api } = await fixture();
  const [task, keep] = store.drafts([seed(), seed("keep")]);
  store.change((b) => ({ ...b, tasks: [{ ...task, phase: "stopping" }, keep] }));
  api.taskActive = async (id, run) => {
    assert.equal(id, task.id);
    assert.equal(run, undefined);
    return false;
  };
  await store.removeTasks([store.task(task.id)]);
  await store.load(true);
  assert.deepEqual(
    store.get().book.tasks.map((t) => t.id),
    [keep.id],
  );
});

test("a missing model discovery result cannot restart task preparation after deletion", async () => {
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  const { store, git, jobs } = await fixture({
    codexModels: (id, owner) => {
      assert.equal(owner, task.id);
      started.resolve(id);
      return result.promise;
    },
    cancel: async () => {},
    taskActive: async (id, run) => {
      assert.equal(id, task.id);
      assert.equal(run, await started.promise);
      return false;
    },
  });
  const task = store.draft(seed());
  const launch = store.launch(task.id, store.prompt(task, false), false, start, 300, "plan");
  await started.promise;
  await store.removeTasks([store.task(task.id)]);
  assert.equal((await launch).cancelled, true);
  result.resolve(discovery);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.get().book.tasks.length + git.length + jobs.length, 0);
});

test("cancel failure and merge state retain all selected records", async () => {
  const started = Promise.withResolvers(),
    release = Promise.withResolvers();
  const { store } = await fixture({
    run: async () => {
      started.resolve();
      await release.promise;
      return outcome();
    },
    cancel: async () => {
      throw Error("cancel refused");
    },
  });
  const [live, other] = store.drafts([seed(), seed("keep")]);
  const launched = store.launch(live.id, store.prompt(live, false), false, start);
  await started.promise;
  await assert.rejects(store.removeTasks([store.task(live.id), other]), /cancel refused/);
  assert.equal(store.get().book.tasks.length, 2);
  release.resolve();
  await launched;
  store.change((b) => ({
    ...b,
    tasks: b.tasks.map((t) => (t.id === live.id ? { ...t, merging: "expected" } : t)),
  }));
  await assert.rejects(store.removeTasks(store.get().book.tasks), /正在合入/);
  assert.equal(store.get().book.tasks.length, 2);
});

test("cleanup refusal keeps the record and allows a record-only retry", async () => {
  const { store, api } = await fixture();
  const id = await runTask(store);
  await store.flush();
  const save = api.save;
  api.save = async (dir, rev, raw, cleanup) => {
    if (cleanup?.length) throw Error("dirty checkout");
    return save.call(api, dir, rev, raw);
  };
  const task = store.task(id);
  await assert.rejects(store.removeTasks([task], true), /dirty checkout/);
  assert.equal(store.task(id), task);
  await store.removeTasks([task]);
  assert.equal(store.get().book.tasks.length, 0);
});

test("deletion is revision-checked, with unrelated work preserved during a delayed save", async () => {
  const { store, api } = await fixture();
  const target = store.draft(seed());
  await store.flush();
  const save = api.save;
  api.save = async () => {
    throw Error("stale revision");
  };
  await assert.rejects(store.removeTasks([target]), /stale revision/);
  assert.equal(store.task(target.id), target);
  const writing = Promise.withResolvers(),
    release = Promise.withResolvers();
  api.save = async (...args) => {
    writing.resolve();
    await release.promise;
    return save.call(api, ...args);
  };
  const removing = store.removeTasks([target]);
  await writing.promise;
  const during = store.draft(seed("during removal"));
  release.resolve();
  await removing;
  assert.ok(await store.flush());
  await store.load(true);
  assert.deepEqual(
    store.get().book.tasks.map((t) => t.id),
    [during.id],
  );
});

test("an approved merge cannot be cancelled or removed as a normal check", async () => {
  const { store, id, api } = await smartFixture();
  await store.assess(id, smartOptions, "linux");
  const git = api.git;
  const accepting = Promise.withResolvers(),
    finish = Promise.withResolvers();
  api.git = async (dir, op) => {
    if (op.action === "accept") {
      accepting.resolve();
      await finish.promise;
    }
    return git(dir, op);
  };
  const merging = store.acceptResult(store.task(id), "linux");
  await accepting.promise;
  await assert.rejects(store.removeTasks([store.task(id)]), /正在合入/);
  finish.resolve();
  await (
    await merging
  ).verification;
  assert.equal(store.task(id).phase, "integrated");
});

test("task execution waits for native startup and persists bounded activity separately from output", async () => {
  const started = Promise.withResolvers(),
    finished = Promise.withResolvers();
  const { store } = await fixture({
    run: async (job, emit) => {
      started.resolve({ job, emit });
      return finished.promise;
    },
  });
  const draft = store.draft(seed());
  const running = store.launch(draft.id, store.prompt(draft, false), false, start);
  const { job, emit } = await started.promise;
  assert.equal(store.task(draft.id).phase, "creating");
  const send = (activity) => emit({ activity, stream: "stdout", text: "", elapsedMs: 0 });
  send("started");
  assert.equal(store.task(draft.id).phase, "running");
  assert.equal(store.task(draft.id).execution.id, job.id);
  for (let i = 0; i < 60; i++) send("tool");
  send("filesDone");
  send("complete");
  finished.resolve(outcome({ stdout: "result only", stderr: "warning: project_doc_max_bytes" }));
  await running;
  await store.flush();
  await store.load(true);
  const task = store.task(draft.id);
  assert.equal(task.events.length, 40);
  assert.deepEqual(
    task.events.slice(-2).map((e) => e.kind),
    ["filesDone", "complete"],
  );
  assert.equal(task.summary, "result only");
  assert.ok(task.steps.some((s) => s.note.includes("AGENTS.md")));
  send("input");
  assert.equal(store.getLive().length, 0);
});

test("no activity never triggers cancellation and only the same run's confirmed exit recovers a lost reply", async (t) => {
  const started = Promise.withResolvers(),
    late = Promise.withResolvers();
  let signals = 0,
    probes = 0;
  const { store, api } = await fixture({
    run: (job) => {
      started.resolve(job);
      return late.promise;
    },
    interrupt: async () => {
      signals++;
    },
    cancel: async () => {
      signals++;
    },
    probe: async (id, run) => {
      probes++;
      return { state: "running", run, resumable: false };
    },
  });
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
  const task = store.draft(seed());
  const launched = store.launch(task.id, store.prompt(task, false), false, start);
  const job = await started.promise;
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
  await advance(30000);
  assert.equal(probes, 0);
  await advance(30000);
  assert.equal(probes, 1);
  await advance(66000);
  assert.equal(signals, 0);
  api.probe = async () => ({ state: "idle", run: "stale", resumable: false });
  await store.checkRun(task.id, job.id);
  assert.equal(store.getLive()[0].health, "unknown");
  api.probe = async () => ({ state: "idle", run: job.id, resumable: false });
  const failure = assert.rejects(launched, /结果未送达/);
  await store.checkRun(task.id, job.id);
  await failure;
  late.resolve(outcome());
  await advance(5000);
  assert.equal(store.task(task.id).phase, "failed");
  assert.equal(store.getLive().length, 0);
});

test("stop asks for an interrupt and force requires the same outstanding run", async () => {
  const startRun = Promise.withResolvers(),
    end = Promise.withResolvers();
  const calls = [];
  const { store } = await fixture({
    run: (job) => {
      startRun.resolve(job);
      return end.promise;
    },
    interrupt: async (id, run) => {
      calls.push([id, run]);
    },
    cancel: async (run) => {
      calls.push(run);
      end.resolve(outcome({ cancelled: true, success: false }));
    },
  });
  const task = store.draft(seed());
  const launched = store.launch(task.id, store.prompt(task, false), false, start);
  const job = await startRun.promise;
  await assert.rejects(store.forceStop(task.id, job.id));
  await store.pause(task.id);
  await assert.rejects(store.forceStop(task.id, crypto.randomUUID()));
  assert.deepEqual(calls, [[task.id, job.id]]);
  await store.forceStop(task.id, job.id);
  await launched;
  assert.equal(store.task(task.id).phase, "paused");
  assert.deepEqual(calls, [[task.id, job.id], job.id]);
  await assert.rejects(store.forceStop(task.id, job.id));
});

test("a missing force reply and a different run's exit cannot discard an active task", async (t) => {
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  const { store, api } = await fixture({
    run: (job) => {
      started.resolve(job);
      return result.promise;
    },
    interrupt: async () => {},
    cancel: () => new Promise(() => {}),
    taskActive: async () => false,
    probe: async () => ({ state: "idle", run: "stale", resumable: false }),
  });
  const task = store.draft(seed());
  const launched = store.launch(task.id, store.prompt(task, false), false, start);
  const job = await started.promise;
  await store.pause(task.id);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const timeout = assert.rejects(store.forceStop(task.id, job.id), /记录已保留/);
  await advance(5000);
  await timeout;
  const removing = store.removeTasks([store.task(task.id)]);
  await advance(800);
  await advance(100);
  assert.equal(store.task(task.id).phase, "stopping");
  assert.equal(store.getLive().length, 1);
  api.probe = async () => ({ state: "idle", run: job.id, resumable: false });
  await advance(600);
  await advance(100);
  await removing;
  assert.equal((await launched).cancelled, true);
  result.resolve(outcome());
  assert.equal(store.get().book.tasks.length, 0);
});

test("restart keeps unverified runs blocked until a new probe confirms exit", async () => {
  const { store, api, data } = await fixture();
  const task = store.draft(seed());
  await store.flush();
  const raw = JSON.stringify({ ...emptyBook(), tasks: [{ ...task, phase: "running" }] });
  data.set("/app", { data: raw, revision: "2" });
  api.probe = async () => {
    throw Error("offline");
  };
  await store.load(true);
  assert.equal(store.task(task.id).phase, "running");
  assert.equal(data.get("/app").data, raw);
  await assert.rejects(store.launch(task.id, "start", false, start));
  api.probe = async () => ({ state: "idle", resumable: false, run: null });
  const save = api.save;
  api.save = async () => {
    throw Error("disk full");
  };
  const draft = store.draft(seed("unsaved task"));
  await assert.rejects(store.checkRun(task.id), /disk full/);
  assert.equal(store.task(draft.id).goal, draft.goal);
  assert.equal(store.task(task.id).phase, "running");
  api.save = save;
  await store.checkRun(task.id);
  assert.equal(store.task(task.id).phase, "paused");
  assert.equal(store.task(draft.id).goal, draft.goal);
});

test("resuming a Codex session requires explicit consent and the exact prior development run", async () => {
  const { store, api, jobs } = await fixture();
  const id = await runTask(store);
  const old = store.task(id);
  const previous = old.execution.id;
  const next = { token: "token-1", branch: old.branch };
  const prompt = store.prompt(old, false, old);
  api.probe = async () => ({
    state: "idle",
    resumable: true,
    development: previous,
    run: previous,
  });
  assert.equal(jobs[0].resume, undefined);
  await store.launch(id, prompt, false, next, 600, false, true);
  assert.equal(jobs[1].resume, previous);
  const current = store.task(id);
  await assert.rejects(
    store.launch(id, store.prompt(current, false, current), false, next, 600, false, true),
    /原会话不可用/,
  );
  assert.equal(jobs.length, 2);
});

test("a task using shared memories cannot reuse a conversation after permission changes", async () => {
  const { store, api, jobs } = await fixture();
  store.change((b) => ({ ...b, memories: [sharedNote] }));
  const task = store.draft(seed());
  await store.launch(task.id, store.prompt(task, true), true, start);
  const old = store.task(task.id);
  assert.equal(old.execution.allowResume, false);
  store.change((b) => ({ ...b, memories: [] }));
  api.probe = async () => ({
    state: "idle",
    resumable: true,
    development: old.execution.id,
    run: old.execution.id,
  });
  await assert.rejects(
    store.launch(
      task.id,
      store.prompt(old, false, old),
      false,
      { token: "token-1", branch: old.branch },
      600,
      false,
      true,
    ),
    /原会话不可用/,
  );
  assert.equal(jobs.length, 1);
});
