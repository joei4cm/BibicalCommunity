import type { EpubBook, EpubReading, EpubRef, EpubStore } from "./epub.js";

export const markInks = { gold: "琥珀", green: "松绿", rose: "蔷薇" };
export type StudyMark = {
  id: string;
  page: number;
  line: number;
  ink: keyof typeof markInks;
  title: string;
  quote: string;
  offset?: number;
  note: string;
  updated: number;
  anchor?: { ref: EpubRef; label: string };
};
export type StudyVerse = { verse: number; verseEnd?: number; text: string };
export function markKey(mark: Pick<StudyMark, "page" | "line">) {
  return "z" + mark.page + "." + mark.line;
}
export function onVerse(mark: StudyMark, ref: EpubRef) {
  const at = mark.anchor?.ref;
  return (
    !!at &&
    at.book === ref.book &&
    at.chapter === ref.chapter &&
    at.verse <= (ref.end ?? ref.verse) &&
    (at.end ?? at.verse) >= ref.verse
  );
}
export function pageMark(marks: StudyMark[], reading: EpubReading, line = reading.line) {
  return marks.find((m) => m.id === reading.book.id && m.page === reading.index && m.line === line);
}
export function newMark(
  reading: EpubReading,
  ref: EpubRef,
  label: string,
  selection = "",
): StudyMark {
  const { book, index, line, page } = reading;
  const text = page.lines[line]!;
  return {
    id: book.id,
    page: index,
    line,
    ink: "gold",
    title: page.title,
    quote: selection && text.includes(selection) ? selection : text,
    note: "",
    updated: Date.now(),
    anchor: { ref, label },
  };
}
export function citation(mark: StudyMark, book: EpubBook) {
  return [
    mark.note,
    "「" + mark.quote + "」",
    "——《" + book.title + "》 · " + mark.title + " · 第 " + (mark.page + 1) + " 页",
  ]
    .filter(Boolean)
    .join("\n");
}
export async function readMarks(store: EpubStore, books: EpubBook[]) {
  const marks = await Promise.all(books.map((book) => store.marks(book.id)));
  return marks.flat().sort((a, b) => b.updated - a.updated);
}
export type BookMatch = {
  page: number;
  line: number;
  title: string;
  before: string;
  text: string;
  after: string;
};
export type BookResults = {
  book: EpubBook;
  items: BookMatch[];
  next?: { page: number; line: number };
};
export type BookQuery = {
  term: string;
  results: BookResults[];
  searching: boolean;
  error?: string;
};
export function containsTerm(raw: string, term: string) {
  return raw.normalize("NFKC").toLowerCase().includes(term.normalize("NFKC").toLowerCase());
}

// Scan a bounded window of the original rows. Keep a continuation for each book
// so a common word cannot crowd out another book or fill memory with excerpts.
export async function findInBook(
  store: EpubStore,
  group: BookResults,
  term: string,
  stale: () => boolean,
) {
  const { book, next } = group;
  const items = group.items.slice();
  const needle = term.normalize("NFKC").toLowerCase();
  let lastYield = Date.now();
  for (let start = next?.page ?? 0; start < book.pages; start += 64) {
    if (stale()) return;
    const rows = await store.pages(book.id, start, Math.min(64, book.pages - start));
    if (stale()) return;
    for (const [i, row] of rows.entries()) {
      const page = start + i;
      for (let line = page === next?.page ? next.line : 0; line < row.lines.length; line++) {
        const normalized = row.lines[line]!.normalize("NFKC");
        const pos = normalized.toLowerCase().indexOf(needle);
        if (pos < 0) continue;
        if (items.length === group.items.length + 5) return { book, items, next: { page, line } };
        const end = pos + needle.length;
        items.push({
          page,
          line,
          title: row.title,
          before: (pos > 14 ? "…" : "") + normalized.slice(Math.max(0, pos - 14), pos),
          text: normalized.slice(pos, end),
          after: normalized.slice(end, end + 62) + (normalized.length > end + 62 ? "…" : ""),
        });
      }
    }
    if (Date.now() - lastYield > 35) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYield = Date.now();
    }
  }
  return { book, items, next: undefined };
}
