import test from "node:test";
import assert from "node:assert/strict";
import {
  autoCloseAgent,
  closeAttachedSession,
  releaseAttachment,
  reconnectAttachment,
} from "../src/lib/session-lifecycle.ts";

test("double reconnect joins an outstanding release and opens exactly one replacement attachment", async () => {
  const pending = Promise.withResolvers();
  const current = {
    id: "old",
    generation: "same",
    ready: Promise.resolve(),
    closed: false,
    disconnected: true,
  };
  const slot = { current };
  const released = [],
    opened = [];
  const detach = (id) => {
    released.push(id);
    return pending.promise;
  };
  const connect = (previous) => {
    opened.push(previous.generation);
    slot.current = { id: "new" };
  };
  const lost = releaseAttachment(current, detach);
  const first = reconnectAttachment(slot, detach, connect);
  const second = reconnectAttachment(slot, detach, connect);
  await Promise.resolve();
  assert.deepEqual(released, ["old"]);
  assert.deepEqual(opened, []);
  pending.resolve();
  await Promise.all([lost, first, second]);
  assert.deepEqual(opened, ["same"]);
  assert.equal(slot.current.id, "new");
});

test("a close or a newer attachment wins over an outstanding reconnect", async () => {
  for (const mode of ["close", "replace"]) {
    const gate = Promise.withResolvers();
    const old = { id: "old", ready: Promise.resolve(), closed: false, disconnected: true };
    const slot = { current: old };
    const resume = reconnectAttachment(
      slot,
      () => gate.promise,
      () => assert.fail("late open"),
    );
    if (mode === "close") await closeAttachedSession(old, async () => {});
    else slot.current = { id: "next" };
    gate.resolve();
    await resume;
    assert.equal(slot.current.id, mode === "close" ? "old" : "next");
  }
});

test("detach failure leaves a retryable attachment and unmount waits for registration", async () => {
  const ready = Promise.withResolvers();
  const current = { id: "old", ready: ready.promise, closed: false, disconnected: true };
  let calls = 0;
  const release = releaseAttachment(current, async () => {
    calls++;
    throw new Error("retry");
  });
  assert.equal(calls, 0);
  ready.resolve();
  await assert.rejects(release, /retry/);
  await reconnectAttachment(
    { current },
    async () => {
      calls++;
    },
    async () => {
      calls++;
    },
  );
  assert.equal(calls, 3);
});

test("only successful Agent exits auto-close, preserving crash diagnostics", () => {
  assert.equal(autoCloseAgent("opencode", 0), true);
  assert.equal(autoCloseAgent("opencode", 0, true), false);
  for (const code of [1, 130, null]) assert.equal(autoCloseAgent("codex", code), false);
  assert.equal(autoCloseAgent(undefined, 0), false);
});

test("failed termination retains attachment and every retry must terminate successfully", async () => {
  const connection = { closed: false, ready: Promise.resolve() };
  let attempts = 0;
  const fail = async () => {
    attempts++;
    throw new Error("offline");
  };
  for (let i = 0; i < 2; i++) {
    await assert.rejects(closeAttachedSession(connection, fail), /offline/);
    assert.equal(connection.closed, false);
  }
  assert.equal(attempts, 2);
  assert.equal(
    await closeAttachedSession(connection, async () => {
      attempts++;
    }),
    true,
  );
  assert.equal(connection.closed, true);
  assert.equal(await closeAttachedSession(connection, fail), false);
  assert.equal(attempts, 3);
});

test("closing waits for attachment startup and rejects duplicate in-flight requests", async () => {
  let ready;
  const connection = {
    closed: false,
    ready: new Promise((resolve) => {
      ready = resolve;
    }),
  };
  let terminated = false;
  const pending = closeAttachedSession(connection, async () => {
    terminated = true;
  });
  assert.equal(terminated, false);
  assert.equal(await closeAttachedSession(connection, async () => {}), false);
  ready();
  assert.equal(await pending, true);
  assert.equal(terminated, true);
});

test("a failed reconnect can still close its original generation, never an unknown startup", async () => {
  const terminate = async () => {};
  const known = {
    closed: false,
    ready: Promise.reject(Error("offline")),
    generation: "generation",
  };
  assert.equal(await closeAttachedSession(known, terminate), true);
  const unknown = { closed: false, ready: Promise.reject(Error("offline")) };
  await assert.rejects(
    closeAttachedSession(unknown, () => assert.fail("unknown process")),
    /offline/,
  );
  assert.equal(unknown.closed, false);
});
