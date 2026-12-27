import { invoke } from "@tauri-apps/api/core";
import { tx } from "../../src/lib/i18n";
import { workspaceKey } from "../../src/lib/workspace";

export const record = (value, screen) =>
  invoke("qa_event", { message: JSON.stringify(value), screen });

export const pause = (ms = 110) => new Promise((resolve) => setTimeout(resolve, ms));

export const visible = (selector) =>
  [...document.querySelectorAll(selector)].filter(
    (element) =>
      element.getBoundingClientRect().width &&
      element.getBoundingClientRect().height &&
      getComputedStyle(element).visibility === "visible",
  );

export const check = (pass, message) => {
  if (!pass) throw Error(message);
};

export const savedWorkspace = () => JSON.parse(localStorage.getItem(workspaceKey));

export async function wait(selector, predicate = () => true, limit = 10000) {
  const from = performance.now();
  do {
    const item =
      typeof selector === "function" ? await selector() : visible(selector).find(predicate);
    if (item) return item;
    await pause(80);
  } while (performance.now() - from < limit);
  throw Error(
    "Not found " + String(selector).slice(0, 120) + " " + String(predicate).slice(0, 130),
  );
}

export async function click(selector) {
  const button = typeof selector === "string" ? await wait(selector, (e) => !e.disabled) : selector;
  check(button && !button.disabled, "Button is disabled " + selector);
  button.click();
  await pause();
}

export async function press(name, scope = ".wb-sheet[open]") {
  const label = tx(name);
  const button = await wait(
    scope + " button",
    (e) =>
      !e.disabled && (e.textContent.trim() === label || e.getAttribute("aria-label") === label),
  ).catch((error) => {
    throw new Error(label + " " + error.message);
  });
  await click(button);
}

export async function input(selector, text) {
  const element = typeof selector === "string" ? await wait(selector) : selector;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(element, text);
  element.dispatchEvent(
    new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }),
  );
  await pause();
}

export async function shot(name) {
  // The document can update before WebKit has painted the new layer into the X11 window.
  // DOM 更新时 WebKit 可能还未将新图层绘制到 X11 窗口。
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await pause(710);
  const overflow = visible(
    ".wb-top,.wb-head,.wb-launch,.wb-foot,.wb-card,.wb-row,.wb-sheet,.wb-modal-body,.developer-tools",
  )
    .filter((el) => el.clientWidth + 3 < el.scrollWidth)
    .map((el) => el.className + " " + el.clientWidth + "/" + el.scrollWidth);
  if (name !== "99-error")
    check(
      !document.body.textContent.includes("[Missing translation]"),
      "Missing translated UI at " + name,
    );
  await record({ name, overflow }, name);
}

export async function guide(id) {
  await click(".wb-find");
  await click('[data-jump="' + id + '"]');
}

export function key(target, code, options = {}) {
  const e = new KeyboardEvent("keydown", {
    code,
    key: code.startsWith("Key") ? code.slice(3).toLowerCase() : code,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}

export async function rightClickRow(row) {
  row.scrollIntoView({ block: "nearest" });
  await pause();
  const rect = row.getBoundingClientRect();
  const x = Math.round(
    rect.left + (row.matches(".git-commit") ? rect.width / 2 : Math.min(rect.width / 2, 65)),
  );
  const y = Math.round(rect.top + rect.height / 2);
  check(row.contains(document.elementFromPoint(x, y)), "Git row is covered");
  await invoke("qa_right_click", { x, y: y + screen.height - innerHeight });
}

export const book = async (options) =>
  JSON.parse((await invoke("workbench_read", { directory: options.projects[0] })).data);
