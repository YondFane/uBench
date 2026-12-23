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
import { looksLikeFile } from "./workbench/thread-links.ts";

type PreviewImage = { source: string; alt: string; title: string | null };
type FenceHighlight = { pending: Set<LanguageDescription>; remaining: number };
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: false });
// Chat links are inert until the owning conversation resolves them. Never expose file: to WebView navigation.
// 聊天链接由所属会话解析，不允许 WebView 直接跳转到本地文件。
const chatMarkdown = new MarkdownIt({ html: false, linkify: false, breaks: false });
chatMarkdown.validateLink = (href) => /^file:\//i.test(href) || markdown.validateLink(href);
chatMarkdown.core.ruler.push("conversation_links", (state) => {
  const mark = (node: MarkdownToken, href: string) => {
    node.attrSet("role", "link");
    node.attrSet("tabindex", "0");
    node.attrSet("data-thread-link", href);
  };
  for (const token of state.tokens) {
    if (token.type !== "inline" || !token.children) continue;
    let inLink = false;
    token.children = token.children.flatMap((child) => {
      if (child.type === "link_open") {
        inLink = true;
        mark(child, String(child.attrGet("href") ?? ""));
      } else if (child.type === "link_close") inLink = false;
      else if (!inLink && child.type === "code_inline" && looksLikeFile(child.content)) {
        mark(child, child.content);
      } else if (!inLink && child.type === "text" && child.content.includes(".")) {
        const result: MarkdownToken[] = [];
        let cursor = 0;
        const part = (value: string) => {
          const text = new state.Token("text", "", 0);
          text.content = value;
          result.push(text);
        };
        for (const match of child.content.matchAll(/[^\s"'<>，。！？【】《》、：；（）]+/gu)) {
          const path = match[0].replace(/[,.;!?]+$/, "");
          if (!looksLikeFile(path)) continue;
          part(child.content.slice(cursor, match.index));
          const start = new state.Token("link_open", "a", 1);
          mark(start, path);
          result.push(start);
          part(path);
          result.push(new state.Token("link_close", "a", -1));
          cursor = match.index + path.length;
        }
        if (cursor) {
          part(child.content.slice(cursor));
          return result;
        }
      }
      return [child];
    });
  }
});
type MarkdownToken = ReturnType<typeof markdown.parse>[number];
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

export type MarkdownHeading = { line: number; level: number; title: string };

function headingText(tokens: MarkdownToken[]): string {
  return tokens
    .map((token) => {
      switch (token.type) {
        case "text":
        case "code_inline":
        case "image":
          return token.children ? headingText(token.children) : token.content;
        case "softbreak":
        case "hardbreak":
          return " ";
        default:
          return "";
      }
    })
    .join("");
}

function markdownHeadings(tokens: MarkdownToken[], markPreview = false) {
  const outline: MarkdownHeading[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type !== "heading_open" || !token.map) continue;
    const title = headingText(tokens[index + 1]?.children ?? [])
      .replace(/\s+/g, " ")
      .trim();
    if (!title) continue;
    const line = token.map[0] + 1;
    outline.push({ line, level: Number(token.tag[1]), title });
    if (markPreview) token.attrSet("data-note-heading-line", String(line));
  }
  return outline;
}

export function readMarkdownOutline(source: string) {
  return markdownHeadings(markdown.parse(source, {}));
}

export function renderMarkdownPreview(
  source: string,
  options?: {
    tasks?: boolean;
    highlightFences?: boolean;
    noteBlocks?: boolean;
    outline?: boolean;
    links?: boolean;
    threadLinks?: boolean;
  },
) {
  const images: PreviewImage[] = [];
  const fenceHighlight: FenceHighlight | undefined = options?.highlightFences
    ? { pending: new Set(), remaining: highlightLimit }
    : undefined;
  const env = { images, tasks: options?.tasks, fenceHighlight, noteBlocks: options?.noteBlocks };
  const tokens = (options?.threadLinks ? chatMarkdown : markdown).parse(source, env);
  const outline = options?.outline ? markdownHeadings(tokens, true) : [];
  const html = DOMPurify.sanitize(markdown.renderer.render(tokens, markdown.options, env), {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["img", "iframe", "style", "form"],
    FORBID_ATTR: options?.links === false || options?.threadLinks ? ["style", "href"] : ["style"],
  });
  return {
    markup: { __html: html },
    images,
    outline,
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
