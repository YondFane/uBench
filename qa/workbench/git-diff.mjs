import { invoke } from "@tauri-apps/api/core";
import { check, click, guide, pause, press, record, shot, wait } from "./helpers.mjs";

async function openComparison(options) {
  await guide("git");
  await click(".git-history-launcher");
  await click(".git-dock-commits .git-commit");
  const opened = performance.now();
  await click('.git-dock-details .git-file[data-path="src/order.ts"]');
  // The 10,000-line patch limit includes five Git header lines on a complete replacement.
  // 整体替换时，10,000 行补丁上限包含五行 Git 文件头。
  const count = Math.min(options.lines * 2, 9995);
  const rendered = (el) =>
    el.querySelectorAll(".git-diff-text").length === count &&
    (options.varied || !!el.querySelector(".git-diff-text span"));
  const linked = await wait(".git-linked-diff", rendered, 25000);
  const sides = [...linked.querySelectorAll(".git-linked-pane")].map(
    (p) => p.querySelectorAll(".git-diff-text").length,
  );
  await record({ sides, lines: options.lines, varied: options.varied });
  check(
    sides[0] === options.lines && sides[1] === count - options.lines,
    "Unexpected patch contents",
  );
  if (count < options.lines * 2)
    await wait(".inspector-message", (el) => el.innerText.includes("10,000"));
  return { initialMs: performance.now() - opened, rendered };
}

async function wrappedReflow(view, panes, profile) {
  const left = panes[0];
  const frame = view.closest(".git-diff-frame");
  const size = () => [left.clientWidth, left.clientHeight];
  const initial = size();
  const top = () => {
    const box = left.getBoundingClientRect();
    return document.elementFromPoint(box.left + box.width / 2, box.top + 2)?.closest("tr")
      ?.rowIndex;
  };
  const font = view.style.fontSize;
  try {
    frame.style.maxWidth = Math.floor(frame.clientWidth * 0.75) + "px";
    frame.style.maxHeight = Math.floor(frame.clientHeight * 0.75) + "px";
    await pause(1400);
    const narrow = size();
    const offsets = panes.map((p) => p.scrollHeight - p.scrollTop - p.clientHeight);
    await record({ initial, narrow, offsets });
    check(
      narrow.every((n, i) => n > 0 && n < initial[i]) && offsets.every((n) => Math.abs(n) <= 2),
      "Wrapped diff lost the last line after resize",
    );
    frame.style.removeProperty("max-width");
    frame.style.removeProperty("max-height");
    await pause(1400);
    left.scrollTop = left.scrollHeight / 2;
    await pause(1000);
    function verifyFont(pixels) {
      for (const pane of panes) {
        const rect = pane.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        check(
          hit?.closest("tr") &&
            !hit.closest("[data-skipped]") &&
            getComputedStyle(hit.closest("tr")).fontSize === pixels + "px",
          "Visible text retained the wrong size",
        );
      }
    }
    for (const pixels of profile ? [18, 12, 24, 14] : [18]) {
      const before = top();
      const start = performance.now();
      const frames = [];
      const paints = [];
      let handle;
      let finished = false;
      const observe = () => {
        frames.push([
          Math.round(performance.now() - start),
          top(),
          ...panes.flatMap((p) => [p.scrollTop, p.scrollHeight]),
        ]);
        // A resize observer can restore the row after rAF but still before paint. Check again on the next turn.
        // 尺寸观察器可以在帧回调之后、绘制之前恢复当前行。下一次任务中再核对是否仍为空。
        if (frames.at(-1)[1] === undefined) {
          setTimeout(() => {
            if (!finished) paints.push([Math.round(performance.now() - start), top()]);
          }, 0);
        }
        handle = requestAnimationFrame(observe);
      };
      if (profile) observe();
      view.style.fontSize = pixels + "px";
      await pause(1300);
      finished = true;
      if (profile) cancelAnimationFrame(handle);
      const after = top();
      await record({
        before,
        after,
        pixels,
        skipped: view.querySelectorAll("[data-skipped]").length,
        positions: panes.map((pane) => {
          const rect = pane.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 2);
          return [pane.scrollTop, pane.scrollHeight, rect.height, hit?.tagName, hit?.className];
        }),
        frames: profile ? frames : undefined,
        paints: profile ? paints : undefined,
      });
      verifyFont(pixels);
      check(
        Number.isInteger(before) &&
          Math.abs(before - after) <= 1 &&
          paints.every(([, row]) => Number.isInteger(row)),
        "Wrapped diff moved after a font change",
      );
    }
    if (profile) {
      view.style.fontSize = "20px";
      await pause(1300);
      const start = top();
      left.scrollTop = left.scrollHeight * 0.2;
      await pause(1200);
      verifyFont(20);
      const revealed = top();
      check(Number.isInteger(revealed) && revealed < start - 40, "Cannot reveal a distant section");
      await record({ start, revealed, font: 20 });
    }
  } finally {
    frame.style.removeProperty("max-width");
    frame.style.removeProperty("max-height");
    view.style.fontSize = font;
    await pause(800);
  }
}

