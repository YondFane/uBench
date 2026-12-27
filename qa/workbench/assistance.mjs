import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import { book, check, click, guide, input, key, press, shot, visible, wait } from "./helpers.mjs";

export async function assistance(options) {
  await guide("api");
  await input(".api-target input", options.url);
  await press("发送", ".api-target");
  await wait(".api-response", (el) => el.textContent.includes("missing"));
  await press("AI 排障", ".api-response");
  const evidence = await wait(".wb-sheet textarea.wb-mono");
  check(
    evidence.value.includes("missing") && !evidence.value.includes("private-value"),
    "API context is incomplete or unmasked",
  );
  await shot("30-diagnosis");
  await press("确认发送");
  await wait(".wb-sheet textarea[rows='12']", (e) => e.value.includes("node --test"));
  await press("关闭");
  check((await wait(".api-target input")).value === options.url, "Wrong request reopened");
  check(visible(".api-response")[0]?.textContent.includes("missing"), "Request was auto-replayed");
  await press("发送", ".api-target");
  await wait(".api-response", (el) => el.textContent.includes("recovered-order"));
  await shot("34-retest");
}

export async function chat(options) {
  const root = ".wb-chat",
    compose = ".wb-chat-compose",
    field = compose + " textarea",
    selection = root + " select";
  check(key(document.body, "KeyK", { ctrlKey: true }), "Missing project search shortcut");
  await input(".wb-sheet input[data-autofocus]", "server.js");
  await click(await wait(".wb-selection button", (el) => el.innerText.includes("server.js")));
  const area = await wait(".file-editor .cm-content");
  const view = EditorView.findFromDOM(area);
  const inserted = "const QA_PRIVATE_FILE = 'sample';";
  const start = view.state.doc.length;
  view.dispatch({
    changes: { from: start, insert: inserted },
    selection: { anchor: start, head: start + inserted.length },
  });
  await click("#workspace-chat");
  await input(selection, "codex");
  await input(field, "QA_CHAT_1 · check order 101\ntoken=chat-secret");
  await press("添加上下文", compose);
  await press("项目文件");
  check((await wait(".wb-sheet textarea")).value.includes(inserted), "Missing editor selection");
  await press("附加");
  await press("预览", compose);
  const prompt = await wait(".wb-sheet .wb-output");
  check(
    !prompt.innerText.includes("chat-secret") && !prompt.innerText.includes("const port"),
    "Incorrect attachment or leaked secret",
  );
  await shot("133-chat-prompt");
  await press("发送");
  const answer = await wait(".wb-chat-answer", (e) => e.innerText.includes("QA_ANSWER_1"));
  check(answer.querySelector("strong") && answer.querySelector("code"), "Markdown missing");
  check(
    !answer.querySelector("img,a[href]") && !answer.innerText.includes("reply-secret"),
    "Unsafe chat reply",
  );
  await input(field, "QA_CHAT_2 · follow up");
  await input(selection, "claude");
  check(
    !(await wait(field)).value && !visible(".wb-chat-answer").length,
    "Conversation crossed Agents",
  );
  await input(field, "Separate draft");
  await input(selection, "codex");
  check((await wait(field)).value.includes("QA_CHAT_2"), "Lost draft");
  await press("预览", compose);
  const follow = await wait(".wb-sheet .wb-output");
  check(
    follow.innerText.includes("QA_ANSWER_1") && !follow.innerText.includes("QA_PRIVATE_FILE"),
    "Unexpected follow-up context",
  );
  await press("取消");
  await shot("134-chat");
  check(key(await wait(field), "Enter"), "Enter did not send");
  await wait(".wb-chat-answer", (e) => e.innerText.includes("QA_ANSWER_2"));
  check(!(await book(options))?.advice?.length, "Chat persisted without confirmation");
  await input(field, "QA_CANCEL");
  await click(".wb-chat-compose input[type=checkbox]");
  await press("发送", compose);
  await wait(".wb-chat-progress");
  await press("停止", compose);
  await wait(".wb-chat-log [role=alert]");
  check((await wait(field)).value === "QA_CANCEL", "Lost cancelled draft");
  await press("新建对话", root + " header");
  await press("清空并新建");
  check(!(await wait(field)).value && !visible(".wb-chat-answer").length, "Chat reset failed");
  await input(selection, "claude");
  check((await wait(field)).value === "Separate draft", "Reset crossed agents");
  await click('.workspace-tabs [id^="workspace-file-"]');
  await wait(".file-editor .cm-content");
  check(
    area.isConnected &&
      view.state.selection.main.from === start &&
      view.state.selection.main.to === start + inserted.length,
    "Lost selected editor range",
  );
  await guide("terminal");
  await guide("sessions");
  check((await wait(field)).value === "Separate draft", "Switching tabs lost draft");
  await click('.workspace-tabs [id^="workspace-file-"]');
  const reopened = await wait(".file-editor .cm-content");
  check(
    EditorView.findFromDOM(reopened)?.state.doc.toString().includes(inserted),
    "Editor draft lost after chat",
  );
}

export async function skills(options) {
  const inventory = () => invoke("agent_config_list");
  const root =
    options.projects[0].slice(0, options.projects[0].lastIndexOf("/")) + "/home/.agents/";
  const listing = await inventory();
  check(
    listing.locations.find((item) => item.area === "codexSkill")?.path === root + "skills" &&
      listing.locations.find((item) => item.area === "codexDisabledSkill")?.path ===
        root + ".ubench-disabled-skills",
    "Refuse to modify a non-fixture skill directory",
  );
  await guide("config");
  const dialog = ".agent-config-dialog[open]",
    header = ".agent-config-detail header";
  const name = "qa-project-check";
  await press("新建", ".agent-config-toolbar");
  await input(dialog + " select", "codexSkill");
  await input(dialog + " form input", name);
  await input(visible(dialog + " form input")[1], "Review local checks");
  await press("新建", dialog + " footer");
  await wait(header + " h2", (e) => e.innerText === name);
  const editor = async () => EditorView.findFromDOM(await wait(".agent-config-editor .cm-content"));
  const view = await editor();
  const addition = "\n## Verified in a new session\n";
  view.dispatch({ changes: { from: view.state.doc.length, insert: addition } });
  await wait(header + " button", (e) => e.innerText === tx("停用技能") && e.disabled);
  await press("保存", ".agent-config-detail footer");
  await wait(header + " button", (e) => e.innerText === tx("停用技能") && !e.disabled);
  await shot("142-skill-edit");
  await press("停用技能", header);
  await press("取消", dialog + " footer");
  await press("停用技能", header);
  await shot("143-skill-toggle");
  await press("停用技能", dialog + " footer");
  await wait(header + " small", (e) => e.innerText.includes(tx("已停用技能")));
  const verify = async (area) => {
    const matches = (await inventory()).resources.filter((r) => r.key.name === name);
    check(matches.length === 1 && matches[0].key.area === area, "Skill in wrong location");
    check((await editor()).state.doc.toString().includes(addition), "Lost skill data");
  };
  await verify("codexDisabledSkill");
  await shot("144-disabled");
  await press("启用技能", header);
  await press("启用技能", dialog + " footer");
  await wait(header + " button", (e) => e.innerText === tx("停用技能"));
  await verify("codexSkill");
  await shot("145-enabled");
}
