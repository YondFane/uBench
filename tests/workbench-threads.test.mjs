import assert from "node:assert/strict";
import test from "node:test";
import {
  busy,
  decodeThreads,
  encodeThreads,
  steerBlocked,
  ThreadStore,
  ThreadLibrary,
} from "../src/lib/workbench/threads.ts";

const loc = { directory: "/order service", branch: "release" };
const tree = { directory: "/order service-fix", branch: "fix" };
const answer = (stdout, changes = { files: [], partial: false }) => ({
  success: true,
  stdout,
  stderr: "",
  cancelled: false,
  timedOut: false,
  code: 0,
  elapsedMs: 2,
  truncated: false,
  resumable: true,
  branch: "release",
  changes,
});
const agents = ["codex", "claude"];
function io() {
  const books = new Map();
  const calls = [];
  return {
    books,
    calls,
    async read(root) {
      return books.get(root) ?? { data: null, revision: "" };
    },
    async save(root, revision, data) {
      if ((books.get(root)?.revision ?? "") !== revision) throw Error("Conflict");
      const next = crypto.randomUUID();
      books.set(root, { revision: next, data });
      return next;
    },
    run(job, report) {
      return new Promise((resolve) => calls.push({ job, report, resolve }));
    },
    async cancel(id) {
      const call = calls.find((c) => c.job.id === id);
      call?.resolve({ ...answer(""), cancelled: true, success: false });
    },
  };
}
async function open(transport, where = loc) {
  const store = new ThreadStore(where.directory, transport);
  store.configure([where, tree], agents);
  store.show(true);
  await store.load(where, "codex");
  return store;
}
async function ask(store, text) {
  store.edit({ draft: text });
  const run = store.send();
  await store.flush();
  return { run };
}
test("start in the selected directory, persist redacted messages, keep project history separate", async () => {
  const client = io(),
    store = await open(client);
  store.attach({ title: "sample.md", text: "transient attachment", page: "files" });
  const { run } = await ask(store, "Fix order payment");
  const first = client.calls[0];
  assert.equal(first.job.directory, loc.directory);
  assert.match(first.job.prompt, /transient attachment/);
  assert.equal(first.job.branch, loc.branch);
  assert.equal(first.job.resume, undefined);
  first.resolve(
    answer("Payment fixed", {
      files: [
        { path: ".env", patch: "hidden", added: 1, removed: 0 },
        { path: "order.ts", patch: "+ update", added: 1, removed: 0 },
      ],
      partial: false,
    }),
  );
  await run;
  store.edit({ draft: "Authorization: Bearer dont-write-this" });
  await store.flush();
  assert.doesNotMatch(
    (await client.read(loc.directory)).data,
    /transient attachment|hidden|dont-write-this/,
  );
  const copy = await open(client);
  assert.equal(copy.active.turns[0].answer, "Payment fixed");
  assert.equal(copy.active.turns[0].partial, true);
  assert.equal(copy.active.turns[0].files[0].path, "order.ts");
  assert.equal((await open(client, { directory: "/web", branch: "main" })).active.turns.length, 0);
  const second = await ask(copy, "Next question");
  assert.equal(client.calls[1].job.resume, first.job.id);
  assert.doesNotMatch(client.calls[1].job.prompt, /Payment fixed/);
  client.calls[1].resolve(answer("Next response"));
  await second.run;
  copy.edit({ readOnly: true });
  assert.equal(copy.active.resume, undefined);
  copy.fork(0);
  assert.notEqual(copy.active.id, store.active.id);
  assert.equal(copy.active.turns.length, 1);
  const fork = await ask(copy, "Discuss earlier fix");
  assert.equal(client.calls[2].job.readOnly, true);
  assert.equal(client.calls[2].job.resume, undefined);
  assert.match(client.calls[2].job.prompt, /Payment fixed/);
  assert.doesNotMatch(client.calls[2].job.prompt, /Next response/);
  client.calls[2].resolve(answer("Done"));
  await fork.run;
});
test("queue follows the original conversation, protects live records and ignores late frames", async () => {
  const client = io(),
    store = await open(client);
  const id = store.active.id;
  const { run } = await ask(store, "one");
  store.done(id);
  store.remove(id, loc, "codex");
  assert.equal(store.active.id, id);
  assert.equal(store.active.done, false);
  await ask(store, "two");
  await ask(store, "three");
  store.dequeue(1, true);
  assert.equal(store.active.draft, "three");
  store.create(tree, "claude");
  assert.equal(client.calls.length, 1);
  client.calls[0].resolve(answer("reply one"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.calls[1].job.thread, id);
  assert.match(client.calls[1].job.prompt, /two/);
  assert.doesNotMatch(client.calls[1].job.prompt, /three/);
  client.calls[0].report({ stream: "stdout", text: "late" });
  client.calls[1].resolve(answer("reply two"));
  await run;
  assert.equal(store.active.turns.length, 0);
  const thread = store.get().threads.find((t) => t.id === id);
  assert.equal(thread.unread, true);
  store.select(id);
  assert.equal(store.active.unread, false);
  assert.deepEqual(
    store.active.turns.map((t) => t.answer),
    ["reply one", "reply two"],
  );
  assert.equal(store.active.draft, "three");
  await store.flush();
});
test("stop returns queued prompts to the draft and never restarts interrupted work", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "first");
  await ask(store, "queued");
  store.edit({ draft: "unsent" });
  const restored = decodeThreads(encodeThreads(store.get())).threads[0];
  assert.equal(restored.turns[0].status, "unconfirmed");
  assert.equal(restored.draft, "queued\nunsent");
  assert.equal(restored.queue.length, 0);
  await store.stop(store.active.id);
  await run;
  assert.equal(store.active.turns[0].status, "stopped");
  assert.equal(store.active.draft, restored.draft);
  assert.equal(client.calls.length, 1);
  assert.equal(busy(store.active), false);
  const next = store.send();
  await store.stop(store.active.id);
  await next;
  assert.equal(client.calls.length, 1);
});
test("a stale writer, bad record or removed worktree cannot launch a request or replace saved data", async () => {
  const client = io(),
    store = await open(client),
    stale = await open(client);
  store.edit({ draft: "Keep this" });
  await store.flush();
  stale.edit({ draft: "Other window" });
  await stale.send();
  assert.ok(stale.get().saveError);
  assert.equal(stale.active.draft, "Other window");
  assert.equal(client.calls.length, 0);
  await stale.load(loc, "codex", true);
  assert.equal(stale.active.draft, "Keep this");
  store.choose("codex", tree);
  store.configure([loc], agents);
  await store.send();
  assert.equal(client.calls.length, 0);
  assert.ok(store.get().error);
  await store.flush();
  client.books.set(loc.directory, { data: '{"version":22}', revision: "123" });
  const bad = await open(client);
  assert.ok(bad.get().error);
  await bad.flush();
  assert.equal((await client.read(loc.directory)).revision, "123");
  assert.throws(() => decodeThreads('{"version":1,"threads":[]}'));
});
test("done is reversible and removing the last conversation leaves an empty composer", async () => {
  const client = io(),
    store = await open(client);
  const id = store.active.id;
  store.edit({ draft: "message" });
  store.rename(id, "New name");
  store.done(id);
  assert.notEqual(store.active.id, id);
  assert.ok(store.get().threads.some((t) => t.done && t.title === "New name"));
  store.done(id);
  store.select(id);
  assert.equal(store.active.done, false);
  store.remove(id, loc, "codex");
  await store.flush();
  const restored = await open(client);
  assert.equal(restored.get().threads.length, 1);
  assert.equal(restored.active.draft, "");
  assert.notEqual(restored.active.id, id);
});

test("writers wait only for their directory and a stopped waiter never launches", async () => {
  const client = io(),
    store = await open(client);
  const first = await ask(store, "first");
  store.create(loc, "codex");
  const wait = await ask(store, "wait");
  assert.equal(store.active.turns[0].status, "waiting");
  const waiting = store.active.id;
  store.create(loc, "codex");
  const stop = await ask(store, "stop");
  await store.stop(store.active.id);
  await stop.run;
  assert.equal(store.active.turns[0].status, "stopped");
  store.create(tree, "codex");
  const separate = await ask(store, "independent");
  assert.equal(client.calls.length, 2);
  client.calls[1].resolve(answer("finished"));
  await separate.run;
  client.calls[0].resolve(answer("finished"));
  await first.run;
  assert.equal(client.calls[2].job.thread, waiting);
  client.calls[2].resolve(answer("last"));
  await wait.run;
  assert.equal(client.calls.length, 3);
});
test("explicit retry keeps the interrupted attachment only in memory and preserves new input", async () => {
  const client = io(),
    store = await open(client);
  store.attach({ page: "files", title: "note.txt", text: "only here" });
  const { run } = await ask(store, "original");
  await store.stop(store.active.id);
  await run;
  store.edit({ draft: "next" });
  const turn = store.active.turns[0];
  assert.ok(store.canRetry(turn));
  const copy = await open(client);
  assert.equal(copy.canRetry(copy.active.turns[0]), false);
  const again = store.retry(turn);
  await store.flush();
  assert.match(client.calls[1].job.prompt, /only here/);
  client.calls[1].resolve(answer("done"));
  await again;
  assert.equal(store.active.draft, "next");
  assert.equal(store.active.turns.length, 2);
});

test("echoed prompts and CLI session identifiers stay out of saved diagnostics", async () => {
  const client = io(),
    store = await open(client);
  store.attach({ page: "files", title: "note.md", text: "attachment echo" });
  const { run } = await ask(store, "message");
  const { job, resolve, report } = client.calls[0];
  report({ stream: "stderr", text: "attachment echo" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.doesNotMatch(encodeThreads(store.get()), /attachment echo/);
  resolve({
    ...answer("done"),
    stderr: "session id: native-id\n" + job.prompt.replaceAll("\n", "\r\n"),
  });
  await run;
  assert.doesNotMatch((await client.read(loc.directory)).data, /attachment echo|native-id/);
});
test("changing enabled agents returns waiting messages without losing the completed response", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "first");
  await ask(store, "queued question");
  store.configure([loc], ["claude"]);
  client.calls[0].resolve(answer("response"));
  await run;
  assert.equal(client.calls.length, 1);
  assert.equal(store.active.draft, "queued question");
  assert.equal(store.active.turns[0].answer, "response");
  assert.equal(store.active.queue.length, 0);
  await store.flush();
});

