/**
 * Client local Bible corpus DB (IndexedDB `lh-bible`).
 * Downloaded editions supplement the built-in CUVS text.
 */

import { fallbackChapter } from "./reading";
import {
  LocalCorpusDb,
  type LocalChapterRecord,
  type LocalCorpusStore,
  type R2ChapterJson,
  buildDemoDownloadPack,
  sanitizeCorpusVerses,
} from "@logoshome/bible";

const DB_NAME = "lh-bible";
const STORE = "chapters";
const DB_VERSION = 1;
/** One-shot purge of sticky preview placeholders written by older clients. */
const PLACEHOLDER_PURGE_KEY = "lh.bible.placeholderPurge.v1";

/** Preview/demo placeholder lines — treat as not installed for network refill. */
export function isPlaceholderVerseText(text: string): boolean {
  const s = text.trim();
  return (
    s.includes("全文尚未载入") ||
    s.includes("full text not loaded") ||
    s.includes("本文は未収録") ||
    s.includes("Preview)") ||
    s.startsWith("（预览）") ||
    s.startsWith("（プレビュー）") ||
    s.startsWith("(Preview)")
  );
}

/**
 * Local chapter is incomplete when it still looks like a demo/scaffold:
 * placeholders, sparse teaching samples with verse gaps, or tiny bracketed demos.
 */
export function isIncompleteLocalChapter(
  row: Pick<LocalChapterRecord, "verses"> | { verses: { verse: number; text: string }[] },
): boolean {
  const verses = row.verses ?? [];
  if (verses.length === 0) return true;
  if (verses.some((v) => isPlaceholderVerseText(v.text ?? ""))) return true;
  const nums = verses.map((v) => v.verse).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return true;
  const maxV = Math.max(...nums);
  // Demo teaching samples often keep only a few verses with gaps (e.g. 1 + 14).
  if (verses.length <= 20 && maxV > verses.length + 2) return true;
  // Bracketed demo lines like `[NASB] In the beginning...`
  if (verses.length <= 3 && verses.some((v) => /^\[[^\]]+\]/.test((v.text ?? "").trim()))) {
    return true;
  }
  return false;
}

export function chapterHasPlaceholderVerses(
  verses: { verse: number; text: string }[] | undefined,
): boolean {
  return (verses ?? []).some((v) => isPlaceholderVerseText(v.text ?? ""));
}

/**
 * Prefer richer teaching samples over thin scaffolds.
 * Never replace real verses with preview placeholders.
 */
export function densifyChapterVerses(
  translationId: string,
  book: string,
  chapter: number,
  verses: { verse: number; text: string; verseEnd?: number }[],
): { verse: number; text: string; verseEnd?: number }[] {
  // Always strip CrossWire footnote-marker leaks so cached PD chapters paint clean.
  const cleaned = sanitizeCorpusVerses(verses ?? []);
  if (cleaned.length && !chapterHasPlaceholderVerses(cleaned)) {
    return cleaned;
  }
  const demo = buildDemoDownloadPack(translationId).chapters.find(
    (c) => c.book === book && c.chapter === chapter,
  );
  if (demo && !isIncompleteLocalChapter(demo) && demo.verses.length > cleaned.length) {
    return sanitizeCorpusVerses(demo.verses);
  }
  // Keep caller verses (may be empty) — do not invent placeholder text for paint.
  return cleaned;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: "id" });
        os.createIndex("translationId", "translationId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("bible_idb_open_failed"));
  });
}

type IdbChapterRow = LocalChapterRecord & { id: string };

function rowId(translationId: string, book: string, chapter: number): string {
  return `${translationId}/${book}.${chapter}`;
}

