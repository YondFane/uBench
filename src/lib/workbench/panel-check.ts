import { tx } from "../i18n.ts";

// Drive only these local splitters. Imported reports cannot provide targets, commands or event sequences.
// 只驱动以下本地分隔条，导入报告不能指定目标、命令或事件序列。
const handles = [
  "sidebar-resizer",
  "inspector-resizer",
  "run-dock-divider",
  "git-dock-divider",
  "git-diff-divider",
];
const generated = new WeakSet<Event>();

export function needsPanelGuide(root: Element | null) {
  if (!root) return false;
  // A highlighted short diff also makes live resizing expensive in a WebView.
  // 在 WebView 中，实时调整带高亮的短差异也会触发昂贵的布局计算。
  const selector = ".git-diff-scroll";
  const first = root.querySelector(selector);
  if (!first) return false;
  if (first.clientWidth) return true;
  return Array.from(root.querySelectorAll(selector)).some((view) => view.clientWidth > 0);
}

export type PanelGuide = { move: (delta: number) => void; close: () => void };

// Move one fixed line outside the panels so WebKit can reuse their contents during the drag.
// 拖动时只移动面板之外的一条固定参考线，让 WebKit 复用各面板内容。
export function beginPanelGuide(handle: HTMLElement): PanelGuide | null {
  const shell = handle.closest(".app-shell");
  const line = shell?.querySelector<HTMLElement>(":scope > .panel-resize-guide");
  if (!line || line.style.transform || !needsPanelGuide(shell)) return null;
  const rect = handle.getBoundingClientRect();
  const horizontal = handle.getAttribute("aria-orientation") === "horizontal";
  const x = horizontal ? rect.left : rect.left + rect.width / 2 - 1;
  const y = horizontal ? rect.top + rect.height / 2 - 1 : rect.top;
  const scale = horizontal ? `scaleX(${rect.width / 2})` : `scaleY(${rect.height / 2})`;
  const move = (delta: number) => {
    line.style.transform = `translate3d(${x + (horizontal ? 0 : delta)}px,${y + (horizontal ? delta : 0)}px,0) ${scale}`;
  };
  move(0);
  return {
    move,
    close: () => {
      line.style.removeProperty("transform");
    },
  };
}

export function capturePanel(el: HTMLElement, event: PointerEvent) {
  if (generated.has(event)) return;
  const { pointerId } = event;
  el.setPointerCapture(pointerId);
  // Moving focus makes WebKit traverse the entire diff and interrupts editor selections.
  // 移动焦点会让 WebKit 遍历整个对比区并中断编辑器选区。
  const host = el.ownerDocument.defaultView;
  if (!host) return;
  const Pointer = host.PointerEvent;
  const remove = () => {
    host.removeEventListener("keydown", key, true);
    host.removeEventListener("blur", cancel);
    for (const type of ["lostpointercapture", "pointercancel", "pointerup"] as const)
      host.removeEventListener(type, done, true);
  };
  function done(e: PointerEvent) {
    if (e.pointerId === pointerId) remove();
  }
  function cancel() {
    remove();
    if (el.isConnected)
      el.dispatchEvent(new Pointer("pointercancel", { pointerId, bubbles: true }));
    if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId);
  }
  function key(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  }
  host.addEventListener("keydown", key, true);
  host.addEventListener("blur", cancel);
  for (const type of ["lostpointercapture", "pointercancel", "pointerup"] as const)
    host.addEventListener(type, done, true);
}

export function panelInput(event: Event) {
  return generated.has(event);
}

function nextFrame(signal: AbortSignal) {
  return new Promise<void>((done) => {
    if (signal.aborted) {
      done();
      return;
    }
    const stop = () => {
      window.cancelAnimationFrame(id);
      done();
    };
    const id = window.requestAnimationFrame(() => {
      signal.removeEventListener("abort", stop);
      done();
    });
    signal.addEventListener("abort", stop, { once: true });
  });
}

function position(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const vertical = element.getAttribute("aria-orientation") !== "horizontal";
  const x = rect.left + rect.width / 2;
  const y = rect.top + Math.min(50, rect.height / 2);
  const visible =
    element.isConnected &&
    rect.width > 0 &&
    rect.height > 0 &&
    x >= 0 &&
    y >= 0 &&
    x < window.innerWidth &&
    y < window.innerHeight &&
    !element.closest("[hidden],[inert]") &&
    window.getComputedStyle(element).visibility === "visible";
  return { vertical, x, y, visible, at: vertical ? x : y };
}

