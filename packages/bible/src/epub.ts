import type { ClipVault, ClipWrite } from "./clip-vault.js";
import {
  readMarks,
  markKey,
  findInBook,
  type BookQuery,
  type BookResults,
  type StudyMark,
} from "./epub-study.js";
import type { BibleCounts } from "./epub-refs.js";

export const BACKUP_LIMIT = 96 * 1024 * 1024;
export const EPUB_LIMIT = 48 * 1024 * 1024;
export type EpubBook = {
  id: string;
  title: string;
  author: string;
  source?: { hash: string; size: number };
  pages: number;
  links: number;
  contents: [page: number, title: string][];
};
export type EpubPage = { title: string; lines: string[] };
export type EpubLink = [start: number, end: number, page: number, line: number, rank: number];
export type EpubRows = Map<string, string>;
export const matchNames = ["手动关联", "本节", "段落", "书中引用"];
export type EpubRef = { book: string; chapter: number; verse: number; end?: number };

export class EpubError extends Error {}
export async function parseEpub(
  bytes: Uint8Array,
  counts: BibleCounts,
  progress: (percent: number) => void = () => {},
) {
  if (!bytes.length || bytes.length > EPUB_LIMIT)
    throw new EpubError("请选择 48 MB 以内的 EPUB 文件");
  const { extract } = await import("./epub-parser.js");
  try {
    return await extract(bytes, counts, progress);
  } catch (error) {
    if (error instanceof EpubError) throw error;
    throw new EpubError("未能读取 EPUB，请检查文件是否完整、未加密，正文是否为标准 XHTML。");
  }
}

// A scope is a device-local guest or account partition. Book contents never go to the API.
type MarkEdit = { base?: StudyMark; mark: StudyMark; remove: boolean; started: boolean };
export type LibraryRows = Map<string, EpubRows>;
export interface EpubStore {
  attach(id: string, rows: EpubRows): Promise<void>;
  eraseJournal(id: string): Promise<void>;
  updateMark(
    id: string,
    key: string,
    edit: (value: StudyMark | null) => StudyMark | null,
  ): Promise<StudyMark | null>;
  dump(id: string): Promise<EpubRows>;
  restore(books: LibraryRows, clips?: ClipWrite): Promise<void>;
  wipe(): Promise<void>;
  list(): Promise<EpubBook[]>;
  marks(id: string): Promise<StudyMark[]>;
  pages(id: string, start: number, count: number): Promise<EpubPage[]>;
  get<T>(id: string, key: string): Promise<T | undefined>;
  insert(id: string, rows: EpubRows): Promise<void>;
  put(id: string, key: string, value: unknown): Promise<void>;
  remove(id: string): Promise<void>;
}
export type EpubHit = { book: EpubBook; link: EpubLink };
export type EpubReading = { book: EpubBook; page: EpubPage; index: number; line: number };
type ShelfState = {
  books: EpubBook[];
  hits: EpubHit[];
  marks: StudyMark[];
  query?: BookQuery;
  saving?: boolean;
  markError?: boolean;
  ref?: EpubRef;
  reading?: EpubReading;
  busy: string;
  message: string;
};
type Override = [number, number, boolean];
function cv(ref: EpubRef) {
  return ref.chapter * 1000 + ref.verse;
}
function editKey(ref: EpubRef) {
  return "m" + ref.book + "." + cv(ref);
}
function same(hit: EpubHit, reading: EpubReading) {
  return (
    hit.book.id === reading.book.id && hit.link[2] === reading.index && hit.link[3] === reading.line
  );
}
export function readingHit(reading: EpubReading, hits: EpubHit[]) {
  return hits.findIndex((hit) => same(hit, reading));
}
export function matchingChapters(book: EpubBook, query: string) {
  const q = query.trim().toLowerCase();
  return book.contents.filter(([, t]) => t.toLowerCase().includes(q));
}

