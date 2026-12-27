import type { EpubBook, EpubStore } from "@logoshome/bible";

let current: Promise<IDBDatabase> | undefined;
function database() {
  if (!current) {
    current = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("galilee-personal-books", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("pages");
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          current = undefined;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
    current.catch(() => {
      current = undefined;
    });
  }
  return current;
}
async function read<T>(run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const req = run(db.transaction("pages").objectStore("pages"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function write(run: (store: IDBObjectStore) => void) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("pages", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    try {
      run(tx.objectStore("pages"));
    } catch (e) {
      tx.abort();
      reject(e);
    }
  });
}
// Separate from the shared chat/draft database. A wipe for another account
// must not strand this account's encrypted study records. This key is never
// part of a volume dump, and is removed by the same scoped wipe transaction.
export async function journalDeviceKey(scope: string) {
  const address = [scope, "study-key"];
  const existing = await read((s) => s.get(address));
  if (existing) return existing as CryptoKey;
  let key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  await write((s) => {
    const check = s.get(address);
    check.onsuccess = () => {
      if (check.result) key = check.result;
      else s.add(key, address);
    };
  });
  return key;
}
export function localBooks(scope: string): EpubStore {
  // Put small metadata first in key order, separate from chapter text and the per-volume index.
  const key = (id: string, row: string) => [scope, row === "book" ? "meta" : "data", id, row];
  const epochKey = [scope, "epoch"];
  const epoch = read((s) => s.get(epochKey));
  void epoch.catch(() => {});
  const range = (id: string) => IDBKeyRange.bound([scope, "data", id], [scope, "data", id, []]);
  async function commit(id: string | null, change: (s: IDBObjectStore) => void) {
    const version = await epoch;
    return write((s) => {
      const check = s.get(epochKey);
      check.onsuccess = () => {
        if (check.result !== version) {
          s.transaction.abort();
          return;
        }
        if (id === null) return change(s);
        const book = s.getKey(key(id, "book"));
        book.onsuccess = () => {
          if (!book.result) s.transaction.abort();
          else change(s);
        };
      };
    });
  }
  return {
    attach: (id, rows) =>
      commit(id, (s) => {
        for (const [row, data] of rows) s.put(data, key(id, row));
      }),
    eraseJournal: (id) =>
      commit(null, (s) => {
        s.delete(key("journal", id));
      }),
    async wipe() {
      await write((s) => {
        s.delete(IDBKeyRange.bound([scope], [scope, []]));
        s.put(crypto.randomUUID(), epochKey);
      });
    },
    async updateMark(id, row, edit) {
      let result: import("@logoshome/bible").StudyMark | null = null;
      await commit(id, (s) => {
        const k = key(id, row);
        const req = s.get(k);
        req.onsuccess = () => {
          result = edit(JSON.parse(req.result ?? "null"));
          if (result) s.put(JSON.stringify(result), k);
          else s.delete(k);
        };
      });
      return result;
    },
    async dump(id) {
      const db = await database();
      const source = db.transaction("pages").objectStore("pages");
      function fetch<T>(req: IDBRequest<T>) {
        return new Promise<T>((resolve, reject) => {
          req.onerror = () => reject(req.error);
          req.onsuccess = () => resolve(req.result);
        });
      }
      const [meta, keys, values] = await Promise.all([
        fetch(source.get(key(id, "book"))),
        fetch(source.getAllKeys(range(id))),
        fetch(source.getAll(range(id))),
      ]);
      if (!meta && id !== "journal") throw Error("Missing book");
      const result = new Map<string, string>(meta ? [["book", meta]] : []);
      keys.forEach((k, i) => result.set((k as string[])[3]!, values[i]));
      return result;
    },
    restore: (books, clips) =>
      commit(null, (s) => {
        if (clips) {
          const address = key("clips", "tray");
          const check = s.get(address);
          check.onsuccess = () => {
            if (check.result !== clips.expected) s.transaction.abort();
            else s.put(clips.next, address);
          };
        }
        for (const [id, rows] of books) for (const [row, data] of rows) s.add(data, key(id, row));
      }),
    async list() {
      const values = await read((s) =>
        s.getAll(IDBKeyRange.bound([scope, "meta"], [scope, "meta", []])),
      );
      return values.map((x) => JSON.parse(x) as EpubBook);
    },
    async marks(id) {
      const rows = await read((s) => s.getAll(IDBKeyRange.bound(key(id, "z"), key(id, "z~"))));
      return rows.map((row) => JSON.parse(row)).filter(Boolean);
    },
    async pages(id, start, count) {
      const db = await database();
      const source = db.transaction("pages").objectStore("pages");
      return Promise.all(
        Array.from(
          { length: count },
          (_, i) =>
            new Promise<import("@logoshome/bible").EpubPage>((resolve, reject) => {
              const request = source.get(key(id, "p" + (start + i)));
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                try {
                  resolve(JSON.parse(request.result));
                } catch (error) {
                  reject(error);
                }
              };
            }),
        ),
      );
    },
    async get<T>(id: string, row: string) {
      const value = await read((s) => s.get(key(id, row)));
      return value === undefined ? undefined : (JSON.parse(value) as T);
    },
    insert: (id, rows) =>
      commit(null, (s) => {
        for (const [row, data] of rows) s.add(data, key(id, row));
      }),
    put: (id, row, value) =>
      commit(id, (s) => {
        s.put(JSON.stringify(value), key(id, row));
      }),
    remove: (id) =>
      commit(id, (s) => {
        s.delete(key(id, "book"));
        s.delete(range(id));
      }),
  };
}