const command = (overrides = {}) => ({
  id: 1,
  kind: "command",
  state: "running",
  title: "git status",
  input: "",
  output: "",
  exitCode: null,
  durationMs: null,
  startedMs: 50,
  truncated: false,
  ...overrides,
});
test("paired activity survives reload with credentials removed, outside prompts and drafts", async () => {
  const client = io(),
    store = await open(client);
  store.edit({ settings: { model: "test-model", effort: "high", fast: true } });
  const { run } = await ask(store, "Inspect project");
  const { job, report, resolve } = client.calls[0];
  assert.equal(job.codex.fast, true);
  report({ step: command(), text: "", stream: "stdout", elapsedMs: 50 });
  report({ step: command({ output: "checking now" }), text: "", stream: "stdout", elapsedMs: 100 });
  await new Promise((resolve) => setTimeout(resolve, 130));
  const current = store.active.turns[0];
  assert.equal(current.steps.length, 1);
  assert.equal(current.steps[0].output, "checking now");
  assert.doesNotMatch(encodeThreads(store.get()), /checking now/);
  const steps = [
    command({ state: "failed", exitCode: 1, output: "TOKEN=fake-secret", durationMs: 64 }),
    command({
      id: 2,
      kind: "tool",
      state: "done",
      title: "service",
      input: '{"token":"fake-secret"}',
      output: "OK",
    }),
    command({ id: 3, state: "done", title: "cat .env", output: "fake-secret" }),
    command({ id: 4, kind: "message", state: "done", output: "interim" }),
  ];
  resolve({ ...answer("all done"), steps, elapsedMs: 61200 });
  await run;
  const raw = client.books.get(loc.directory).data;
  assert.doesNotMatch(raw, /fake-secret/);
  const reopened = decodeThreads(raw).threads[0];
  const turn = reopened.turns[0];
  assert.equal(turn.status, "complete");
  assert.equal(turn.elapsedMs, 61200);
  assert.equal(turn.steps[0].exitCode, 1);
  assert.equal(turn.steps[2].kind, "read");
  assert.equal(turn.steps[3].output, "interim");
  assert.equal(reopened.settings.fast, true);
  const second = await ask(store, "Next");
  assert.doesNotMatch(client.calls[1].job.prompt, /interim|git status/);
  client.calls[1].resolve(answer("ok"));
  await second.run;
});
test("timeline validates stored fields, groups adjacent calls and keeps active operations live", async () => {
  const { validSteps, groupSteps, activeStep, stepLog } =
    await import("../src/lib/workbench/timeline.ts");
  const list = [
    command(),
    command({ id: 2, state: "failed", exitCode: 2 }),
    command({ id: 3, kind: "message", state: "done", output: "progress" }),
    command({ id: 4, state: "done" }),
  ];
  assert.ok(validSteps(list));
  assert.ok(!validSteps([command(), command()]));
  assert.ok(!validSteps([command({ output: {} })]));
  assert.deepEqual(
    groupSteps(list).map((g) => g.length),
    [2, 1, 1],
  );
  assert.equal(activeStep(list).id, 1);
  assert.equal(activeStep(list.slice(1)), undefined);
  assert.match(stepLog(list), /progress/);
});
test("large activity history releases older detail before risking a project write failure", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "Keep my message");
  client.calls[0].resolve(answer("Keep reply"));
  await run;
  const book = structuredClone(store.get());
  const t = book.threads[0];
  t.turns = Array.from({ length: 32 }, () => ({
    ...t.turns[0],
    id: crypto.randomUUID(),
    steps: Array.from({ length: 4 }, (_, i) =>
      command({ id: i + 1, output: "o".repeat(124000), state: "done" }),
    ),
  }));
  const raw = encodeThreads(book);
  assert.ok(Buffer.byteLength(raw) < 12 * 1024 * 1024);
  const kept = decodeThreads(raw).threads[0];
  assert.equal(kept.turns.length, 32);
  assert.equal(kept.turns[0].historyClipped, true);
  assert.equal(kept.turns.at(-1).steps.length, 4);
  assert.ok(kept.turns.every((turn) => turn.answer === "Keep reply"));
});

test("changing agent preserves read-only, even when a new thread is required", async () => {
  const client = io(),
    store = await open(client);
  store.edit({ readOnly: true });
  const { run } = await ask(store, "Inspect");
  client.calls[0].resolve(answer("done"));
  await run;
  const first = store.active.id;
  store.choose("claude", loc);
  assert.notEqual(store.active.id, first);
  assert.equal(store.active.readOnly, true);
  const next = await ask(store, "Inspect too");
  assert.equal(client.calls[1].job.readOnly, true);
  client.calls[1].resolve({ ...answer("ok"), resumable: false });
  await next.run;
});

test("stopping an acknowledged turn retains its native resume key and large local fallback keeps both ends", async () => {
  const client = io(),
    store = await open(client);
  const a = await ask(store, "Keep the overview");
  client.calls[0].resolve(answer("START" + "x".repeat(30000) + "END"));
  await a.run;
  const b = await ask(store, "pending");
  await store.stop(store.active.id);
  await b.run;
  const c = await ask(store, "continue");
  assert.equal(client.calls[2].job.resume, client.calls[1].job.id);
  await store.stop(store.active.id);
  await c.run;
  store.edit({ readOnly: true });
  const d = await ask(store, "after permission change");
  const { prompt, resume } = client.calls[3].job;
  assert.equal(resume, undefined);
  assert.match(prompt, /Keep the overview/);
  assert.match(prompt, /START/);
  assert.match(prompt, /END/);
  assert.ok(prompt.length < 24100);
  client.calls[3].resolve(answer("ok"));
  await d.run;
});

test("steer targets one turn, keeps pending questions ephemeral and never automatically retries a refused steer", async () => {
  const client = io(),
    control = [];
  client.control = async (id, action) => {
    control.push({ id, action });
    if (action.text === "refuse") throw Error("closed");
  };
  const store = await open(client);
  const { run } = await ask(store, "draft");
  const { job, report, resolve } = client.calls[0];
  report({ signal: { kind: "live", model: "sample", reused: false } });
  store.edit({ draft: "include checks" });
  await store.steer();
  assert.deepEqual(control[0], { id: job.id, action: { kind: "steer", text: "include checks" } });
  assert.deepEqual(store.active.turns[0].additions, ["include checks"]);
  assert.equal(store.active.queue.length, 0);
  report({
    signal: {
      kind: "prompt",
      token: 2,
      action: "question",
      reason: "private challenge",
      detail: "TOKEN=fake_value",
      questions: [{ question: "Choose", options: ["One", "Two"] }],
    },
  });
  assert.ok(!store.active.turns[0].prompts[0].detail.includes("fake_value"));
  await store.flush();
  assert.ok(!client.books.get(loc.directory).data.includes("private challenge"));
  await store.reply(job.id, 1, true, ["One"]);
  assert.equal(control.length, 1);
  await store.reply(job.id, 2, true, ["Two"]);
  assert.equal(control.length, 2);
  store.edit({ draft: "refuse" });
  await store.steer();
  assert.equal(store.active.draft, "refuse");
  assert.equal(client.calls.length, 1);
  resolve(answer("done"));
  await run;
  assert.deepEqual(store.active.turns[0].additions, ["include checks"]);
  assert.equal(store.active.turns[0].prompts, undefined);
});

test("desktop index writes new bodies once, pages earlier conversations, searches and shares forks", async () => {
  const client = io(),
    saved = new Map(),
    writes = [];
  const save = client.save;
  client.save = async (root, revision, data, pages) => {
    writes.push(pages.length);
    for (const turn of pages) saved.set(turn.id, structuredClone(turn));
    return save(root, revision, data);
  };
  client.page = async (_, keys) => keys.map((k) => structuredClone(saved.get(k)));
  client.search = async (_, keys, q) => keys.filter((k) => saved.get(k).answer.includes(q));
  const store = await open(client);
  for (let i = 0; i < 14; i++) {
    const { run } = await ask(store, "ask " + i);
    client.calls[i].resolve(answer("output-" + i + " " + "x".repeat(4000)));
    await run;
  }
  assert.equal(
    writes.reduce((a, b) => a + b),
    14,
  );
  store.edit({ draft: "still typing" });
  await store.flush();
  assert.equal(writes.at(-1), 0);
  assert.ok(!client.books.get(loc.directory).data.includes("output-"));
  const restored = await open(client);
  assert.equal(restored.active.turns.filter((t) => t.archived).length, 2);
  assert.equal((await restored.searchHistory("output-0")).length, 1);
  assert.match(restored.active.turns.at(-1).answer, /output-13/);
  await restored.hydrate(restored.active.id, true);
  assert.match(restored.active.turns[0].answer, /output-0/);
  restored.fork(4);
  await restored.flush();
  assert.equal(writes.at(-1), 0);
  assert.equal(restored.active.turns.length, 5);
  const fork = restored.active.id;
  restored.remove(fork, loc, "codex");
  await restored.flush();
  assert.notEqual(restored.active.id, fork);
  assert.match(restored.active.turns.at(-1).answer, /output-13/);
  assert.equal(restored.active.turns.filter((t) => t.archived).length, 2);
});

test("v1 migration retries safely after a rejected index write and does not replace missing pages", async () => {
  const first = io(),
    store = await open(first);
  const { run } = await ask(store, "old");
  first.calls[0].resolve(answer("legacy answer"));
  await run;
  const legacy = first.books.get(loc.directory).data;
  const save = first.save;
  let reject = true;
  first.page = async () => [];
  first.save = async (root, rev, data, pages) => {
    if (reject) throw Error("conflict");
    assert.equal(pages.length, 1);
    return save(root, rev, data);
  };
  const restored = await open(first);
  restored.edit({ draft: "typing" });
  await restored.flush();
  assert.equal(first.books.get(loc.directory).data, legacy);
  reject = false;
  restored.retrySave();
  await restored.flush();
  assert.equal(JSON.parse(first.books.get(loc.directory).data).version, 2);
  const missing = await open(first);
  assert.ok(missing.get().error);
  await missing.send();
  assert.equal(first.calls.length, 1);
});

