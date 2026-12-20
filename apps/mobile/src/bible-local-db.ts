// Optional downloads stay in AsyncStorage. The bundled edition always wins over old demo rows.
import { bundledChapter } from "./bundled-bible";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  LocalCorpusDb,
  type LocalChapterRecord,
  type LocalCorpusStore,
  type R2ChapterJson,
} from "@logoshome/bible";

const INDEX_KEY = "lh.bible.index.v1";
// Legacy flag, only retained for data wipe.
const BOOT_FLAG = "lh.bible.bootSeeded.v4";
const CHAPTER_PREFIX = "lh.bible.ch:";

function chapterStorageKey(translationId: string, book: string, chapter: number): string {
  return `${CHAPTER_PREFIX}${translationId}/${book}.${chapter}`;
}

class AsyncStorageCorpusStore implements LocalCorpusStore {
  async getChapter(
    translationId: string,
    book: string,
    chapter: number,
  ): Promise<LocalChapterRecord | null> {
    const raw = await AsyncStorage.getItem(chapterStorageKey(translationId, book, chapter));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as LocalChapterRecord;
    } catch {
      return null;
    }
  }

  async putChapter(record: LocalChapterRecord): Promise<void> {
    const key = chapterStorageKey(record.translationId, record.book, record.chapter);
    await AsyncStorage.setItem(key, JSON.stringify(record));
    const indexRaw = await AsyncStorage.getItem(INDEX_KEY);
    const index: string[] = indexRaw ? (JSON.parse(indexRaw) as string[]) : [];
    if (!index.includes(key)) {
      index.push(key);
      await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(index));
    }
  }

  async deleteTranslation(translationId: string): Promise<void> {
    const indexRaw = await AsyncStorage.getItem(INDEX_KEY);
    const index: string[] = indexRaw ? (JSON.parse(indexRaw) as string[]) : [];
    const prefix = `${CHAPTER_PREFIX}${translationId}/`;
    const keep: string[] = [];
    const remove: string[] = [];
    for (const key of index) {
      if (key.startsWith(prefix)) remove.push(key);
      else keep.push(key);
    }
    await Promise.all(remove.map((k) => AsyncStorage.removeItem(k)));
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(keep));
  }

  async listChapterKeys(translationId?: string) {
    const indexRaw = await AsyncStorage.getItem(INDEX_KEY);
    const index: string[] = indexRaw ? (JSON.parse(indexRaw) as string[]) : [];
    const out: Array<{
      translationId: string;
      book: string;
      chapter: number;
      installedAt: string;
    }> = [];
    for (const key of index) {
      if (key.startsWith(`${CHAPTER_PREFIX}cuvs/`)) continue;
      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      try {
        const rec = JSON.parse(raw) as LocalChapterRecord;
        if (translationId && rec.translationId !== translationId) continue;
        out.push({
          translationId: rec.translationId,
          book: rec.book,
          chapter: rec.chapter,
          installedAt: rec.installedAt,
        });
      } catch {
        /* skip */
      }
    }
    return out;
  }

  async clear(): Promise<void> {
    const indexRaw = await AsyncStorage.getItem(INDEX_KEY);
    const index: string[] = indexRaw ? (JSON.parse(indexRaw) as string[]) : [];
    await Promise.all(index.map((k) => AsyncStorage.removeItem(k)));
    await AsyncStorage.removeItem(INDEX_KEY);
  }
}

const store = new AsyncStorageCorpusStore();
export const bibleLocalDb = new LocalCorpusDb(store);

export async function installDownloadedPack(
  translationId: string,
  chapters: R2ChapterJson[],
): Promise<{ installed: number }> {
  return bibleLocalDb.installPack(translationId, chapters);
}

export async function readLocalChapter(
  translationId: string,
  book: string,
  chapter: number,
): Promise<LocalChapterRecord | null> {
  if (translationId === "cuvs") return bundledChapter(book, chapter);
  return bibleLocalDb.getChapter(translationId, book, chapter);
}

/** Clear downloaded/boot corpus from AsyncStorage (remote / Me wipe). */
export async function clearBibleLocalDb(): Promise<void> {
  await bibleLocalDb.clear();
  await AsyncStorage.removeItem(BOOT_FLAG);
  await AsyncStorage.removeItem(INDEX_KEY);
}
