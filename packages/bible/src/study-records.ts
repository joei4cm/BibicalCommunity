import { getBook } from "./books.js";
import { EpubError, type EpubRef, type EpubStore, type EpubRows } from "./epub.js";
export type StudyEntry = {
  id: string;
  text: string;
  updatedAt: number;
  translationId: string;
  ref?: EpubRef;
  journalId?: string;
  title?: string;
  reference?: string;
  revision?: string;
};
export type StudyBundle = { owner: string; entries: StudyEntry[] };
export type DeviceCipher = {
  seal: (data: StudyEntry, aad: string) => Promise<{ ciphertext: string; iv: string }>;
  open: (ciphertext: string, iv: string, aad: string) => Promise<StudyEntry>;
};
export type CloudNote = {
  id: string;
  userId: string;
  kind: string;
  translationId: string;
  book: string;
  chapter: number;
  verseStart?: number | null;
  verseEnd?: number | null;
  updatedAt: number;
  ciphertext: string;
  iv: string;
};
const validId = /^[\w.-]{1,300}$/;
const validJournal =
  /^(daily\.\d{4}-\d{1,2}-\d{1,2}|verse\.[\w-]+\.\w+\.\d+\.\d+\.\d+|plan\.[\w.-]+\.\d+)$/;
function requireValue(ok: unknown): asserts ok {
  if (!ok) throw new EpubError("笔记内容不完整，未写入。");
}
export function studyEntry(row: StudyEntry): StudyEntry {
  const { id, text, updatedAt, translationId, title, reference, journalId, revision } = row;
  requireValue(
    typeof id === "string" &&
      validId.test(id) &&
      (revision === undefined ? id.startsWith("ann_") : id.startsWith("draft.")) &&
      typeof text === "string" &&
      text.length > 0 &&
      text.length <= 1000000,
  );
  requireValue(
    Number.isSafeInteger(updatedAt) &&
      updatedAt >= 0 &&
      typeof translationId === "string" &&
      validId.test(translationId),
  );
  requireValue(
    [title, reference].every((v) => v === undefined || (typeof v === "string" && v.length <= 4096)),
  );
  requireValue(
    journalId === undefined ||
      (typeof journalId === "string" && journalId.length <= 300 && validJournal.test(journalId)),
  );
  requireValue(
    revision === undefined ||
      (journalId &&
        typeof revision === "string" &&
        /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(revision) &&
        id === "draft." + revision),
  );
  let ref: EpubRef | undefined;
  if (row.ref) {
    const { book, chapter, verse, end } = row.ref;
    const info = typeof book === "string" && getBook(book);
    requireValue(
      info &&
        Number.isInteger(chapter) &&
        chapter > 0 &&
        chapter <= info.chapters &&
        Number.isInteger(verse) &&
        verse > 0 &&
        verse <= 999 &&
        (end === undefined || (Number.isInteger(end) && end >= verse && end <= 999)),
    );
    ref = { book, chapter, verse, end };
  }
  requireValue(ref || journalId);
  return { id, text, updatedAt, translationId, ref, title, reference, journalId, revision };
}
export function studyLabel(row: StudyEntry) {
  const at = row.ref;
  return at
    ? getBook(at.book)!.name.zh +
        " " +
        at.chapter +
        ":" +
        at.verse +
        (at.end && at.end > at.verse ? "–" + at.end : "")
    : row.reference || "未关联经文";
}
export function studyKind(row: StudyEntry) {
  return row.journalId?.startsWith("daily.")
    ? "每日灵修"
    : row.journalId?.startsWith("plan.")
      ? "计划灵修"
      : "经文笔记";
}
export function filterStudy(entries: StudyEntry[], query: string, ref?: EpubRef) {
  const term = query.trim().normalize("NFKC").toLowerCase();
  return entries
    .filter((n) => {
      const r = n.ref;
      if (
        ref &&
        (!r ||
          r.book !== ref.book ||
          r.chapter !== ref.chapter ||
          r.verse > (ref.end ?? ref.verse) ||
          (r.end ?? r.verse) < ref.verse)
      )
        return false;
      return [n.title, n.text, studyKind(n), studyLabel(n), n.reference, n.journalId].some((t) =>
        t?.normalize("NFKC").toLowerCase().includes(term),
      );
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
export function combineStudy(...sets: StudyEntry[][]) {
  const unique = new Map<string, StudyEntry>();
  for (const list of sets)
    for (const item of list) {
      const row = studyEntry(item);
      const prior = unique.get(row.id);
      if (prior && prior.text !== row.text)
        throw new EpubError("同一笔记有不同内容，请先核对版本。");
      unique.set(row.id, row);
    }
  return [...unique.values()];
}
export const notebookId = "journal";
export class StudyVault {
  constructor(
    readonly owner: string,
    private store: EpubStore,
    private cipher: DeviceCipher,
    private active: () => Promise<boolean>,
  ) {}
  async check(owner = this.owner) {
    if (!owner || owner !== this.owner || !(await this.active()))
      throw new EpubError("请使用备份时的账号恢复笔记。");
  }
  private aad(id: string) {
    return JSON.stringify(["study.v1", this.owner, id]);
  }
  private async decode(id: string, record: { ciphertext: string; iv: string }) {
    const entry = studyEntry(await this.cipher.open(record.ciphertext, record.iv, this.aad(id)));
    requireValue(entry.id === id);
    return entry;
  }
  async list() {
    await this.check();
    const rows = await this.store.dump(notebookId);
    const entries: StudyEntry[] = [];
    for (const [id, value] of rows) {
      try {
        entries.push(await this.decode(id, JSON.parse(value)));
      } catch {
        throw new EpubError("本机有笔记无法解密，请保留原设备和备份。");
      }
    }
    await this.check();
    return entries;
  }
  async prepare(bundle: StudyBundle) {
    await this.check(bundle.owner);
    // A normal save must not decrypt every other note in the library.
    const existing = bundle.entries.length > 8 ? await this.store.dump(notebookId) : undefined;
    const rows: EpubRows = new Map();
    for (const entry of combineStudy(bundle.entries)) {
      const record = existing
        ? JSON.parse(existing.get(entry.id) ?? "null")
        : await this.store.get<{ ciphertext: string; iv: string }>(notebookId, entry.id);
      const prior = record && (await this.decode(entry.id, record));
      if (prior) {
        if (prior.text !== entry.text) throw new EpubError("笔记版本冲突，已保留本机内容。");
        continue;
      }
      rows.set(entry.id, JSON.stringify(await this.cipher.seal(entry, this.aad(entry.id))));
    }
    await this.check();
    return rows;
  }
  async remember(entries: StudyEntry[]) {
    const rows = await this.prepare({ owner: this.owner, entries });
    if (rows.size) await this.store.restore(new Map([[notebookId, rows]]));
    return rows.size;
  }
  async forget(id: string) {
    await this.check();
    await this.store.eraseJournal(id);
  }
  async pull(
    rows: CloudNote[],
    open: (
      ciphertext: string,
      iv: string,
      aad: string,
    ) => Promise<{ text: string; journalId?: string; title?: string; reference?: string }>,
  ) {
    const entries: StudyEntry[] = [];
    let unavailable = 0;
    for (const row of rows) {
      if (row.kind !== "note") continue;
      requireValue(row.userId === this.owner);
      try {
        const payload = await open(row.ciphertext, row.iv, "note");
        entries.push(
          studyEntry({
            id: row.id,
            translationId: row.translationId,
            updatedAt: row.updatedAt,
            ref: {
              book: row.book,
              chapter: row.chapter,
              verse: row.verseStart ?? 1,
              end: row.verseEnd ?? undefined,
            },
            text: payload.text,
            journalId: payload.journalId,
            title: payload.title,
            reference: payload.reference,
          }),
        );
      } catch {
        unavailable++;
      }
    }
    const count = await this.remember(entries);
    return { count, unavailable };
  }
}