function distance(el: HTMLElement) {
  const value = Number(el.getAttribute("aria-valuenow"));
  const maximum = Number(el.getAttribute("aria-valuemax"));
  if (el.classList.contains("sidebar-resizer")) {
    if (value < 100) return 0;
    return maximum - value < 26 ? -24 : 24;
  }
  if (el.classList.contains("inspector-resizer")) return maximum - value < 6 ? 24 : -24;
  if (el.classList.contains("run-dock-divider")) {
    const dock = el.closest(".run-dock");
    return dock && dock.getBoundingClientRect().height < 196 ? -24 : 24;
  }
  return value > 50 ? -24 : 24;
}

export async function checkPanels(signal: AbortSignal, rounds: number) {
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 5) throw Error(tx("请选择 1 至 5 轮。"));
  // Wait for the original page, its focus and its layout to return after closing the dialog.
  // 等待确认框关闭，并等原页面、焦点与布局恢复。
  for (let n = 0; n < 4; n++) await nextFrame(signal);
  if (signal.aborted) return;
  const targets = handles
    .flatMap((name) => [
      ...document.querySelectorAll<HTMLElement>(`.app-shell .${name}[role="separator"]`),
    ])
    .filter((el) => position(el).visible && distance(el) !== 0)
    .slice(0, 6);
  if (!targets.length || typeof PointerEvent === "undefined")
    throw Error(tx("当前页面没有可测试的分隔条。"));
  const previous = document.activeElement;
  const allowed = () =>
    !signal.aborted &&
    !document.hidden &&
    !document.querySelector("dialog[open]:not(.developer-tools), .branch-menu,.context-menu");
  const sweep = async (el: HTMLElement, delta: number) => {
    const start = position(el);
    if (!allowed() || !start.visible) throw Error(tx("面板布局已改变，测试停止。"));
    const send = (name: string, offset: number) => {
      const event = new PointerEvent(name, {
        bubbles: true,
        cancelable: true,
        pointerId: 61431,
        pointerType: "mouse",
        isPrimary: true,
        button: name === "pointermove" ? -1 : 0,
        buttons: name === "pointerup" || name === "pointercancel" ? 0 : 1,
        clientX: start.x + (start.vertical ? offset : 0),
        clientY: start.y + (start.vertical ? 0 : offset),
      });
      generated.add(event);
      el.dispatchEvent(event);
    };
    let held = true,
      moved = 0;
    const at = performance.now();
    try {
      send("pointerdown", 0);
      do {
        await nextFrame(signal);
        if (signal.aborted) return;
        if (!el.isConnected || !allowed()) throw Error(tx("面板布局已改变，测试停止。"));
        // Even a long first paint must leave a measurable path. Keep its full delay in the report.
        // 首帧耗时过长时仍应采到有效轨迹，并在报告中保留完整等待时间。
        const phase = Math.min(1, ++moved / 8, (performance.now() - at) / 540);
        send("pointermove", delta * phase);
        if (phase >= 1) break;
      } while (true);
      send("pointerup", delta);
      held = false;
      for (let n = 0; n < 3; n++) await nextFrame(signal);
    } finally {
      if (held) send("pointercancel", 0);
    }
  };
  try {
    for (let i = 0; i < rounds; i++) {
      for (const target of targets) {
        if (signal.aborted) return;
        const initial = position(target);
        const change = distance(target);
        if (change === 0) throw Error(tx("面板布局已改变，测试停止。"));
        await sweep(target, change);
        if (signal.aborted) return;
        const end = position(target);
        if (!end.visible) throw Error(tx("面板布局已改变，测试停止。"));
        const delta = end.at - initial.at;
        if (Math.abs(delta) < 2) throw Error(tx("分隔条已达到尺寸限制。调整布局后再试。"));
        await sweep(target, -delta);
        if (signal.aborted) return;
        if (Math.abs(position(target).at - initial.at) > 3)
          throw Error(tx("面板未回到原位，请检查布局。"));
      }
    }
  } finally {
    if (!signal.aborted && previous instanceof HTMLElement && previous.isConnected)
      previous.focus({ preventScroll: true });
  }
}
