import type { MouseEvent } from "react";

export function suppressBrowserContextMenu(target: EventTarget): () => void {
  const suppress = (event: Event) => event.preventDefault();
  target.addEventListener("contextmenu", suppress, true);
  return () => target.removeEventListener("contextmenu", suppress, true);
}

// Some WebViews deliver the secondary mouse button without a contextmenu event.
// 部分 WebView 只上报鼠标右键按下，不再派发 contextmenu 事件。
export function rowMenuHandlers(open: (row: HTMLButtonElement, x: number, y: number) => void) {
  const show = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    open(event.currentTarget, event.clientX, event.clientY);
  };
  return {
    onMouseDown(event: MouseEvent<HTMLButtonElement>) {
      if (event.button === 2) show(event);
    },
    onContextMenu: show,
  };
}

export function positionRowMenu(element: HTMLElement, { x, y }: { x: number; y: number }) {
  const { width, height } = element.getBoundingClientRect();
  // In the bottom dock, leave space below the pointer for any lingering native tooltip.
  // 在底部面板中为鼠标下方尚未消失的系统提示留出空间。
  const top = y > window.innerHeight / 2 && y - height >= 8 ? y - height : y;
  element.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
  element.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
}
