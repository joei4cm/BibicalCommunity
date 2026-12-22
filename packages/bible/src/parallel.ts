import type { LensNote } from "./study-lens.js";
import type { AquiferNote } from "./aquifer.js";
import { bookNumberFromId } from "./study-tools.js";

type Passage = [start: number, end: number, text: string];
export type ParallelNote = Pick<AquiferNote, "id" | "start" | "end" | "text"> & {
  kind?: LensNote["kind"];
};
export type ParallelBook = { translated: number[]; chapters: Passage[][]; notes: ParallelNote[] };
export type ParallelMode = "text" | "find" | null;
export const parallelCredit =
  "经文与脚注节选自 Biblica® 圣经当代译本开放资源（简体）© 2023 Biblica, Inc.。加利利按节编排，省略标题。译注选读据 unfoldingWord® Translation Notes © 2022 unfoldingWord 英文版，由加利利使用 AI 节译，未经逐条神学校审。另收 Mission Mutual 中文改编的翻译注释，繁转简。均按 CC BY-SA 4.0 共享。";
export const parallelLinks = [
  ["当代译本", "https://github.com/BibleAquifer/BiblicaOpenChineseContemporary2023Simplified"],
  ["译注原库", "https://github.com/BibleAquifer/UWTranslationNotes"],
] as const;
export function parallelSource(note: ParallelNote) {
  if (note.kind === "note") return "unfoldingWord · 翻译注释";
  return note.id.startsWith("ccb-") ? "当代译本脚注" : "译注选读 · UW 节译";
}

// Hold one book separately so stepping through verses doesn't decompress it again.
export function parallelReader(read: <T>(part: string, key: string) => Promise<T>) {
  let current: { key: string; data: Promise<ParallelBook> } | undefined;
  return async (book: string) => {
    const number = bookNumberFromId(book);
    if (!number) throw new Error("unknown_book");
    const key = "parallel-" + number;
    if (current?.key !== key) {
      const data = read<ParallelBook>(key, key).catch((error) => {
        if (current?.data === data) current = undefined;
        throw error;
      });
      current = { key, data };
    }
    return current.data;
  };
}

export function translationIndex(read: <T>(part: string, key: string) => Promise<T>) {
  let latest: { book: string; promise: Promise<ParallelNote[]> } | undefined;
  return async (book: string, data: ParallelBook) => {
    if (latest?.book === book) return latest.promise;
    const b = bookNumberFromId(book);
    const promise = Promise.all(
      data.translated.map(async (ch) => {
        const row = await read<{ notes: LensNote[] }>("lens-book-" + b, "lens-" + b + "-" + ch);
        return row.notes.filter((n) => n.kind === "note" && Math.floor(n.start / 1000) === ch);
      }),
    ).then((parts) => [...data.notes, ...parts.flat()].sort((a, b) => a.start - b.start));
    latest = { book, promise };
    try {
      return await promise;
    } catch (err) {
      if (latest?.promise === promise) latest = undefined;
      throw err;
    }
  };
}

export function noteRange(note: ParallelNote) {
  const ch = Math.floor(note.start / 1000);
  const last = Math.floor(note.end / 1000);
  return (
    ch +
    ":" +
    (note.start % 1000) +
    (note.start === note.end ? "" : "–" + (last === ch ? "" : last + ":") + (note.end % 1000))
  );
}

// Both translations may bridge verses, often in different places. Never split a quotation.
export function parallelPassage(data: ParallelBook, chapter: number, verse: number, end = verse) {
  const rows = (data.chapters[chapter - 1] ?? []).filter(([a, z]) => a <= end && z >= verse);
  const base = chapter * 1000;
  const notes = data.notes.filter((n) => n.start <= base + end && n.end >= base + verse);
  return { rows, notes };
}

// Keep normalized text only while this book is retained. Typing should not
// repeatedly normalize thousands of long paragraphs on a mobile JS thread.
const searchText = new WeakMap<ParallelNote, string>();
export function findNotes(notes: ParallelNote[], query: string, data?: ParallelBook) {
  const key = query.normalize("NFKC").trim().toLowerCase();
  if (!key) return notes;
  const loc = /^(\d{1,3}):(\d{1,3})$/.exec(key);
  if (loc) {
    const chapter = Number(loc[1]),
      verse = Number(loc[2]);
    if (
      !chapter ||
      !verse ||
      (data && !data.chapters[chapter - 1]?.some(([a, z]) => a <= verse && verse <= z))
    )
      return [];
    const cv = chapter * 1000 + verse;
    return notes.filter((n) => n.start <= cv && n.end >= cv);
  }
  return notes.filter((n) => {
    let text = searchText.get(n);
    if (text === undefined) {
      text = n.text.normalize("NFKC").toLowerCase();
      searchText.set(n, text);
    }
    return text.includes(key);
  });
}
