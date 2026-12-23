import type { BibleCounts } from "./epub-refs.js";

export const EPUB_LIMIT = 48 * 1024 * 1024;
export type EpubBook = {
  id: string;
  title: string;
  author: string;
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
export interface EpubStore {
  list(): Promise<EpubBook[]>;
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
  private state: ShelfState = { books: [], hits: [], busy: "", message: "" };
  private listeners = new Set<() => void>();
  private revision = 0;
  private navigation = 0;
  private cache = new Map<string, Promise<EpubLink[]>>();
  constructor(private store: EpubStore) {}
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
      this.set({ books, hits: first.concat(others) });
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
  async add(load: () => Promise<Uint8Array | null>, counts: BibleCounts) {
    if (this.state.busy) return;
    this.set({ busy: "选择文件…", message: "" });
    try {
      const bytes = await load();
      if (!bytes) return;
      this.set({ busy: "正在读取目录…" });
      const { book, rows } = await parseEpub(bytes, counts, (n) =>
        this.set({ busy: "关联经文 " + n + "%" }),
      );
      if (await this.store.get(book.id, "book")) {
        this.set({ message: "这本书已在本机书库，原有阅读进度已保留。" });
        return;
      }
      this.set({ busy: "保存到本机…" });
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
    if (this.state.busy) return;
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