test("an accepted steer arriving after the result is saved with the original turn", async () => {
  const client = io(),
    store = await open(client);
  let accept;
  client.control = () =>
    new Promise((resolve) => {
      accept = resolve;
    });
  const { run } = await ask(store, "draft");
  client.calls[0].report({ signal: { kind: "live", model: "sample", reused: false } });
  store.edit({ draft: "include checks" });
  const steer = store.steer();
  client.calls[0].resolve(answer("done"));
  await new Promise((resolve) => setImmediate(resolve));
  accept();
  await Promise.all([steer, run]);
  const restored = await open(client);
  assert.deepEqual(restored.active.turns[0].additions, ["include checks"]);
  assert.equal(restored.active.turns[0].status, "complete");
});

test("a busy writer never resends the prompt, and explicit retry resumes the saved native session", async () => {
  const client = io(),
    store = await open(client);
  const first = await ask(store, "Inspect the project");
  client.calls[0].resolve(answer("Previous response"));
  await first.run;
  const next = await ask(store, "Create README.md");
  const second = client.calls[1];
  assert.equal(second.job.resume, client.calls[0].job.id);
  second.report({ signal: { kind: "writerWait" } });
  assert.equal(store.active.turns.at(-1).writerWait, true);
  second.resolve({ ...answer(""), success: false, resumeError: "busy" });
  await next.run;
  await store.flush();
  const restored = await open(client);
  const turn = restored.active.turns.at(-1);
  assert.equal(turn.status, "failed");
  assert.ok(turn.error && !turn.writerWait);
  assert.equal(restored.active.resume, second.job.id);
  assert.equal(client.calls.length, 2);
  const retry = restored.retry(turn);
  await restored.flush();
  const third = client.calls[2];
  assert.equal(third.job.resume, second.job.id);
  assert.doesNotMatch(third.job.prompt, /Previous response/);
  third.resolve(answer("Created README.md"));
  await retry;
  assert.equal(restored.active.turns.at(-1).status, "complete");
});

test("activity opens exact paths and diagnostics without exposing sensitive files or executing commands", async () => {
  const { cleanStep, stepFiles, validSteps } = await import("../src/lib/workbench/timeline.ts");
  const step = cleanStep(
    command({
      paths: ["docs/a, b.md", ".env", "source/config.ts"],
      input: "a, b.md, .env, config.ts",
    }),
    (v) => v,
  );
  assert.ok(validSteps([step]));
  assert.ok(!validSteps([command({ paths: [false] })]));
  assert.deepEqual(stepFiles(step), [{ path: "docs/a, b.md" }, { path: "source/config.ts" }]);
  assert.deepEqual(stepFiles(command({ kind: "read", title: "cat src/server.ts" })), [
    { path: "src/server.ts" },
  ]);
  assert.deepEqual(stepFiles(command({ kind: "read", title: "cat .env" })), []);
  assert.deepEqual(stepFiles(command({ kind: "read", title: "cat a.ts; type b.ts" })), []);
  assert.deepEqual(
    stepFiles(
      command({
        output:
          "src/server.ts:7:3 error\n  at connect (src/server.ts:7:3)\nC:\\repo\\a.ts:8:1\n.env:2:0",
      }),
    ),
    [
      { path: "src/server.ts", line: 7 },
      { path: "C:\\repo\\a.ts", line: 8 },
    ],
  );
});

test("directory locks keep the last resume key, and a lost resume connection keeps the new one", async () => {
  const client = io();
  const store = await open(client);
  const initial = await ask(store, "Inspect");
  client.calls[0].resolve(answer("Found configuration"));
  await initial.run;
  const original = client.run;
  client.run = async () => {
    throw Error("该目录已有会话正在写入，请稍后重试或选择其他工作目录。");
  };
  await (
    await ask(store, "Write documentation")
  ).run;
  assert.equal(store.active.resume, client.calls[0].job.id);
  client.run = original;
  const retry = store.retry(store.active.turns.at(-1));
  await store.flush();
  const second = client.calls[1];
  assert.equal(second.job.resume, client.calls[0].job.id);
  second.resolve({ ...answer(""), success: false, resumeError: "interrupted" });
  await retry;
  assert.equal(store.active.turns.at(-1).status, "failed");
  assert.equal(store.active.resume, second.job.id);
  assert.equal(client.calls.length, 2);
});

test("changing to auto applies on the next turn and never replays drafts under wider access", async () => {
  const client = io(),
    store = await open(client);
  const first = await ask(store, "review");
  const start = client.calls[0];
  assert.equal(start.job.access, "ask");
  assert.equal(start.job.readOnly, false);
  store.edit({ draft: "queued" });
  await store.send();
  store.setAccess("auto");
  assert.equal(store.active.draft, "queued");
  assert.equal(store.active.queue.length, 0);
  assert.equal(start.job.access, "ask");
  start.resolve(answer("done"));
  await first.run;
  assert.equal(client.calls.length, 1);
  const next = await ask(store, "continue");
  assert.equal(client.calls[1].job.resume, start.job.id);
  assert.equal(client.calls[1].job.access, "auto");
  client.calls[1].resolve(answer("ok"));
  await next.run;
  store.setAccess("full");
  await store.flush();
  assert.equal((await open(client)).active.access, "ask");
  store.fork(0);
  assert.equal(store.active.access, "ask");
  store.setAccess("full");
  store.create(tree, "codex");
  assert.equal(store.active.access, "ask");
  store.choose("claude", tree);
  assert.equal(store.active.access, undefined);
});
test("context is per turn and model, survives reload, decreases on compaction and clears on missing window", async () => {
  const { contextUsage } = await import("../src/lib/workbench/threads.ts");
  const client = io(),
    store = await open(client);
  store.edit({ settings: { model: "qa-1", effort: "" } });
  const first = await ask(store, "go");
  const current = client.calls[0];
  const usage = (used, window) =>
    current.report({
      signal: { kind: "usage", used, window },
      text: "",
      elapsedMs: 18,
      stream: "stdout",
    });
  usage(198000, 200000);
  assert.equal(contextUsage(store.active).percent, 99);
  usage(84000, 200000);
  assert.equal(contextUsage(store.active).percent, 42);
  usage(3500, null);
  assert.equal(contextUsage(store.active), undefined);
  usage(35, 70);
  current.resolve(answer("done"));
  await first.run;
  const restored = await open(client);
  assert.equal(contextUsage(restored.active).percent, 50);
  restored.fork(0);
  assert.equal(contextUsage(restored.active), undefined);
  store.edit({ settings: { model: "qa-2", effort: "" } });
  assert.equal(contextUsage(store.active), undefined);
  store.create(tree, "codex");
  assert.equal(contextUsage(store.active), undefined);
});
test("workspace search reads matching summaries and archived pages without changing selection", async () => {
  const { searchProject } = await import("../src/lib/workbench/threads.ts");
  const client = io(),
    store = await open(client);
  const first = await ask(store, "order review");
  client.calls[0].resolve(answer("ok"));
  await first.run;
  const id = store.active.id;
  store.create(tree, "codex");
  const copy = structuredClone(store.get().threads);
  copy[1].turns[0].archived = true;
  client.search = async (root, keys, needle) => {
    assert.equal(root, loc.directory);
    assert.equal(needle, "archived");
    return keys;
  };
  assert.deepEqual(
    (await searchProject(client, loc.directory, "archived", copy)).map((t) => t.id),
    [id],
  );
  assert.notEqual(store.active.id, id);
  assert.equal((await searchProject(client, "/empty", "order")).length, 0);
});
test("step-only output includes the exit code once and omits assistant summaries", async () => {
  const { executionLog } = await import("../src/lib/workbench/timeline.ts");
  const rows = [
    { kind: "message", title: "summary" },
    { kind: "command", title: "run", output: "PASS", exitCode: 0 },
  ];
  const body = executionLog(rows);
  assert.match(body, /PASS\n[^\n]*0/);
  assert.doesNotMatch(body, /summary/);
  assert.equal(executionLog([rows[0]]), "");
  assert.equal(executionLog([], "diagnosis", "diagnosis"), "diagnosis");
});

test("a lost one-time grant reply cannot approve the same action again", async () => {
  const client = io(),
    grants = [];
  client.control = async (id, action) => {
    grants.push({ id, action });
    throw Error("Connection lost");
  };
  const store = await open(client);
  store.setAccess("auto");
  const { run } = await ask(store, "inspect");
  const { job, report, resolve } = client.calls[0];
  report({
    signal: {
      kind: "prompt",
      token: 2,
      action: "review",
      detail: JSON.stringify({ type: "command", command: "git status", cwd: loc.directory }),
      reason: "check scope",
      questions: [],
    },
  });
  store.setAccess("ask");
  assert.equal(store.active.turns[0].prompts[0].detail, "git status\n" + loc.directory);
  assert.equal(store.active.turns[0].runningAccess, "auto");
  assert.equal(store.active.access, "ask");
  await store.reply(job.id, 2, true, []);
  await store.reply(job.id, 2, true, []);
  assert.equal(grants.length, 1);
  assert.match(store.get().error, /Connection lost/);
  assert.equal(store.active.turns[0].prompts.length, 0);
  resolve(answer("done"));
  await run;
  assert.equal(store.active.turns[0].runningAccess, undefined);
});

test("loading a conversation cannot submit later edits, attachments or permissions", async () => {
  const client = io();
  const seed = await open(client);
  client.page = async () => [];
  const first = await ask(seed, "first");
  client.calls[0].resolve(answer("body"));
  await first.run;
  const body = seed.active.turns[0];
  const snapshot = client.books.get(loc.directory);
  const jobs = [];
  client.run = async (job) => {
    jobs.push(job);
    return answer("ok");
  };
  for (const change of [
    (s) => s.edit({ draft: "still typing" }),
    (s) => s.attach({ title: "private.md", text: "new data", page: "files" }),
    (s) => s.setAccess("full"),
    (s) => s.edit({ settings: { model: "other", effort: "" } }),
    (s) => s.show(false),
    null,
  ]) {
    client.books.set(loc.directory, snapshot);
    const page = Promise.withResolvers();
    client.page = () => page.promise;
    const store = new ThreadStore(loc.directory, client);
    store.configure([loc, tree], agents);
    store.show(true);
    const loading = store.load(loc, "codex");
    await Promise.resolve();
    assert.equal(store.active.turns[0].archived, true);
    store.edit({ draft: "original" });
    const sending = store.send();
    if (change) change(store);
    const draft = store.active.draft;
    page.resolve([body]);
    await Promise.all([loading, sending, store.flush()]);
    assert.equal(jobs.length, change ? 0 : 1);
    assert.equal(store.active.draft, change ? draft : "");
  }
});

