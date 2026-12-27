import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import {
  check,
  click,
  input,
  key,
  pause,
  press,
  record,
  rightClickRow,
  shot,
  visible,
  wait,
} from "./helpers.mjs";
import { openThreadTerminal } from "./thread-panels.mjs";

export async function threadCodex(options) {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  await click(".tw-model");
  await wait(".tw-model-search button", (e) => !e.disabled, 18000);
  const model = visible(".tw-model-list button").find(
    (e) => e.getAttribute("aria-pressed") === "false",
  );
  if (model) {
    await click(model);
    await click(".tw-model");
    await wait(
      ".tw-model-list button",
      (e) => e.title === model.title && e.getAttribute("aria-pressed") === "true",
    );
    const slider = await wait(".tw-slider input");
    await input(".tw-slider input", slider.max);
  }
  await shot("00-catalog");
  key(await wait(".tw-model-search input"), "Escape");
  await input(editor, "QA_LOOPBACK QA_PUBLIC_STEPS");
  await click(".tw-send");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("QA_RESULT"), 30000);
  check(
    visible(".tw-note").some((e) => e.textContent.includes("QA_CHECKING")),
    "Missing intermediate Codex message",
  );
  check(
    !visible(".tw-note").some((e) => e.textContent.includes("QA_RESULT")),
    "Duplicated final Codex message",
  );
  await shot("06-codex");
  const select = async (index) => {
    await click(await wait(".tw-project-row", (e) => e.title === options.projects[index]));
    await wait(".tw-where", (e) => e.title === options.projects[index]);
  };
  await input(editor, "continue from the original conversation");
  await select(1);
  check(!visible(".tw-turn,.tw-thread").length, "Cross-project transcript");
  await input(editor, "second project draft");
  await select(0);
  check(
    (await wait(editor)).value === "continue from the original conversation",
    "Lost project draft",
  );
  await click(".tw-send");
  await wait(
    ".tw-turn > .wb-chat-answer",
    (e) => e.textContent.includes("QA_SESSION_RESTORED"),
    30000,
  );
  await click(".tw-reply-actions button:last-child");
  check(
    visible(".tw-turn").length === 1 && visible(".tw-thread").length === 2,
    "Fork included later messages",
  );
  await select(1);
  check((await wait(editor)).value === "second project draft", "Wrong project draft");
  await shot("07-project-switch");
}

async function checkContextTip(percent) {
  const tip = await wait('.tw-usage [role="tooltip"]', (el) => el.textContent.includes(percent));
  const bounds = tip.getBoundingClientRect();
  check(bounds.left >= 0 && bounds.right <= innerWidth, "Usage tooltip outside the window");
  for (const button of visible(".tw-request > div button")) {
    check(
      button.getBoundingClientRect().bottom <= bounds.top,
      "Usage tooltip covers approval buttons",
    );
  }
}

