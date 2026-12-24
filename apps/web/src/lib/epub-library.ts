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
export function localBooks(scope: string): EpubStore {
  // Put small metadata first in key order, separate from chapter text and the per-volume index.
  const key = (id: string, row: string) => [scope, row === "book" ? "meta" : "data", id, row];
  return {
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
      write((s) => {
        for (const [row, data] of rows) s.add(data, key(id, row));
      }),
    put: (id, row, value) =>
      write((s) => {
        s.put(JSON.stringify(value), key(id, row));
      }),
    remove: (id) =>
      write((s) => {
        s.delete(key(id, "book"));
        s.delete(IDBKeyRange.bound([scope, "data", id], [scope, "data", id, []]));
      }),
  };
}
