import assert from "node:assert/strict";
import test from "node:test";
import { busy, decodeThreads, encodeThreads, ThreadStore } from "../src/lib/workbench/threads.ts";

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
  assert.equal(restored.turns[0].status, "failed");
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
