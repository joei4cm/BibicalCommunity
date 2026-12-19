/**
 * Encrypted cloud sync for reader place + recent history.
 * Ciphertext is AES-GCM with the same local note key as bookmarks/notes.
 * Server stores opaque blobs only (`/v1/me/vault/:kind`).
 */

import type { VaultKind } from "@logoshome/shared";
import { api, getApiBase, getToken } from "./api";
import { decryptJson, encryptJson } from "./note-crypto";
import {
  loadReaderPlace,
  parseReaderPlace,
  saveReaderPlace,
  type ReaderPlace,
} from "./reader-place";
import {
  loadReaderHistory,
  parseReaderHistory,
  persistReaderHistory,
  recordReaderVisitLocal,
  type ReaderHistoryEntry,
} from "./reader-history";

export type { ReaderHistoryEntry } from "./reader-history";
export { loadReaderHistory } from "./reader-history";

const AAD_PLACE = "vault:reader_place";
const AAD_HISTORY = "vault:reader_history";

type VaultGetResponse = {
  kind: VaultKind;
  blob: { ciphertext: string; iv: string; updatedAt: number } | null;
};

// One trailing write per reading burst. Keep only a session identity here,
// never another copy of the position/history or any credentials on disk.
type Session = { token: string; base: string };
let pending: Session | null = null;
let timer: number | undefined;
let writing = false;

function session(): Session | null {
  const token = getToken();
  return token ? { token, base: getApiBase() } : null;
}

function current(owner: Session) {
  return owner.token === getToken() && owner.base === getApiBase();
}

function schedulePush() {
  window.clearTimeout(timer);
  if (pending && navigator.onLine) timer = window.setTimeout(flush, 1500);
}

async function flush() {
  if (!pending || writing || !navigator.onLine) return;
  const owner = pending;
  pending = null;
  if (!current(owner)) return;
  writing = true;
  try {
    await pushReaderVault(owner);
  } catch {
    // Retry on the next visit, reconnect or foreground, never in a tight loop.
    if (!pending && current(owner)) pending = owner;
  } finally {
    writing = false;
    if (pending && pending !== owner) schedulePush();
  }
}

export function watchReaderSync() {
  // The online event can arrive between a route change and the corresponding
  // React effect. Coalesce it with that last visit instead of sending stale data.
  const visibility = () => (document.hidden ? void flush() : schedulePush());
  window.addEventListener("online", schedulePush);
  document.addEventListener("visibilitychange", visibility);
  return () => {
    window.removeEventListener("online", schedulePush);
    document.removeEventListener("visibilitychange", visibility);
    window.clearTimeout(timer);
    pending = null;
  };
}

export function recordReaderVisit(place: ReaderPlace): ReaderHistoryEntry[] {
  const next = recordReaderVisitLocal(place);
  pending = session();
  schedulePush();
  return next;
}

async function putVault(
  owner: Session,
  kind: VaultKind,
  value: unknown,
  aad: string,
): Promise<void> {
  if (!current(owner)) return;
  const { ciphertext, iv } = await encryptJson(value, aad);
  if (!current(owner)) return;
  await api(`/v1/me/vault/${kind}`, {
    method: "PUT",
    body: JSON.stringify({ ciphertext, iv }),
  });
}

async function getVault<T>(
  kind: VaultKind,
  aad: string,
): Promise<{ value: T; updatedAt: number } | null> {
  if (!getToken()) return null;
  const res = await api<VaultGetResponse>(`/v1/me/vault/${kind}`);
  if (!res.blob) return null;
  const value = await decryptJson<T>(res.blob.ciphertext, res.blob.iv, aad);
  return { value, updatedAt: res.blob.updatedAt };
}

/** Push local place + history ciphertext to the account vault. */
async function pushReaderVault(owner: Session): Promise<void> {
  const place = loadReaderPlace();
  const entries = loadReaderHistory();
  if (place) {
    await putVault(owner, "reader_place", { ...place, updatedAt: Date.now() }, AAD_PLACE);
  }
  await putVault(owner, "reader_history", { entries }, AAD_HISTORY);
}

/**
 * Pull encrypted vault blobs, merge into localStorage.
 * Call after login / app boot when a session token exists.
 */
export async function pullReaderVault(): Promise<{
  place: ReaderPlace | null;
  history: ReaderHistoryEntry[];
}> {
  const snapshot = () => ({ place: loadReaderPlace(), history: loadReaderHistory() });
  const owner = session();
  if (!owner || !navigator.onLine) return snapshot();

  // Never replace a local visit made while the remote read was in flight.
  if (!loadReaderPlace()) {
    try {
      const remote = await getVault<ReaderPlace>("reader_place", AAD_PLACE);
      const parsed = remote && parseReaderPlace(JSON.stringify(remote.value));
      if (parsed && current(owner) && !loadReaderPlace()) saveReaderPlace(parsed);
    } catch {
      /* decrypt/network — keep local */
    }
  }
  if (!current(owner)) return snapshot();
  try {
    const remote = await getVault<{ entries?: ReaderHistoryEntry[] }>(
      "reader_history",
      AAD_HISTORY,
    );
    if (remote && current(owner)) {
      const entries = parseReaderHistory(JSON.stringify(remote.value.entries ?? []));
      persistReaderHistory([...loadReaderHistory(), ...entries]);
    }
  } catch {
    /* keep local */
  }
  return snapshot();
}
