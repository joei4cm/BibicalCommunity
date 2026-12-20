import { BOOK_LIST, sanitizeCorpusVerses, type LocalChapterRecord } from "@logoshome/bible";
import { importDatabaseFromAssetAsync, openDatabaseAsync } from "expo-sqlite";
import assetId from "../assets/cuvs-v1.db";

// Versioned separately from downloaded translations and private user data.
const databaseName = "cuvs-v1.db";
async function openCorpus() {
  await importDatabaseFromAssetAsync(databaseName, { assetId });
  const db = await openDatabaseAsync(databaseName);
  await db.execAsync("PRAGMA query_only = ON");
  return db;
}

let corpus: ReturnType<typeof openCorpus> | undefined;
export async function bundledChapter(book: string, chapter: number): Promise<LocalChapterRecord> {
  const index = BOOK_LIST.findIndex((b) => b.id === book);
  corpus ??= openCorpus().catch((error) => {
    corpus = undefined;
    throw error;
  });
  const row = await (await corpus).getFirstAsync<{ verses: string }>(
    "SELECT verses FROM chapters WHERE book = ? AND chapter = ?",
    index,
    chapter,
  );
  if (!row) throw new Error("chapter_not_found");
  const texts = JSON.parse(row.verses) as string[];
  const verses = sanitizeCorpusVerses(texts.map((text, i) => ({ verse: i + 1, text })));
  return { book, chapter, verses, translationId: "cuvs", revision: "chiun-v1", installedAt: "" };
}
