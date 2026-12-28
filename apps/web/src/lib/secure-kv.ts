/**
 * IndexedDB key-value store for E2EE chat secrets (ratchet state, device priv).
 * Prefer this over localStorage so remote wipe can deleteDatabase("lh-secure").
 */

const DB_NAME = "lh-secure";
const STORE = "kv";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("idb_open_failed"));
  });
}

export async function secureGet(key: string): Promise<string | null> {
  if (typeof indexedDB === "undefined") {
    return localStorage.getItem(key);
  }
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => {
        const v = req.result;
        resolve(typeof v === "string" ? v : v == null ? null : String(v));
      };
      req.onerror = () => reject(req.error ?? new Error("idb_get_failed"));
    });
  } finally {
    db.close();
  }
}

export async function secureSet(key: string, value: string): Promise<void> {
  if (typeof indexedDB === "undefined") {
    localStorage.setItem(key, value);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("idb_set_failed"));
    });
  } finally {
    db.close();
  }
}

export async function secureRemove(key: string): Promise<void> {
  if (typeof indexedDB === "undefined") {
    localStorage.removeItem(key);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("idb_del_failed"));
    });
  } finally {
    db.close();
  }
}

/** One-time migrate known localStorage E2EE keys into IndexedDB. */
export async function migrateSecureFromLocalStorage(keys: string[]): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  for (const key of keys) {
    const raw = localStorage.getItem(key);
    if (raw == null) continue;
    await secureSet(key, raw);
    localStorage.removeItem(key);
  }
}

/** Keep draft keys non-exportable. The read/put pair shares one transaction
 * so concurrent tabs cannot overwrite each other's newly created key. */
export async function draftEncryptionKey(account: string): Promise<CryptoKey> {
  const id = "draft-key:" + account;
  const db = await openDb();
  try {
    const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (existing) return existing;
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    return await new Promise<CryptoKey>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const req = store.get(id);
      req.onsuccess = () => {
        if (!req.result) store.put(key, id);
      };
      tx.oncomplete = () => resolve(req.result ?? key);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Compare the nonce under the same transaction as the write. A stale tab
// must not revive a removed take or submit its own version of the envelope.
export type SealedVoice = { revision: string; data: ArrayBuffer };
export async function voiceRecords(prefix: string): Promise<[string, SealedVoice][]> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const entries: [string, SealedVoice][] = [];
      const tx = db.transaction(STORE);
      const cursor = tx.objectStore(STORE).openCursor(IDBKeyRange.bound(prefix, prefix + "\uffff"));
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (item) {
          entries.push([String(item.key), item.value]);
          item.continue();
        }
      };
      tx.oncomplete = () => resolve(entries);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function replaceVoice(key: string, expected: string | undefined, value?: SealedVoice) {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const before = store.get(key);
      before.onsuccess = () => {
        if (before.result?.revision !== expected) {
          tx.abort();
          return;
        }
        if (value) store.put(value, key);
        else store.delete(key);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("stale_voice"));
    });
  } finally {
    db.close();
  }
}
