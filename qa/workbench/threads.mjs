import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import { check, click, guide, input, key, pause, press, shot, visible, wait } from "./helpers.mjs";
import { checkDocumentPreview, checkFileWindows } from "./thread-panels.mjs";

export async function threads(options) {
  const directory = options.projects[0];
  const old = {
    id: crypto.randomUUID(),
    title: "",
    agent: "codex",
    settings: { model: "", effort: "" },
    readOnly: false,
    branch: "",
    at: Date.now(),
    directory,
    turns: [],
    draft: "",
    attachments: [],
    queue: [],
    unread: false,
    done: false,
  };
  await invoke("workbench_threads_save", {
    directory,
    revision: "",
    data: JSON.stringify({ version: 1, active: old.id, threads: [old] }),
  });
  await guide("api");
  await input(".api-target input", options.url);
  const toggle = "button.wb-switch";
  await click(toggle);
  const editor = ".tw-box textarea";
  await wait(editor);
  const small = innerWidth <= 880;
  const side = async () => {
    if (small && !visible(".tw aside").length) await click(".tw-mini .tw-fold");
  };
  const menu = ".tw main>header .tw-thread-actions";
  const message = async (text) => {
    await input(editor, text);
    const field = await wait(editor);
    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Enter",
        code: "Enter",
      }),
    );
  };
  check(
    !visible(".wb-nav,.wb-foot,.wb-top > :not(.wb-switch,.windows-window-controls),.wb-compose")
      .length,
    "Unexpected task controls",
  );
  check(visible(".tw-bar .wb-agent")[0].textContent.includes("Codex"), "Missing default agent");
  check(visible(".tw main>header")[0].clientHeight <= 44, "Header is too tall");
  check(visible(".tw-compose .tw-where").length === 1, "Working directory not in composer");
  await click(".tw-where");
  await wait(".tw-compose-pop button", (el) => el.textContent.includes(options.projects[0]));
  await click(".tw-where");
  await wait(() => !visible(".tw-compose-pop").length);
  await shot("01-new");
  await click(".tw-access");
  await press("只读", ".tw-compose-pop");
  check((await wait(".tw-access")).textContent.includes(tx("只读")), "Did not switch to read-only");
  await click(".tw-model");
  await input(".tw-model-search input", "sonnet");
  await click(
    await wait(
      ".tw-model-list button",
      (b) => b.title === "sonnet" && b.querySelector("small")?.textContent.includes("Claude"),
    ),
  );
  await wait(".tw-model", (e) => e.textContent.includes("sonnet"));
  check((await wait(".tw-access")).textContent.includes(tx("只读")), "Agent switch widened access");
  await click(".tw-model");
  await input(".tw-model-search input", "qa-model");
  await click(
    await wait(
      ".tw-model-list button",
      (e) => e.title === "qa-model" && e.textContent.includes("QA Model"),
    ),
  );
  check(
    (await wait(".tw-access")).textContent.includes(tx("只读")),
    "Return to Codex widened access",
  );
  await click(".tw-access");
  await press("目录写入", ".tw-compose-pop");
  await click(".tw-model");
  await input(".tw-model-search input", "qa-model");
  await click(
    await wait(
      ".tw-model-list button",
      (e) => e.title === "qa-model" && e.textContent.includes("QA Model"),
    ),
  );
  await click(".tw-model");
  await click(".tw-effort button");
  await click(".tw-effort button");
  await click(await wait(".tw-model-list button", (b) => b.title === tx("CLI 默认模型")));
  await click(".tw-model");
  await click(await wait(".tw-model-list button", (b) => b.title === "qa-model"));
  await click(".tw-model");
  check(
    (await wait(".tw-effort button")).getAttribute("aria-pressed") === "false",
    "Fast unexpectedly restored",
  );
  await click(".tw-effort button");
  await input(".tw-slider input", "4");
  const popover = (await wait(".tw-compose-pop")).getBoundingClientRect();
  check(popover.bottom <= innerHeight && popover.top >= 0, "Clipped model picker");
  if (innerHeight >= 650)
    check(
      popover.top > (await wait(".tw-box")).getBoundingClientRect().bottom,
      "Draft covered by menu",
    );
  await shot("01-model");
  key(await wait(".tw-model-search input"), "Escape");
  const modifier = options.titlebar === "macos" ? { metaKey: true } : { ctrlKey: true };
  check(!key(await wait(editor), "Enter", { shiftKey: true }), "Shift+Enter sent a message");
  await input(editor, "@");
  await input(".tw-compose-pop input", "server.js");
  await click(await wait(".tw-compose-pop button", (b) => b.textContent.includes("server.js")));
  await wait(".tw-attachments");
  const en = options.language === "en";
  const label = en ? "Server port" : "调整服务端口";
  const queued = en ? "Check deployment settings" : "再看一下部署环境的配置。";
  await message(
    en ? "Configure the server port" : "让服务支持通过环境变量配置端口，保留原来的默认值。",
  );
  await wait(".tw-files");
  await wait('.tw-group-title[aria-expanded="false"]', (e) => e.textContent.includes("git branch"));
  check(!visible(".tw-branch").length, "Successful commands not collapsed");
  check(visible(".tw-box")[0].clientHeight < 110, "Input takes too much space");
  await click(".tw-group-title");
  check(visible(".tw-step-title").length === 4, "Command lifecycle not paired");
  await click(".tw-step-title");
  await wait(".tw-detail pre", (e) => e.textContent.includes("M server.js"));
  await shot("02-activity");
  await click(".tw-tools button");
  check((await wait(".tw-detail pre")).textContent.length > 2600, "Output did not expand");
  check(!document.body.textContent.includes("QA_PRIVATE_COMMAND"), "Unmasked output");
  await click(".tw-step-title");
  await click(await wait(".tw-step-title", (b) => b.textContent.includes("server.js")));
  await click(".tw-step-file");
  await wait(".tw-source", (e) => e.textContent.includes("process.env.PORT"));
  await click(".tw-doc-title button:last-child");
  await click(".tw-group-title");
  await click(".tw-files");
  check(visible(".tw-file").length === 2, "Missing changes");
  await click(await wait(".tw-file button", (e) => e.textContent.includes("server.js")));
  await wait(".tw-patch .added", (e) => e.textContent.includes("process.env.PORT"));
  await shot("02-changes");
  await click(".tw-patch .added .tw-open-line");
  await wait(".tw-source mark", (e) => e.textContent.includes("process.env.PORT"));
  await click(".tw-doc-title button:last-child");
  await click(".tw-files");
  const doc = await wait('.tw-turn a[data-thread-link="./PORT.md"]');
  check(!doc.hasAttribute("href"), "Raw link exposed to the webview");
  await click(doc);
  await wait(".tw-doc-body h1");
  check(
    (await wait(".tw-doc-tools")).getBoundingClientRect().right <= innerWidth,
    "File tools clipped",
  );
  await shot("02-document");
  await checkDocumentPreview();
  await click(".tw-doc-modes button:last-child");
  await wait(".tw-source", (e) => e.textContent.includes("[server.js]"));
  await click(".tw-doc-modes button:first-child");
  (await wait(".tw-doc-body")).scrollTop = 80;
  await click(".tw-doc-body a[data-thread-link]");
  await wait(".tw-source mark", (e) => e.textContent.includes("process.env.PORT"));
  await click(".tw-doc-title button:first-child");
  await wait(".tw-doc-body h1");
  await wait(".tw-doc-body", (e) => e.scrollTop === 80);
  check(key(await wait(".tw-doc-body"), "Escape"), "Preview didn't handle Escape");
  await wait(() => !visible(".tw-doc").length);
  check(document.activeElement === doc, "Preview did not restore focus");
  key(doc, "Enter");
  await wait(".tw-doc-body h1");
  check(key(await wait(".tw-doc-body"), "KeyW", modifier), "Preview missed the close shortcut");
  await wait(() => !visible(".tw-doc").length && document.activeElement === doc);
  await checkFileWindows(doc);
  await message(en ? "How do I start it on port 8080?" : "怎么临时用 8080 端口启动？");
  await wait(".tw-turn > .wb-chat-answer", (e) => e.textContent.includes("8080"));
  await shot("03-chat");
  await click(menu);
  await press("执行日志", ".tw-pop");
  const log = await wait(".tw-output pre");
  check(
    log.textContent.includes("v22.18.0") && !log.textContent.includes(tx("本轮没有命令记录")),
    "Wrong log empty state",
  );
  check(!document.body.textContent.includes("QA_PRIVATE_COMMAND"), "Leaked tool payload");
  if (log.scrollHeight > log.clientHeight + 48) {
    const atBottom = () => log.scrollHeight - log.clientHeight - log.scrollTop < 2;
    await wait(atBottom);
    log.scrollTop = 0;
    await wait(".tw-output button");
    await pause();
    check(log.scrollTop === 0, "Execution log stole the scroll position");
    await click(".tw-output button");
    await wait(atBottom);
  }
  await shot("04-output");
  await click(".wb-sheet[open] .wb-modal-heading button");
  const transcript = await wait(".tw-stream");
  if (transcript.scrollHeight > transcript.clientHeight + 48) {
    transcript.scrollTop = 0;
    await click(".tw-jump");
    await wait(
      () =>
        !visible(".tw-jump").length &&
        transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 2,
    );
  }
  await wait(() => !visible(".tw-output").length);
  await click(".tw-model");
  await input(".tw-model-search input", "Claude");
  await click(await wait(".tw-model-list button", (e) => e.textContent.includes("Claude")));
  await press("取消");
  check(visible(".tw-turn").length === 2, "Lost the original conversation");
  await click(menu);
  await press("重命名", ".tw-pop");
  await input("#tw-record input", label);
  await press("保存");
  await wait(".tw main>header strong", (e) => e.textContent === label);
  check(key(await wait(editor), "KeyN", modifier), "New conversation shortcut not handled");
  await wait(".tw-welcome");
  await message(en ? "Inspect the configuration" : "检查配置文件，看看还有哪些参数可以提取出来。");
  await wait(".tw-stop");
  await message(queued);
  await wait(".tw-queue");
  await wait(".tw-step[data-state=running]");
  await shot("05-running");
  await click(".tw-stop");
  await wait(editor, (e) => e.value === queued);
  await side();
  check(visible(".tw-thread").length === 2, "Missing project conversations");
  check(!visible(".tw-row-label small").length, "Branch names should be opt-in");
  await click(".tw-label > button:last-child");
  const branchButton = await wait(".tw-pop button", (b) => b.textContent.includes(tx("分支名称")));
  await click(branchButton);
  await wait(() => visible(".tw-row-label small").length === 2);
  await click(branchButton);
  check(key(await wait(".tw-pop button"), "Escape"), "List options did not close");
  if (!small) {
    await click(".tw aside .tw-fold");
    await wait(".tw-mini .tw-fold");
    check(!visible(".tw aside").length, "Could not hide conversation list");
    await click(".tw-mini .tw-fold");
  }
  check(key(await wait(editor), "KeyK", modifier), "Search shortcut not handled");
  await input(".tw-search input", "8080");
  await wait(() => visible(".tw-thread").length === 1);
  check(visible(".tw-thread").length === 1, "Search included unrelated messages");
  await click(".tw-thread");
  await click(menu);
  await press("移到已完成", ".tw-pop");
  await side();
  await click(".tw-archive");
  await shot("06-done");
  await click(await wait(".tw-thread", (e) => e.textContent.includes(label)));
  await click(menu);
  await press("移回会话列表", ".tw-pop");
  await click(menu);
  await press("删除会话", ".tw-pop");
  await press("删除");
  await wait(async () => {
    const data = (await invoke("workbench_threads_read", { directory: options.projects[0] })).data;
    return data && !data.includes(label);
  });
  const file = await invoke("file_read", { directory: options.projects[0], path: "server.js" });
  check(file.text.includes("process.env.PORT"), "Deleting a conversation changed project files");
  await side();
  check(visible("button.wb-switch").length === 1, "Expected one workbench switch");
  await press("返回开发工作台", ".wb-top");
  check((await wait(".api-target input")).value === options.url, "Development state lost");
}
