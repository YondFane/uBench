import {
  displayDirectory,
  displayLocalPath,
  fileTarget,
  isRemoteDirectory,
} from "./file-target.ts";
import { tx } from "./i18n.ts";
export interface FileData {
  kind: "text" | "image" | "pdf";
  text: string;
  version: string;
  line_ending: string;
  bom: boolean;
  readonly: boolean;
  notice: string | null;
}
export type CodePosition = { line: number; character: number };
export type CodeRange = { start: CodePosition; end: CodePosition };

export interface OpenFile extends FileData {
  id: number;
  directory: string;
  path: string;
  external?: boolean;
  saved: string;
  line?: number;
  range?: CodeRange;
  dependency?: boolean;
  jump: number;
  diskRevision?: number;
}
export function clipboardPath(path: string): string {
  if (isRemoteDirectory(path)) return displayDirectory(path);
  return displayLocalPath(path);
}
export function openFilePath(file: Pick<OpenFile, "directory" | "path" | "external">): string {
  if (file.external) return clipboardPath(file.path);
  const directory = displayDirectory(file.directory);
  const trailingSeparators = /^[a-z]:\\|^\\\\/i.test(directory) ? /[\\/]+$/ : /\/+$/;
  return clipboardPath(`${directory.replace(trailingSeparators, "")}/${file.path}`);
}
export function openFileLocation(file: OpenFile): { directory: string; path: string } {
  if (!file.external) return { directory: file.directory, path: file.path };
  const slash = file.path.lastIndexOf("/");
  const separator = file.path.startsWith("/")
    ? slash
    : Math.max(slash, file.path.lastIndexOf("\\"));
  return { directory: file.path.slice(0, separator + 1), path: file.path.slice(separator + 1) };
}
export function fileBytes(document: Pick<FileData, "text" | "bom">): string {
  return `${document.bom ? "\ufeff" : ""}${document.text}`;
}
export function editorText(text: string): string {
  return text.replace(/\r\n|\r/g, "\n");
}
export function documentText(text: string, separator: string): string {
  return editorText(text).replace(/\n/g, separator);
}
export function isDirty(document: OpenFile | null): boolean {
  return !!document && document.kind === "text" && document.text !== document.saved;
}
export function savedVersion(current: OpenFile, snapshot: OpenFile, version: string): OpenFile {
  // Only mark the written snapshot saved; typing may have continued during the write.
  // 只将实际写入的快照标为已保存，避免覆盖写入期间用户继续输入的内容。
  return current.id === snapshot.id ? { ...current, saved: snapshot.text, version } : current;
}
export const draftKey = "uterm.desktop.editorDraft.v1";
export function readDraft(
  serialized: string,
  restore?: (text: string, anchor: unknown) => string,
): OpenFile {
  const value = JSON.parse(serialized);
  if (
    value?.kind !== "text" ||
    typeof value.directory !== "string" ||
    !value.directory ||
    typeof value.path !== "string" ||
    !value.path ||
    typeof value.text !== "string" ||
    typeof value.saved !== "string" ||
    value.text.length > 2 * 1024 * 1024 ||
    value.saved.length > 2 * 1024 * 1024 ||
    !/^[a-f0-9]{64}$/.test(value.version) ||
    typeof value.bom !== "boolean" ||
    !["\n", "\r\n", "\r"].includes(value.line_ending)
  )
    throw new Error(tx("无法读取编辑器草稿，原数据已保留。"));
  fileTarget(value.directory);
  const text = restore ? restore(value.text, value.anchor) : value.text;
  if (text.length > 2 * 1024 * 1024) throw new Error(tx("无法读取编辑器草稿，原数据已保留。"));
  return {
    id: 0,
    directory: value.directory,
    path: value.path,
    kind: "text",
    text,
    saved: value.saved,
    version: value.version,
    bom: value.bom,
    line_ending: value.line_ending,
    readonly: false,
    notice: tx("已恢复未保存的草稿。保存前会检查磁盘版本。"),
    jump: 0,
  };
}

export class DocumentSaveQueue {
  private active: Promise<boolean> | null = null;

  async run(write: () => Promise<boolean>): Promise<boolean> {
    // Every waiter must recheck: another save may have acquired the slot first.
    // 每个等待者都必须重新检查，其他保存请求可能已先占用写入位置。
    while (this.active) {
      if (!(await this.active)) return false;
    }
    const operation = Promise.resolve().then(write);
    this.active = operation;
    try {
      return await operation;
    } finally {
      if (this.active === operation) this.active = null;
    }
  }
}
