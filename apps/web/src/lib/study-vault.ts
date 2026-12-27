import {
  ClipVault,
  type StudyClip,
  StudyVault,
  type EpubStore,
  type CloudNote,
  type StudyEntry,
} from "@logoshome/bible";
import { encryptJson, decryptJson } from "@logoshome/crypto";

import { decryptJson as decryptNote } from "./note-crypto";
import { api } from "./api";
import { localBooks, journalDeviceKey } from "./epub-library";
import { passage } from "./reading";
import type { Draft } from "./drafts";

export function studyVault(account: string, store: EpubStore = localBooks(account)) {
  if (!account || account === "guest") return;
  let key: Promise<CryptoKey> | undefined;
  function load() {
    return (key ??= journalDeviceKey(account));
  }
  return new StudyVault(
    account,
    store,
    {
      async seal(data, aad) {
        return encryptJson(await load(), data, aad);
      },
      async open(ciphertext, iv, aad) {
        return decryptJson<StudyEntry>(await load(), ciphertext, iv, aad);
      },
    },
    async () => localStorage.getItem("lh.userId") === account,
  );
}
export async function collectNotes(vault: StudyVault) {
  await vault.check();
  const { annotations } = await api<{ annotations: CloudNote[] }>("/v1/annotations");
  return vault.pull(annotations, decryptNote);
}
export function journalEntry(journalId: string, row: Draft): StudyEntry {
  const [, tid, book, ch, start, end] = journalId.split(".");
  const verse = journalId.startsWith("verse.");
  const p = passage(row.reference || "");
  return {
    id: "draft." + row.revision,
    journalId,
    revision: row.revision,
    updatedAt: row.updatedAt ?? 0,
    translationId: verse ? tid! : "cuvs",
    reference: row.reference,
    title: row.title,
    text: row.text,
    ref: verse
      ? { book: book!, chapter: Number(ch), verse: Number(start), end: Number(end) }
      : p
        ? { book: p.book, chapter: p.chapter, verse: p.verseStart ?? 1, end: p.verseEnd }
        : undefined,
  };
}

export function clipVault(scope: string) {
  return new ClipVault(async () => {
    const key = await journalDeviceKey(scope);
    return {
      owner: scope === "guest" ? null : scope,
      scope,
      store: localBooks(scope),
      cipher: {
        seal: (rows, aad) => encryptJson(key, rows, aad),
        open: (ciphertext, iv, aad) => decryptJson<StudyClip[]>(key, ciphertext, iv, aad),
      },
      current: async () => (localStorage.getItem("lh.userId") || "guest") === scope,
    };
  });
}
