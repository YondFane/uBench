import type { FileData } from "./file-document.ts";

export function previewAssetPath(documentPath: string, source: string): string | null {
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
    return parts.length ? parts.join("/") : null;
  } catch {
    return null;
  }
}

export function previewImageData(data: FileData, path: string): string | null {
  if (
    data.kind === "image" &&
    /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+={0,2}$/i.test(data.text)
  )
    return data.text;
  // SVG renders in the browser's isolated image context.
  // SVG 在浏览器的隔离图片环境中渲染。
  return data.kind === "text" && /\.svg$/i.test(path)
    ? `data:image/svg+xml,${encodeURIComponent(data.text)}`
    : null;
}
