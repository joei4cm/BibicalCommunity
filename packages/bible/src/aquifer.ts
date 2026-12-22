import { parallelReader, translationIndex } from "./parallel.js";
import { studyLens, lensSources, lensCredit } from "./study-lens.js";
import { BOOK_LIST } from "./books.js";
import { bookNumberFromId } from "./study-tools.js";

export const aquiferKinds = {
  intro: "书卷导论",
  theme: "主题研读",
  profile: "人物与背景",
  dictionary: "圣经辞典",
  key: lensSources.key[0],
  translation: lensSources.translation[0],
};
export type AquiferItem = {
  kind: keyof typeof aquiferKinds;
  title: string;
  original: string;
  id: string;
  part: string;
  book?: number;
};
export type AquiferArticle = {
  id: string;
  title: string;
  text: string;
  refs: number[];
};
export type AquiferNote = AquiferArticle & { start: number; end: number };

export const aquiferCredit =
  "Aquifer Open Study Notes / Aquifer Open Bible Dictionary © 2026 Mission Mutual，改编自 Tyndale Open Study Notes / Tyndale Open Bible Dictionary © 2023 Tyndale House Publishers。加利利将繁体转为简体，整理段落与经文索引。原作与本资料改编均采用 CC BY-SA 4.0。中文条目未标明审校等级，请对照经文阅读。";
export const aquiferLicense = "https://creativecommons.org/licenses/by-sa/4.0/";
export function articleCredit(kind: AquiferItem["kind"] | "notes") {
  return kind === "key" || kind === "translation"
    ? lensSources[kind][1] + lensCredit
    : aquiferCredit;
}
export function aquiferSource(kind: AquiferItem["kind"] | "notes") {
  if (kind === "key" || kind === "translation") return lensSources[kind][2];
  const repos = {
    intro: "AquiferOpenStudyNotesBookIntros",
    theme: "AquiferOpenStudyNotesThemes",
    profile: "AquiferOpenStudyNotesProfiles",
    dictionary: "AquiferOpenBibleDictionary",
    notes: "AquiferOpenStudyNotes",
  };
  return "https://github.com/BibleAquifer/" + repos[kind];
}

// Shared by SQLite and the browser's compressed, lazy-loaded study shards.
export function aquiferReader(read: <T>(part: string, key: string) => Promise<T>) {
  let index: Promise<AquiferItem[]> | undefined;
  let current: { book: number; notes: Promise<AquiferNote[]> } | undefined;
  function catalog() {
    index ??= Promise.all([
      read<AquiferItem[]>("index", "index"),
      read<AquiferItem[]>("lens-terms", "terms"),
    ])
      .then((rows) => rows.flat())
      .catch((error) => {
        index = undefined;
        throw error;
      });
    return index;
  }
  return {
    catalog,
    ...studyLens(read),
    parallel: parallelReader(read),
    translations: translationIndex(read),
    article: (item: AquiferItem) => read<AquiferArticle>(item.part, item.id),
    async book(bookId: string) {
      const book = bookNumberFromId(bookId);
      if (!book) throw new Error("unknown_book");
      if (current?.book !== book) {
        const part = "books-" + (book - ((book - 1) % 6));
        const notes = read<AquiferNote[]>(part, "book-" + book).catch((error) => {
          if (current?.notes === notes) current = undefined;
          throw error;
        });
        current = { book, notes };
      }
      const [notes, items] = await Promise.all([current.notes, catalog()]);
      return { notes, intro: items.find((x) => x.book === book) };
    },
  };
}

export function aquiferMatches(items: AquiferItem[], query: string) {
  const term = query.normalize("NFKC").trim().toLowerCase();
  if (!term) return [];
  const kind = Object.entries(aquiferKinds).find(([, label]) => label === term)?.[0];
  if (kind)
    return items.filter(
      (x) =>
        x.kind === kind ||
        (kind === "dictionary" && (x.kind === "key" || x.kind === "translation")),
    );
  const exact: AquiferItem[] = [],
    other: AquiferItem[] = [];
  for (const item of items) {
    const titles = [item.title, item.original].map((t) => t.normalize("NFKC").toLowerCase());
    if (titles.includes(term)) exact.push(item);
    else if (titles.some((t) => t.includes(term))) other.push(item);
  }
  return [...exact, ...other];
}

// Upstream BBCCCVVV references. A note may cover more than one chapter.
export function aquiferPassage(code: number) {
  const book = BOOK_LIST[Math.floor(code / 1000000) - 1]!;
  const chapter = Math.floor(code / 1000) % 1000;
  const verse = code % 1000;
  return { book: book.id, chapter, verse, label: book.name.zh + " " + chapter + ":" + verse };
}

export function aquiferNotes(notes: AquiferNote[], chapter: number, verse: number, end = verse) {
  const start = chapter * 1000 + verse;
  return notes
    .filter((n) => n.start <= chapter * 1000 + end && n.end >= start)
    .sort((a, b) => a.end - a.start - (b.end - b.start));
}
