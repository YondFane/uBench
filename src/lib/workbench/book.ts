import { tx } from "../i18n.ts";
import { devPages, type Book } from "./types.ts";

export function emptyBook(): Book {
  return { version: 1, advice: [] };
}

export function readBook(data: string | null): Book {
  if (data === null) return emptyBook();
  const book: Book = JSON.parse(data);
  if (
    book?.version !== 1 ||
    !Array.isArray(book.advice) ||
    !book.advice.every(
      (note) =>
        note &&
        [note.id, note.agent, note.title, note.body].every((v) => typeof v === "string") &&
        Number.isSafeInteger(note.at) &&
        note.at >= 0 &&
        note.at < 8640000000000000,
    )
  )
    throw Error(tx("工作台数据格式无法识别。原文件已保留。"));
  return {
    version: 1,
    advice: book.advice.filter((note) => devPages.includes(note.page)).slice(0, 18),
  };
}
