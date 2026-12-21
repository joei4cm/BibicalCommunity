import {
  getBook,
  parseRef,
  formatVerseNumLabel,
  studyCitations,
  COMPARISON_LIMIT,
} from "@logoshome/bible";

type Line = { verse: number; verseEnd?: number; text: string };
export type Comparison = {
  key: string;
  book: string;
  chapter: number;
  start: number;
  label: string;
  text: string;
  before?: string;
  after?: string;
};

export async function passageCard(
  key: string,
  lang: "zh" | "en" | "ja",
  load: (book: string, chapter: number) => Promise<{ verses: Line[] }>,
): Promise<Comparison | null> {
  const p = parseRef(key);
  if (!p?.verseStart || !getBook(p.book)) return null;
  const { book, chapter, verseStart: start } = p;
  const end = p.verseEnd ?? start;
  const { verses } = await load(book, chapter);
  const first = verses.findIndex((v) => v.verse <= start && (v.verseEnd ?? v.verse) >= start);
  const last = verses.findIndex((v) => v.verse <= end && (v.verseEnd ?? v.verse) >= end);
  if (first < 0 || last < first || end < start) return null;
  const from = verses[first]!.verse;
  const to = verses[last]!.verseEnd ?? verses[last]!.verse;
  const numbered = (v?: Line) =>
    v ? formatVerseNumLabel(v.verse, v.verseEnd) + " " + v.text : undefined;
  return {
    key: [book, chapter, from].join(".") + (to !== from ? "-" + to : ""),
    book,
    chapter,
    start: from,
    label: getBook(book)!.name[lang] + " " + chapter + ":" + formatVerseNumLabel(from, to),
    text: verses
      .slice(first, last + 1)
      .map((v) => v.text)
      .join(" "),
    before: numbered(verses[first - 1]),
    after: numbered(verses[last + 1]),
  };
}

export function restoreComparison(raw: string | null) {
  if (raw === null) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return [
    ...new Set(
      data.filter(
        (key): key is string =>
          typeof key === "string" && key.length < 60 && studyCitations(key)[0] === key,
      ),
    ),
  ].slice(0, COMPARISON_LIMIT);
}

// A quick close/reopen must read after the last write, even if the old
// component has unmounted. A failed operation must not stall later ones.
export function comparisonQueue() {
  let pending = Promise.resolve();
  return function enqueue<T>(action: () => Promise<T>) {
    const next = pending.then(action);
    pending = next.then(
      () => {},
      () => {},
    );
    return next;
  };
}
