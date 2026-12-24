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
