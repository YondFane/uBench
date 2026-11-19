import DOMPurify from "dompurify";
import type { FileData } from "./file-document.ts";
import { fileInvoke } from "./file-target.ts";
import { previewAssetPath, previewImageData } from "./preview-assets.ts";

const embeddedImage = /^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i;
const cssUrls =
  /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^"'()\s]+))\s*\)/gi;
const assetLimit = 12 * 1024 * 1024;

function styleText(css: string): string {
  // Keep CSS inside the style element when serializing the preview as HTML.
  // 将预览序列化为 HTML 时，把 CSS 保留在 style 元素内。
  return css.replace(/<(?=\/style)/gi, "\\3c ");
}

export async function htmlPreview(
  source: string,
  location?: { directory: string; path: string },
  signal?: AbortSignal,
) {
  // Resource references stay in this detached document until they are replaced or removed.
  // 资源引用留在这个分离文档中，直到被替换或移除。
  const root = DOMPurify.sanitize(source, {
    RETURN_DOM: true,
    WHOLE_DOCUMENT: true,
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_TAGS: ["link"],
    FORBID_TAGS: ["script", "iframe", "object", "embed", "base", "meta", "form"],
    FORBID_ATTR: ["srcdoc", "xlink:href", "action", "formaction", "target"],
  }) as HTMLHtmlElement;
  const scripts = DOMPurify.removed.some((item) =>
    "element" in item
      ? item.element.nodeName.toLowerCase() === "script"
      : /^on/i.test(item.attribute?.name ?? ""),
  );
  const head = root.querySelector("head")!;
  const policy = root.ownerDocument.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";
  head.prepend(policy);

  const cache = new Map<string, FileData | null>();
  let remaining = assetLimit;
  let readBudget = assetLimit;
  let limited = false;
  function embed(text: string): boolean {
    if (text.length > remaining) return false;
    remaining -= text.length;
    return true;
  }
  async function read(path: string | null) {
    if (!location || !path || signal?.aborted || !remaining) return null;
    if (cache.has(path)) return cache.get(path) ?? null;
    if (cache.size >= 64 || !readBudget) return null;
    const data = await fileInvoke<FileData>("file_read", {
      directory: location.directory,
      path,
    }).catch(() => null);
    const result = data && data.text.length <= readBudget ? data : null;
    if (result) readBudget -= result.text.length;
    cache.set(path, result);
    return result;
  }
  async function image(sourceUrl: string, from: string) {
    if (embeddedImage.test(sourceUrl)) return sourceUrl;
    const path = previewAssetPath(from, sourceUrl);
    const data = await read(path);
    const url = data && path ? previewImageData(data, path) : null;
    if (url && embed(url)) return url;
    limited = true;
    return null;
  }
  async function styles(value: string, from: string) {
    let updated = "";
    let end = 0;
    if (/@import\b/i.test(value)) limited = true;
    for (const match of value.matchAll(cssUrls)) {
      const reference = match[1] ?? match[2] ?? match[3];
      if (!reference || reference.startsWith("#") || /^data:(?:image|font)\//i.test(reference))
        continue;
      const url = await image(reference, from);
      updated += value.slice(end, match.index) + (url ? `url("${url}")` : 'url("")');
      end = match.index + match[0].length;
    }
    return updated + value.slice(end);
  }
  const documentPath = location?.path ?? "";
  for (const element of root.querySelectorAll("[srcset], [poster], [background], [src]:not(img)")) {
    for (const name of [
      "srcset",
      "poster",
      "background",
      ...(element.localName === "img" ? [] : ["src"]),
    ]) {
      if (!element.hasAttribute(name)) continue;
      element.removeAttribute(name);
      limited = true;
    }
  }
  for (const img of root.querySelectorAll("img[src]")) {
    const url = await image(img.getAttribute("src")!.trim(), documentPath);
    if (url) img.setAttribute("src", url);
    else img.removeAttribute("src");
  }
  for (const element of root.querySelectorAll("[style]")) {
    element.setAttribute("style", await styles(element.getAttribute("style")!, documentPath));
  }
  for (const element of root.querySelectorAll("style, link")) {
    const href = element.getAttribute("href");
    if (element.localName === "style") {
      element.textContent = styleText(await styles(element.textContent ?? "", documentPath));
    } else if (
      href &&
      element.getAttribute("rel")?.toLowerCase().split(/\s+/).includes("stylesheet")
    ) {
      const path = previewAssetPath(documentPath, href.trim());
      const data = path && /\.css$/i.test(path) ? await read(path) : null;
      if (path && data?.kind === "text" && embed(data.text)) {
        const style = root.ownerDocument.createElement("style");
        const media = element.getAttribute("media");
        if (media) style.media = media;
        style.textContent = styleText(await styles(data.text, path));
        element.replaceWith(style);
      } else limited = true;
      element.remove();
    } else element.remove();
  }
  for (const element of root.querySelectorAll("[href]")) element.removeAttribute("href");
  return { html: `<!doctype html>${root.outerHTML}`, limited, scripts };
}
