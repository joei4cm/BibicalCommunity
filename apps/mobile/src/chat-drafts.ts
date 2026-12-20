import { gcm } from "@noble/ciphers/aes.js";
import { bytesToHex, hexToBytes, utf8ToBytes, bytesToUtf8 } from "@noble/ciphers/utils.js";

export type PendingText = {
  requestId: string;
  text: string;
  ciphertext: string;
  ratchetHeader: string;
  expiresAt?: number;
  mode: string;
};
type Entry = { text: string; revision: string; pending?: PendingText };
type Snapshot = Entry & { ready: boolean; failed: boolean; sending: boolean };
type Disk = {
  read: (name: string) => Promise<string | null>;
  write: (name: string, data: string | null) => Promise<void>;
  key: () => Promise<Uint8Array>;
  random: (size: number) => Uint8Array;
  uuid: () => string;
};

export const emptyDraft: Snapshot = {
  text: "",
  revision: "",
  ready: false,
  failed: false,
  sending: false,
};

// Serialize reads as well as writes, including a new screen opened before
// the previous screen's last write finishes. No plaintext goes to AsyncStorage.
export function createDraftDisk(disk: Disk) {
  let queue = Promise.resolve();
  function run<T>(operation: () => Promise<T>) {
    const task = queue.then(operation);
    queue = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  return function thread(server: string, account: string, conversation: string) {
    const name = "lh.chatDraft.v1." + JSON.stringify([server, account, conversation]);
    const aad = utf8ToBytes(name);
    const listeners = new Set<() => void>();
    let value = emptyDraft;
    let loading = false;
    let durable: string | null = null;
    function publish(changes: Partial<Snapshot>) {
      value = { ...value, ...changes };
      listeners.forEach((fn) => fn());
    }
    async function load() {
      if (loading || value.ready) return;
      loading = true;
      try {
        const entry = await run(async () => {
          const raw = await disk.read(name);
          durable = raw;
          if (raw === null) return { text: "", revision: "" };
          const sealed = hexToBytes(raw);
          const data = gcm(await disk.key(), sealed.slice(0, 12), aad).decrypt(sealed.slice(12));
          const row = JSON.parse(bytesToUtf8(data)) as Entry;
          if (typeof row.text !== "string" || typeof row.revision !== "string")
            throw new Error("invalid_draft");
          return row;
        });
        publish({ ...entry, ready: true, failed: false });
      } catch {
        // Never replace an unreadable record with a blank composer.
        publish({ failed: true });
      } finally {
        loading = false;
      }
    }
    async function persist(required = false) {
      const { text, revision, pending } = value;
      try {
        await run(async () => {
          if (!required && revision !== value.revision) return;
          // A late receipt from an unmounted screen must never clear a
          // newer screen's draft. Compare inside the serialized operation.
          if ((await disk.read(name)) !== durable) throw new Error("stale_draft");
          if (!text && !pending) {
            await disk.write(name, null);
            durable = null;
            return;
          }
          const nonce = disk.random(12);
          const bytes = utf8ToBytes(JSON.stringify({ text, revision, pending }));
          const encrypted = gcm(await disk.key(), nonce, aad).encrypt(bytes);
          const encoded = bytesToHex(nonce) + bytesToHex(encrypted);
          await disk.write(name, encoded);
          durable = encoded;
        });
        if (value.failed) publish({ failed: false });
      } catch {
        publish({ failed: true });
        if (required) throw new Error("draft_unavailable");
      }
    }
    async function confirm(requestId: string) {
      if (value.pending?.requestId !== requestId) return;
      publish({ pending: undefined });
      await persist();
    }
    return {
      read: () => value,
      subscribe(fn: () => void) {
        listeners.add(fn);
        void load();
        return () => {
          listeners.delete(fn);
        };
      },
      load,
      edit(text: string) {
        if (!value.ready) return;
        publish({ text, revision: disk.uuid() });
        return persist();
      },
      confirm,
      async rejectAudience(requestId: string) {
        // Only discard a definitively rejected envelope. Keep a concurrent
        // edit and the selectable pending text if both exist.
        if (value.pending?.requestId !== requestId || value.text) return;
        publish({ text: value.pending.text, pending: undefined, revision: disk.uuid() });
        await persist();
      },
      begin(retry = false) {
        if (!value.ready || value.sending || retry !== !!value.pending) return;
        const { text, revision, pending } = value;
        if (!pending && !text.trim()) return;
        publish({ sending: true });
        return {
          text: pending?.text ?? text.trim(),
          pending,
          async prepare(wire: Omit<PendingText, "requestId" | "text">) {
            if (pending && value.pending !== pending) throw new Error("already_delivered");
            const post = pending ?? { ...wire, requestId: revision, text: text.trim() };
            publish({
              pending: post,
              ...(value.revision === revision && !pending ? { text: "" } : {}),
            });
            await persist(true);
            return post.requestId;
          },
          finish() {
            publish({ sending: false });
          },
        };
      },
    };
  };
}