export async function threadImages(options) {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  const field = await wait(editor);
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 240;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#202334";
  ctx.fillRect(0, 0, 480, 240);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText("API latency", 24, 40);
  [32, 55, 38, 72, 150, 79, 66, 30, 42, 38, 25, 23].forEach((value, i) => {
    ctx.fillStyle = i === 4 ? "#ff987b" : "#8c8af7";
    ctx.fillRect(26 + 36 * i, 218 - value, 27, value);
  });
  const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  async function paste(native = false) {
    field.focus();
    if (native) {
      await record({ nativePaste: true });
      await wait(".tw-thumb", () => true, 18000);
      return;
    }
    const data = new DataTransfer();
    data.items.add(new File([png], "sample.png", { type: "image/png" }));
    data.setData("text/plain", "unwanted clipboard fallback");
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    field.dispatchEvent(event);
    check(event.defaultPrevented, "Image paste left a text fallback");
    await wait(".tw-thumb");
  }
  await paste(options.nativePaste);
  check(!field.value, "Unexpected pasted text");
  await click(".tw-attachments button:first-child");
  await wait(".tw-picture-preview");
  await shot("01-preview");
  await click(".wb-sheet[open] .wb-modal-heading button");
  await click(".tw-attachments button:last-child");
  check(
    !visible(".tw-thumb").length && visible(".tw-send:disabled").length,
    "Attachment not removed",
  );
  await paste(options.nativePaste);
  await wait(".tw-send:not(:disabled)");
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(".wb-chat-answer", (e) => e.textContent.includes("IMAGE_ONLY"), 20000);
  await wait(".tw-where", (e) => e.textContent.includes("qa-picture"));
  await wait(() => !visible(".tw-stop,.tw-branch-change").length);
  await input(editor, "Explain the spike in this chart");
  await paste();
  await invoke("git_switch_branch", {
    directory: options.projects[0],
    expected: "qa-picture",
    branch: "release",
  });
  await wait(".tw-branch-change button");
  check(visible(".tw-send:disabled").length, "Sending allowed before branch confirmation");
  await shot("02-branch");
  await click(".tw-branch-change button");
  await wait(".tw-send:not(:disabled)");
  check(
    field.value === "Explain the spike in this chart" && visible(".tw-thumb").length === 1,
    "Lost the screenshot or the question on branch confirmation",
  );
  await shot("02-draft");
  await click(".tw-send:not(:disabled)");
  await wait(".wb-chat-answer", (e) => e.textContent.includes("WITH_TEXT"), 20000);
  check(visible(".tw-sent-images img").length === 2, "Missing image previews");
  await shot("03-sent");
  await click(".tw-sent-images button");
  await wait(".tw-picture-preview");
  await click(".wb-sheet[open] .wb-modal-heading button");
  await input(editor, "continue");
  await click(".tw-send:not(:disabled)");
  await wait(".tw-stop");
  await paste();
  await wait(".tw-steer:enabled");
  await shot("04-image-steer");
  await click(".tw-steer:enabled");
  await wait(".tw-addition img");
  check(!visible(".tw-thumb").length, "Steered image left in the draft");
  await input(editor, "check the spike");
  await paste();
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(".tw-guide:enabled");
  await input(editor, "keep this draft");
  await click(".tw-guide:enabled");
  await wait(".wb-chat-answer", (e) => e.textContent.includes("IMAGES_STEERED"), 20000);
  check(
    field.value === "keep this draft" && !visible(".tw-queue").length,
    "Changed the draft or queue",
  );
  check(visible(".tw-addition img").length === 2, "Missing steered pictures");
  await shot("05-steered");
  await click(".tw-addition .tw-sent-images button");
  await wait(".tw-picture-preview");
  await click(".wb-sheet[open] .wb-modal-heading button");
  // The answer can be visible before the final turn is saved.
  // 最后一轮写入历史之前，界面可能已显示回复。
  await wait(async () => {
    const { data } = await invoke("workbench_threads_read", { directory: options.projects[0] });
    const turns = data && JSON.parse(data).threads[0]?.turns;
    return turns?.length === 3 && turns.every((turn) => turn.status === "complete");
  });
  await rightClickRow(await wait(".tw-chat-tab [role=tab]"));
  await wait(".tw-chat-menu button", (el) => el.textContent.includes(tx("在终端中打开副本")));
  await shot("06-codex-menu");
  await press("在终端中打开副本", ".tw-chat-menu");
  await wait(".tw-pty .terminal-status.running", () => true, 45000);
  const readFork = async () =>
    (
      await invoke("file_read", { directory: options.projects[0], path: "qa-fork.txt" }).catch(
        () => null,
      )
    )?.text;
  const expected = "10210110-1111-4921-b812-123456789012\n";
  await wait(async () => (await readFork()) === expected);
  await click(".tw-tabs>button:last-child");
  await openThreadTerminal();
  await wait(".tw-pty .terminal-status.running", () => true, 45000);
  await pause(600);
  check((await readFork()) === expected, "Replayed terminal command");
  await click(".tw-end");
  await wait(() => !visible(".tw-pty").length);
}

export async function threadQueue() {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  await input(editor, "review");
  await click(".tw-send:not(.tw-stop)");
  await wait(".tw-request pre", (e) => e.textContent.includes("git diff"));
  for (const text of ["last", "first", "include tests"]) {
    await input(editor, text);
    await click(".tw-enqueue");
  }
  await input(editor, "unsent draft");
  const order = () =>
    visible(".tw-queue span[title]:not(.tw-queue-handle)")
      .map((e) => e.title)
      .join(",");
  await click(".tw-queue > div:first-child .tw-move-down");
  check(order() === "first,last,include tests", "Could not move down");
  await click(".tw-queue > div:nth-child(2) .tw-move-up");
  check(order() === "last,first,include tests", "Could not move up");
  const handles = visible(".tw-queue-handle").map((el) => el.getBoundingClientRect());
  const grip = handles[0];
  await invoke("qa_resize", {
    x: Math.round(grip.left + grip.width / 2),
    y: Math.round(grip.top + grip.height / 2 + screen.height - innerHeight),
    dx: 0,
    dy: Math.round(handles[2].top - grip.top),
  });
  await wait(() => order() === "first,include tests,last");
  check(!visible(".tw-guide:enabled").length, "Cannot steer during approval");
  await click(".tw-access");
  await shot("01-access");
  check(visible(".tw-request").length === 1, "Opening the menu interrupted the turn");
  await click(".tw-compose-pop button[data-full]");
  check(!visible(".wb-sheet[open]").length, "Full access opened an extra confirmation");
  await wait(".tw-access[data-full]");
  await wait(".tw-guide:enabled");
  check(order() === "first,include tests,last", "Lost queue during upgrade");
  await shot("02-queue");
  await click(".tw-queue > div:nth-child(2) .tw-guide");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("DONE_last"));
  await wait(".tw-send:not(.tw-stop)");
  check(visible(".tw-turn").length === 4 && !visible(".tw-queue").length, "Turn replayed");
  check(
    visible(".tw-addition").some((e) => e.textContent.includes("include tests")),
    "Lost steer",
  );
  check((await wait(editor)).value === "unsent draft", "Draft overwritten");
  await shot("03-finished");
}