export async function dragging(options) {
  const { initialMs, rendered } = await openComparison(options);
  const linkedAt = performance.now();
  if (options.layout === "wrap") await press("自动换行", ".git-diff-actions");
  if (options.layout === "unified" || options.layout === "split")
    await press("切换统一 Diff", ".git-diff-actions");
  if (options.layout === "split") await press("切换左右对比", ".git-diff-actions");
  const mode = {
    linked: ".git-linked-diff",
    wrap: ".git-linked-diff[data-wrap]",
    split: ".git-side-diff",
    unified: ".git-unified-diff",
  };
  const view = await wait(mode[options.layout], rendered, 25000);
  await record({
    layout: options.layout,
    initialMs: Math.round(initialMs),
    switchMs: Math.round(performance.now() - linkedAt),
  });
  await record({
    grid: getComputedStyle(document.querySelector(".app-shell")).gridTemplateRows,
    shell: document.querySelector(".app-shell").getBoundingClientRect(),
    dock: document.querySelector(".run-dock").getBoundingClientRect(),
  });
  await shot("40-diff");
  const spanCount = (el) => el.querySelectorAll(".git-diff-text span:not(.git-diff-inline)").length;
  const syntaxCount = spanCount(view);
  await record({
    syntaxCount,
    pending: view.querySelectorAll("[data-pending-syntax]").length,
    skipped: view.querySelectorAll("tbody[data-skipped]").length,
    sections: view.querySelectorAll("tbody[data-segment]").length,
    visibilityEvents: "oncontentvisibilityautostatechange" in view,
  });
  if (options.lines === 2000 || (options.lines === 4000 && !options.varied))
    check(syntaxCount > 0, "Missing syntax near first viewport");
  const token = view.querySelector(".git-diff-text span:not(.git-diff-inline)");
  await record({
    highlight: token?.className,
    colors: token
      ? [getComputedStyle(token).color, getComputedStyle(token.parentElement).color]
      : [],
  });
  check(view.isConnected, "Git diff was unmounted");
  for (const [selector, dx, dy] of [
    [".sidebar-resizer", 45, 0],
    [".inspector-resizer", -45, 0],
    [".run-dock-divider", 0, 42],
    [".git-dock-divider", 40, 0],
    [".git-diff-divider", -35, 0],
  ]) {
    if (selector === ".git-diff-divider" && options.layout === "unified") continue;
    const target = await wait(selector);
    const r = target.getBoundingClientRect();
    let x = Math.round(r.left + r.width / 2);
    let y = Math.round(
      selector === ".git-diff-divider"
        ? view.getBoundingClientRect().top + 55
        : r.top + Math.min(r.height / 2, 70),
    );
    for (const d of [0, -1, 1, -2, 2, -3, 3]) {
      if (
        document.elementFromPoint(x + (dx ? d : 0), y + (dy ? d : 0))?.closest(selector) === target
      ) {
        if (dx) x += d;
        else y += d;
        break;
      }
    }
    await record({
      selector,
      r,
      x,
      y,
      hit: document.elementFromPoint(x, y)?.className,
      offset: screen.height - innerHeight,
    });
    check(
      document.elementFromPoint(x, y)?.closest(selector) === target,
      "Hidden resize handle " + selector,
    );
    const timings = {};
    function profile(event) {
      const start = performance.now();
      const row = (timings[event.type] = {});
      window.addEventListener(
        event.type,
        () => {
          row.handlers = performance.now() - start;
          view.getBoundingClientRect();
          row.layout = performance.now() - start;
        },
        { once: true },
      );
      requestAnimationFrame(() => {
        row.first = performance.now() - start;
        requestAnimationFrame(() => (row.second = performance.now() - start));
      });
    }
    if (options.profile) {
      target.addEventListener("pointerdown", profile, { once: true });
      target.addEventListener("pointerup", profile, { once: true });
    }
    await invoke("qa_resize", { x, y: y + screen.height - innerHeight, dx, dy });
    await pause(360);
    if (options.profile) await record({ selector, timings });
    const after = target.getBoundingClientRect();
    const delta = dx ? after.left - r.left : after.top - r.top;
    await record({ selector, delta });
    check(Math.abs(delta - (dx || dy)) <= 5, "Panel missed its target " + selector);
  }
  if (view.matches(".git-linked-diff")) {
    const panes = [...view.querySelectorAll(".git-linked-pane")];
    const pane = panes[0];
    pane.scrollTop = pane.scrollHeight;
    await pause(800);
    if (syntaxCount > 0) {
      for (const area of panes)
        if (spanCount(area))
          await wait(
            () =>
              spanCount([...area.querySelectorAll(".git-diff-text")].at(-2).closest("tbody")) > 0,
          );
    }
    const bottom = panes.map((p) => p.scrollHeight - p.clientHeight - p.scrollTop);
    check(
      bottom.every((n) => Math.abs(n) <= 2),
      "Linked end offsets " + bottom.join(","),
    );
    if (options.layout === "wrap") await wrappedReflow(view, panes, options.profile);
    pane.scrollTop = 0;
    await pause(500);
    const source = pane.querySelectorAll(".git-diff-text");
    const range = document.createRange();
    const end = Math.min(1970, source.length - 1);
    range.setStartBefore(source[4]);
    range.setEndAfter(source[end]);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const count = selection.toString().match(/export const value\d+ =/g)?.length;
    selection.removeAllRanges();
    await record({ bottom, lines: options.lines, count, layout: options.layout });
    check(count === end - 3, "Selection omitted rows " + count);
    check(view.querySelector(".git-linked-bands path[d]"), "Missing connectors");
  } else {
    view.scrollTop = view.scrollHeight;
    await pause(600);
    const source = view.querySelectorAll(".git-diff-text");
    const last = source[source.length - 1];
    const bottom = view.scrollHeight - view.clientHeight - view.scrollTop;
    check(
      Math.abs(bottom) <= 2 &&
        last.textContent.includes(
          "value" +
            (options.layout === "unified" ? source.length - options.lines - 1 : options.lines - 1) +
            " ",
        ),
      "Missing final row",
    );
    if (options.lines === 8000) {
      const after =
        options.layout === "split"
          ? [...view.querySelectorAll('td[data-side="after"] .git-diff-text')].at(-1)
          : last;
      check(after?.textContent.includes("value1994 "), "Missing last in-budget new line");
      if (options.layout === "split") {
        const empty = view.querySelectorAll("td.diff-empty");
        check(
          empty.length === 6005 && [...empty].every((cell) => !cell.firstChild),
          "Unexpected filler rows",
        );
      }
      after.scrollIntoView({ block: "center" });
      await wait(() => spanCount(after.closest("tbody")) > 0);
      view.scrollTop = view.scrollHeight;
      await pause(480);
    } else if (syntaxCount > 0) await wait(() => spanCount(last.closest("tbody")) > 0);
    const position = last.getBoundingClientRect().bottom;
    check(
      Math.abs(position - view.getBoundingClientRect().bottom) < 34,
      "Hidden final row " + position,
    );
    if (options.layout === "split") {
      const header = view.querySelector("th").getBoundingClientRect();
      const cell = last.closest("td").getBoundingClientRect();
      const handle = view.querySelector(".git-diff-divider").getBoundingClientRect();
      await record({ header, cell, handle });
      if (view.hasAttribute("data-large")) {
        check(
          Math.abs(handle.top - view.getBoundingClientRect().top) < 3 &&
            Math.abs(handle.height - view.clientHeight) <= 2 &&
            Math.abs(handle.x + handle.width / 2 - header.right) < 2,
          "Divider must follow the visible column boundary",
        );
        check(
          document
            .elementFromPoint(handle.x + handle.width / 2, handle.bottom - 12)
            ?.closest(".git-diff-divider"),
          "Cannot grab divider on last page",
        );
      }
      check(
        Math.abs(header.right - (options.lines === 8000 ? cell.right : cell.left)) <= 2,
        "Code columns lost alignment",
      );
      check(
        Math.abs(header.top - view.getBoundingClientRect().top) < 3,
        "Column header scrolled away",
      );
    }
    view.scrollTop = 0;
    await pause(500);
    const range = document.createRange();
    range.setStartBefore(source[4]);
    range.setEndAfter(source[source.length - 2]);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const count = selection.toString().match(/export const value\d+ =/g)?.length;
    selection.removeAllRanges();
    await record({ bottom, lines: options.lines, count, layout: options.layout });
    check(count === source.length - 5, "Selection omitted rows " + count + " " + source.length);
  }
}
