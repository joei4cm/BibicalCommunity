/**
 * Device-local chat cache. Ciphertext threads live in IndexedDB (`lh-messages`,
 * already wiped with the rest of the client). Plaintext stays in `lh.msg.*`
 * so a reopened thread can paint before the network decrypts again.
 */

const PREVIEW_KEY = "lh.chat.previews";
const CONVO_LIST_KEY = "lh.chat.conversations.v1";
const PLAIN_PREFIX = "lh.msg.";
const DB_NAME = "lh-messages";
const DB_VERSION = 1;
const STORE = "threads";
const MAX_MESSAGES = 80;
const MAX_PREVIEW = 80;
const MAX_THREADS = 40;
const MAX_CACHED_CONVOS = 80;

/** In-memory snapshot shared by CallProvider ↔ ChatPanel (avoids duplicate cold fetches). */
let conversationsMemory: unknown[] | null = null;
let memoryOwner: string | null = null;

function owner() {
  return typeof localStorage === "undefined" ? null : localStorage.getItem("lh.userId");
}

export type StoredChatMessage = import("@logoshome/shared").MessageActivity & {
  id: string;
  senderDeviceId: string;
  senderUserId?: string | null;
  ratchetHeader: string;
  ciphertext: string;
  contentType: string;
  createdAt: number;
  expiresAt: number | null;
};

export type StoredThread = {
  conversationId: string;
  peerUserId: string | null;
  messages: StoredChatMessage[];
  updatedAt: number;
};

export type ChatPreview = { text: string; at: number };

export function trimThread(messages: StoredChatMessage[], now = Date.now()): StoredChatMessage[] {
  return messages
    .filter((m) => m.id && !m.id.startsWith("temp_") && (m.expiresAt == null || m.expiresAt > now))
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-MAX_MESSAGES);
}

export function clipPreview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_PREVIEW);
}

export function upsertPreview(
  map: Record<string, ChatPreview>,
  conversationId: string,
  text: string,
  at: number,
): Record<string, ChatPreview> {
  const clipped = clipPreview(text);
  if (!clipped || clipped === "[ciphertext]") return map;
  const next = { ...map, [conversationId]: { text: clipped, at } };
  return Object.fromEntries(
    Object.entries(next)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_THREADS),
  );
}

// Disappearing messages stay out of persistent plaintext and preview caches.
const temporary = new Map<string, { owner: string | null; text: string; expiresAt: number }>();
export function readPlainSync(messageId: string): string | null {
  const row = temporary.get(messageId);
  if (row) {
    if (row.expiresAt > Date.now() && row.owner === owner()) return row.text;
    temporary.delete(messageId);
    return null;
  }
  if (typeof localStorage === "undefined") return null;
  try {
    const value = localStorage.getItem(PLAIN_PREFIX + messageId);
    if (!value || value === "[ciphertext]") return null;
    return value;
  } catch {
    return null;
  }
}

export function writePlainSync(messageId: string, text: string, expiresAt?: number | null): void {
  if (typeof localStorage === "undefined") return;
  if (!messageId || !text || text === "[ciphertext]") return;
  try {
    if (expiresAt != null) {
      const now = Date.now();
      for (const [id, cached] of temporary) if (cached.expiresAt <= now) temporary.delete(id);
      if (temporary.size >= MAX_MESSAGES) temporary.delete(temporary.keys().next().value!);
      if (expiresAt > now) temporary.set(messageId, { owner: owner(), text, expiresAt });
      return;
    }
    // A truncated JSON envelope renders as raw metadata on reopen.
    localStorage.setItem(PLAIN_PREFIX + messageId, text);
  } catch {
    /* quota — keep the thread usable */
  }
}

export function readChatPreviews(): Record<string, ChatPreview> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(PREVIEW_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ChatPreview>;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed;
  } catch {
    return {};
  }
}

export function writeChatPreview(conversationId: string, text: string, at: number): void {
  if (typeof localStorage === "undefined") return;
  try {
    const next = upsertPreview(readChatPreviews(), conversationId, text, at);
    localStorage.setItem(PREVIEW_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota */
  }
}

/** Instant contact-list paint — memory first, then last successful network snapshot. */
export function readCachedConversations<T>(): T[] {
  if (conversationsMemory && memoryOwner === owner()) {
    return conversationsMemory as T[];
  }
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(CONVO_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!owner() || parsed?.owner !== owner() || !Array.isArray(parsed.list)) return [];
    memoryOwner = parsed.owner;
    conversationsMemory = parsed.list;
    return parsed.list as T[];
  } catch {
    return [];
  }
}

export function writeCachedConversations(list: unknown[]): void {
  const trimmed = Array.isArray(list) ? list.slice(0, MAX_CACHED_CONVOS) : [];
  memoryOwner = owner();
  conversationsMemory = list;
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(CONVO_LIST_KEY, JSON.stringify({ owner: memoryOwner, list: trimmed }));
  } catch {
    /* quota */
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE))
        db.createObjectStore(STORE, { keyPath: "conversationId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("chat_idb_open_failed"));
  });
}

export async function readThread(conversationId: string): Promise<StoredThread | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(conversationId);
      req.onsuccess = () => resolve((req.result as StoredThread | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("chat_idb_get_failed"));
    });
  } finally {
    db.close();
  }
}

export async function writeThread(
  conversationId: string,
  peerUserId: string | null,
  messages: StoredChatMessage[],
): Promise<void> {
  if (typeof indexedDB === "undefined" || !conversationId) return;
  const row: StoredThread = {
    conversationId,
    peerUserId,
    messages: trimThread(messages),
    updatedAt: Date.now(),
  };
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("chat_idb_put_failed"));
    });
  } finally {
    db.close();
  }
}

export async function listThreads(): Promise<StoredThread[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredThread[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error("chat_idb_list_failed"));
    });
  } finally {
    db.close();
  }
}

export function plainKey(m: { id: string; editedAt?: number | null }) {
  return m.editedAt ? m.id + "." + m.editedAt : m.id;
}

export function forgetPlain(key: string) {
  temporary.delete(key);
  try {
    localStorage.removeItem(PLAIN_PREFIX + key);
  } catch {
    // Storage may be disabled in private browsing.
  }
}