test("full access upgrades a waiting writer before dispatch without replaying or losing inputs", async () => {
  const client = io(),
    store = await open(client);
  const first = await ask(store, "lock");
  store.create(loc, "codex");
  store.attach({ title: "a.txt", text: "keep content", page: "files" });
  const second = await ask(store, "waiting");
  await ask(store, "next");
  store.edit({ draft: "draft" });
  store.setAccess("full");
  assert.equal(store.active.turns[0].status, "waiting");
  assert.equal(store.active.turns[0].runningAccess, "full");
  client.calls[0].resolve(answer("done"));
  await first.run;
  assert.equal(client.calls[1].job.access, "full");
  assert.match(client.calls[1].job.prompt, /keep content/);
  client.calls[1].resolve(answer("done"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.calls[2].job.access, "full");
  assert.match(client.calls[2].job.prompt, /next/);
  client.calls[2].resolve(answer("done"));
  await second.run;
  assert.equal(store.active.draft, "draft");
});

test("confirmed interruption continues the same native session once, ahead of the queue, including during startup", async () => {
  for (const ready of [true, false]) {
    const client = io(),
      store = await open(client);
    const { run } = await ask(store, "original instruction");
    const first = client.calls[0];
    const live = () => first.report({ signal: { kind: "live", model: "model", reused: false } });
    let stops = 0;
    client.cancel = async (id) => {
      assert.equal(id, first.job.id);
      stops++;
    };
    if (ready) live();
    await ask(store, "queued");
    store.edit({ draft: "not sent" });
    store.setAccess("full");
    if (!ready) {
      assert.equal(stops, 0);
      live();
    }
    store.setAccess("full");
    assert.equal(stops, 1);
    assert.equal(store.active.turns[0].switchingAccess, true);
    assert.equal(client.calls.length, 1);
    assert.equal((await open(client)).active.access, "ask");
    first.resolve({ ...answer(""), success: false, cancelled: true, interruptionConfirmed: true });
    await new Promise((resolve) => setImmediate(resolve));
    const next = client.calls[1];
    assert.equal(next.job.thread, first.job.thread);
    assert.equal(next.job.resume, first.job.id);
    assert.equal(next.job.access, "full");
    assert.equal(next.job.readOnly, false);
    assert.doesNotMatch(next.job.prompt, /original instruction|queued|not sent/);
    assert.equal(store.active.turns.at(-1).runningAccess, "full");
    next.resolve(answer("done"));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(client.calls[2].job.resume, next.job.id);
    assert.equal(client.calls[2].job.access, "full");
    assert.match(client.calls[2].job.prompt, /queued/);
    client.calls[2].resolve(answer("done"));
    await run;
    assert.equal(store.active.draft, "not sent");
    assert.equal(store.active.queue.length, 0);
    assert.equal((await open(client)).active.access, "ask");
  }
});

test("manual stop, lost interruption, missing resume and changed branches prevent automatic continuation", async () => {
  for (const reason of ["manual", "unknown", "missing", "branch"]) {
    const client = io(),
      store = await open(client);
    client.cancel = async () => {};
    const { run } = await ask(store, "initial");
    client.calls[0].report({ signal: { kind: "live", model: "demo", reused: false } });
    await ask(store, "queued");
    store.setAccess("full");
    if (reason === "manual") await store.stop(store.active.id);
    if (reason === "branch") store.configure([{ ...loc, branch: "other" }], agents);
    client.calls[0].resolve({
      ...answer(""),
      success: false,
      cancelled: true,
      interruptionConfirmed: reason !== "unknown",
      resumable: reason !== "missing",
    });
    await run;
    assert.equal(client.calls.length, 1, reason);
    assert.equal(store.active.draft, "queued", reason);
    if (reason !== "branch") assert.equal(store.active.access, "ask");
    if (["missing", "unknown"].includes(reason))
      assert.match(store.active.turns[0].error, /未自动续做/);
  }
});

test("revoking access cancels a waiting writer and restores messages and attachments in order", async () => {
  const client = io(),
    store = await open(client);
  const first = await ask(store, "hold directory");
  store.create(loc, "codex");
  store.setAccess("full");
  store.attach({ title: "file.md", text: "original data", page: "files" });
  const second = await ask(store, "waiting");
  assert.equal(store.active.turns[0].status, "waiting");
  store.edit({ draft: "queued" });
  await store.send();
  store.edit({ draft: "typing" });
  store.setAccess("ask");
  assert.equal(store.active.draft, "waiting\nqueued\ntyping");
  assert.equal(store.active.attachments[0].text, "original data");
  await second.run;
  assert.equal(store.active.turns[0].status, "stopped");
  client.calls[0].resolve(answer("ok"));
  await first.run;
  assert.equal(client.calls.length, 1);
});

test("a change in access during initial persistence cannot dispatch the old policy", async () => {
  const client = io(),
    store = await open(client);
  store.setAccess("full");
  const jobs = [];
  client.run = async (job) => {
    jobs.push(job);
    return answer("ok");
  };
  store.edit({ draft: "write change" });
  const sending = store.send();
  store.setAccess("ask");
  await sending;
  assert.deepEqual(jobs, []);
  assert.equal(store.active.draft, "write change");
});

test("a stale branch keeps the draft and new conversations use the checked-out branch", async () => {
  const client = io(),
    store = await open(client);
  const jobs = [];
  client.run = async (job) => {
    jobs.push(job);
    return answer("ok");
  };
  const old = store.active.id;
  store.edit({ draft: "original" });
  store.configure([{ ...loc, branch: "new-branch" }, tree], agents);
  await store.send();
  assert.equal(jobs.length, 0);
  assert.equal(store.active.draft, "original");
  assert.ok(store.get().error);
  store.create(loc, "codex");
  assert.notEqual(store.active.id, old);
  assert.equal(store.active.branch, "new-branch");
  store.edit({ draft: "next" });
  await store.send();
  assert.equal(jobs[0].branch, "new-branch");
});

test("a branch change during a directory wait restores the unsent message and its attachments", async () => {
  const client = io(),
    store = await open(client);
  const first = await ask(store, "hold");
  store.create(loc, "codex");
  store.attach({ title: "input.txt", text: "body", page: "files" });
  const second = await ask(store, "waiting");
  store.edit({ draft: "later" });
  store.configure([{ ...loc, branch: "other" }], agents);
  client.calls[0].resolve(answer("done"));
  await Promise.all([first.run, second.run]);
  assert.equal(client.calls.length, 1);
  assert.equal(store.active.draft, "waiting\nlater");
  assert.equal(store.active.attachments[0].text, "body");
  assert.equal(store.active.turns[0].status, "failed");
});

test("an archived failure cannot retry its abbreviated prompt before the full body loads", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "question".repeat(50));
  client.calls[0].resolve({ ...answer(""), success: false, stderr: "failure" });
  await run;
  const turn = store.active.turns[0];
  assert.equal(store.canRetry(turn), true);
  const header = { ...turn, prompt: turn.prompt.slice(0, 70), archived: true };
  assert.equal(store.canRetry(header), false);
});

test("switching conversations cannot submit a second decision during an approval", async () => {
  const client = io();
  const decision = Promise.withResolvers();
  const requests = [];
  client.control = async (id, action) => {
    requests.push([id, action]);
    return decision.promise;
  };
  const store = await open(client);
  store.setAccess("auto");
  const original = store.active.id;
  const { run } = await ask(store, "read project");
  const { job, report, resolve } = client.calls[0];
  const prompt = {
    kind: "prompt",
    token: 7,
    action: "review",
    detail: "git status",
    reason: "scope",
    questions: [],
  };
  report({ signal: prompt });
  const approving = store.reply(job.id, 7, true, []);
  store.create(tree, "codex");
  store.select(original);
  const repeated = store.reply(job.id, 7, false, []);
  assert.equal(requests.length, 1);
  assert.equal(store.active.turns[0].prompts[0].submitting, true);
  report({ signal: { ...prompt, token: 8 } });
  decision.resolve();
  await Promise.all([approving, repeated]);
  assert.deepEqual(
    store.active.turns[0].prompts.map((p) => p.token),
    [8],
  );
  resolve(answer("granted"));
  await run;
});

test("command totals reflect the last update per ID even for concurrent identical commands", async () => {
  const { summarizeSteps, commandTitle, cleanStep } =
    await import("../src/lib/workbench/timeline.ts");
  const rows = [0, null, 0, 0, 1, 0, 0, 1, 1, 0].map((exitCode, i) =>
    command({
      id: i + 1,
      exitCode,
      state: exitCode === null ? "running" : exitCode ? "failed" : "done",
    }),
  );
  const other = { noMatch: 0, different: 0, declined: 0 };
  assert.deepEqual(summarizeSteps(rows), {
    total: 10,
    running: 1,
    done: 6,
    failed: 3,
    stopped: 0,
    ...other,
  });
  for (const [state, exitCode, done, failed, stopped] of [
    ["done", 0, 7, 3, 0],
    ["failed", 101, 6, 4, 0],
    ["stopped", null, 6, 3, 1],
  ]) {
    const last = command({ id: 2, state, exitCode });
    assert.deepEqual(summarizeSteps([...rows, last, last]), {
      total: 10,
      running: 0,
      done,
      failed,
      stopped,
      ...other,
    });
  }
  const ps = (script) =>
    commandTitle(
      command({
        title:
          'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -Command "' +
          script +
          '"',
      }),
    );
  assert.equal(ps("Get-ChildItem; node --test tests/*.test.mjs"), "检查项目并运行 Node 测试");
  assert.equal(ps("Get-ChildItem; ./build.ps1"), "Get-ChildItem; ./build.ps1");
  assert.equal(ps("Get-Content src\\threads.ts"), "读取 threads.ts");
  assert.equal(ps("git status"), "git status");
  assert.equal(
    ps("Get-ChildItem; Write-Output 'node --test'"),
    "Get-ChildItem; Write-Output 'node --test'",
  );
  assert.equal(
    commandTitle(command({ title: "/bin/zsh -lc 'pnpm test:backend'" })),
    "运行 Rust 后端测试",
  );
  const action = cleanStep(command({ action: "search", input: "workbench" }), (v) => v);
  assert.equal(action.kind, "command");
  assert.equal(commandTitle(action), "搜索 workbench");
  assert.equal(
    commandTitle(command({ action: "listFiles", input: "project/src" })),
    "列出目录 src",
  );
});

