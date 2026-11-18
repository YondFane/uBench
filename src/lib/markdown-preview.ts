import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { fileInvoke } from "./file-target.ts";
import type { FileData } from "./file-document.ts";
import { tx } from "./i18n.ts";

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

export function renderMarkdownPreview(source: string) {
  const images: PreviewImage[] = [];
  const html = DOMPurify.sanitize(markdown.render(source, { images }), {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["img", "iframe", "style", "form"],
    FORBID_ATTR: ["style"],
  });
  return { markup: { __html: html }, images };
}

export async function readMarkdownImage(directory: string, documentPath: string, source: string) {
  if (rasterImage.test(source)) return source;
  try {
    const relative = decodeURIComponent(source.split(/[?#]/, 1)[0]).replaceAll("\\", "/");
    if (!relative || relative.startsWith("/") || /[:\0\r\n]/.test(relative)) return null;
    const parts = documentPath.replaceAll("\\", "/").split("/").slice(0, -1);
    for (const part of relative.split("/")) {
      if (part === "..") {
        if (!parts.length) return null;
        parts.pop();
      } else if (part && part !== ".") parts.push(part);
    }
    if (!parts.length) return null;
    const path = parts.join("/");
    const data = await fileInvoke<FileData>("file_read", { directory, path });
    if (data.kind === "image" && rasterImage.test(data.text)) return data.text;
    // SVG stays in the browser's isolated image context, with no script or external resources.
    // SVG 仅在浏览器的隔离图片环境中加载，无法运行脚本或读取外部资源。
    if (data.kind === "text" && /\.svg$/i.test(path))
      return `data:image/svg+xml,${encodeURIComponent(data.text)}`;
  } catch {
    // Keep the image label when decoding or reading fails.
    // 链接解码或文件读取失败时保留图片说明。
  }
  return null;
}
