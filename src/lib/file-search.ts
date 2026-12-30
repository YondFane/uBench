import { StateEffect, StateField } from "@codemirror/state";
import { keymap, runScopeHandlers, type EditorView, type Panel } from "@codemirror/view";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  searchPanelOpen,
  SearchQuery,
  selectMatches,
  setSearchQuery,
} from "@codemirror/search";
import { tx } from "./i18n.ts";
import { fileHighlightLimit } from "./file-code.ts";

// CodeMirror rebuilds its panels when the UI language changes.
// 切换界面语言时 CodeMirror 会重建面板。
const setReplaceOpen = StateEffect.define<boolean>();
const replaceOpen = StateField.define<boolean>({
  create: () => false,
  update(open, transaction) {
    if (transaction.state.readOnly || !searchPanelOpen(transaction.state)) return false;
    for (const effect of transaction.effects) if (effect.is(setReplaceOpen)) return effect.value;
    return open;
  },
});

function openReplace(view: EditorView) {
  if (view.state.readOnly) return openSearchPanel(view);
  if (!searchPanelOpen(view.state)) openSearchPanel(view);
  view.dispatch({ effects: setReplaceOpen.of(true) });
  return true;
}

export const fileSearch = [
  search({ top: true, createPanel: fileSearchPanel }),
  replaceOpen,
  keymap.of([
    { key: "Mod-h", scope: "editor search-panel", run: openReplace },
    { mac: "Cmd-Alt-f", scope: "editor search-panel", run: openReplace },
  ]),
];

const icons = {
  toggle: "m5.5 3 5 5-5 5",
  prev: "M8 14V2m-5 5 5-5 5 5",
  next: "M8 2v12m-5-5 5 5 5-5",
  select: "M2 4h11M2 8h13M2 12h9",
  close: "m3.5 3.5 9 9m0-9-9 9",
};