test("only unambiguous probes without errors get neutral results, with original codes and counts", async () => {
  const { stepOutcome, summarizeSteps, executionLog, validSteps } =
    await import("../src/lib/workbench/timeline.ts");
  const fail = (title, fields = {}) => command({ title, exitCode: 1, state: "failed", ...fields });
  const rows = [
    fail("pwsh.exe -NoProfile -Command 'rg -n missing src'"),
    fail("/usr/bin/bash -lc 'git grep nonexistent'"),
    fail("git ls-remote --exit-code origin refs/heads/gone", { exitCode: 2 }),
    fail("git -C repo diff --exit-code -- file.txt", {
      output: "diff --git a/file.txt b/file.txt\n-old\n+new",
    }),
    fail("git diff --quiet"),
    fail("rg private", { commandIssue: "declined" }),
    fail("rg name", { state: "stopped", exitCode: 130 }),
    fail("rg missing", { commandIssue: "error" }),
    fail("rg missing", { output: "access denied" }),
  ].map((row, id) => ({ ...row, id }));
  assert.ok(validSteps(rows));
  assert.ok(!validSteps([fail("rg missing", { commandIssue: "guess" })]));
  assert.deepEqual(summarizeSteps([rows[0], ...rows]), {
    total: 9,
    running: 0,
    done: 0,
    noMatch: 3,
    different: 2,
    declined: 1,
    stopped: 1,
    failed: 2,
  });
  assert.match(executionLog(rows), /没有匹配结果\n退出码 1/);
  assert.match(executionLog(rows), /检测到差异\n退出码 1/);
  for (const item of [
    fail("rg missing | node --test"),
    fail("rg missing; cargo test"),
    fail("rg missing && exit 1"),
    fail("rg missing", { truncated: true }),
    fail("rg missing", { summaryOnly: true }),
    fail("rg missing", { exitCode: 2 }),
    fail("git diff -- --quiet"),
    fail("git diff --check --exit-code"),
    fail("git diff --quiet", { output: "fatal: no repository" }),
    fail("git ls-remote --exit-code origin refs/heads/bad"),
    fail("pnpm test"),
    fail("Write-Output 'rg nope'"),
    fail("git diff --exit-code; pnpm test"),
    fail("node script.js", { action: "search" }),
  ])
    assert.equal(stepOutcome(item), "failed", item.title);
});

test("Windows wrapper, pnpm dependency read denial and other command errors remain actionable", async () => {
  const { commandTitle, stepOutcome, commandDiagnostic, pnpmReadError, cleanStep } =
    await import("../src/lib/workbench/timeline.ts");
  const windows = '"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command ';
  const prefix =
    "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; ";
  const script = "@'\nimport 'lossless-json'\n'@ | node --input-type=module";
  const path =
    "C:\\Temp\\repo\\node_modules\\.pnpm\\lossless-json@4.3.4\\node_modules\\lossless-json\\lib\\esm\\types.js";
  const title = windows + '"' + prefix + script + '"';
  const row = command({
    title,
    state: "failed",
    exitCode: 1,
    output: "node:fs:561\nError: EPERM: operation not permitted, open '" + path + "'",
  });
  assert.equal(commandTitle(row), "运行 Node.js 脚本");
  assert.equal(stepOutcome(row), "failed");
  assert.equal(commandDiagnostic(row), "EPERM · 无法读取 pnpm 依赖");
  assert.equal(
    pnpmReadError({
      ...row,
      output: "code: 'EPERM',\n syscall: 'open',\n path: '" + path.replaceAll("\\", "\\\\") + "'",
    }),
    "EPERM",
  );
  assert.equal(
    pnpmReadError({
      ...row,
      output: "Error: EPERM: operation not permitted, unlink '" + path + "'",
    }),
    undefined,
  );
  assert.equal(pnpmReadError({ ...row, state: "done", exitCode: 0 }), undefined);
  assert.equal(
    pnpmReadError({
      ...row,
      output: "Error: EPERM: operation not permitted, open 'C:\\Temp\\file'",
    }),
    undefined,
  );
  assert.equal(
    commandTitle({ ...row, title: windows + '"' + prefix + 'git status"' }),
    "git status",
  );
  assert.equal(
    commandTitle({ ...row, title: windows.replace("-Command", "-EncodedCommand") + "YXNk" }),
    "执行 PowerShell 脚本",
  );
  assert.equal(
    stepOutcome({ ...row, title: windows + '"' + prefix + 'rg nope"', output: "" }),
    "noMatch",
  );
  assert.equal(
    commandDiagnostic({ ...row, output: "CommandNotFoundException" }),
    "找不到命令，请检查安装和 PATH",
  );
  assert.equal(
    commandDiagnostic({ ...row, output: "No such file or directory" }),
    "找不到文件或目录",
  );
  assert.equal(commandDiagnostic({ ...row, output: "Access is denied." }), "访问被拒绝");
  assert.equal(commandDiagnostic({ ...row, output: "ParserError" }), "PowerShell 语法错误");
  assert.equal(
    commandDiagnostic({ ...row, output: "running scripts is disabled" }),
    "PowerShell 执行策略阻止了脚本",
  );
  assert.equal(commandDiagnostic({ ...row, output: "command timed out" }), "操作超时");
  assert.equal(commandDiagnostic(cleanStep({ ...row, title: "cat .env" }, (s) => s)), "");
});

test("only model recovery ends a retry group and history preserves the ordered notifications", async () => {
  const { groupSteps, retryProgress, executionLog } =
    await import("../src/lib/workbench/timeline.ts");
  const client = io(),
    store = await open(client);
  client.control = async () => assert.fail("must not steer during reconnect");
  const { run } = await ask(store, "inspect");
  const { report, resolve } = client.calls[0];
  report({ signal: { kind: "live", model: "sample", reused: false } });
  const rows = [2, 3, 4, 5].map((n) =>
    command({
      id: n,
      kind: "retry",
      state: "done",
      retryGroup: 2,
      output: "Reconnecting... " + n + "/5 (network)",
      title: "",
    }),
  );
  for (const step of rows) report({ step });
  report({ step: command({ id: 6, output: "local output" }) });
  assert.equal(store.active.turns.at(-1).reconnecting, 2);
  store.edit({ draft: "draft" });
  await store.steer();
  assert.equal(store.active.draft, "draft");
  assert.equal(retryProgress(rows[3]), "5/5");
  for (const output of ["", "timeout 5/5", "Reconnecting 6/5", "Reconnecting 2/0"])
    assert.equal(retryProgress(command({ output })), "");
  report({ signal: { kind: "retryEnd" } });
  assert.equal(store.active.turns.at(-1).reconnecting, undefined);
  const later = { ...rows[0], id: 7, retryGroup: 7 };
  report({ step: later });
  assert.equal(store.active.turns.at(-1).reconnecting, 7);
  resolve({ ...answer("done"), steps: [...rows, later] });
  await run;
  assert.equal(client.calls.length, 1);
  const saved = (await open(client)).active.turns[0];
  assert.equal(saved.reconnecting, undefined);
  assert.deepEqual(
    groupSteps(saved.steps).map((s) => s.length),
    [4, 1],
  );
  assert.equal(executionLog(saved.steps).match(/Reconnecting/g).length, 5);
});

test("crash checkpoints preserve only completed summaries, restore drafts and check once without a send", async () => {
  const client = io(),
    store = await open(client);
  store.setAccess("full");
  store.attach({ title: "file.txt", text: "transient attachment", page: "files" });
  const { run } = await ask(store, "inspect");
  const { report, job, resolve } = client.calls[0];
  report({
    step: command({
      title: "echo private-script",
      output: "transient attachment",
      state: "done",
      exitCode: 0,
    }),
  });
  report({ step: command({ id: 2, output: "not done" }) });
  report({ step: command({ id: 3, kind: "message", output: "interim", state: "done" }) });
  report({
    step: command({
      id: 4,
      kind: "retry",
      state: "done",
      title: "",
      output: "Reconnecting 2/5 token=hidden",
      retryGroup: 4,
    }),
  });
  await new Promise((r) => setTimeout(r, 135));
  await ask(store, "queued");
  const snap = client.books.get(loc.directory);
  assert.doesNotMatch(
    snap.data,
    /private-script|transient attachment|not done|interim|hidden|reconnecting|full/,
  );
  const reopened = io();
  reopened.books.set(loc.directory, snap);
  let done,
    checks = 0;
  reopened.check = async (...args) => {
    assert.deepEqual(args, [job.thread, job.id, job.directory]);
    checks++;
    return new Promise((r) => {
      done = r;
    });
  };
  const restore = new ThreadStore(loc.directory, reopened);
  restore.configure([loc], agents);
  const loading = restore.load(loc, "codex");
  await new Promise((r) => setImmediate(r));
  assert.equal(restore.active.turns[0].checking, true);
  assert.deepEqual(
    restore.active.turns[0].steps.map((s) => s.id),
    [1, 4],
  );
  assert.equal(restore.active.draft, "queued");
  assert.equal(restore.active.access, "ask");
  await restore.send();
  await restore.checkResult(job.thread);
  done({ status: "complete", answer: "verified token=secret", elapsedMs: 200, error: "" });
  await loading;
  const other = await open(reopened);
  assert.equal(other.active.turns.length, 1);
  assert.equal(other.active.turns[0].status, "complete");
  assert.equal(other.active.resume, job.id);
  assert.doesNotMatch(other.active.turns[0].answer, /secret/);
  assert.equal(other.active.queue.length, 0);
  assert.equal(other.active.draft, "queued");
  assert.equal(reopened.calls.length, 0);
  assert.equal(checks, 1);
  await store.stop(job.thread);
  resolve(answer("stop"));
  await run;
});

test("inconclusive checks never adopt a different directory, replay or archive an unknown result", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "read");
  const { job, report, resolve } = client.calls[0];
  report({ signal: { kind: "recovering" } });
  report({ signal: { kind: "unconfirmed" } });
  resolve({ ...answer(""), success: false });
  await run;
  assert.equal(store.active.turns[0].status, "unconfirmed");
  let checks = 0;
  client.check = async () => {
    checks++;
    return null;
  };
  const closed = new ThreadStore(loc.directory, client);
  closed.configure([tree], agents);
  await closed.load(loc, "codex");
  assert.equal(checks, 0);
  const other = await open(client);
  assert.equal(checks, 1);
  assert.equal(other.active.resume, undefined);
  assert.equal(other.canRetry(other.active.turns[0]), false);
  const pending = new Map();
  encodeThreads(other.get(), { known: new Set(), pending });
  assert.equal(pending.size, 0);
  client.check = async () => ({ status: "failed", error: "reported failure", answer: "" });
  await other.checkResult(job.thread);
  assert.equal(other.active.turns[0].status, "failed");
  assert.equal(client.calls.length, 1);
});

