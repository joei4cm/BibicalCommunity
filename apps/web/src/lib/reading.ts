import counts from "./cuvs-counts.json";
import {
  BOOK_LIST,
  bookSlug,
  getBook,
  parseRef,
  resolveBookId,
  sanitizeCorpusVerses,
} from "@logoshome/bible";

export function verseCount(book: string, chapter: number) {
  return counts[BOOK_LIST.findIndex((b) => b.id === book)]?.[chapter - 1] ?? 0;
}

export function passage(raw: string) {
  const input = raw
    .trim()
    .normalize("NFKC")
    .replace(/^Psalm(?=\s*\d)/i, "Ps")
    .replace(/第(?=\d)/g, "")
    .replace(/(\d)[章篇](?=\s*\d)/, "$1:")
    .replace(/[章篇节節]$/, "")
    .replace(/\s+/g, "")
    .replace(/[–—]/g, "-");
  const parsed = parseRef(input);
  if (!parsed) return null;
  const id = resolveBookId(parsed.book);
  const book = id && getBook(id);
  if (!book || parsed.chapter < 1 || parsed.chapter > book.chapters) return null;
  const max = verseCount(book.id, parsed.chapter);
  const { verseStart: start, verseEnd: end } = parsed;
  if (start != null && (start < 1 || start > max || (end != null && (end < start || end > max))))
    return null;
  return { ...parsed, book: book.id };
}

export function readingLabel(ref: string, lang: "en" | "zh" | "ja") {
  const p = passage(ref);
  if (!p) return ref;
  return (
    getBook(p.book)!.name[lang] +
    " " +
    p.chapter +
    (p.verseStart ? ":" + p.verseStart : "") +
    (p.verseEnd ? "–" + p.verseEnd : "")
  );
}

export function readingPath(
  raw: string,
  tid: string,
  context?: { planId?: string; day?: number; completed?: boolean; daily?: string },
) {
  const p = passage(raw);
  if (!p) return null;
  const q = new URLSearchParams();
  if (p.verseStart) q.set("verse", String(p.verseStart));
  if (p.verseEnd) q.set("end", String(p.verseEnd));
  if (context) {
    q.set("from", "plans");
    if (context.completed) q.set("tab", "done");
    if (context.planId) q.set("planId", context.planId);
    if (context.day) q.set("day", String(context.day));
    if (context.daily) q.set("daily", context.daily);
  }
  return "/app/bible/" + tid + "/" + bookSlug(p.book) + "/" + p.chapter + (q.size ? "?" + q : "");
}

export async function readPack<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error("missing_corpus");
  if (response.body && typeof DecompressionStream !== "undefined") {
    return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json();
  }
  // Older WebViews can read the packaged file but lack gzip streams.
  const { gunzipSync, strFromU8 } = await import("fflate");
  return JSON.parse(strFromU8(gunzipSync(new Uint8Array(await response.arrayBuffer()))));
}

let index: Promise<Record<string, string[]>> | undefined;
export async function offlineReferences(ref: string) {
  index ??= readPack<Record<string, string[]>>("/study/openbible-v1.pack").catch((error) => {
    index = undefined;
    throw error;
  });
  return (await index)[ref] ?? [];
}

type Corpus = string[][][];
let loaded: Promise<Corpus> | undefined;
export async function localText() {
  if (!loaded)
    loaded = (async () => {
      const books = await readPack<Corpus>("/corpus/cuvs-v1.pack");
      if (
        books.length !== BOOK_LIST.length ||
        books.some((b, i) => b.length !== BOOK_LIST[i]?.chapters)
      )
        throw new Error("invalid_corpus");
      return books;
    })().catch((e) => {
      loaded = undefined;
      throw e;
    });
  return loaded;
}

export async function fallbackChapter(book: string, chapter: number) {
  const source = (await localText())[BOOK_LIST.findIndex((b) => b.id === book)]?.[chapter - 1];
  if (!source) return null;
  const verses = sanitizeCorpusVerses(source.map((text, i) => ({ verse: i + 1, text })));
  return { translationId: "cuvs", book, chapter, verses, installedAt: "", revision: "chiun-v1" };
}

export type ScriptureHit = { book: string; chapter: number; verse: number; text: string };
export function findVerses(corpus: Corpus, query: string, limit = 60) {
  const hits: ScriptureHit[] = [];
  const term = query.trim().replace(/\s+/g, "");
  if (!term) return hits;
  for (const [b, chapters] of corpus.entries()) {
    for (const [c, verses] of chapters.entries()) {
      for (const [v, text] of verses.entries()) {
        if (!text.includes(term) || /^[a-z]{1,3}$/i.test(text)) continue;
        hits.push({ book: BOOK_LIST[b]!.id, chapter: c + 1, verse: v + 1, text });
        if (hits.length === limit) return hits;
      }
    }
  }
  return hits;
}
