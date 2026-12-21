import { parseRef } from "./refs.js";
import { getBook } from "./books.js";
import { resolveBookId } from "./book-aliases.js";
import { weDevoteReference } from "./partners.js";

// Only recognize a list if every item is a reference. Check verse bounds
// against the installed edition at the point of use.
export function studyCitations(input: string): string[] {
  const result = new Set<string>();
  for (const part of input
    .normalize("NFKC")
    .trim()
    .split(/[;、,\n]+/)) {
    const raw = part.trim();
    const p = parseRef(
      weDevoteReference(raw) ??
        raw
          .replace(/第(?=\d)/g, "")
          .replace(/(\d)[章篇](?=\s*\d)/, "$1:")
          .replace(/[节節]$/, "")
          .replace(/\s+/g, "")
          .replace(/[–—]/g, "-"),
    );
    if (!p?.verseStart || p.chapter < 1 || (p.verseEnd != null && p.verseEnd < p.verseStart))
      return [];
    const book = resolveBookId(p.book);
    if (!book || p.chapter > (getBook(book)?.chapters ?? 0)) return [];
    result.add(
      [book, p.chapter, p.verseStart].join(".") +
        (p.verseEnd && p.verseEnd !== p.verseStart ? "-" + p.verseEnd : ""),
    );
  }
  return [...result];
}

export const COMPARISON_LIMIT = 6;
export function combineCitations(previous: string[], addition: string[]) {
  const next = [...new Set([...previous, ...addition])];
  return next.length > COMPARISON_LIMIT ? null : next;
}

export function moveCitationUp(items: string[], key: string) {
  const i = items.indexOf(key);
  if (i < 1) return items;
  const next = items.slice();
  next.splice(i, 1);
  next.splice(i - 1, 0, key);
  return next;
}
