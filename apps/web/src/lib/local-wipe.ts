import { localBooks } from "./epub-library";
import { performLocalWipe, type WipeLocalResult } from "@logoshome/crypto";

/**
 * Clear all `lh.*` localStorage keys (token, theme, etc.) and wipe IndexedDB
 * stores that hold E2EE secrets (`lh-secure` ratchet / device priv).
 */
export async function wipeLocalClientState(): Promise<WipeLocalResult> {
  return performLocalWipe({
    clearKeys: async () => {
      const owner = localStorage.getItem("lh.userId");
      if (owner && typeof indexedDB !== "undefined") await localBooks(owner).wipe();
      window.dispatchEvent(new Event("lh:forget-drafts"));
      const keys = Object.keys(localStorage).filter((k) => k.startsWith("lh."));
      for (const k of keys) localStorage.removeItem(k);
    },
    clearMessageDb: async () => {
      if (typeof indexedDB === "undefined") return;
      // Best-effort: delete known LogosHome DBs if present.
      const known = ["lh-secure", "lh-bible", "lh-messages", "lh-notes", "logoshome"];
      await Promise.all(
        known.map(
          (name) =>
            new Promise<void>((resolve) => {
              const req = indexedDB.deleteDatabase(name);
              req.onsuccess = () => resolve();
              req.onerror = () => resolve();
              req.onblocked = () => resolve();
            }),
        ),
      );
    },
    clearCaches: async () => {
      if (typeof caches === "undefined") return;
      const names = await caches.keys();
      await Promise.all(names.map((n) => caches.delete(n)));
    },
  });
}