export class PersonalShelf {
  private state: ShelfState = { books: [], hits: [], marks: [], busy: "", message: "" };
  private listeners = new Set<() => void>();
  private revision = 0;
  private navigation = 0;
  private cache = new Map<string, Promise<EpubLink[]>>();
  constructor(
    private store: EpubStore,
    readonly journal?: import("./study-records.js").StudyVault,
  ) {}
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(next: Partial<ShelfState>) {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
  private scan = 0;
  private writes = Promise.resolve();
  private dirty = new Map<string, MarkEdit>();
  clearSearch() {
    this.scan++;
    this.set({ query: undefined });
  }
  async search(input: string, more?: BookResults) {
    const term = input.trim();
    if (!term) return this.clearSearch();
    const rev = ++this.scan;
    const stale = () => rev !== this.scan;
    const results = more ? [...(this.state.query?.results ?? [])] : [];
    this.set({ query: { term, results, searching: true } });
    try {
      const groups: BookResults[] = more
        ? [more]
        : this.state.books.map((book) => ({ book, items: [] }));
      for (const group of groups) {
        const updated = await findInBook(this.store, group, term, stale);
        if (stale() || !updated) return;
        if (updated.items.length) {
          if (more) results[results.indexOf(more)] = updated;
          else results.push(updated);
          this.set({ query: { term, results: [...results], searching: true } });
        }
      }
      if (!stale()) this.set({ query: { term, results, searching: false } });
    } catch {
      if (!stale())
        this.set({ query: { term, results, searching: false, error: "未能读完书库，请重试。" } });
    }
  }
  openMark(m: StudyMark) {
    const book = this.state.books.find((b) => b.id === m.id);
    if (book) return this.open(book, m.page, m.line);
  }
  // Base is the version this editor actually saw. Merge only fields it changed,
  // inside the same database transaction that reads the latest stored version.
  saveMark(value: StudyMark, remove = false) {
    const mark = { ...value, updated: Date.now() };
    const key = markKey(mark),
      token = mark.id + key;
    const others = () => this.state.marks.filter((m) => m.id !== mark.id || markKey(m) !== key);
    const previous = this.dirty.get(token);
    const visible = this.state.marks.find((m) => m.id === mark.id && markKey(m) === key);
    const base = previous && !previous.started ? previous.base : visible;
    const job: MarkEdit = { base, mark, remove, started: false };
    this.dirty.set(token, job);
    this.set({ marks: remove ? others() : [mark, ...others()], saving: true, markError: false });
    this.writes = this.writes.then(async () => {
      if (this.dirty.get(token) !== job) return;
      job.started = true;
      let message = "";
      try {
        const saved = await this.store.updateMark(mark.id, key, (current) => {
          const base = job.base;
          if (!current) {
            if (base && !remove) message = "此划线已在另一窗口移除，未重新创建。";
            return base || remove ? null : mark;
          }
          const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
          if (remove) {
            if (equal(current, base)) return null;
            message = "其他窗口已修改此批注，请核对后再删除。";
            return current;
          }
          const next = { ...current, updated: mark.updated };
          if (base && mark.ink !== base.ink) next.ink = mark.ink;
          if (base && !equal(mark.anchor, base.anchor)) next.anchor = mark.anchor;
          if (mark.note !== (base?.note ?? "") && mark.note !== current.note) {
            if (current.note !== (base?.note ?? "")) {
              next.note = [current.note, mark.note]
                .filter(Boolean)
                .join("\n\n—— 另一窗口的编辑 ——\n");
              message = "两个窗口同时编辑了批注，已保留两份文字，请核对。";
            } else next.note = mark.note;
          }
          return next;
        });
        if (this.dirty.get(token) === job) {
          this.dirty.delete(token);
          this.set({ marks: saved ? [saved, ...others()] : others(), message });
        }
      } catch {
        job.started = false;
        const follow = this.dirty.get(token);
        if (follow && follow !== job) follow.base = job.base;
        if (remove && this.dirty.get(token) === job)
          this.set({ marks: [job.base ?? mark, ...others()] });
      }
    });
    const current = this.writes;
    return current.then(() => {
      if (current === this.writes) this.set({ saving: false, markError: this.dirty.size > 0 });
    });
  }
  async retryMarks() {
    await Promise.all(
      [...this.dirty.values()].map(({ mark, remove }) => this.saveMark(mark, remove)),
    );
  }
  private async matches(book: EpubBook, ref: EpubRef) {
    const { id } = book;
    const key = id + ref.book;
    let index = this.cache.get(key);
    if (!index) {
      index = this.store.get<EpubLink[]>(id, "r" + ref.book).then((value) => value ?? []);
      this.cache.set(key, index);
      index.catch(() => this.cache.delete(key));
    }
    const [links, overrides] = await Promise.all([
      index,
      this.store.get<Override[]>(id, editKey(ref)),
    ]);
    const start = cv(ref),
      end = ref.chapter * 1000 + (ref.end ?? ref.verse);
    const matches = new Map<string, EpubLink>();
    for (const link of links) {
      if (link[0] > end || link[1] < start) continue;
      const pos = link[2] + ":" + link[3];
      if ((matches.get(pos)?.[4] ?? 4) > link[4]) matches.set(pos, link);
    }
    for (const [page, line, include] of overrides ?? []) {
      const pos = page + ":" + line;
      if (include) matches.set(pos, [start, end, page, line, 0]);
      else matches.delete(pos);
    }
    return Array.from(matches.values(), (link) => ({ book, link }));
  }
  async locate(ref: EpubRef) {
    const rev = ++this.revision;
    if (this.state.ref?.book !== ref.book) this.cache.clear();
    this.set({ ref, hits: [] });
    try {
      const books = await this.store.list();
      if (this.revision !== rev) return;
      const changed =
        books.length !== this.state.books.length ||
        books.some((b, i) => b.id !== this.state.books[i]?.id);
      const pending = this.writes;
      await pending;
      const marks = await readMarks(this.store, books);
      const hits = (await Promise.all(books.map((book) => this.matches(book, ref)))).flat();
      if (this.revision !== rev) return;
      // Surface more than one book for comparison before repeating the same source.
      hits.sort((a, b) => a.link[4] - b.link[4]);
      const sources = new Set<string>();
      const first: EpubHit[] = [],
        others: EpubHit[] = [];
      for (const hit of hits) {
        (sources.has(hit.book.id) ? others : first).push(hit);
        sources.add(hit.book.id);
      }
      if (changed) this.clearSearch();
      this.set({
        books,
        hits: first.concat(others),
        marks: pending === this.writes && !this.dirty.size ? marks : this.state.marks,
      });
    } catch {
      if (this.revision === rev) this.set({ message: "无法读取本机书库，请检查设备存储权限。" });
    }
  }
  private async refresh() {
    const ref = this.state.ref;
    if (ref) await this.locate(ref);
  }
  preview(hit: EpubHit) {
    return this.store.get<EpubPage>(hit.book.id, "p" + hit.link[2]);
  }
  async transfer<T>(label: string, work: () => Promise<T>) {
    await this.writes;
    if (this.state.busy || this.dirty.size) throw new EpubError("请先完成书库操作并保存批注。");
    this.set({ busy: label, message: "" });
    try {
      return await work();
    } finally {
      this.set({ busy: "" });
    }
  }
  backup(
    password: string,
    random: (n: number) => Uint8Array,
    selection = "",
    entries: import("./study-records.js").StudyEntry[] = [],
    clips?: ClipVault,
  ) {
    return this.transfer("正在加密书库…", async () => {
      const { sealLibrary } = await import("./epub-backup.js");
      const books = (await this.store.list()).filter((b) => !selection || b.id === selection);
      if (entries.length && !this.journal) throw new EpubError("请登录后备份笔记。");
      if (entries.length) await this.journal!.check();
      const notes = entries.length ? { owner: this.journal!.owner, entries } : undefined;
      return sealLibrary(
        this.store,
        books,
        password,
        random,
        (n) => this.set({ busy: "已压缩 " + n + " / " + books.length + " 本，正在加密…" }),
        notes,
        await clips?.export(),
      );
    });
  }
  inspect(bytes: Uint8Array, password: string) {
    return this.transfer("正在解密并检查备份…", async () => {
      const preview = await (await import("./epub-backup.js")).openLibrary(bytes, password);
      if (preview.clips && preview.clips.owner !== (this.journal?.owner ?? null))
        throw new EpubError(
          preview.clips.owner
            ? "此备份含私人摘录，请先登录原账号。"
            : "请使用访客身份恢复这份摘录。",
        );
      if (preview.notes) {
        if (!this.journal) throw new EpubError("此备份包含私人笔记，请先登录原账号。");
        await this.journal.check(preview.notes.owner);
      }
      return preview;
    });
  }
  restore(
    preview: import("./epub-backup.js").LibraryPreview,
    random: (n: number) => Uint8Array,
    clips?: ClipVault,
  ) {
    return this.transfer("正在恢复书库…", async () => {
      const copies = await (
        await import("./epub-backup.js")
      ).restoreLibrary(this.store, preview, random, this.journal, clips);
      await this.refresh();
      return copies;
    });
  }
  original(book: EpubBook) {
    return this.transfer("正在校验原始 EPUB…", async () => {
      const { readSource } = await import("./epub-source.js");
      return readSource(book, await this.store.dump(book.id), true)!;
    });
  }
  async add(load: () => Promise<Uint8Array | null>, counts: BibleCounts) {
    if (this.state.busy || this.state.saving || this.state.markError) return;
    this.set({ busy: "选择文件…", message: "" });
    try {
      const bytes = await load();
      if (!bytes) return;
      this.set({ busy: "正在读取目录…" });
      const { book, rows } = await parseEpub(bytes, counts, (n) =>
        this.set({ busy: "关联经文 " + n + "%" }),
      );
      const old = await this.store.get<EpubBook>(book.id, "book");
      const { attachSource } = await import("./epub-source.js");
      if (old && !old.source) {
        await this.store.attach(old.id, attachSource(old, bytes));
        await this.refresh();
        this.set({ message: "已补齐原始 EPUB，原有批注和进度已保留。" });
        return;
      }
      if (old) {
        this.set({ message: "这本书已在本机书库，原有阅读进度已保留。" });
        return;
      }
      this.set({ busy: "保存到本机…" });
      for (const [key, value] of attachSource(book, bytes)) rows.set(key, value);
      await this.store.insert(book.id, rows);
      this.set({
        message: book.links
          ? "已导入，找到 " + book.links + " 处经文关联。"
          : "已导入，未识别到经文。打开书后可手动关联段落。",
      });
      await this.refresh();
    } catch (error) {
      this.set({
        message:
          error instanceof EpubError ? error.message : "导入失败，请检查文件权限与本机剩余空间。",
      });
    } finally {
      this.set({ busy: "" });
    }
  }
  async remove(book: EpubBook) {
    if (this.state.busy || this.state.saving || this.state.markError) return;
    this.set({ busy: "正在移除…" });
    try {
      await this.store.remove(book.id);
      this.cache.clear();
      this.set({ message: "已从本机书库移除，源文件不受影响。" });
      await this.refresh();
    } catch {
      this.set({ message: "无法移除，请重试。" });
    } finally {
      this.set({ busy: "" });
    }
  }
  close() {
    if (this.state.markError) return;
    this.navigation++;
    this.set({ reading: undefined });
  }
  async open(book: EpubBook, index?: number, line = 0) {
    const rev = ++this.navigation;
    try {
      if (index === undefined) {
        [index, line] = (await this.store.get<[number, number]>(book.id, "position")) ?? [0, 0];
      }
      const page = await this.store.get<EpubPage>(book.id, "p" + index);
      if (rev !== this.navigation) return;
      if (!page) throw Error();
      this.set({ reading: { book, page, index, line }, message: "" });
      await this.store.put(book.id, "position", [index, line]);
    } catch {
      if (rev === this.navigation)
        this.set({ message: "无法读取书页或保存进度，请检查本机存储。" });
    }
  }
  follow(hit: EpubHit) {
    return this.open(hit.book, hit.link[2], hit.link[3]);
  }
  async link() {
    const { reading, ref, hits, busy } = this.state;
    if (!reading || !ref || busy) return;
    this.set({ busy: "保存关联…" });
    const { book, index, line } = reading;
    try {
      const key = editKey(ref);
      const rows = (await this.store.get<Override[]>(book.id, key)) ?? [];
      const next = rows.filter(([p, l]) => p !== index || l !== line);
      const add = readingHit(reading, hits) < 0;
      next.push([index, line, add]);
      await this.store.put(book.id, key, next);
      await this.refresh();
      this.set({ message: add ? "本段已关联当前经文。" : "已解除本段与当前经文的关联。" });
    } catch {
      this.set({ message: "保存关联失败，请重试。" });
    } finally {
      this.set({ busy: "" });
    }
  }
}

export type { LibraryPreview } from "./epub-backup.js";
