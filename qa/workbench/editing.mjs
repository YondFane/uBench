import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import {
  check,
  click,
  guide,
  input,
  key,
  pause,
  press,
  record,
  savedWorkspace,
  shot,
  visible,
  wait,
} from "./helpers.mjs";

export async function editor() {
  check(key(document.body, "KeyK", { ctrlKey: true }), "Missing Ctrl+K");
  await input(".wb-sheet input[data-autofocus]", "order.test.mjs");
  await click(await wait(".wb-selection button", (el) => el.innerText.includes("order.test.mjs")));
  const inline = await wait(".editor-git-line-inline");
  check(
    /^QA, .*\d{2}:\d{2} • Order lookup 0$/.test(inline.textContent) &&
      inline.title.includes("Order lookup 0"),
    "Missing inline commit information: " + inline.textContent,
  );
  await shot("68-inline-commit");
  await click(inline);
  await wait(".editor-commit-details", (e) => /[a-f0-9]{40}/.test(e.textContent));
  await press("更多操作", ".editor-header");
  await press("状态栏", ".editor-preferences");
  await wait(".editor-git-line-status", (e) => e.textContent.includes("QA"));
  await press("行尾", ".editor-preferences");
  await wait(".editor-git-line-inline");
  await press("更多操作", ".editor-header");
  await press("查找/替换", ".editor-header");
  const panel = await wait(".file-editor .cm-panels-top .file-search");
  const find = panel.querySelector('[name="search"]');
  const replace = panel.querySelector('input[name="replace"]');
  const bounds = panel.getBoundingClientRect();
  const editorBounds = panel.closest(".cm-editor").getBoundingClientRect();
  check(
    Math.abs(bounds.top - editorBounds.top) < 3 && Math.abs(bounds.right - editorBounds.right) < 20,
    "Find panel is outside the editor's upper right corner",
  );
  check(find === document.activeElement && !replace.getClientRects().length, "Expected Find only");
  await input(find, "assert");
  await click('.file-search button[name="next"]');
  await wait('.file-search [role="status"]', (el) => el.textContent === "1 / 3");
  check(key(find, "KeyH", { ctrlKey: true }), "Missing Ctrl+H");
  await wait(() => document.activeElement === replace && replace.getClientRects().length);
  await input(replace, "verify");
  await shot("67-file-search");
  check(key(replace, "Escape"), "Missing Escape");
  await wait(() => !panel.isConnected && document.activeElement?.matches(".cm-content"));
  check(key(document.body, "KeyK", { ctrlKey: true }), "Missing Ctrl+K");
  await input(".wb-sheet input[data-autofocus]", "server.js");
  await click(await wait(".wb-selection button", (el) => el.innerText.includes("server.js")));
  const area = await wait(".file-editor .cm-content", (e) => e.textContent.includes("3000"));
  const view = EditorView.findFromDOM(area);
  check(view && !view.state.readOnly, "File editor is not editable");
  const font = getComputedStyle(area);
  const context = document.createElement("canvas").getContext("2d");
  context.font = font.fontSize + " " + font.fontFamily;
  check(
    Math.abs(context.measureText("iiiiiiii").width - context.measureText("WWWWWWWW").width) < 1,
    "Source code is not monospaced: " + font.fontFamily,
  );
  await wait(".editor-git-line-inline", (e) => e.textContent === tx("未提交"));
  await press("查看变更", ".editor-header");
  await wait(".editor-diff .diff-added", (e) => e.textContent.includes("3000"));
  await shot("69-file-changes");
  await press("源码", ".editor-header");
  check(
    EditorView.findFromDOM(await wait(".file-editor .cm-content")) === view,
    "Replaced the source editor",
  );
  const insert = "const unsaved = 'new value';";
  const length = view.state.doc.length;
  view.focus();
  view.dispatch({
    changes: { from: length, insert },
    selection: { anchor: length, head: length + insert.length },
  });
  await pause(180);
  await press("查看变更", ".editor-header");
  await wait(".file-editor .editor-diff .editor-notice");
  await press("源码", ".editor-header");
  check(view.state.doc.toString().endsWith(insert), "Missing draft on return from diff");
  view.focus();
  check(key(area, "KeyA", { altKey: true }), "Alt+A not handled");
  await wait(".tw-box textarea");
  check(key(document.body, "KeyA", { altKey: true }), "Could not return to editor");
  await wait(".file-editor .cm-content");
  await wait(".file-editor .cm-content");
  check(area.isConnected && view.state.doc.toString().includes(insert), "Lost file edits");
  check(
    view.state.selection.main.from === length &&
      view.state.selection.main.to === length + insert.length,
    "Lost text selection",
  );
  check(document.activeElement === area, "Lost editor focus");
  await record({
    displaySaveState: visible(".editor-save-state")[0]?.innerText,
    tabs: visible(".workspace-tab").map((t) => t.innerText),
  });
  await shot("70-file");
  await press("更多操作", ".editor-header");
  await press("解释代码", ".editor-header");
  const source = await wait(".wb-sheet textarea.wb-mono");
  check(
    source.value.includes(insert) && !source.value.includes("const port"),
    "Only selected text should be attached",
  );
  await input(".wb-sheet .wb-agent-select select", "codex");
  await press("确认发送");
  await wait(".wb-sheet textarea[rows='12']", (el) => el.value.includes("order.ts"));
  await press("关闭");
  await press("更多操作", ".editor-header");
  await press("文件操作", ".editor-header");
  await click(await wait(".wb-sheet button", (e) => e.innerText === "VS Code"));
  await wait(() => !visible(".wb-sheet").length);
  await press("更多操作", ".editor-header");
  await press("文件操作", ".editor-header");
  await input('.wb-sheet input[name="copy"]', "server.js");
  await press("创建并打开副本");
  await wait(".wb-sheet [role=alert]");
  await shot("73-collision");
  await input('.wb-sheet input[name="copy"]', "copy-server.js");
  await press("创建并打开副本");
  await wait(".editor-header strong", (e) => e.textContent === "copy-server.js");
  await wait(".file-tree .file-row[data-path='copy-server.js']");
  await wait(".file-editor .cm-content", (el) => el.innerText.includes(insert));
  await click(
    await wait(
      '.workspace-tabs button[id^="workspace-file-"]',
      (el) => el.innerText.includes("server.js") && !el.innerText.includes("copy-"),
    ),
  );
  await wait(".editor-save-state", (e) => e.innerText === tx("已保存"));
  check(
    visible(".file-editor .cm-content")[0].innerText.includes(insert),
    "Copy erased source draft",
  );
  await shot("74-duplicate");
  await guide("terminal");
  await wait(".terminal");
  const first = savedWorkspace().selectedSession;
  check(
    first && !savedWorkspace().projects[0].sessions.find((s) => s.id === first).agent,
    "Expected a local terminal",
  );
  await guide("sessions");
  await press("新建交互会话", ".wb-chat header");
  await wait(() =>
    savedWorkspace().projects[0].sessions.find(
      (s) => s.id === savedWorkspace().selectedSession && s.agent,
    ),
  );
  await guide("terminal");
  check(savedWorkspace().selectedSession === first, "Created another shell instead of reusing it");
  const tabs = () => visible('.workspace-tabs [id^="workspace-session-"]');
  check(tabs().length === 2, "Expected terminal and assistant tabs");
  await click(tabs().find((tab) => tab.id !== "workspace-session-" + first));
  await wait(() => savedWorkspace().selectedSession !== first);
  await click(tabs().find((tab) => tab.id === "workspace-session-" + first));
  await wait(() => savedWorkspace().selectedSession === first);
  await shot("72-terminal");
  await click(".workspace-tabs .workspace-plus");
  await wait(() => savedWorkspace().projects[0].sessions.length === 3 && tabs().length === 3);
}

