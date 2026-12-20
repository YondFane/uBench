import { invoke } from "@tauri-apps/api/core";
import { emptyWorkspace, workspaceKey } from "../../src/lib/workspace";
import { defaults, settingsKey } from "../../src/lib/settings";

const directory = import.meta.env.VITE_QA_SAMPLE;
const workspace = emptyWorkspace();
workspace.projects = [
  {
    id: "sample",
    name: "Sample",
    directory,
    workspaceId: workspace.selectedWorkspace,
    sessions: [],
    worktrees: [],
  },
];
workspace.selectedProject = "sample";
workspace.groups[0].selectedProject = "sample";
localStorage.setItem(workspaceKey, JSON.stringify(workspace));
localStorage.setItem(
  settingsKey,
  JSON.stringify({ ...defaults, automaticUpdates: false, language: "en" }),
);
const log = (type, fields = {}) =>
  invoke("qa_log", { message: JSON.stringify({ type, ...fields }) });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const now = () => performance.now();
const frame = () => new Promise((done) => requestAnimationFrame(() => done(now())));
const visible = (s) =>
  [...document.querySelectorAll(s)].find((el) => el.getBoundingClientRect().width > 0);
async function wait(s, extra = () => true) {
  const end = now() + 20000;
  while (now() < end) {
    const el = visible(s);
    if (el && extra(el)) return el;
    await sleep(80);
  }
  throw new Error("Missing " + s);
}
const click = async (s) => (await wait(s)).click();
const round = (n) => Math.round(n * 10) / 10;
const panels = [
  ["sidebar", ".sidebar-resizer", 60, 0],
  ["inspector", ".inspector-resizer", -60, 0],
  ["bottom", ".run-dock-divider", 0, 60],
  ["branches", ".git-dock-divider", 60, 0],
  ["code", ".git-diff-divider", 60, 0],
];
async function drag(view, [name, selector, dx, dy], sign, mode, lines, iteration) {
  const el = await wait(selector);
  const pos = () => el.getBoundingClientRect()[dx ? "left" : "top"];
  const start = pos();
  const r = el.getBoundingClientRect();
  let x = Math.round(r.x + r.width / 2),
    y = Math.round(r.y + Math.min(75, r.height / 2));
  if (name === "code") y = Math.round(view.getBoundingClientRect().top + 55);
  for (const d of [0, -1, 1, -2, 2, -3, 3]) {
    if (document.elementFromPoint(x + (dx ? d : 0), y + (dy ? d : 0))?.closest(selector) === el) {
      if (dx) x += d;
      else y += d;
      break;
    }
  }
  const events = [],
    ticks = [];
  let down,
    up,
    settled,
    first,
    trusted = true,
    stop = false;
  const observe = (e) => {
    trusted &&= e.isTrusted;
    if (e.type === "pointerdown") {
      down = now();
    }
    if (e.type === "pointermove" && down && !up) events.push(now());
    if (e.type === "pointerup") {
      up = now();
      settled = frame().then(frame);
    }
  };
  const types = ["pointerdown", "pointermove", "pointerup"];
  for (const type of types) el.addEventListener(type, observe);
  function tick() {
    if (stop) return;
    if (down && !up) {
      const t = now();
      if (!first) first = t;
      ticks.push(t);
    }
    requestAnimationFrame(tick);
  }
  tick();
  dx *= sign;
  dy *= sign;
  await invoke("qa_drag", { x, y, dx, dy });
  const limit = now() + 3000;
  while (!up && now() < limit) await sleep(25);
  stop = true;
  for (const type of types) el.removeEventListener(type, observe);
  if (!down || !up || !events.length) {
    await log("miss", { name, mode, iteration, x, y, down, up, moves: events.length });

    throw Error("No completed drag " + name);
  }
  const release = (await settled) - up;
  const end = pos();
  const moving = ticks.filter((t) => t >= events[0] && t <= events.at(-1) + 25);
  const gaps = moving.slice(1).map((t, i) => round(t - moving[i]));
  const delta = round(end - start);
  const valid =
    trusted &&
    gaps.length > 0 &&
    Math.abs(delta - (dx || dy)) <= 5 &&
    !view.style.flexBasis &&
    !view.style.height &&
    document.visibilityState === "visible";
  await log("drag", {
    mode,
    lines,
    name,
    iteration,
    warmup: iteration < 2,
    sign,
    trusted,
    valid,
    moves: events.length,
    start: round(start),
    end: round(end),
    delta,
    first: round(first - down),
    release: round(release),
    duration: round(events.at(-1) - events[0]),
    gaps,
  });
  if (!valid) throw Error("Invalid native drag " + name);
  await sleep(320);
}
async function checkWrappedRows(view) {
  const panes = [...view.querySelectorAll(".git-linked-pane")];
  if (panes.length !== 2) throw Error("Missing linked panes");
  const source = panes[0];
  const topRow = () => {
    const rect = source.getBoundingClientRect();
    return document.elementFromPoint(rect.left + rect.width / 2, rect.top + 2)?.closest("tr")
      ?.rowIndex;
  };
  source.scrollTop = source.scrollHeight;
  await sleep(1100);
  const endOffsets = () =>
    panes.map((pane) => pane.scrollHeight - pane.clientHeight - pane.scrollTop);
  const bottom = endOffsets();
  const frameBox = view.closest(".git-diff-frame");
  const initialSize = [source.clientWidth, source.clientHeight];
  frameBox.style.maxWidth = Math.floor(frameBox.clientWidth * 0.75) + "px";
  frameBox.style.maxHeight = Math.floor(frameBox.clientHeight * 0.75) + "px";
  await sleep(1400);
  const narrowSize = [source.clientWidth, source.clientHeight];
  const narrow = endOffsets();
  frameBox.style.removeProperty("max-width");
  frameBox.style.removeProperty("max-height");
  await sleep(1400);
  source.scrollTop = source.scrollHeight / 2;
  await sleep(1000);
  const before = topRow();
  const fontSize = view.style.fontSize;
  view.style.fontSize = "18px";
  await sleep(1100);
  const after = topRow();
  view.style.fontSize = fontSize;
  await sleep(800);
  const texts = source.querySelectorAll(".git-diff-text");
  const selection = window.getSelection();
  const range = document.createRange();
  range.setStartBefore(texts[4]);
  range.setEndAfter(texts[1970]);
  selection.removeAllRanges();
  selection.addRange(range);
  const selected = selection.toString().match(/export const value\d+ =/g)?.length;
  selection.removeAllRanges();
  const connected = !!view.querySelector(".git-linked-bands path[d]");
  const valid =
    [...bottom, ...narrow].every((offset) => Math.abs(offset) <= 2) &&
    narrowSize.every((size, i) => size > 0 && size < initialSize[i]) &&
    Number.isInteger(before) &&
    Math.abs(before - after) <= 1 &&
    selected === 1967 &&
    connected;
  await log("wrapped-rows", {
    bottom,
    narrow,
    initialSize,
    narrowSize,
    before,
    after,
    selected,
    connected,
    valid,
  });
  source.scrollTop = 0;
  await sleep(600);
}

