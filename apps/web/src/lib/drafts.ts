import { useSyncExternalStore } from "react";
import { decryptJson, encryptJson } from "@logoshome/crypto";
import { draftEncryptionKey } from "./secure-kv";

export type Envelope = {
  ratchetHeader: string;
  ciphertext: string;
  expiresAt?: number;
  mode: string;
};
export type Draft = {
  text: string;
  replyId?: string;
  revision: string;
  updatedAt?: number;
  reference?: string;
  title?: string;
  envelope?: Envelope;
  restoredAlternative?: boolean;
};
type Snapshot = {
  entries: Record<string, Draft>;
  alternatives: Record<string, Draft[]>;
  ready: boolean;
  failed: boolean;
};
type Kind = "chat" | "journal";
const stores = new Map<string, ReturnType<typeof createStore>>();

function forgetDrafts() {
  for (const store of stores.values()) store.dispose();
  stores.clear();
}

if (typeof window !== "undefined") {
  window.addEventListener("lh:forget-drafts", forgetDrafts);
  window.addEventListener("storage", (event) => {
    if (event.key === "lh.userId" || !event.key) forgetDrafts();
    else for (const store of stores.values()) store.changed(event.key);
  });
}

// One encrypted record per revision. A writer can only retire the exact key it
// edited. Concurrent branches survive reload, even if a tab misses storage events.
function createStore(account: string, kind: Kind) {
  const prefix = "lh.drafts.v1." + account + "." + kind + ".";
  const listeners = new Set<() => void>();
  const rows = new Map<string, { id: string; draft: Draft }>();
  const selected = new Map<string, string>();
  const sending = new Map<string, string>();
  // Keep the last durable ancestor until a replacement is safely on disk.
  const ancestors = new Map<string, string>();
  const empty = { entries: {}, alternatives: {}, ready: false, failed: false };
  let snapshot: Snapshot = empty;
  let active = true;
  let loading = false;
  let key: Promise<CryptoKey> | undefined;
  const getKey = () => (key ??= draftEncryptionKey(account));
  const current = () => active && account && localStorage.getItem("lh.userId") === account;

  function publish(change: Partial<Snapshot> = {}) {
    if (!active) return;
    const entries: Record<string, Draft> = {};
    const alternatives: Record<string, Draft[]> = {};
    for (const [name, { id, draft }] of rows) {
      if (sending.get(id) === name) continue;
      const prior = entries[id];
      if (!prior) entries[id] = draft;
      // Decryptions can finish in any order after a cold start. Keep a
      // local version ahead of an imported alternative until explicitly chosen.
      else if (
        selected.get(id) === draft.revision ||
        (selected.get(id) !== prior.revision &&
          (Boolean(prior.restoredAlternative) !== Boolean(draft.restoredAlternative)
            ? prior.restoredAlternative
            : (draft.updatedAt ?? 0) > (prior.updatedAt ?? 0)))
      ) {
        (alternatives[id] ??= []).push(prior);
        entries[id] = draft;
      } else (alternatives[id] ??= []).push(draft);
    }
    snapshot = { ...snapshot, entries, alternatives, ...change };
    listeners.forEach((notify) => notify());
  }

  async function changed(name: string) {
    if (!name.startsWith(prefix) || !loading) return;
    try {
      if (!current()) return;
      const raw = localStorage.getItem(name);
      if (!raw) {
        if (rows.delete(name)) publish();
        return;
      }
      const { ciphertext, iv } = JSON.parse(raw);
      const draft = await decryptJson<Draft>(await getKey(), ciphertext, iv, name);
      if (!current() || localStorage.getItem(name) !== raw) return;
      // Older clients used just the logical id, without a revision suffix.
      const id = name.slice(prefix.length).split("#")[0]!;
      if (typeof draft.text !== "string" || !draft.revision) throw new Error("Invalid draft");
      if (!Array.from(ancestors.values()).includes(name)) {
        rows.set(name, { id, draft });
        if (snapshot.ready) publish();
      }
    } catch {
      publish({ failed: true });
    }
  }

  // Preserve the order of another tab's add/remove pair while decrypting.
  let updates = Promise.resolve();
  function queueChange(name: string) {
    if (name.startsWith(prefix)) updates = updates.then(() => changed(name));
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      if (!current()) return;
      await getKey();
      await Promise.all(
        Object.keys(localStorage)
          .filter((name) => name.startsWith(prefix))
          .map(changed),
      );
    } catch {
      publish({ failed: true });
    } finally {
      publish({ ready: true });
    }
  }

  function find(id: string, revision: string) {
    const name = prefix + id + "#" + revision;
    if (rows.has(name)) return name;
    if (rows.get(prefix + id)?.draft.revision === revision) return prefix + id;
  }

  function retire(name: string) {
    rows.delete(name);
    const old = ancestors.get(name);
    ancestors.delete(name);
    try {
      if (current()) {
        localStorage.removeItem(name);
        if (old) localStorage.removeItem(old);
      }
    } catch {
      publish({ failed: true });
    }
  }

  async function persist(name: string, draft: Draft, required = false) {
    try {
      if (!current()) return;
      const encrypted = await encryptJson(await getKey(), draft, name);
      if (!current() || rows.get(name)?.draft !== draft) {
        if (required) throw new Error("stale_draft");
        return;
      }
      localStorage.setItem(name, JSON.stringify(encrypted));
      const old = ancestors.get(name);
      if (old) localStorage.removeItem(old);
      ancestors.delete(name);
    } catch {
      publish({ failed: true });
      if (required) throw new Error("draft_unavailable");
    }
  }

  function edit(
    id: string,
    patch: Partial<Pick<Draft, "text" | "replyId" | "reference" | "title">>,
  ) {
    if (!active || !snapshot.ready) return;
    const before = snapshot.entries[id];
    const old = before && find(id, before.revision);
    const draft: Draft = {
      ...(before ?? { text: "" }),
      ...patch,
      envelope: undefined,
      restoredAlternative: undefined,
      revision: crypto.randomUUID(),
      updatedAt: Date.now(),
    };
    if (!draft.text && !draft.replyId) {
      if (old) retire(old);
      selected.delete(id);
    } else {
      const name = prefix + id + "#" + draft.revision;
      if (old) {
        ancestors.set(name, ancestors.get(old) ?? old);
        ancestors.delete(old);
        rows.delete(old);
      }
      selected.set(id, draft.revision);
      rows.set(name, { id, draft });
      void persist(name, draft);
    }
    publish();
  }

  // Restore only missing revisions. A quota failure leaves existing drafts
  // intact and a second import can safely resume where the first stopped.
  async function restore(id: string, draft: Draft) {
    if (!snapshot.ready || !current()) throw new Error("unavailable");
    if (snapshot.entries[id]) draft = { ...draft, restoredAlternative: true };
    const name = prefix + id + "#" + draft.revision;
    const encrypted = await encryptJson(await getKey(), draft, name);
    if (!current()) throw new Error("unavailable");
    if (find(id, draft.revision) || localStorage.getItem(name) !== null) return false;
    localStorage.setItem(name, JSON.stringify(encrypted));
    const currentDraft = snapshot.entries[id];
    if (currentDraft) selected.set(id, currentDraft.revision);
    rows.set(name, { id, draft });
    publish();
    return true;
  }

  function choose(id: string, revision: string) {
    if (!find(id, revision)) return;
    selected.set(id, revision);
    publish();
  }

  function clearIfUnchanged(id: string, revision: string, keepText = false) {
    const name = find(id, revision);
    if (!active || !name) return false;
    const visible = snapshot.entries[id]?.revision === revision;
    if (keepText && visible) edit(id, { replyId: undefined });
    else if (!keepText) retire(name);
    publish();
    return visible && !snapshot.entries[id];
  }

  function beginSend(id: string, revision: string) {
    const name = find(id, revision);
    if (!name || sending.has(id) || snapshot.entries[id]?.revision !== revision) return;
    const sent = rows.get(name)!.draft;
    sending.set(id, name);
    publish();
    return {
      // Store the original wire payload before the POST. Retrying after a
      // lost response does not advance encryption state a second time.
      async prepare(envelope: Envelope) {
        if (!active || !current()) throw new Error("unauthorized");
        if (!rows.has(name)) throw new Error("stale_draft");
        const draft = sent.envelope ? sent : { ...sent, envelope };
        rows.set(name, { id, draft });
        await persist(name, draft, true);
        if (!current()) throw new Error("unauthorized");
      },
      finish(success: boolean, staleAudience = false) {
        sending.delete(id);
        if (success) retire(name);
        else {
          // The server definitively rejected this recipient set. Preserve the
          // draft and let the user review the new roster before sending again.
          if (staleAudience && rows.has(name)) {
            const draft = { ...sent, envelope: undefined };
            rows.set(name, { id, draft });
            void persist(name, draft);
          }
          if (!snapshot.entries[id]) selected.set(id, revision);
        }
        publish();
      },
    };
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
    restore,
    edit,
    choose,
    beginSend,
    clearIfUnchanged,
    changed: queueChange,
    dispose() {
      active = false;
      rows.clear();
      selected.clear();
      sending.clear();
      ancestors.clear();
      snapshot = empty;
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
    restore: store.restore,
    choose: store.choose,
    beginSend: store.beginSend,
    clearIfUnchanged: store.clearIfUnchanged,
  };
}