class IndexedDbCorpusStore implements LocalCorpusStore {
  async getChapter(
    translationId: string,
    book: string,
    chapter: number,
  ): Promise<LocalChapterRecord | null> {
    if (typeof indexedDB === "undefined") return null;
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(rowId(translationId, book, chapter));
        req.onsuccess = () => {
          const row = req.result as IdbChapterRow | undefined;
          if (!row) {
            resolve(null);
            return;
          }
          const { id: _id, ...rest } = row;
          resolve(rest);
        };
        req.onerror = () => reject(req.error ?? new Error("bible_idb_get_failed"));
      });
    } finally {
      db.close();
    }
  }

  async putChapter(record: LocalChapterRecord): Promise<void> {
    await this.putChapters([record]);
  }

  async putChapters(records: LocalChapterRecord[]): Promise<void> {
    if (typeof indexedDB === "undefined" || records.length === 0) return;
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        const os = tx.objectStore(STORE);
        for (const record of records) {
          const row: IdbChapterRow = {
            id: rowId(record.translationId, record.book, record.chapter),
            ...record,
          };
          os.put(row);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("bible_idb_put_failed"));
      });
    } finally {
      db.close();
    }
  }

  async deleteTranslation(translationId: string): Promise<void> {
    if (typeof indexedDB === "undefined") return;
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        const index = tx.objectStore(STORE).index("translationId");
        const req = index.openCursor(IDBKeyRange.only(translationId));
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          cursor.delete();
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("bible_idb_del_failed"));
      });
    } finally {
      db.close();
    }
  }

  /** Check for a previously installed edition without deserializing all its verses. */
  async chapterCount(translationId: string): Promise<number> {
    const db = await openDb();
    try {
      return await new Promise<number>((resolve, reject) => {
        const request = db.transaction(STORE).objectStore(STORE).index("translationId").count(translationId);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }

  async listChapterKeys(translationId?: string) {
    if (typeof indexedDB === "undefined") return [];
    const db = await openDb();
    try {
      return await new Promise<
        Array<{ translationId: string; book: string; chapter: number; installedAt: string }>
      >((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).getAll();
        req.onsuccess = () => {
          const rows = (req.result as IdbChapterRow[]) ?? [];
          resolve(
            rows
              .filter((r) => !translationId || r.translationId === translationId)
              .map((r) => ({
                translationId: r.translationId,
                book: r.book,
                chapter: r.chapter,
                installedAt: r.installedAt,
              })),
          );
        };
        req.onerror = () => reject(req.error ?? new Error("bible_idb_list_failed"));
      });
    } finally {
      db.close();
    }
  }

  async clear(): Promise<void> {
    if (typeof indexedDB === "undefined") return;
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("bible_idb_clear_failed"));
      });
    } finally {
      db.close();
    }
  }
}

const store = new IndexedDbCorpusStore();
export const installedChapterCount = (tid: string) => store.chapterCount(tid);
export const bibleLocalDb = new LocalCorpusDb(store);

/** Remove sticky preview placeholder chapters left by older boot seeds. */
export async function purgePlaceholderChapters(): Promise<number> {
  if (typeof indexedDB === "undefined") return 0;
  if (typeof localStorage !== "undefined" && localStorage.getItem(PLACEHOLDER_PURGE_KEY) === "1") {
    return 0;
  }
  const db = await openDb();
  let removed = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const req = tx.objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const row = cursor.value as IdbChapterRow;
        if (isIncompleteLocalChapter(row)) {
          cursor.delete();
          removed += 1;
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("bible_idb_purge_failed"));
    });
  } finally {
    db.close();
  }
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(PLACEHOLDER_PURGE_KEY, "1");
  }
  return removed;
}

export async function installDownloadedPack(
  translationId: string,
  chapters: R2ChapterJson[],
): Promise<{ installed: number }> {
  const clean = chapters
    .map((ch) => ({ ...ch, verses: sanitizeCorpusVerses(ch.verses ?? []) }))
    .filter((ch) => !isIncompleteLocalChapter(ch));
  if (!clean.length) return { installed: 0 };
  return bibleLocalDb.installPack(translationId, clean);
}

/** Cache a network chapter into IndexedDB when it looks like real corpus text. */
export async function cacheNetworkChapter(
  translationId: string,
  book: string,
  chapter: number,
  verses: { verse: number; text: string }[],
  source?: string,
  revision?: string,
): Promise<void> {
  const cleaned = sanitizeCorpusVerses(verses ?? []);
  if (!cleaned.length) return;
  if (source === "demo" || source === "local-demo") return;
  if (isIncompleteLocalChapter({ verses: cleaned })) return;
  await bibleLocalDb.installChapter(translationId, {
    book,
    chapter,
    verses: cleaned,
    ...(revision ? { revision } : {}),
  });
}

export async function readLocalChapter(
  translationId: string,
  book: string,
  chapter: number,
): Promise<LocalChapterRecord | null> {
  const row = await bibleLocalDb.getChapter(translationId, book, chapter).catch(() => null);
  if (row && !isIncompleteLocalChapter(row)) return row;
  if (translationId === "cuvs" && typeof window !== "undefined") {
    return fallbackChapter(book, chapter).catch(() => null);
  }
  return null;
}

/** Peek raw local chapter (including incomplete demo) for instant paint while refetching. */
export async function peekLocalChapter(
  translationId: string,
  book: string,
  chapter: number,
): Promise<LocalChapterRecord | null> {
  return bibleLocalDb.getChapter(translationId, book, chapter);
}