test("moving a queued item keeps attachments with it and steering consumes only the selected duplicate", async () => {
  const client = io(),
    store = await open(client),
    actions = [];
  let ack;
  client.control = (id, action) =>
    new Promise((resolve) => {
      actions.push({ id, action });
      ack = resolve;
    });
  const { run } = await ask(store, "initial");
  const first = client.calls[0];
  first.report({ signal: { kind: "live", model: "demo", reused: false } });
  await ask(store, "same");
  store.attach({ title: "file.md", text: "file content", page: "files" });
  await ask(store, "with file");
  await ask(store, "same");
  store.attach({ title: "draft.md", text: "draft content", page: "files" });
  store.edit({ draft: "unrelated" });
  const [one, withFile, three] = store.active.queue;
  store.moveQueued(withFile, 0);
  store.moveQueued(three, -1);
  store.moveQueued(one, 3);
  await store.steer(withFile);
  assert.deepEqual(store.active.queue, [withFile, one, three]);
  const pending = store.steer(three);
  await store.steer(one);
  store.moveQueued(three, 0);
  assert.deepEqual(store.active.queue, [withFile, one]);
  first.resolve(answer("complete"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.calls.length, 1);
  ack();
  await pending;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(actions, [{ id: first.job.id, action: { kind: "steer", text: "same" } }]);
  assert.deepEqual(store.active.turns[0].additions, ["same"]);
  assert.match(client.calls[1].job.prompt, /file content/);
  assert.doesNotMatch(client.calls[1].job.prompt, /draft content/);
  client.calls[1].resolve(answer("ok"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(client.calls[2].job.prompt, /same/);
  client.calls[2].resolve(answer("ok"));
  await run;
  assert.equal(store.active.draft, "unrelated");
  assert.equal(store.active.attachments[0].text, "draft content");
});

test("a lost queued steer returns to the draft once and is never sent as a new turn", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "initial");
  client.calls[0].report({ signal: { kind: "live", model: "demo", reused: false } });
  await ask(store, "urgent");
  store.edit({ draft: "draft" });
  let reject;
  client.control = () =>
    new Promise((_, fail) => {
      reject = fail;
    });
  const item = store.active.queue[0];
  const pending = store.steer(item);
  await store.flush();
  assert.equal((await open(client)).active.draft, "urgent\ndraft");
  reject(Error("lost"));
  await pending;
  await store.steer(item);
  client.calls[0].resolve(answer("done"));
  await run;
  assert.equal(store.active.draft, "urgent\ndraft");
  assert.equal(store.active.queue.length, 0);
  assert.equal(client.calls.length, 1);
});

test("an unacknowledged steer survives a restart as an unsent draft, never a queued instruction", async () => {
  const client = io(),
    store = await open(client);
  let reject,
    calls = 0;
  client.control = () =>
    new Promise((_, r) => {
      reject = r;
      calls++;
    });
  const { run } = await ask(store, "start");
  const { report, resolve } = client.calls[0];
  report({ signal: { kind: "live", model: "sample", reused: false } });
  store.edit({ draft: "check again" });
  const pending = store.steer();
  await store.flush();
  const restored = (await open(client)).active;
  assert.equal(restored.draft, "check again");
  assert.ok(restored.turns[0].steerUnconfirmed);
  store.edit({ draft: "extra" });
  await store.steer();
  reject(Error("transport closed"));
  await pending;
  resolve(answer("done"));
  await run;
  assert.equal(store.active.draft, "check again\nextra");
  assert.equal(store.active.queue.length, 0);
  assert.ok(store.active.turns[0].steerUnconfirmed);
  assert.equal(calls, 1);
  assert.equal(client.calls.length, 1);
});

test("file context stays queued and the ninth message stays recoverable", async () => {
  const client = io(),
    store = await open(client);
  client.control = async () => assert.fail("Unexpected steering request");
  const { run } = await ask(store, "inspect");
  const { report } = client.calls[0];
  assert.match(steerBlocked(store.active), /连接/);
  report({ signal: { kind: "live", model: "test", reused: false } });
  assert.equal(steerBlocked(store.active), "");
  store.attach({ title: "test.md", text: "transient attachment", page: "files" });
  store.edit({ draft: "message 1" });
  assert.match(steerBlocked(store.active), /文件/);
  await store.steer();
  await store.send();
  for (let i = 2; i <= 9; i++) await ask(store, "message " + i);
  assert.equal(store.active.queue.length, 8);
  assert.equal(store.active.draft, "message 9");
  store.dequeue(0, true);
  assert.equal(store.active.draft, "message 1\nmessage 9");
  assert.equal(store.active.attachments[0].text, "transient attachment");
  assert.equal(client.calls.length, 1);
  await store.stop(store.active.id);
  await run;
  assert.equal(store.active.queue.length, 0);
  assert.equal(store.active.draft.split("\n").length, 9);
});

test("a late checked result cannot override a changed project or an unrelated active conversation", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "inspect");
  const reopen = io();
  reopen.books.set(loc.directory, client.books.get(loc.directory));
  let finish;
  reopen.check = () =>
    new Promise((done) => {
      finish = done;
    });
  const next = new ThreadStore(loc.directory, reopen);
  next.configure([loc, tree], agents);
  const loading = next.load(loc, "codex");
  await new Promise((done) => setImmediate(done));
  const original = next.active.id;
  next.create(tree, "codex", true);
  next.edit({ draft: "other message" });
  next.configure([tree], agents);
  finish({ status: "complete", answer: "not here", error: "" });
  await loading;
  assert.equal(next.active.draft, "other message");
  assert.equal(next.active.turns.length, 0);
  const prior = next.get().threads.find((t) => t.id === original);
  assert.equal(prior.turns[0].status, "unconfirmed");
  assert.equal(prior.turns[0].answer, "");
  assert.equal(reopen.calls.length, 0);
  await next.flush();
  await store.stop(store.active.id);
  await run;
});

const clipboardImage = (name = "capture.png", type = "image/png") =>
  new File(["pixel"], name, { type });
const inlineImage =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

test("original and steered image previews survive until the last fork or handoff is removed", async () => {
  for (const removeOriginal of [true, false]) {
    const client = io();
    client.control = async () => {};
    const store = await open(client);
    const paste = () => store.pasteImages([clipboardImage()], async () => inlineImage);
    await paste();
    const { run } = await ask(store, "image");
    const call = client.calls[0];
    call.report({ signal: { kind: "live", model: "test", reused: false } });
    await paste();
    await store.steer();
    call.resolve(answer("ok"));
    await run;
    const original = store.active.id;
    const turn = store.active.turns[0].id;
    store.fork(0);
    const fork = store.active.id;
    store.handoff(original, "claude");
    const copy = store.active.id;
    for (const id of removeOriginal ? [original, fork] : [copy, fork]) {
      store.remove(id, loc, "codex");
      assert.equal(store.sentPictures(turn)[0].image, inlineImage);
      assert.equal(store.sentPictures(turn, 0)[0].image, inlineImage);
    }
    store.remove(removeOriginal ? copy : original, loc, "codex");
    assert.equal(store.sentPictures(turn), undefined);
    assert.equal(store.sentPictures(turn, 0), undefined);
    await store.flush();
  }
});

function checkoutReply(title, exitCode = 0) {
  return {
    ...answer("ok"),
    branch: "develop",
    steps: [
      {
        id: 0,
        kind: "command",
        state: exitCode ? "failed" : "done",
        title,
        exitCode,
        input: "",
        output: "",
        startedMs: 0,
        durationMs: 20,
        truncated: false,
      },
    ],
  };
}

test("a verified agent checkout follows HEAD and returns queued image and text for manual sending", async () => {
  for (const command of [
    '/bin/zsh -lc "git switch develop && git status --short --branch"',
    'powershell.exe -Command "git checkout -b develop"',
  ]) {
    const client = io(),
      store = await open(client);
    const id = store.active.id;
    const { run } = await ask(store, "switch to develop");
    await store.pasteImages([clipboardImage()], async () => inlineImage);
    await ask(store, "explain the screenshot");
    client.calls[0].resolve(checkoutReply(command));
    await run;
    assert.equal(store.active.branch, "develop");
    assert.equal(store.active.id, id);
    assert.equal(store.active.queue.length, 0);
    assert.equal(store.active.draft, "explain the screenshot");
    assert.equal(client.calls.length, 1);
    const sent = store.send();
    await store.flush();
    const second = client.calls[1];
    assert.equal(second.job.branch, "develop");
    assert.equal(second.job.resume, client.calls[0].job.id);
    assert.deepEqual(second.job.images, [inlineImage]);
    assert.match(second.job.prompt, /explain the screenshot/);
    second.resolve({ ...answer("done"), branch: "develop" });
    await sent;
  }
});

test("an external checkout needs an explicit decision and preserves the same conversation and draft", async () => {
  const client = io(),
    store = await open(client);
  const id = store.active.id;
  const { run } = await ask(store, "check project");
  store.continueOnBranch(id, "develop");
  client.calls[0].resolve(answer("ok"));
  await run;
  store.edit({ draft: "read this image" });
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  store.configure([{ ...loc, branch: "develop" }], agents);
  await store.send();
  assert.equal(client.calls.length, 1);
  store.continueOnBranch(id, "stale");
  assert.equal(store.active.branch, "release");
  store.continueOnBranch(id, "develop");
  assert.equal(store.get().error, "");
  assert.equal(store.active.id, id);
  assert.equal(store.active.draft, "read this image");
  assert.equal(store.active.turns.length, 1);
  assert.equal(client.calls.length, 1);
  const sent = store.send();
  await store.flush();
  assert.equal(client.calls[1].job.branch, "develop");
  assert.equal(client.calls[1].job.resume, client.calls[0].job.id);
  assert.deepEqual(client.calls[1].job.images, [inlineImage]);
  client.calls[1].resolve({ ...answer("ok"), branch: "develop" });
  await sent;
});

