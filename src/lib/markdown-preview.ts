import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { fileInvoke } from "./file-target.ts";
import type { FileData } from "./file-document.ts";
import { tx } from "./i18n.ts";
import { previewAssetPath, previewImageData } from "./preview-assets.ts";

type PreviewImage = { source: string; alt: string; title: string | null };
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: false });
const rasterImage = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+={0,2}$/i;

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

export function renderMarkdownPreview(source: string, options?: { tasks?: boolean }) {
  const images: PreviewImage[] = [];
  const html = DOMPurify.sanitize(markdown.render(source, { images, tasks: options?.tasks }), {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["img", "iframe", "style", "form"],
    FORBID_ATTR: ["style"],
  });
  return { markup: { __html: html }, images };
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
