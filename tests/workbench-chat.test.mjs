import test from "node:test";
import assert from "node:assert/strict";
import { conversation, chatPrompt } from "../src/lib/workbench/chat.ts";
import { ProjectStore } from "../src/lib/workbench/store.ts";

function fixture(
  run = () => ({ success: true, stdout: "**Answer** token=output-private", stderr: "" }),
) {
  const calls = [];
  const saved = [];
  const store = new ProjectStore("/work", {
    async read() {
      return { data: null, revision: "" };
    },
    async save(...args) {
      saved.push(args);
      return "2";
    },
    async run(args, emit) {
      calls.push(args);
      return run(args, emit);
    },
  });
  return { store, calls, saved };
}
const ref = {
  page: "files",
  title: "order.ts",
  text: "QA_SELECTION auth=private-123",
  path: "src/order.ts",
};
test("chat keeps project and Agent drafts separate and never saves replies as task history", async () => {
  const { store, calls, saved } = fixture();
  await store.load();
  const codex = conversation(store, "codex");
  codex.edit({ draft: "Question access_token=input-private", attachment: ref });
  assert.equal(conversation(store, "claude").get().draft, "");
  assert.equal(conversation(fixture().store, "codex").get().draft, "");
  assert.equal(conversation(store, "codex"), codex);
  assert.doesNotMatch(codex.get().attachment.text, /private-123/);
  await codex.send();
  const first = calls[0].command;
  assert.equal(first.kind, "consult");
  assert.equal(first.agent, "codex");
  assert.match(first.prompt, /QA_SELECTION/);
  assert.doesNotMatch(first.prompt, /private-123|input-private/);
  const state = codex.get();
  assert.doesNotMatch(JSON.stringify(state), /private/);
  assert.equal(state.attachment, undefined);
  assert.equal(state.draft, "");
  assert.match(state.turns[0].answer, /Answer/);
  codex.edit({ draft: "Follow up" });
  await codex.send();
  assert.match(calls[1].command.prompt, /Answer/);
  assert.doesNotMatch(calls[1].command.prompt, /QA_SELECTION|private/);
  codex.edit({ draft: "Next", history: false });
  await codex.send();
  assert.doesNotMatch(calls[2].command.prompt, /Answer|Follow up/);
  assert.deepEqual(store.get().book.advice, []);
  assert.equal(saved.length, 0);
  codex.clear();
  assert.equal(codex.get().turns.length, 0);
});
test("chat history includes at most six complete exchanges and excludes sensitive paths", () => {
  const turns = Array.from({ length: 10 }, (_, index) => ({
    at: index,
    question: "Question-" + index,
    answer: "Answer-" + index,
  }));
  const draft = "Follow up";
  const attachment = { ...ref, path: ".env" };
  const first = chatPrompt({ draft, turns, history: true, attachment });
  assert.equal(first.count, 6);
  assert.doesNotMatch(first.prompt, /Answer-3|QA_SELECTION/);
  assert.ok(first.prompt.indexOf("Answer-4") < first.prompt.indexOf("Answer-5"));
  turns[9].answer = "a".repeat(12000);
  const after = chatPrompt({ draft, turns, history: true });
  assert.equal(after.count, 0);
  assert.doesNotMatch(after.prompt, /Answer-8|Question-9/);
});
test("stopping an in-flight message retains the original draft and attachment for retry", async () => {
  let exit;
  const { store, calls } = fixture(
    () =>
      new Promise((resolve) => {
        exit = resolve;
      }),
  );
  await store.load();
  const chat = conversation(store, "codex");
  chat.edit({ draft: "keep me", attachment: ref });
  const pending = chat.send();
  const id = chat.get().current.id;
  assert.equal(calls[0].id, id);
  chat.clear();
  chat.edit({ draft: "other" });
  await chat.send();
  assert.equal(calls.length, 1);
  exit({ success: false, elapsedMs: 21, stdout: "", stderr: "", cancelled: true });
  await pending;
  assert.equal(chat.get().current, undefined);
  assert.equal(chat.get().draft, "keep me");
  assert.equal(chat.get().attachment.title, "order.ts");
  assert.equal(chat.get().turns.length, 0);
  assert.ok(chat.get().error);
});
test("chat bounds temporary history and does not send empty or oversized drafts", async () => {
  const { store, calls } = fixture();
  const chat = conversation(store, "codex");
  for (const draft of ["  ", "\x1b[2K", "z".repeat(8001)]) {
    chat.edit({ draft });
    await chat.send();
  }
  assert.equal(calls.length, 0);
  for (let i = 0; i < 32; i++) {
    chat.edit({ draft: String(i) });
    await chat.send();
  }
  assert.equal(chat.get().turns.length, 30);
  assert.equal(chat.get().turns[0].question, "2");
});
