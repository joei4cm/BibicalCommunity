import { getDocumentAsync } from "expo-document-picker";
// SDK 53 ships its runtime entry as TS source. Use the published declaration for type checking.
declare const require: (
  id: "expo-file-system/next",
) => typeof import("expo-file-system/build/next");
import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import { EPUB_LIMIT, EpubError, type EpubBook, type EpubStore } from "@logoshome/bible";

export async function pickEpub() {
  const result = await getDocumentAsync({
    type: "application/epub+zip",
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return null;
  const { File, Paths } = require("expo-file-system/next");
  const file = new File(result.assets[0]!.uri);
  try {
    if (!file.size || file.size > EPUB_LIMIT) throw new EpubError("请选择 48 MB 以内的 EPUB 文件");
    return new Uint8Array(await file.bytes());
  } finally {
    // DocumentPicker supplies a temporary copy, never remove the original.
    if (file.uri.startsWith(Paths.cache.uri.replace(/\/$/, "") + "/DocumentPicker/")) {
      try {
        file.delete();
      } catch {
        /* OS can evict the cache. */
      }
    }
  }
}

let current: Promise<SQLiteDatabase> | undefined;
function database() {
  if (!current) {
    current = openDatabaseAsync("personal-books-v1.db").then(async (db) => {
      await db.execAsync(
        "CREATE TABLE IF NOT EXISTS epochs(scope TEXT PRIMARY KEY,count INTEGER); CREATE TABLE IF NOT EXISTS volumes(scope TEXT,id TEXT,rowKey TEXT,data TEXT,PRIMARY KEY(scope,id,rowKey)) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS volumeKeys ON volumes(scope,rowKey)",
      );
      return db;
    });
    current.catch(() => {
      current = undefined;
    });
  }
  return current;
}

let pending = Promise.resolve();
function transaction(fn: (tx: SQLiteDatabase) => Promise<void>) {
  const done = pending.then(async () => (await database()).withExclusiveTransactionAsync(fn));
  pending = done.catch(() => {});
  return done;
}
async function generation(db: SQLiteDatabase, scope: string) {
  return (
    (await db.getFirstAsync<{ count: number }>("SELECT count FROM epochs WHERE scope=?", scope))
      ?.count ?? 0
  );
}
export function sqliteBooks(scope: string): EpubStore {
  const epoch = database().then((db) => generation(db, scope));
  void epoch.catch(() => {});
  function commit(id: string | null, fn: (tx: SQLiteDatabase) => Promise<void>) {
    return transaction(async (tx) => {
      if ((await generation(tx, scope)) !== (await epoch)) throw Error("Expired library");
      if (
        id !== null &&
        !(await tx.getFirstAsync(
          "SELECT 1 FROM volumes WHERE scope=? AND id=? AND rowKey='book'",
          scope,
          id,
        ))
      )
        throw Error("Missing book");
      await fn(tx);
    });
  }
  const insert = async (
    tx: SQLiteDatabase,
    id: string,
    rows: import("@logoshome/bible").EpubRows,
  ) => {
    const entries = [...rows];
    for (let i = 0; i < entries.length; i += 48) {
      const batch = entries.slice(i, i + 48);
      await tx.runAsync(
        "INSERT INTO volumes VALUES " + batch.map(() => "(?,?,?,?)").join(","),
        ...batch.flatMap(([key, value]) => [scope, id, key, value]),
      );
    }
  };
  return {
    attach: (id, rows) =>
      commit(id, async (tx) => {
        await tx.runAsync(
          "DELETE FROM volumes WHERE scope=? AND id=? AND rowKey='book'",
          scope,
          id,
        );
        await insert(tx, id, rows);
      }),
    eraseJournal: (id) =>
      commit(null, async (tx) => {
        await tx.runAsync(
          "DELETE FROM volumes WHERE scope=? AND id='journal' AND rowKey=?",
          scope,
          id,
        );
      }),
    async wipe() {
      await transaction(async (tx) => {
        await tx.runAsync("DELETE FROM volumes WHERE scope=?", scope);
        await tx.runAsync(
          "INSERT INTO epochs VALUES (?,1) ON CONFLICT(scope) DO UPDATE SET count=count+1",
          scope,
        );
      });
    },
    async updateMark(id, key, edit) {
      let saved: import("@logoshome/bible").StudyMark | null = null;
      await commit(id, async (tx) => {
        const row = await tx.getFirstAsync<{ data: string }>(
          "SELECT data FROM volumes WHERE scope=? AND id=? AND rowKey=?",
          scope,
          id,
          key,
        );
        saved = edit(JSON.parse(row?.data ?? "null"));
        if (saved)
          await tx.runAsync(
            "INSERT OR REPLACE INTO volumes VALUES (?,?,?,?)",
            scope,
            id,
            key,
            JSON.stringify(saved),
          );
        else
          await tx.runAsync(
            "DELETE FROM volumes WHERE scope=? AND id=? AND rowKey=?",
            scope,
            id,
            key,
          );
      });
      return saved;
    },
    async dump(id) {
      const db = await database();
      const records = await db.getAllAsync<{ rowKey: string; data: string }>(
        "SELECT rowKey,data FROM volumes WHERE scope=? AND id=?",
        scope,
        id,
      );
      return new Map(records.map((r) => [r.rowKey, r.data]));
    },
    restore: (books, clips) =>
      commit(null, async (tx) => {
        if (clips) {
          const current = await tx.getFirstAsync<{ data: string }>(
            "SELECT data FROM volumes WHERE scope=? AND id='clips' AND rowKey='tray'",
            scope,
          );
          if (current?.data !== clips.expected) throw Error("Clip tray changed");
          await tx.runAsync(
            "INSERT OR REPLACE INTO volumes VALUES (?, 'clips','tray',?)",
            scope,
            clips.next,
          );
        }
        for (const [id, rows] of books) await insert(tx, id, rows);
      }),
    insert: (id, rows) => commit(null, (tx) => insert(tx, id, rows)),
    put: (id, key, value) =>
      commit(id, async (tx) => {
        await tx.runAsync(
          "INSERT OR REPLACE INTO volumes VALUES (?,?,?,?)",
          scope,
          id,
          key,
          JSON.stringify(value),
        );
      }),
    async list() {
      const db = await database();
      const rows = await db.getAllAsync<{ data: string }>(
        "SELECT data FROM volumes WHERE scope=? AND rowKey='book'",
        scope,
      );
      return rows.map((r) => JSON.parse(r.data) as EpubBook);
    },
    async marks(id) {
      const db = await database();
      const rows = await db.getAllAsync<{ data: string }>(
        "SELECT data FROM volumes WHERE scope=? AND id=? AND rowKey BETWEEN 'z' AND 'z~'",
        scope,
        id,
      );
      return rows.map((row) => JSON.parse(row.data)).filter(Boolean);
    },
    async pages(id, start, count) {
      const db = await database();
      const keys = Array.from({ length: count }, (_, i) => "p" + (start + i));
      const rows = await db.getAllAsync<{ rowKey: string; data: string }>(
        "SELECT rowKey,data FROM volumes WHERE scope=? AND id=? AND rowKey IN (" +
          keys.map(() => "?").join(",") +
          ")",
        scope,
        id,
        ...keys,
      );
      const map = new Map(rows.map((row) => [row.rowKey, row.data]));
      return keys.map((k) => JSON.parse(map.get(k)!));
    },
    async get<T>(id: string, key: string) {
      const db = await database();
      const row = await db.getFirstAsync<{ data: string }>(
        "SELECT data FROM volumes WHERE scope=? AND id=? AND rowKey=?",
        scope,
        id,
        key,
      );
      return row ? (JSON.parse(row.data) as T) : undefined;
    },
    remove: (id) =>
      commit(id, async (tx) => {
        await tx.runAsync("DELETE FROM volumes WHERE scope=? AND id=?", scope, id);
      }),
  };
}
