import { useEffect, useMemo, useState } from "react";
import type { StudyEntry } from "@logoshome/bible";
import { studyVault } from "../lib/study-vault";

type Note = { id: string; text: string; label: string };
// A restored note remains readable offline even when the account copy is
// encrypted by a different device. Never send the restored text to the API.
export function useReadingNotes(
  remote: Note[],
  localOnly: boolean,
  tid: string,
  book: string,
  chapter: number,
) {
  const owner = localOnly ? null : localStorage.getItem("lh.userId");
  const [snapshot, set] = useState<{ owner: string; entries: StudyEntry[] }>();
  useEffect(() => {
    if (!owner) return;
    let generation = 0;
    const load = () => {
      const rev = ++generation;
      void studyVault(owner)
        ?.list()
        .then((entries) => {
          if (rev === generation && localStorage.getItem("lh.userId") === owner)
            set({ owner, entries });
        })
        .catch(() => {
          if (rev === generation) set(undefined);
        });
    };
    const clear = () => {
      generation++;
      set(undefined);
    };
    load();
    window.addEventListener("lh:study-notes", load);
    window.addEventListener("lh:forget-drafts", clear);
    window.addEventListener("storage", clearOnAccount);
    function clearOnAccount(e: StorageEvent) {
      if (!e.key || e.key === "lh.userId") clear();
    }
    return () => {
      generation++;
      window.removeEventListener("lh:study-notes", load);
      window.removeEventListener("lh:forget-drafts", clear);
      window.removeEventListener("storage", clearOnAccount);
    };
  }, [owner]);
  return useMemo(() => {
    if (!snapshot || snapshot.owner !== owner) return remote;
    const notes = new Map(remote.map((n) => [n.id, n]));
    for (const row of snapshot.entries) {
      if (
        row.revision ||
        row.translationId !== tid ||
        row.ref?.book !== book ||
        row.ref.chapter !== chapter
      )
        continue;
      const prior = notes.get(row.id);
      if (!prior || prior.text === "(无法解密)")
        notes.set(row.id, {
          id: row.id,
          label: book + " " + chapter + ":" + row.ref.verse,
          text: row.text,
        });
    }
    return [...notes.values()];
  }, [remote, owner, snapshot, tid, book, chapter]);
}