test("external or ambiguous changes never rebind a conversation or drain its queue", async () => {
  for (const reply of [
    checkoutReply("git status"),
    checkoutReply("git switch other"),
    checkoutReply("echo git switch develop"),
    checkoutReply("git checkout develop", 1),
    checkoutReply("git switch develop; git status"),
    {
      ...checkoutReply("git switch develop"),
      steps: [
        ...checkoutReply("git switch develop").steps,
        { ...checkoutReply("git switch other").steps[0], id: 1 },
      ],
    },
  ]) {
    const client = io(),
      store = await open(client);
    const { run } = await ask(store, "check");
    await ask(store, "later");
    client.calls[0].resolve(reply);
    await run;
    assert.equal(store.active.branch, "release");
    assert.equal(client.calls.length, 1);
    assert.equal(store.active.draft, "later");
  }
});

test("clipboard images use native inputs without leaking into history, follow-ups or other conversations", async () => {
  const client = io(),
    store = await open(client);
  const file = clipboardImage("original-private-name.png");
  await store.pasteImages([file], async () => inlineImage);
  await store.flush();
  assert.doesNotMatch(client.books.get(loc.directory).data, /base64|original-private-name/);
  const first = store.send();
  await store.flush();
  const { job, resolve } = client.calls[0];
  assert.deepEqual(job.images, [inlineImage]);
  assert.equal(store.active.attachments.length, 0);
  assert.equal(store.active.turns[0].prompt, "");
  assert.ok(store.active.title);
  assert.doesNotMatch(job.prompt, /base64|original-private-name/);
  assert.equal(store.sentPictures(job.id)[0].image, inlineImage);
  resolve(answer("Result " + inlineImage));
  await first;
  const saved = client.books.get(loc.directory).data;
  assert.doesNotMatch(saved, /iVBORw0|base64|original-private-name/);
  const pages = { known: new Set(), pending: new Map() };
  encodeThreads(store.get(), pages);
  assert.doesNotMatch(JSON.stringify([...pages.pending.values()]), /iVBORw0|base64/);
  assert.equal((await open(client)).sentPictures(job.id), undefined);
  const next = await ask(store, "next");
  assert.equal(client.calls[1].job.images, undefined);
  assert.doesNotMatch(client.calls[1].job.prompt, /base64/);
  client.calls[1].resolve(answer("done"));
  await next.run;
});

test("restoring a failed image-only turn preserves the draft and does not duplicate pictures", async () => {
  const client = io(),
    store = await open(client);
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  const run = store.send();
  await store.flush();
  client.calls[0].resolve({ ...answer(""), success: false });
  await run;
  const turn = store.active.turns[0];
  store.edit({ draft: "Explain this" });
  store.restoreInput(turn);
  store.restoreInput(turn);
  assert.equal(store.active.draft, "Explain this");
  assert.deepEqual(
    store.active.attachments.map((a) => a.image),
    [inlineImage],
  );
  await store.flush();
  const reopened = await open(client);
  assert.equal(reopened.active.attachments.length, 0);
  assert.equal(reopened.canRetry(reopened.active.turns[0]), false);
  await store.load(loc, "codex", true);
  assert.equal(store.sentPictures(turn.id), undefined);
  assert.equal(store.canRetry(store.active.turns[0]), false);
});

test("image-only and queued mixed steers belong to the active turn and stay out of the next request", async () => {
  const client = io(),
    store = await open(client),
    actions = [];
  client.control = async (id, action) => actions.push({ id, action });
  const { run } = await ask(store, "start");
  const { job, report, resolve } = client.calls[0];
  report({ signal: { kind: "live", model: "sample", reused: false } });
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  assert.equal(steerBlocked(store.active), "");
  await store.steer();
  assert.deepEqual(store.active.attachments, []);
  assert.equal(store.sentPictures(job.id), undefined);
  assert.equal(store.sentPictures(job.id, 0)[0].image, inlineImage);
  store.edit({ draft: "explain" });
  await store.pasteImages([clipboardImage(), clipboardImage()], async () => inlineImage);
  await store.send();
  const [item] = store.active.queue;
  await ask(store, "next");
  store.edit({ draft: "keep" });
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  const draft = store.active.attachments;
  await store.steer(item);
  await store.steer(item);
  assert.deepEqual(actions, [
    { id: job.id, action: { kind: "steer", text: "", images: [inlineImage] } },
    { id: job.id, action: { kind: "steer", text: "explain", images: [inlineImage, inlineImage] } },
  ]);
  assert.equal(store.active.draft, "keep");
  assert.equal(store.active.attachments, draft);
  assert.deepEqual(
    store.active.queue.map((q) => q.text),
    ["next"],
  );
  resolve(answer("done"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.calls[1].job.images, undefined);
  assert.doesNotMatch(client.calls[1].job.prompt, /base64/);
  client.calls[1].resolve(answer("next done"));
  await run;
  assert.equal(store.sentPictures(job.id, 1).length, 2);
  const saved = encodeThreads(store.get());
  assert.doesNotMatch(saved, /base64/);
  const { additions } = decodeThreads(saved).threads[0].turns[0];
  assert.match(additions[0], /图片 1/);
  assert.match(additions[1], /图片 2.*explain/);
  store.remove(store.active.id, loc, "codex");
  assert.equal(store.sentPictures(job.id, 1), undefined);
});

test("pending image-only steers block duplicates and restore the picture alongside newer edits", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "initial");
  const { report, resolve } = client.calls[0];
  report({ signal: { kind: "live", model: "demo", reused: false } });
  let fail,
    finishRead,
    calls = 0;
  client.control = () =>
    new Promise((_, reject) => {
      calls++;
      fail = reject;
    });
  const paste = store.pasteImages(
    [clipboardImage()],
    () =>
      new Promise((done) => {
        finishRead = done;
      }),
  );
  await store.steer();
  assert.equal(calls, 0);
  finishRead(inlineImage);
  await paste;
  const [first] = store.active.attachments;
  const pending = store.steer();
  store.edit({ draft: "more" });
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  const [second] = store.active.attachments;
  assert.match(steerBlocked(store.active), /回执/);
  await store.steer();
  store.setAccess("full");
  assert.notEqual(store.active.access, "full");
  const saved = encodeThreads(store.get());
  assert.doesNotMatch(saved, /base64/);
  assert.equal(decodeThreads(saved).threads[0].turns[0].steerUnconfirmed, true);
  fail(Error("lost"));
  await pending;
  resolve(answer("done"));
  await run;
  assert.equal(calls, 1);
  assert.equal(store.active.draft, "more");
  assert.deepEqual(store.active.attachments, [first, second]);
  assert.equal(store.active.turns[0].additions, undefined);
});

test("an unconfirmed queued image returns to the draft once without automatic replay", async () => {
  const client = io(),
    store = await open(client);
  const { run } = await ask(store, "start");
  const { report, resolve } = client.calls[0];
  report({ signal: { kind: "live", model: "demo", reused: false } });
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  await ask(store, "chart");
  const [item] = store.active.queue;
  store.edit({ draft: "new draft" });
  client.control = async () => {
    throw Error("no ack");
  };
  await store.steer(item);
  await store.steer(item);
  resolve(answer("done"));
  await run;
  assert.equal(store.active.draft, "chart\nnew draft");
  assert.deepEqual(store.active.attachments, item.attachments);
  assert.equal(store.active.queue.length, 0);
  assert.equal(client.calls.length, 1);
});

test("images with file context stay queued and survive withdrawal and explicit retry", async () => {
  const client = io(),
    store = await open(client);
  client.control = async () => assert.fail("File context cannot steer");
  const { run } = await ask(store, "start");
  client.calls[0].report({ signal: { kind: "live", model: "sample", reused: false } });
  store.edit({ draft: "Explain chart" });
  store.attach({ title: "a.txt", page: "files", text: "metadata" });
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  await store.steer();
  await store.send();
  assert.equal(client.calls.length, 1);
  assert.equal(store.active.queue.length, 1);
  assert.doesNotMatch(encodeThreads(store.get()), /base64/);
  store.dequeue(0, true);
  assert.equal(store.active.attachments[1].image, inlineImage);
  await store.send();
  client.calls[0].resolve(answer("done"));
  for (let i = 0; i < 10 && !client.calls[1]; i++)
    await new Promise((resolve) => setImmediate(resolve));
  const second = client.calls[1];
  assert.deepEqual(second.job.images, [inlineImage]);
  assert.match(second.job.prompt, /metadata/);
  assert.match(second.job.prompt, /Explain chart/);
  second.resolve({ ...answer(""), success: false });
  await run;
  const retry = store.retry(store.active.turns.at(-1));
  await store.flush();
  assert.deepEqual(client.calls[2].job.images, [inlineImage]);
  client.calls[2].resolve(answer("ok"));
  await retry;
});