export async function threadControls() {
  await click("button.wb-switch");
  const editor = ".tw-box textarea";
  const send = async (text) => {
    await input(editor, text);
    await click(".tw-send:not(.tw-stop)");
  };
  await send("review");
  await wait(".tw-usage", (e) => e.getAttribute("aria-label").includes("42%"));
  await wait(".tw-request pre", (e) => e.textContent.includes("git diff"));
  await click(".tw-usage");
  await checkContextTip("42%");
  await shot("01-permission");
  await click(".tw-usage");
  await click(".tw-request .tw-decision");
  await click(await wait(".tw-request fieldset button", (e) => e.textContent === "Chinese"));
  await shot("02-questions");
  await click(".tw-request .tw-decision");
  await wait(".tw-note", (e) => e.textContent.includes("Waiting for your changes"));
  await input(editor, "include tests");
  await wait(".tw-retry", (e) => e.textContent.includes("5/5"));
  check(
    visible(".tw-retry").length === 1 && visible(".tw-steer:disabled").length === 1,
    "Retry grouping or steering guard",
  );
  check(
    visible(".tw-step").length === 13 &&
      visible('.tw-step[data-state="running"]').length === 1 &&
      visible('.tw-step[data-state="noMatch"]').length === 1 &&
      visible('.tw-step[data-state="different"]').length === 1 &&
      visible('.tw-step[data-state="declined"]').length === 1 &&
      visible('.tw-step[data-state="failed"]').length === 3,
    "Incorrect command counts",
  );
  await shot("03-steer");
  const denied = await wait('.tw-step[data-state="failed"] .tw-step-title', (e) =>
    e.textContent.includes("EPERM"),
  );
  check(denied.textContent.includes(tx("运行 Node.js 脚本")), "Missing Node script label");
  await click(denied);
  const help = await wait(".tw-pnpm-help");
  check(
    help.textContent.includes("--config.package-import-method=copy"),
    "Missing copy-install guidance",
  );
  help.scrollIntoView({ block: "center" });
  await pause(180);
  await shot("03-permission-error");
  await click(denied);
  await click(".tw-retry button");
  check(visible(".tw-retry .tw-branch > div").length === 4, "Missing retry details");
  await record({ retryDetailsOpen: true });
  await wait(".tw-steer:not(:disabled)");
  check(!visible(".tw-retry .tw-branch").length, "Retry group did not collapse");
  await shot("03-restored");
  await click(".tw-steer");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("STEERED"));
  check(
    visible(".tw-turn").length === 1 &&
      visible(".tw-prompt").some((e) => e.textContent.includes("include tests")),
    "Steer lost or duplicated",
  );
  await send("interrupt");
  await wait(".tw-note", (e) => e.textContent.includes("Checking the workspace"));
  await click(".tw-stop");
  await wait(".tw-send:not(.tw-stop)");
  await send("continue");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("RESUMED"));
  await send("recover");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("RESTORED"));
  await shot("04-recovered");
  await send("writer");
  await wait(".tw-activity", (e) =>
    e.textContent.includes(tx("正在等待 Codex 释放会话，稍后自动重试连接")),
  );
  await wait(".tw-error", (e) =>
    e.textContent.includes(tx("Codex 会话仍被占用。本轮未发送，请在其他窗口结束操作后重试。")),
  );
  await shot("05-writer");
  await press("重新发送", ".tw-reply-actions");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("WRITER_READY"));
  await shot("06-resumed");
  await click(await wait(".tw-turn a[data-thread-link]", (e) => e.textContent === "WRITER_READY"));
  await wait(".tw-source mark", (e) => e.textContent.includes("const port"));
  await click(".tw-doc-edit");
  await wait(".file-editor .cm-content", (e) => e.textContent.includes("const port"));
  await shot("07-editor");
}

export async function threadReview() {
  await click("button.wb-switch");
  await click(".tw-access");
  await click(await wait(".tw-compose-pop button", (b) => b.textContent.includes(tx("替我批准"))));
  await input(".tw-box textarea", "inspect");
  await click(".tw-send");
  await wait(".tw-request pre", (e) => e.textContent.includes("git status"));
  await wait(".tw-request p", (e) => e.textContent.includes("Check scope"));
  await click(".tw-usage[data-critical]");
  await checkContextTip("90%");
  await shot("01-review");
  await click(".tw-request .tw-decision");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("APPROVED_ONCE"));
  await wait(".tw-usage:not([data-critical])", (e) => e.textContent.includes("6%"));
  check(!visible(".tw-request").length, "Completed grant remained actionable");
  await click(".tw-denial summary");
  await shot("02-approved");
}
