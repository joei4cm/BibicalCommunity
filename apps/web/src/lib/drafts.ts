import { useSyncExternalStore } from "react";
import { decryptJson, encryptJson } from "@logoshome/crypto";
import { draftEncryptionKey } from "./secure-kv";

type Draft = { text: string; replyId?: string; revision: string };
type Snapshot = { entries: Record<string, Draft>; ready: boolean; failed: boolean };
type Kind = "chat" | "journal";
const stores = new Map<string, ReturnType<typeof createStore>>();

export function forgetDrafts() {
  for (const store of stores.values()) store.dispose();
  stores.clear();
}

if (typeof window !== "undefined") {
  window.addEventListener("lh:forget-drafts", forgetDrafts);
  window.addEventListener("storage", (event) => {
    if (event.key === "lh.userId" || !event.key) forgetDrafts();
  });
}

// Keep an immediate, shared snapshot across unmounts. Each entry has its own
// ciphertext and AAD. A slow encryption must never undo a newer edit or send.
function createStore(account: string, kind: Kind) {
  const prefix = "lh.drafts.v1." + account + "." + kind + ".";
  const listeners = new Set<() => void>();
  let snapshot: Snapshot = { entries: {}, ready: false, failed: false };
  let active = true;
  let loading = false;
  let key: Promise<CryptoKey> | undefined;
  const getKey = () => (key ??= draftEncryptionKey(account));
  const current = () => active && account && localStorage.getItem("lh.userId") === account;
  const pending = new Map<string, Draft>();
  const writes = new Map<string, Draft>();
  const publish = (change: Partial<Snapshot>) => {
    if (!active) return;
    snapshot = { ...snapshot, ...change };
    listeners.forEach((notify) => notify());
  };

  async function load() {
    if (loading) return;
    loading = true;
    try {
      if (!current()) return;
      const entries: Record<string, Draft> = {};
      await getKey();
      const keys = Object.keys(localStorage).filter((k) => k.startsWith(prefix));
      await Promise.all(
        keys.map(async (name) => {
          try {
            const raw = localStorage.getItem(name);
            if (!raw) return;
            const { ciphertext, iv } = JSON.parse(raw);
            const row = await decryptJson<Draft>(await getKey(), ciphertext, iv, name);
            if (typeof row.text === "string") entries[name.slice(prefix.length)] = row;
          } catch {
            publish({ failed: true });
          }
        }),
      );
      if (current()) publish({ entries });
    } catch {
      publish({ failed: true });
    } finally {
      publish({ ready: true });
    }
  }

  async function persist(id: string, draft?: Draft) {
    const name = prefix + id;
    writes.delete(id);
    try {
      if (!current()) return;
      if (!draft) {
        localStorage.removeItem(name);
        return;
      }
      writes.set(id, draft);
      const encrypted = await encryptJson(await getKey(), draft, name);
      if (current() && writes.get(id) === draft) {
        localStorage.setItem(name, JSON.stringify(encrypted));
        writes.delete(id);
      }
    } catch {
      publish({ failed: true });
    }
  }

  function merge(sent: Draft, next?: Draft): Draft {
    if (!next) return sent;
    return {
      ...next,
      text: [sent.text, next.text].filter(Boolean).join("\n"),
      replyId: next.replyId ?? sent.replyId,
    };
  }

  function put(id: string, value?: Draft) {
    if (!active || !snapshot.ready) return;
    const entries = { ...snapshot.entries };
    if (value?.text || value?.replyId) entries[id] = value;
    else delete entries[id];
    publish({ entries });
    const sent = pending.get(id);
    void persist(id, sent ? merge(sent, entries[id]) : entries[id]);
  }
  function edit(id: string, patch: Partial<Pick<Draft, "text" | "replyId">>) {
    put(id, { ...(snapshot.entries[id] ?? { text: "" }), ...patch, revision: crypto.randomUUID() });
  }

  // Optimistically clear the composer only. Keep the outgoing text on disk
  // until acknowledgement, even while the next message is being typed.
  function beginSend(id: string) {
    const sent = snapshot.entries[id];
    if (!sent || pending.has(id)) return;
    pending.set(id, sent);
    const entries = { ...snapshot.entries };
    delete entries[id];
    publish({ entries });
    return (success: boolean) => {
      pending.delete(id);
      const next = snapshot.entries[id];
      put(id, success ? next : merge(sent, next));
    };
  }
  function clearIfUnchanged(id: string, revision: string, keepText = false) {
    if (!active || snapshot.entries[id]?.revision !== revision) return false;
    if (keepText) edit(id, { replyId: undefined });
    else put(id);
    return true;
  }

  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      void load();
      return () => {
        listeners.delete(notify);
      };
    },
    read: () => snapshot,
    edit,
    beginSend,
    clearIfUnchanged,
    dispose() {
      active = false;
      writes.clear();
      pending.clear();
      snapshot = { entries: {}, ready: false, failed: false };
      key = undefined;
      listeners.forEach((notify) => notify());
    },
  };
}

export function useDrafts(kind: Kind, account = localStorage.getItem("lh.userId")) {
  const id = kind + ":" + account;
  let store = stores.get(id);
  if (!store) {
    store = createStore(account ?? "", kind);
    stores.set(id, store);
  }
  const snapshot = useSyncExternalStore(store.subscribe, store.read);
  return {
    ...snapshot,
    edit: store.edit,
    beginSend: store.beginSend,
    clearIfUnchanged: store.clearIfUnchanged,
  };
}