async function run() {
  await wait('button[aria-label="Git"]', (button) => !button.disabled);
  await frame();
  await frame();
  await log("interactive");
  await sleep(1500);
  await log("start", {
    engine: navigator.userAgent,
    measurePositionsDuringDrag: false,
    viewport: [innerWidth, innerHeight],
    scale: devicePixelRatio,
    visibility: document.visibilityState,
  });
  await click('button[aria-label="Git"]');
  await click(".git-history-launcher");
  await click(".git-dock-commits .git-commit");

  for (const [mode, lines] of [
    ["linked", 80],
    ["linked", 2000],
    ["wrap", 2000],
    ["side", 2000],
  ]) {
    if (mode === "wrap") await click('.git-main-diff [aria-label="Word wrap"]');
    else
      await click(
        (mode === "side" ? ".git-panel:not(.git-comparison-view)" : ".git-dock-details") +
          ' .git-file[data-path="test' +
          lines +
          '.ts"]',
      );
    const view = await wait(
      ".git-diff-scroll",
      (el) =>
        el.querySelectorAll(".git-diff-text").length === lines * 2 &&
        !!el.querySelector(".git-diff-text span") &&
        el.hasAttribute("data-wrap") === (mode === "wrap"),
    );
    await document.fonts.ready;
    await sleep(1000);
    await log("ready", {
      mode,
      lines,
      layout: view.className,
      texts: view.querySelectorAll(".git-diff-text").length,
      large: view.hasAttribute("data-large"),
      size: [view.clientWidth, view.clientHeight],
    });
    for (const panel of panels) {
      if (mode === "wrap" && ["bottom", "branches"].includes(panel[0])) continue;
      for (let i = 0; i < 12; i++) {
        await drag(view, panel, i % 2 ? -1 : 1, mode, lines, i);
      }
    }
    if (mode === "wrap") {
      await checkWrappedRows(view);
      await click('.git-main-diff [aria-label="Word wrap"]');
    }
  }
  await log("complete");
}
run().catch((error) => log("error", { error: String(error), stack: error?.stack?.slice(0, 350) }));