export async function notes(options) {
  await guide("notes");
  await press("新建 Markdown", ".notes-empty");
  const area = await wait(".notes-edit-area .cm-content");
  const view = EditorView.findFromDOM(area);
  check(view && !view.state.readOnly, "Notes editor not available");
  const draft = "# API guidelines\nKeep /v1/orders stable\npassword=local-only";
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: draft } });
  await pause(400);
  await shot("115-note");
  check(view.state.doc.toString() === draft, "Unexpected note change");
}

export async function ssh(options) {
  await guide("ssh");
  await click(".ssh-connection button.row-label");
  await wait(".ssh-context");
  await press("端口转发", ".ssh-context");
  const form = ".ssh-forward-form";
  const probe = (port) =>
    invoke("service_probe", { port, path: "/qa-tunnel", available: false, budgetMs: 1000 });
  for (const reverse of [false, true]) {
    const port = reverse ? options.ssh.remote : options.ssh.local;
    await input(form + " select", reverse ? "remote" : "local");
    const fields = visible(form + " input");
    await input(fields[0], String(reverse ? options.target : port));
    await input(fields[2], String(reverse ? port : options.target));
    await press("添加转发", form);
    const row = ".ssh-forward:" + (reverse ? "last-child" : "first-child");
    await press("启动转发", row);
    if (reverse) {
      await press("取消", row);
      check(!(await probe(port)).ready, "Remote forward started without confirmation");
      await press("启动转发", row);
      await press("确认远端转发", row);
    }
    await wait(row + " [role=status]", (s) =>
      s.innerText.includes(tx(reverse ? "远端转发已确认" : "本地端口正在监听")),
    );
    const response = await probe(port);
    check(response.ready && response.status === 204, "No HTTP response through SSH");
    await record({ reverse, status: response.status });
    await shot(reverse ? "82-remote" : "81-local");
    await press("停止转发", row);
    await wait(async () => !(await probe(port)).ready);
  }
  await press("远程文件", ".ssh-context");
  await press("连接文件", ".remote-file-status");
  await click('.file-tree .file-row[data-path="qa-document.txt"]');
  const area = await wait(".file-editor .cm-content");
  const view = EditorView.findFromDOM(area);
  check(view.state.doc.toString().includes("qa workspace over SFTP"), "Unexpected remote data");
  view.dispatch({ changes: { from: 0, insert: "verified " } });
  await press("保存", ".editor-header");
  await wait(".editor-save-state", (e) => e.innerText === tx("已保存"));
  await shot("83-sftp");
}
