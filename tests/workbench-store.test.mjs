import test from "node:test";
import assert from "node:assert/strict";
import { catalogStatus, validSettings } from "../src/lib/workbench/agent-diagnostics.ts";
import { ProjectStore } from "../src/lib/workbench/store.ts";
import { readBook, emptyBook } from "../src/lib/workbench/book.ts";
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
const chosenModel = { model: "qa-model", effort: "high" };
const discovery = { models: [{ slug: "qa-model", efforts: [{ effort: "high" }] }], warning: null };

async function fixture(overrides = {}) {
  const api = {
    read: async () => ({ revision: "base", data: null }),
    save: async () => "next",
    run: async () => outcome(),
    ...overrides,
  };
  const store = new ProjectStore("/project", api);
  await store.load();
  return { store, api };
}
test("restore developer suggestions without restoring archived destinations or task payloads", async () => {
  const entry = { id: "one", agent: "codex", title: "explain", body: "OK", at: 1, page: "git" };
  const legacy = {
    version: 1,
    tasks: [{ id: "private" }],
    advice: [entry, { ...entry, id: "two", page: "review" }],
  };
  const data = JSON.stringify(legacy);
  assert.deepEqual(readBook(data), { version: 1, advice: [entry] });
  assert.deepEqual(readBook(null), emptyBook());
  for (const invalid of ["{", "null", '{"version":2}', '{"version":1,"advice":[{}]}'])
    assert.throws(() => readBook(invalid));
  let writes = 0,
    reads = 0;
  const { store } = await fixture({
    read: async () => {
      reads++;
      return { revision: "old", data };
    },
    save: async () => {
      writes++;
      return "next";
    },
  });
  await store.load();
  assert.equal(reads, 1);
  assert.equal(writes, 0);
  assert.deepEqual(store.get().book, readBook(data));
});
test("malformed data remains untouched when a suggestion completes", async () => {
  let writes = 0;
  const { store } = await fixture({
    read: async () => ({ revision: "old", data: "{" }),
    save: async () => {
      writes++;
      return "next";
    },
  });
  assert.ok(store.get().error);
  await store.consult("one", "query", "codex", "help", "api");
  assert.equal(await store.flush(), false);
  assert.equal(writes, 0);
});
test("concurrent answers serialize writes and keep unsaved drafts after a conflict", async () => {
  const writes = [];
  const first = Promise.withResolvers();
  const { store, api } = await fixture({
    save: async (directory, revision, data) => {
      writes.push({ directory, revision, data: JSON.parse(data) });
      if (writes.length === 1) return first.promise;
      throw Error("conflict");
    },
  });
  await store.consult("one", "query", "codex", "help", "api");
  await store.consult("two", "query", "codex", "help", "api");
  await store.load(true);
  assert.equal(writes.length, 1);
  first.resolve("second");
  assert.equal(await store.flush(), false);
  assert.ok(store.get().dirty);
  assert.match(store.get().error, /conflict/);
  assert.deepEqual(
    writes.map((w) => w.revision),
    ["base", "second"],
  );
  assert.deepEqual(
    writes[1].data.advice.map((r) => r.id),
    ["two", "one"],
  );
  api.save = async (_, rev) => {
    assert.equal(rev, "second");
    return "third";
  };
  assert.equal(await store.flush(), true);
  assert.equal(store.get().dirty, false);
});
test("cancelling a consultation or model request targets only the matching process", async () => {
  const active = Promise.withResolvers(),
    models = Promise.withResolvers(),
    cancelled = [];
  const { store } = await fixture({
    run: () => active.promise,
    codexModels: () => models.promise,
    cancel: async (id) => cancelled.push(id),
  });
  const query = store.consult("one", "query", "codex", "help", "git");
  const controller = new AbortController();
  const catalog = store.catalog("list", controller);
  await store.cancel("list");
  assert.equal(controller.signal.aborted, true);
  models.resolve(null);
  assert.equal((await catalog).warning, "unavailable");
  await store.cancel("one");
  assert.equal(store.getLive()[0].stopping, true);
  active.resolve(outcome({ cancelled: true }));
  await assert.rejects(query);
  assert.deepEqual(cancelled, ["list", "one"]);
  assert.deepEqual(store.getLive(), []);
  assert.deepEqual(store.get().book, emptyBook());
});
test("empty and incomplete answers never enter history", async () => {
  for (const partial of [
    { stdout: "" },
    { stdoutIncomplete: true },
    { success: false, stderr: "fatal: token=secret-text" },
  ]) {
    const { store } = await fixture({ run: async () => outcome(partial) });
    await assert.rejects(
      store.consult("x", "query", "codex", "help", "git"),
      (e) => !e.message.includes("secret-text"),
    );
    assert.deepEqual(store.get().book, emptyBook());
  }
});
test("consultations are separate from code runs and sensitive output never enters history", async () => {
  const { store, api } = await fixture();
  api.run = async (job) => {
    assert.equal(job.command.kind, "consult");
    assert.doesNotMatch(job.command.prompt, /secret-text/);
    assert.ok(!("task" in job));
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
test("model discovery warns about missing models and mismatched efforts without overriding CLI defaults", () => {
  assert.equal(catalogStatus(discovery), "");
  assert.equal(catalogStatus(discovery, chosenModel), "");
  assert.match(catalogStatus(discovery, { ...chosenModel, model: "other" }), /other/);
  assert.match(catalogStatus(discovery, { ...chosenModel, effort: "low" }), /推理强度/);
  assert.ok(validSettings({ ...chosenModel, effort: "ultra" }));
  assert.match(catalogStatus({ ...discovery, warning: "auth" }, chosenModel), /codex login status/);
  assert.match(catalogStatus({ ...discovery, warning: "network" }), /网络/);
});
