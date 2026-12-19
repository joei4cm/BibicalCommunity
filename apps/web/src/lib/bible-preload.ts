import { BOOK_LIST } from "@logoshome/bible";
import { api } from "./api";
import {
  installedChapterCount,
  installDownloadedPack,
  purgePlaceholderChapters,
} from "./bible-local-db";
import { scheduleCorpusRevisionCheck } from "./bible-corpus-revision";

type CorpusPage = {
  chapters: { book: string; chapter: number; verses: { verse: number; text: string }[] }[];
  source?: string;
  done?: boolean;
  nextAfter?: string | null;
  totalChapterKeys?: number;
};

/** Paged whole-Bible download — larger pages now that the Worker fans out R2 gets. */
export async function fetchCorpusPackPaged(tid: string): Promise<CorpusPage | null> {
  let after: string | null = null;
  const chapters: CorpusPage["chapters"] = [];
  let source: string | undefined;
  for (let page = 0; page < 32; page += 1) {
    const qs = new URLSearchParams({ scope: "full", limit: "200" });
    if (after) qs.set("after", after);
    const pack = await api<CorpusPage>(
      `/v1/bible/corpus-download/${encodeURIComponent(tid)}?${qs.toString()}`,
    );
    if (pack.source) source = pack.source;
    if (pack.chapters?.length) chapters.push(...pack.chapters);
    if (pack.done !== false || !pack.nextAfter) {
      return chapters.length ? { chapters, source, totalChapterKeys: pack.totalChapterKeys } : null;
    }
    after = pack.nextAfter;
  }
  return chapters.length ? { chapters, source } : null;
}

async function refreshPackForRevision(tid: string): Promise<void> {
  const pack = await fetchCorpusPackPaged(tid);
  if (pack?.chapters?.length && pack.source !== "demo") {
    await installDownloadedPack(tid, pack.chapters);
  }
}

// The app ships the full CUVS edition. Only check for updates to a separate,
// previously downloaded edition. Missing chapters still load on demand.
export function scheduleBibleMaintenance(): void {
  const run = async () => {
    await purgePlaceholderChapters();
    if (!navigator.onLine) return;
    const chapters = BOOK_LIST.reduce((sum, book) => sum + book.chapters, 0);
    if ((await installedChapterCount("cuvs")) >= chapters) {
      await scheduleCorpusRevisionCheck("cuvs", refreshPackForRevision);
    }
  };
  const start = () => void run().catch(() => undefined);
  if (window.requestIdleCallback) window.requestIdleCallback(start, { timeout: 5000 });
  else window.setTimeout(start, 1500);
}