function fileSearchPanel(view: EditorView): Panel {
  const doc = view.dom.ownerDocument;
  const dom = doc.createElement("div");
  dom.className = "cm-search file-search";
  dom.setAttribute("role", "search");
  const field = (name: string, phrase: string) => {
    const input = doc.createElement("input");
    input.name = name;
    input.setAttribute("form", "");
    input.autocomplete = "off";
    input.spellcheck = false;
    input.oninput = commit;
    input.placeholder = view.state.phrase(phrase);
    input.setAttribute("aria-label", input.placeholder);
    return input;
  };
  const button = (name: string, phrase: string, run: () => void, text?: string) => {
    const control = doc.createElement("button");
    control.type = "button";
    control.name = name;
    control.onclick = run;
    const path = icons[name as keyof typeof icons];
    if (path) {
      const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("aria-hidden", "true");
      const stroke = doc.createElementNS(svg.namespaceURI, "path");
      stroke.setAttribute("d", path);
      svg.append(stroke);
      control.append(svg);
    }
    control.title = view.state.phrase(phrase);
    control.setAttribute("aria-label", control.title);
    if (!path) control.textContent = text ?? control.title;
    return control;
  };
  const find = field("search", "Find");
  find.setAttribute("main-field", "true");
  const replace = field("replace", "Replace");
  const toggle = button("toggle", "toggle replace", () =>
    view.dispatch({ effects: setReplaceOpen.of(!view.state.field(replaceOpen)) }),
  );
  const box = doc.createElement("div");
  box.className = "file-search-box";
  const option = (name: string, phrase: string, text: string) => {
    const control = button(
      name,
      phrase,
      () => {
        control.setAttribute("aria-pressed", String(!pressed(control)));
        commit();
        find.focus();
      },
      text,
    );
    return control;
  };
  const pressed = (control: HTMLButtonElement) => control.getAttribute("aria-pressed") === "true";
  const matchCase = option("case", "match case", "Aa");
  const word = option("word", "by word", "ab");
  const regex = option("re", "regexp", ".*");
  box.append(find, matchCase, word, regex);
  const count = doc.createElement("span");
  count.setAttribute("role", "status");
  const prev = button("prev", "previous match", () => findPrevious(view));
  const next = button("next", "next match", () => findNext(view));
  const select = button("select", "all", () => {
    if (selectMatches(view)) view.focus();
  });
  const close = button("close", "close", () => closeSearchPanel(view));
  const actions = doc.createElement("div");
  actions.className = "file-search-actions";
  actions.append(count, prev, next, select, close);
  const single = button("replace", "replace", changeOne);
  const all = button("replaceAll", "replace all", () => replaceAll(view));
  const replacements = doc.createElement("div");
  replacements.className = "file-search-replace";
  replacements.append(replace, single, all);
  dom.append(toggle, box, actions, replacements);

  let query = getSearchQuery(view.state);
  function changeOne() {
    if (view.state.readOnly || !query.valid) return;
    if (view.state.selection.main.empty && !findNext(view)) return;
    replaceNext(view);
  }
  // At the top of a file there may be no scroll space to reveal a covered match.
  // 文件开头可能没有足够的滚动空间来避开浮层。
  function revealMatch() {
    if (!query.valid || view.state.selection.main.empty || dom.classList.contains("docked")) return;
    view.requestMeasure({
      key: dom,
      read() {
        const panel = dom.getBoundingClientRect();
        const match = view.contentDOM.querySelector(".cm-searchMatch-selected");
        return (
          match &&
          Array.from(match.getClientRects()).some(
            (r) =>
              r.top < panel.bottom &&
              r.bottom > panel.top &&
              r.right > panel.left &&
              r.left < panel.right,
          )
        );
      },
      write(overlap) {
        if (overlap) {
          dom.classList.add("docked");
          view.requestMeasure();
        }
      },
    });
  }
  function showReplace() {
    const expanded = view.state.field(replaceOpen);
    toggle.hidden = view.state.readOnly;
    toggle.setAttribute("aria-expanded", String(expanded));
    replacements.hidden = !expanded;
    const target = expanded && find.value ? replace : find;
    target.focus();
    target.select();
    revealMatch();
  }
  function commit() {
    const value = new SearchQuery({
      search: find.value,
      replace: replace.value,
      caseSensitive: pressed(matchCase),
      wholeWord: pressed(word),
      regexp: pressed(regex),
    });
    if (!value.eq(query)) view.dispatch({ effects: setSearchQuery.of(value) });
  }

  // Cache only a bounded set of matches. Moving the caret must not rescan the file.
  // 只缓存有限数量的匹配项，避免光标移动时重新扫描文件。
  const limit = 1000;
  const matches: { from: number; to: number }[] = [];
  let pending: ReturnType<typeof setTimeout> | undefined;
  function scanMatches() {
    pending = undefined;
    if (query.valid) {
      const cursor = query.getCursor(view.state);
      while (matches.length <= limit) {
        const item = cursor.next();
        if (item.done) break;
        matches.push({ from: item.value.from, to: item.value.to });
      }
    }
    updateCount();
  }
  function updateCount() {
    const { from, to } = view.state.selection.main;
    const index = matches.findIndex((m) => m.from === from && m.to === to);
    const total = matches.length > limit ? limit + "+" : String(matches.length);
    if (pending !== undefined) count.textContent = "…";
    else if (!query.search) count.textContent = "";
    else if (!query.valid) count.textContent = tx("正则无效");
    else if (!matches.length) count.textContent = tx("无结果");
    else count.textContent = index >= 0 ? index + 1 + " / " + total : total;
    count.title = count.textContent;
    prev.disabled = next.disabled = pending === undefined && !matches.length;
    single.disabled = all.disabled = view.state.readOnly || next.disabled;
    select.disabled = !matches.length || matches.length > limit;
  }
  function refresh(docChanged: boolean) {
    const state = view.state;
    const value = getSearchQuery(state);
    const scan =
      docChanged ||
      value.search !== query.search ||
      value.regexp !== query.regexp ||
      value.caseSensitive !== query.caseSensitive ||
      value.wholeWord !== query.wholeWord;
    query = value;
    if (find.value !== query.search) find.value = query.search;
    if (replace.value !== query.replace) replace.value = query.replace;
    matchCase.setAttribute("aria-pressed", String(query.caseSensitive));
    word.setAttribute("aria-pressed", String(query.wholeWord));
    regex.setAttribute("aria-pressed", String(query.regexp));
    find.setAttribute("aria-invalid", String(!!query.search && !query.valid));
    if (scan) {
      clearTimeout(pending);
      matches.length = 0;
      if (!query.valid || state.doc.length < fileHighlightLimit) return scanMatches();
      pending = setTimeout(scanMatches, 160);
    }
    updateCount();
  }
  dom.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (runScopeHandlers(view, event, "search-panel")) {
      event.preventDefault();
    } else if (event.key === "Enter" && (event.target === find || event.target === replace)) {
      event.preventDefault();
      if (!query.valid) return;
      if (event.target === replace) changeOne();
      else (event.shiftKey ? findPrevious : findNext)(view);
    }
  };
  return {
    dom,
    top: true,
    mount() {
      refresh(true);
      showReplace();
    },
    destroy() {
      clearTimeout(pending);
    },
    update(update) {
      const value = getSearchQuery(update.state);
      const accessChanged = update.startState.readOnly !== update.state.readOnly;
      if (update.docChanged || value !== query || accessChanged) {
        refresh(update.docChanged);
      } else if (update.selectionSet) updateCount();
      if (update.selectionSet || update.geometryChanged || update.docChanged) revealMatch();
      if (
        accessChanged ||
        update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setReplaceOpen)))
      )
        showReplace();
    },
  };
}
