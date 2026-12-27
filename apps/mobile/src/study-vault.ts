import {
  ClipVault,
  type StudyClip,
  StudyVault,
  type EpubStore,
  type CloudNote,
} from "@logoshome/bible";
import { api } from "./api";
import { comparisonKey } from "./study-owner";
import { sqliteBooks } from "./epub-library";
import { decryptJson, journalCipher } from "./note-crypto";

import { digestStringAsync, CryptoDigestAlgorithm } from "expo-crypto";
import { kvDelete } from "./secure-kv";

async function journalName(scope: string) {
  return "galilee.journal." + (await digestStringAsync(CryptoDigestAlgorithm.SHA256, scope));
}
export async function clearJournalKey(scope: string) {
  await kvDelete(await journalName(scope));
}
export function studyVault(scope: string, store: EpubStore = sqliteBooks(scope)) {
  if (scope === "lh.study.compare.guest") return;
  const [, account] = JSON.parse(scope.slice("lh.study.compare.".length));
  if (typeof account !== "string" || account.startsWith("session.")) return;
  return new StudyVault(
    account,
    store,
    journalCipher(() => journalName(scope)),
    async () => (await comparisonKey()) === scope,
  );
}
export async function collectNotes(vault: StudyVault) {
  await vault.check();
  const { annotations } = await api<{ annotations: CloudNote[] }>("/v1/annotations");
  return vault.pull(annotations, decryptJson);
}

export function clipVault() {
  return new ClipVault(async () => {
    const scope = await comparisonKey();
    const owner =
      scope === "lh.study.compare.guest"
        ? null
        : JSON.parse(scope.slice("lh.study.compare.".length))[1];
    return {
      owner,
      scope,
      store: sqliteBooks(scope),
      cipher: journalCipher<StudyClip[]>(() => journalName(scope)),
      current: async () => (await comparisonKey()) === scope,
    };
  });
}
