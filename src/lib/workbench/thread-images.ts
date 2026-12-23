import { tx } from "../i18n.ts";
import type { Attachment } from "./types.ts";

export type Picture = { title: string; bytes: number; image: string };
export type ThreadAttachment = Attachment | Picture;
export const maxImageBytes = 8 * 1024 * 1024;
export const isPicture = (a: ThreadAttachment): a is Picture => "image" in a;
export const imageBytes = (attachments: ThreadAttachment[]) =>
  attachments.reduce((sum, a) => sum + (isPicture(a) ? a.bytes : 0), 0);

export function pastedPictures(data: DataTransfer) {
  const pictures = Array.from(data.files ?? []).filter((file) => file.type.startsWith("image/"));
  if (pictures.length) return pictures;
  return Array.from(data.items ?? []).flatMap((item) => {
    if (item.kind !== "file" || !item.type.startsWith("image/")) return [];
    const file = item.getAsFile();
    return file ? [file] : [];
  });
}

const invalid = () => Error(tx("图片无效，请粘贴 PNG、JPEG、WebP 或 GIF 图片。"));

export function readPicture(file: File): Promise<string> {
  if (!file.size || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw invalid();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => reject(invalid());
    reader.onload = () => {
      const url = reader.result;
      if (typeof url !== "string" || !url.startsWith("data:" + file.type + ";base64,"))
        return reject(invalid());
      const image = new Image();
      image.onerror = () => reject(invalid());
      image.onload = () => resolve(url);
      image.src = url;
    };
    reader.readAsDataURL(file);
  });
}

export function withoutImageData(value: string) {
  return value.replace(/data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+/gi, "[…]");
}
