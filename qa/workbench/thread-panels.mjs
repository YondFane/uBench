import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import { check, click, key, pause, press, shot, visible, wait } from "./helpers.mjs";

export async function toggleThreadSidebar() {
  const opening = !visible(".tw-explorer").length;
  const button = await wait("header > button.tw-panels");
  check(button.getAttribute("aria-expanded") === String(!opening), "Wrong sidebar state");
  await click(button);
  await wait(() => !!visible(".tw-explorer").length === opening);
  check(button.getAttribute("aria-expanded") === String(opening), "Sidebar state did not update");
  check(!visible(".tw main > header [role=menu]").length, "Unexpected panels menu");
}

export async function openThreadTerminal() {
  if (!visible(".tw-explorer").length) await toggleThreadSidebar();
  const overlay = getComputedStyle(await wait(".tw-explorer")).position === "absolute";
  await click(await wait(".tw-rail-icons button", (button) => button.title === tx("终端")));
  await wait(".tw-pty");
  check(!!visible(".tw-explorer").length !== overlay, "Sidebar blocked the terminal");
}

export async function checkDocumentPreview() {
  const frame = await wait(".tw-body[data-preview]");
  const panel = await wait(".tw-doc");
  const body = await wait(".tw-doc-body");
  const table = await wait(".tw-doc-body table");
  const cell = await wait(".tw-doc-body td");
  check(cell.clientWidth >= 65, "Table columns too narrow");
  check(body.scrollWidth <= body.clientWidth + 1, "Table overflowed the whole document");
  if (body.clientWidth < 800) {
    check(table.scrollWidth > table.clientWidth, "Wide table must scroll independently");
  }
  body.scrollTop = 100;
  const top = body.scrollTop;
  check(top > 0, "Expected a scrollable document");
  await toggleThreadSidebar();
  const tree = await wait(".tw-explorer");
  check(visible(".tw-doc-body")[0] === body, "Panel replaced the document");
  if (frame.clientWidth > 820) {
    await wait(() => panel.getBoundingClientRect().right <= tree.getBoundingClientRect().left + 1);
    if (frame.clientWidth >= 1120) {
      const slot = await wait(".tw-file-slot");
      await wait(
        () => Math.abs(slot.getBoundingClientRect().x - panel.getBoundingClientRect().x) < 2,
      );
      check(!frame.querySelector(".tw-conversation").inert, "Sidebar hid the conversation");
    }
  } else check(getComputedStyle(tree).position === "absolute", "Missing file drawer");
  await shot("02-panel-reader");
  await click(".tw-explorer [role=tab]:last-child");
  await click('.tw-git .git-file[data-path="server.js"]');
  await wait(".tw-git-preview .git-diff");
  if (visible(".tw-explorer").length) await press("关闭差异", ".tw-git-preview .git-diff-actions");
  else await toggleThreadSidebar();
  await wait(() => visible(".tw-doc-body")[0] === body);
  await click(".tw-explorer [role=tab]:first-child");
  await toggleThreadSidebar();
  check(visible(".tw-doc-body")[0] === body && body.scrollTop === top, "Reading position lost");
  body.scrollTop = 0;
  const isFull = () =>
    Math.abs(panel.clientWidth - frame.clientWidth) < 2 &&
    frame.querySelector(".tw-conversation").inert;
  if (frame.clientWidth < 900) {
    check(
      isFull() && !visible(".tw-grip-preview,.tw-doc-width").length,
      "Expected compact reading layout",
    );
    return;
  }
  const start = panel.clientWidth;
  check(Math.abs(start - frame.clientWidth / 2) <= 2, "Expected equal widths");
  const grip = await wait(".tw-grip-preview");
  const box = grip.getBoundingClientRect();
  await invoke("qa_resize", {
    x: Math.round(box.left + box.width / 2),
    y: Math.round(box.top + box.height / 2 + screen.height - innerHeight),
    dx: -56,
    dy: 0,
  });
  await wait(
    () => panel.clientWidth > start + 25 && localStorage.getItem("ubench.ai.panel.preview"),
  );
  const resized = panel.clientWidth;
  await click(".tw-doc-width");
  check(isFull() && !visible(".tw-grip-preview").length, "Full view did not fill the pane");
  await shot("02-reading");
  await toggleThreadSidebar();
  await wait(".tw-explorer");
  check(visible(".tw-doc-body")[0] === body, "Panel replaced the full-width document");
  await toggleThreadSidebar();
  await wait(isFull);
  await click(".tw-doc-width");
  check(panel.clientWidth === resized, "Width lost when returning to split view");
  (await wait(".tw-grip-preview")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(() => panel.clientWidth === start);
}

export async function checkFileWindows(doc) {
  await click(doc);
  await wait(".tw-doc-body h1");
  const tab = ".tw-file-strip [role=tab]";
  await click(".tw-file-strip .tw-add-tab");
  const files = await wait('.tw-explorer [role=tab]:first-child[aria-selected="true"]');
  check(document.activeElement === files, "File picker lost keyboard focus");
  check(key(files, "Escape"), "Could not cancel file picker");
  await wait(".tw-doc-body h1");
  await click(".tw-file-strip .tw-add-tab");
  await click(await wait(".tw-node button", (e) => e.title === "server.js"));
  await wait(".tw-source");
  check(visible(tab).length === 2, "Opening a file from the tree lost the previous tab");
  check(key(await wait(tab, (e) => e.title === "server.js"), "ArrowLeft"), "File tab shortcut");
  const markdown = await wait(
    tab,
    (e) => e.title === "PORT.md" && e.getAttribute("aria-selected") === "true",
  );
  check(document.activeElement === markdown, "ArrowLeft moved focus away from file tabs");
  await wait(".tw-doc-body h1");
  if (visible(".tw-explorer").length) await toggleThreadSidebar();
  const width = innerWidth;
  const top = screen.height - innerHeight;
  if (width >= 1450) {
    const box = (await wait(".tw-file-slot")).getBoundingClientRect();
    check(
      Math.abs(box.x - (await wait(".tw-doc")).getBoundingClientRect().x) < 2,
      "Split and tab bars are not aligned",
    );
    const a = (await wait(tab, (e) => e.title === "PORT.md")).getBoundingClientRect();
    const b = (await wait(tab, (e) => e.title === "server.js")).getBoundingClientRect();
    await invoke("qa_resize", {
      x: Math.round(a.left + 22),
      y: Math.round(a.top + a.height / 2 + top),
      dx: Math.round(b.left - a.left),
      dy: 0,
    });
    await wait(() => visible(tab)[0]?.title === "server.js");
    await shot("02-tabs");
    await invoke("qa_reader_windows", { width: 1200 });
    // ResizeObserver updates the split and its tab strip after the native window resizes.
    // 原生窗口缩放后，等待 ResizeObserver 同步分栏和标签位置再拖动。
    await wait(() => {
      const frame = visible(".tw-body[data-preview]")[0];
      const doc = visible(".tw-doc")[0];
      const strip = visible(".tw-file-slot")[0];
      return (
        innerWidth === 1200 &&
        frame &&
        doc &&
        strip &&
        Math.abs(frame.clientWidth / 2 - doc.clientWidth) < 2 &&
        Math.abs(strip.getBoundingClientRect().x - doc.getBoundingClientRect().x) < 2
      );
    });
  }
  (await wait(".tw-doc-body")).scrollTop = 113;
  if (width >= 1450) {
    const box = (await wait(tab, (e) => e.title === "PORT.md")).getBoundingClientRect();
    const x = Math.round(box.left + 22);
    await invoke("qa_resize", {
      x,
      y: Math.round(box.top + box.height / 2 + top),
      dx: width - 30 - x,
      dy: 110,
    });
  } else await click(".tw-detach");
  await wait(
    async () => visible(tab).length === 1 && (await invoke("qa_reader_windows")).length === 1,
  );
  await wait(".tw-source");
  await pause(750);
  await shot("02-window");
  const [[left, topEdge, w, h]] = await invoke("qa_reader_windows");
  check(
    left >= 0 && topEdge >= 0 && left + w <= screen.width && topEdge + h <= screen.height,
    "Detached reader extends outside the screen",
  );
  if (width >= 1450) {
    const x = left + 42;
    await invoke("qa_resize", {
      x,
      y: topEdge + top + 18,
      dx: (left > 200 ? 130 : 1080) - x,
      dy: 74,
    });
  } else await invoke("qa_reader_windows", { sendBack: true });
  await wait(".tw-doc-body h1");
  await wait(".tw-doc-body", (e) => e.scrollTop === 113);
  await wait(
    async () => visible(tab).length === 2 && (await invoke("qa_reader_windows")).length === 0,
  );
  await click(".tw-doc-title button:last-child");
  await wait(".tw-source");
  await click(".tw-doc-title button:last-child");
  if (visible(".tw-explorer").length) await toggleThreadSidebar();
  if (width >= 1450) {
    await invoke("qa_reader_windows", { width });
    await wait(() => innerWidth === width);
  }
}
