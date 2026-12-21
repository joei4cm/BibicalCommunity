import { BOOK_LIST, sanitizeCorpusVerses, type LocalChapterRecord } from "@logoshome/bible";
import { importDatabaseFromAssetAsync, openDatabaseAsync } from "expo-sqlite";
import assetId from "../assets/cuvs-v1.db";

// Versioned separately from downloaded translations and private user data.
const databaseName = "cuvs-v1.db";
export async function openBundledDatabase(databaseName: string, assetId: number) {
  await importDatabaseFromAssetAsync(databaseName, { assetId });
  const db = await openDatabaseAsync(databaseName);
  await db.execAsync("PRAGMA query_only = ON");
  return db;
}

let corpus: ReturnType<typeof openBundledDatabase> | undefined;
function localCorpus() {
  corpus ??= openBundledDatabase(databaseName, assetId).catch((error) => {
    corpus = undefined;
    throw error;
  });
  return corpus;
}

export async function searchBundledText(query: string, limit: number) {
  const terms = query.trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const clauses = terms.map(() => "instr(v.value, ?) > 0").join(" AND ");
  const hits = await (
    await localCorpus()
  ).getAllAsync<{ book: number; chapter: number; verse: number; text: string }>(
    `SELECT c.book, c.chapter, v.key + 1 AS verse, v.value AS text
       FROM chapters c, json_each(c.verses) v
      WHERE ${clauses}
      ORDER BY c.book, c.chapter, v.key LIMIT ?`,
    ...terms,
    limit,
  );
  return hits.map((hit) => ({ ...hit, book: BOOK_LIST[hit.book]!.id }));
}

export async function bundledChapter(book: string, chapter: number): Promise<LocalChapterRecord> {
  const index = BOOK_LIST.findIndex((b) => b.id === book);
  const row = await (
    await localCorpus()
  ).getFirstAsync<{ verses: string }>(
    "SELECT verses FROM chapters WHERE book = ? AND chapter = ?",
    index,
    chapter,
  );
  if (!row) throw new Error("chapter_not_found");
  const texts = JSON.parse(row.verses) as string[];
  const verses = sanitizeCorpusVerses(texts.map((text, i) => ({ verse: i + 1, text })));
  return { book, chapter, verses, translationId: "cuvs", revision: "chiun-v1", installedAt: "" };
}