test("slow image reads reserve order, prevent premature sends and respect removal and thread switches", async () => {
  const client = io(),
    store = await open(client);
  const original = store.active.id;
  let done;
  const read = store.pasteImages(
    [clipboardImage()],
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  const waiting = store.active.attachments;
  assert.equal(waiting[0].image, "");
  assert.notEqual(waiting[0].title, waiting[1].title);
  store.edit({ draft: "look" });
  await store.send();
  assert.equal(client.calls.length, 0);
  store.edit({ attachments: waiting.slice(1) });
  store.create(tree, "codex", true);
  done(inlineImage);
  await read;
  assert.equal(store.active.attachments.length, 0);
  store.select(original);
  assert.equal(store.active.attachments.length, 1);
  assert.equal(store.active.attachments[0].title, waiting[1].title);
  store.edit({ attachments: [] });
  await store.flush();
});

test("image size, count and provider checks reject before reading, and corrupt data keeps existing text", async () => {
  const client = io(),
    store = await open(client);
  const fail = async () => assert.fail("Should not read an unsupported paste");
  store.edit({ draft: "draft" });
  await store.pasteImages([{ size: 8 * 1024 * 1024 + 1 }], fail);
  assert.match(store.get().error, /8 MiB/);
  await store.pasteImages(Array(9).fill(clipboardImage()), fail);
  assert.match(store.get().error, /8 项/);
  await store.pasteImages([clipboardImage("sample.svg", "image/svg+xml")]);
  assert.match(store.get().error, /PNG/);
  await store.pasteImages([clipboardImage()], async () => {
    throw Error("corrupt");
  });
  assert.equal(store.active.attachments.length, 0);
  assert.equal(store.active.draft, "draft");
  store.choose("claude", loc);
  await store.pasteImages([clipboardImage()], fail);
  assert.match(store.get().error, /Codex/);
  assert.equal(store.active.attachments.length, 0);
  await store.flush();
});

test("paste reads image files once and leaves text or an HTML image URL to normal paste handling", async () => {
  const { pastedPictures } = await import("../src/lib/workbench/thread-images.ts");
  const file = clipboardImage();
  const item = { kind: "file", type: "image/png", getAsFile: () => file };
  assert.deepEqual(pastedPictures({ items: [item], files: [file] }), [file]);
  assert.deepEqual(pastedPictures({ items: [item], files: [] }), [file]);
  assert.deepEqual(
    pastedPictures({ items: [{ kind: "string", type: "text/html" }], files: [] }),
    [],
  );
});

test("retaining split views keeps blank tabs and closing a tab never cancels background work", async () => {
  const client = io(),
    store = await open(client);
  const first = store.active.id;
  store.setPanels([first], [first]);
  store.create(loc, "codex", true);
  const second = store.active.id;
  assert.notEqual(first, second);
  store.setPanels([first, second], [first, second]);
  const { run } = await ask(store, "inspect files");
  store.select(first);
  store.setPanels([first], [first]);
  store.edit({ draft: "draft in first tab" });
  client.calls[0].resolve(answer("ok"));
  await run;
  assert.equal(store.active.id, first);
  assert.equal(store.active.draft, "draft in first tab");
  const completed = store.get().threads.find((t) => t.id === second);
  assert.equal(completed.turns[0].answer, "ok");
  assert.ok(completed.unread);
  store.select(second);
  assert.equal(store.active.unread, false);
  await store.flush();
});

test("agent handoff starts a separate read-only conversation, without sending a draft or resuming the provider", async () => {
  const client = io(),
    store = await open(client);
  store.edit({ readOnly: true });
  const { run } = await ask(store, "review");
  client.calls[0].resolve(answer("finished review"));
  await run;
  const first = store.active.id;
  store.edit({ draft: "not yet sent" });
  store.handoff(first, "codex");
  store.handoff(first, "unknown");
  assert.equal(store.active.id, first);
  store.handoff(first, "claude");
  assert.equal(client.calls.length, 1);
  assert.equal(store.active.agent, "claude");
  assert.notEqual(store.active.id, first);
  assert.equal(store.active.draft, "");
  assert.equal(store.active.resume, undefined);
  assert.equal(store.active.readOnly, true);
  assert.equal(store.active.turns[0].answer, "finished review");
  assert.equal(store.active.turns[0].author, "codex");
  const book = encodeThreads(store.get(), {
    known: new Set([store.active.turns[0].id]),
    pending: new Map(),
  });
  const original = store.get().threads.find((t) => t.id === first).turns[0];
  const restored = await open({
    ...io(),
    read: async () => ({ data: book, revision: "" }),
    page: async () => [original],
  });
  assert.equal(restored.active.turns[0].author, "codex");
  assert.equal(restored.active.turns[0].answer, "finished review");
  const next = await ask(store, "explain");
  assert.match(client.calls[1].job.prompt, /finished review/);
  assert.doesNotMatch(client.calls[1].job.prompt, /not yet sent/);
  client.calls[1].resolve(answer("ok"));
  await next.run;
  store.select(first);
  assert.equal(store.active.draft, "not yet sent");
  assert.equal(store.active.turns.length, 1);
  await store.flush();
});

test("desktop titles, page headers and renamed conversations never split grapheme clusters", async () => {
  for (const prefix of ["A", "文"])
    for (const glyph of ["😀", "e\u0301", "👩‍💻"])
      for (const boundary of [58, 70, 100])
        for (const gap of [0, 1, glyph.length]) {
          const client = io();
          const message = prefix.repeat(boundary - gap) + glyph + "tail";
          const expected = prefix.repeat(boundary - gap) + (gap === glyph.length ? glyph : "");
          const saved = new Map();
          const save = client.save;
          client.save = async (root, revision, data, pages) => {
            assert.doesNotMatch(data, /\\u[dD][89a-fA-F][0-9a-fA-F]{2}/);
            for (const turn of pages) saved.set(turn.id, structuredClone(turn));
            return save(root, revision, data);
          };
          client.page = async (_, keys) => keys.map((key) => saved.get(key));
          const store = await open(client);
          const { run } = await ask(store, message);
          assert.equal(client.calls.length, 1);
          client.calls[0].resolve(answer("done"));
          await run;
          if (boundary === 100) {
            store.rename(store.active.id, message);
            await store.flush();
          }
          assert.equal(store.get().saveError, "");
          const stored = JSON.parse(client.books.get(loc.directory).data).threads[0];
          assert.equal(boundary === 70 ? stored.turns[0].prompt : stored.title, expected);
          const restored = await open(client);
          assert.equal(restored.active.turns[0].prompt, message);
          assert.equal(restored.active.turns[0].answer, "done");
        }
});

test("confirmed reload cannot discard edits, pending pictures or tab choices made after confirmation", async () => {
  const client = io(),
    store = await open(client);
  store.edit({ draft: "saved" });
  await store.flush();
  const disk = client.books.get(loc.directory);
  const read = Promise.withResolvers(),
    picture = Promise.withResolvers();
  client.read = () => read.promise;
  const loading = store.load(loc, "codex", true);
  await new Promise((done) => setImmediate(done));
  store.edit({ draft: "new text" });
  const first = store.active.id;
  const paste = store.pasteImages([clipboardImage()], () => picture.promise);
  store.create(tree, "codex", true);
  store.edit({ draft: "second tab" });
  const second = store.active.id;
  read.resolve(disk);
  await loading;
  picture.resolve(inlineImage);
  await paste;
  assert.equal(store.active.id, second);
  assert.equal(store.active.draft, "second tab");
  assert.ok(store.get().error);
  store.select(first);
  assert.equal(store.active.draft, "new text");
  assert.equal(store.active.attachments[0].image, inlineImage);
  await store.flush();
  assert.match(client.books.get(loc.directory).data, /new text/);
  client.read = async () => {
    throw Error("disk unavailable");
  };
  await store.load(loc, "codex", true);
  assert.match(store.get().error, /disk unavailable/);
  assert.equal(store.active.draft, "new text");
  assert.equal(store.active.attachments[0].image, inlineImage);
});

test("rechecking an old unconfirmed turn after a follow-up and restart keeps the new resume ID", async () => {
  const client = io(),
    store = await open(client);
  const first = await ask(store, "old");
  const { report, job, resolve } = client.calls[0];
  report({ signal: { kind: "unconfirmed" } });
  resolve({ ...answer("partial"), success: false });
  await first.run;
  const second = await ask(store, "follow up");
  client.calls[1].resolve(answer("confirmed"));
  await second.run;
  const resume = client.calls[1].job.id;
  const restored = await open(client);
  const check = Promise.withResolvers(),
    calls = [];
  client.check = (...args) => {
    calls.push(args);
    return check.promise;
  };
  const pending = restored.checkResult(job.thread, job.id);
  await restored.checkResult(job.thread, job.id);
  restored.create(tree, "codex", true);
  restored.edit({ draft: "other conversation" });
  check.resolve({ status: "complete", answer: "recovered", error: "" });
  await pending;
  assert.equal(restored.active.draft, "other conversation");
  assert.deepEqual(calls, [[job.thread, job.id, job.directory]]);
  const old = restored.get().threads.find((t) => t.id === job.thread);
  assert.equal(old.resume, resume);
  assert.deepEqual(
    old.turns.map((t) => t.answer),
    ["recovered", "confirmed"],
  );
  const reopened = await open(client);
  reopened.select(job.thread);
  assert.equal(reopened.active.resume, resume);
  assert.deepEqual(
    reopened.active.turns.map((t) => t.status),
    ["complete", "complete"],
  );
  assert.equal(client.calls.length, 2);
  await reopened.flush();
});

test("reentering a project revalidates revisions without replacing running work or unsaved attachments", async () => {
  const client = io(),
    store = await open(client);
  store.edit({ draft: "before" });
  await store.flush();
  const read = client.read;
  const seen = [];
  client.read = async (root, known) => {
    const snapshot = await read(root);
    seen.push(known);
    return snapshot.revision === known ? { ...snapshot, data: null } : snapshot;
  };
  const saved = store.active;
  await store.load(loc, "codex");
  assert.equal(store.active, saved);
  assert.equal(seen.at(-1), client.books.get(loc.directory).revision);
  const other = await open(client);
  other.edit({ draft: "new disk draft" });
  await other.flush();
  await store.load(loc, "codex");
  assert.equal(store.active.draft, "new disk draft");
  const { run } = await ask(store, "run");
  const reads = seen.length;
  await store.load(loc, "codex");
  assert.equal(seen.length, reads);
  client.calls[0].resolve(answer("reply"));
  await run;
  await store.pasteImages([clipboardImage()], async () => inlineImage);
  await store.flush();
  const external = await open(client);
  external.edit({ draft: "external change" });
  await external.flush();
  await store.load(loc, "codex");
  assert.ok(store.get().saveError);
  assert.equal(store.active.attachments[0].image, inlineImage);
  assert.match(client.books.get(loc.directory).data, /external change/);
});

test("project LRU only evicts clean idle sessions, preserving running, saving, dirty and failed projects", async () => {
  const client = io(),
    library = new ThreadLibrary(client, 2);
  async function project(name) {
    const where = { ...loc, directory: "/" + name };
    const store = library.open(where.directory);
    store.configure([where], agents);
    await store.load(where, "codex");
    return store;
  }
  const live = await project("live");
  const { run } = await ask(live, "continue");
  const dirty = await project("dirty");
  dirty.edit({ draft: "local" });
  const failed = await project("failed");
  client.books.set("/failed", { data: null, revision: "conflict" });
  failed.edit({ draft: "blocked" });
  await failed.flush();
  const save = client.save,
    gate = Promise.withResolvers();
  client.save = (root, ...args) => (root === "/pending" ? gate.promise : save(root, ...args));
  const pending = await project("pending");
  pending.edit({ draft: "writing" });
  const writing = pending.flush();
  await project("one");
  await project("two");
  library.open("/one");
  await project("three");
  assert.equal(library.has("/two"), false);
  assert.deepEqual(
    [...library.keys()],
    ["/live", "/dirty", "/failed", "/pending", "/one", "/three"],
  );
  gate.resolve("saved");
  await writing;
  client.calls[0].resolve(answer("done"));
  await run;
  await dirty.flush();
  assert.deepEqual([...library.keys()], ["/failed", "/one", "/three"]);
});
