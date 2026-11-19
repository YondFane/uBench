import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { highlightCode, tagHighlighter, tags } from "@lezer/highlight";
import type { LanguageDescription } from "@codemirror/language";
import { fileInvoke } from "./file-target.ts";
import type { FileData } from "./file-document.ts";
import { tx } from "./i18n.ts";
import { linkedNoteId } from "./note-blocks.ts";
import { noteCodeLanguage } from "./note-code-language.ts";
import { previewAssetPath, previewImageData } from "./preview-assets.ts";

type PreviewImage = { source: string; alt: string; title: string | null };
type FenceHighlight = { pending: Set<LanguageDescription>; remaining: number };
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: false });
const rasterImage = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+={0,2}$/i;
const highlightLimit = 64 * 1024;
const noteCodeHighlighter = tagHighlighter([
  { tag: [tags.name, tags.propertyName], class: "note-code-name" },
  { tag: tags.string, class: "note-code-string" },
  { tag: [tags.number, tags.atom], class: "note-code-literal" },
  { tag: [tags.keyword, tags.bool, tags.null], class: "note-code-keyword" },
  { tag: [tags.comment, tags.meta], class: "note-code-comment" },
  { tag: tags.invalid, class: "note-code-error" },
]);

const renderFence = markdown.renderer.rules.fence!;
markdown.renderer.rules.fence = (tokens, index, options, env, renderer) => {
  const state = env?.fenceHighlight as FenceHighlight | undefined;
  const token = tokens[index];
  if (!state || token.content.length > state.remaining)
    return renderFence(tokens, index, options, env, renderer);
  const language = noteCodeLanguage(markdown.utils.unescapeAll(token.info));
  if (!language || !token.content.trim()) return renderFence(tokens, index, options, env, renderer);
  state.remaining -= token.content.length;
  const parser = language.support?.language.parser;
  if (!parser) {
    state.pending.add(language);
    return renderFence(tokens, index, options, env, renderer);
  }
  const highlight = (source: string) => {
    try {
      const html: string[] = [];
      highlightCode(
        source,
        parser.parse(source),
        noteCodeHighlighter,
        (text, classes) => {
          const escaped = markdown.utils.escapeHtml(text);
          html.push(classes ? `<span class="${classes}">${escaped}</span>` : escaped);
        },
        () => html.push("\n"),
      );
      return html.join("");
    } catch {
      return "";
    }
  };
  return renderFence(tokens, index, { ...options, highlight }, env, renderer);
};

markdown.renderer.rules.image = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const alt = renderer.renderInlineAsText(token.children ?? [], options, env);
  const label = markdown.utils.escapeHtml(tx("[图片：{p0}]", { p0: alt }));
  const images = env?.images as PreviewImage[] | undefined;
  if (!images) return `<span class="preview-image-label">${label}</span>`;
  const id =
    images.push({
      source: String(token.attrGet("src") ?? ""),
      alt,
      title: token.attrGet("title")?.toString() ?? null,
    }) - 1;
  return `<span class="preview-image-label" data-preview-image="${id}">${label}</span>`;
};

markdown.core.ruler.after("inline", "note_tasks", (state) => {
  if (!state.env.tasks) return;
  for (let index = 0; index < state.tokens.length; index++) {
    if (state.tokens[index].type !== "list_item_open") continue;
    const paragraph = state.tokens[index + 1];
    const inline = state.tokens[index + 2];
    const text = inline?.children?.[0];
    if (paragraph?.type !== "paragraph_open" || text?.type !== "text") continue;
    const marker = /^\[([ x])\]\s+/i.exec(text.content);
    if (!marker) continue;
    const checkbox = new state.Token("html_inline", "", 0);
    checkbox.content = `<input type="checkbox" disabled${marker[1] === " " ? "" : " checked"}> `;
    text.content = text.content.slice(marker[0].length);
    inline.children?.unshift(checkbox);
    state.tokens[index].attrSet("class", "note-task-item");
  }
});

markdown.core.ruler.after("inline", "note_blocks", (state) => {
  if (!state.env.noteBlocks) return;
  for (let index = 0; index < state.tokens.length; index++) {
    const token = state.tokens[index];
    for (const child of token.children ?? []) {
      if (child.type !== "link_open") continue;
      const id = linkedNoteId(String(child.attrGet("href") ?? ""));
      if (id) {
        child.attrSet("href", "#");
        child.attrSet("data-note-id", id);
      }
    }
    if (token.type !== "blockquote_open") continue;
    const paragraph = state.tokens[index + 1];
    const inline = state.tokens[index + 2];
    const paragraphEnd = state.tokens[index + 3];
    if (
      paragraph?.type !== "paragraph_open" ||
      inline?.type !== "inline" ||
      paragraphEnd?.type !== "paragraph_close"
    )
      continue;
    const details = /^\[!DETAILS\][ \t]+([^\n]+)$/.exec(inline.content)?.[1].trim();
    if (!details && inline.content !== "[!NOTE]") continue;
    let end = index + 4;
    while (end < state.tokens.length && state.tokens[end].level !== token.level) end++;
    const closing = state.tokens[end];
    if (closing?.type !== "blockquote_close") continue;
    token.tag = closing.tag = details ? "details" : "aside";
    token.attrSet("class", details ? "note-details" : "note-callout");
    paragraph.tag = paragraphEnd.tag = details ? "summary" : "p";
    if (!details) paragraph.attrSet("class", "note-callout-title");
    const label = new state.Token("text", "", 0);
    label.content = details || tx("标注");
    inline.children = [label];
  }
});

export function renderMarkdownPreview(
  source: string,
  options?: { tasks?: boolean; highlightFences?: boolean; noteBlocks?: boolean },
) {
  const images: PreviewImage[] = [];
  const fenceHighlight: FenceHighlight | undefined = options?.highlightFences
    ? { pending: new Set(), remaining: highlightLimit }
    : undefined;
  const html = DOMPurify.sanitize(
    markdown.render(source, {
      images,
      tasks: options?.tasks,
      fenceHighlight,
      noteBlocks: options?.noteBlocks,
    }),
    {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["img", "iframe", "style", "form"],
      FORBID_ATTR: ["style"],
    },
  );
  return {
    markup: { __html: html },
    images,
    pendingLanguages: [...(fenceHighlight?.pending ?? [])],
  };
}

export async function readMarkdownImage(directory: string, documentPath: string, source: string) {
  if (rasterImage.test(source)) return source;
  const path = previewAssetPath(documentPath, source);
  if (!path) return null;
  try {
    return previewImageData(await fileInvoke<FileData>("file_read", { directory, path }), path);
  } catch {
    // Keep the image label when decoding or reading fails.
    // 链接解码或文件读取失败时保留图片说明。
    return null;
  }
}
