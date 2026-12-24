import { newMark, citation, onVerse, readMarks } from "./epub-study.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";
import { epubReferences } from "./epub-refs.js";
import {
  parseEpub,
  matchingChapters,
  PersonalShelf,
  type EpubStore,
  type EpubRows,
  type EpubBook,
} from "./epub.js";

const counts = JSON.parse(
  readFileSync(new URL("../../../apps/web/src/lib/cuvs-counts.json", import.meta.url), "utf8"),
);
function sample(body: string, href = "../a%20b.xhtml", other: Record<string, Uint8Array> = {}) {
  return zipSync({
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(
      '<container><rootfiles><rootfile full-path="OEBPS/item.opf"/></rootfiles></container>',
    ),
    "OEBPS/item.opf":
      strToU8(`<package><metadata><dc:title>同行 &amp; 研读</dc:title><dc:creator>编者</dc:creator></metadata>
     <manifest><item id="p" href="${href}" media-type="application/xhtml+xml"/>
     <item id="first" href="c.xhtml" media-type="application/xhtml+xml"/></manifest>
     <spine><itemref idref="first"/><itemref idref="p"/></spine></package>`),
    "a b.xhtml": strToU8("<html><body>" + body + "</body></html>"),
    "OEBPS/c.xhtml": strToU8("<html><body><h1>创世记第一章</h1><p>参 John 1:3</p></body></html>"),
    ...other,
  });
}
test("Chinese, traditional, English and cross-chapter references respect canonical limits", () => {
  for (const ref of ["约三16", "約翰福音第三章第十六節", "John 3:16", "Jn. 3.16", "约３：１６"]) {
    assert.deepEqual(epubReferences(ref, counts), [{ book: "John", start: 3016, end: 3016 }], ref);
  }
  assert.deepEqual(epubReferences("创1:1–2:3；罗八28，1 John 1:1-2", counts), [
    { book: "Gen", start: 1001, end: 2003 },
    { book: "Rom", start: 8028, end: 8028 },
    { book: "1John", start: 1001, end: 1002 },
  ]);
  assert.deepEqual(epubReferences("约316 约3:37 约3:17-16 约0:1 约22:1 xJohn 1:2", counts), []);
});
test("spine order and chapter anchors, merged verses, no scripts or hidden text", async () => {
  const { book, rows } = await parseEpub(
    sample(
      '<h1>约翰福音 1</h1><p id="v2">2–3 万物&nbsp;都</p><script>丢弃</script><div hidden="">丢弃</div><iframe src="https://example.org">丢弃</iframe>',
    ),
    counts,
  );
  assert.equal(book.title, "同行 & 研读");
  assert.equal(book.author, "编者");
  assert.deepEqual(book.contents, [
    [0, "创世记第一章"],
    [1, "约翰福音 1"],
  ]);
  assert.deepEqual(JSON.parse(rows.get("p1")!).lines, ["约翰福音 1", "2–3 万物 都"]);
  assert.deepEqual(JSON.parse(rows.get("rGen")!), [[1001, 1031, 0, 0, 2]]);
  assert.deepEqual(JSON.parse(rows.get("rJohn")!), [
    [1003, 1003, 0, 1, 3],
    [1002, 1003, 1, 1, 2],
  ]);
});
test("chapter search prefers the question over a series label", async () => {
  const { book } = await parseEpub(
    sample('<p class="tag">问答 · 1</p><h1>生与死中唯一的安慰是什么？</h1>'),
    counts,
  );
  assert.deepEqual(matchingChapters(book, "唯一的安慰"), [[1, "生与死中唯一的安慰是什么？"]]);
});
test("rejects broken, encrypted, unsafe and oversized inputs", async () => {
  await assert.rejects(parseEpub(strToU8("broken"), counts), /未能读取/);
  await assert.rejects(
    parseEpub(
      sample("", undefined, { "META-INF/encryption.xml": strToU8("<encryption/>") }),
      counts,
    ),
    /加密声明/,
  );
  for (const path of ["https://example.org/a", "../../a%20b.xhtml", "../missing.xhtml"]) {
    await assert.rejects(parseEpub(sample("", path), counts), /不完整/);
  }
  await assert.rejects(
    parseEpub(sample("<div>".repeat(100) + "</div>".repeat(100)), counts),
    /复杂/,
  );
  await assert.rejects(parseEpub(sample("a".repeat(6 * 1024 * 1024)), counts), /过大/);
});
test("personal overrides survive reload, duplicate import and unpin without affecting adjacent verses", async () => {
  const { db, store } = memory();
  const shelf = new PersonalShelf(store);
  const ref = { book: "John", chapter: 1, verse: 3 };
  const file = sample("<h2>约1:2-4</h2><p>手动选择</p>");
  await shelf.locate(ref);
  await shelf.add(async () => file, counts);
  const { books, hits } = shelf.snapshot();
  assert.deepEqual(
    hits.map((h) => h.link[4]),
    [2, 3],
  );
  await shelf.follow(hits[0]!);
  await shelf.link();
  assert.equal(shelf.snapshot().hits.length, 1);
  await shelf.open(books[0]!, 1, 1);
  await shelf.link();
  shelf.close();
  await shelf.add(async () => file, counts);
  assert.match(shelf.snapshot().message, /已保留/);
  const next = new PersonalShelf(store);
  await next.locate(ref);
  await next.open(books[0]!);
  assert.equal(next.snapshot().reading?.line, 1);
  assert.deepEqual(
    next.snapshot().hits.map((h) => h.link[4]),
    [0, 3],
  );
  await next.locate({ ...ref, verse: 2 });
  assert.deepEqual(
    next.snapshot().hits.map((h) => h.link[4]),
    [2],
  );
  next.close();
  await next.remove(books[0]!);
  assert.equal(db.size, 0);
});

function memory() {
  const db = new Map<string, EpubRows>();
  const store: EpubStore = {
    async updateMark(id, key, edit) {
      const rows = db.get(id)!;
      const value = edit(JSON.parse(rows.get(key) ?? "null"));
      if (value) rows.set(key, JSON.stringify(value));
      else rows.delete(key);
      return value;
    },
    async dump(id) {
      return new Map(db.get(id));
    },
    async restore(books) {
      for (const [id, rows] of books) await store.insert(id, rows);
    },
    async wipe() {
      db.clear();
    },
    marks: async (id) =>
      [...db.get(id)!]
        .filter(([k]) => k.startsWith("z"))
        .map(([, v]) => JSON.parse(v))
        .filter(Boolean),
    pages: async (id, start, count) =>
      Array.from({ length: count }, (_, i) => JSON.parse(db.get(id)!.get("p" + (start + i))!)),
    list: async () => Array.from(db.values(), (rows) => JSON.parse(rows.get("book")!) as EpubBook),
    async get(id, key) {
      const value = db.get(id)?.get(key);
      return value ? JSON.parse(value) : undefined;
    },
    async insert(id, rows) {
      assert.ok(!db.has(id));
      db.set(id, rows);
    },
    async put(id, key, value) {
      db.get(id)!.set(key, JSON.stringify(value));
    },
    async remove(id) {
      db.delete(id);
    },
  };
  return { db, store };
}
test("library search keeps all books, ordered continuation and late matches in legacy pages", async () => {
  const { store } = memory();
  const shelf = new PersonalShelf(store);
  await shelf.locate({ book: "John", chapter: 1, verse: 3 });
  const many = sample("<p>信心 ＬＯＶＥ</p>".repeat(2700) + "<p>最后一处 LOVE</p>");
  await shelf.add(async () => many, counts);
  await shelf.add(async () => sample("<p>另一册 Love</p>"), counts);
  await shelf.search(" love ");
  const results = shelf.snapshot().query!.results;
  assert.deepEqual(
    results.map((g) => g.items.length),
    [5, 1],
  );
  await shelf.search("love", results[0]);
  assert.deepEqual(
    shelf.snapshot().query!.results[0]!.items.map((h) => h.line),
    Array.from({ length: 10 }, (_, i) => i),
  );
  await shelf.search("最后一处");
  const hit = shelf.snapshot().query!.results[0]!;
  assert.ok(hit.items[0]!.page > 64);
  await shelf.open(hit.book, hit.items[0]!.page, hit.items[0]!.line);
  assert.equal(shelf.snapshot().reading!.page.lines[hit.items[0]!.line], "最后一处 LOVE");
});
test("a stale scan cannot replace later results or revive cleared search", async () => {
  const { store } = memory();
  const shelf = new PersonalShelf(store);
  await shelf.locate({ book: "John", chapter: 1, verse: 3 });
  await shelf.add(async () => sample("<p>第一段</p><p>第二段</p>"), counts);
  const pages = store.pages;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  store.pages = async (...args) => {
    await gate;
    return pages(...args);
  };
  const stale = shelf.search("第一");
  store.pages = pages;
  await shelf.search("第二");
  release();
  await stale;
  assert.equal(shelf.snapshot().query?.results[0]?.items[0]?.text, "第二");
  const inFlight = shelf.search("第一");
  shelf.clearSearch();
  await inFlight;
  assert.equal(shelf.snapshot().query, undefined);
});
test("annotations keep the latest edit, anchor range and citation, and are removed with their book", async () => {
  const { store } = memory();
  const shelf = new PersonalShelf(store);
  const ref = { book: "John", chapter: 1, verse: 3, end: 4 };
  await shelf.locate(ref);
  await shelf.add(async () => sample("<h1>光</h1><p>万物是藉着他造的</p>"), counts);
  const book = shelf.snapshot().books[0]!;
  await shelf.open(book, 1, 1);
  const mark = newMark(shelf.snapshot().reading!, ref, "约1:3–4", "万物");
  const old = shelf.saveMark({ ...mark, note: "旧" });
  const recent = shelf.saveMark({ ...mark, note: "新" });
  shelf.close();
  await Promise.all([old, recent]);
  const next = new PersonalShelf(store);
  await next.locate(ref);
  const restored = next.snapshot().marks[0]!;
  assert.match(citation(restored, book), /新\n「万物」\n——《同行 & 研读》 · 光 · 第 2 页/);
  assert.ok(onVerse(restored, { book: "John", chapter: 1, verse: 4 }));
  assert.ok(!onVerse(restored, { book: "1John", chapter: 1, verse: 4 }));
  await next.openMark(restored);
  assert.equal(next.snapshot().reading?.line, 1);
  await next.saveMark(restored, true);
  assert.deepEqual(await readMarks(store, [book]), []);
  await next.saveMark(restored);
  next.close();
  await next.remove(book);
  assert.deepEqual(next.snapshot().marks, []);
});
test("failed annotation writes remain editable and retry without losing text", async () => {
  const { store } = memory();
  const shelf = new PersonalShelf(store);
  const ref = { book: "John", chapter: 1, verse: 3 };
  await shelf.locate(ref);
  await shelf.add(async () => sample("<p>万物</p>"), counts);
  const book = shelf.snapshot().books[0]!;
  await shelf.open(book, 1, 0);
  const mark = newMark(shelf.snapshot().reading!, ref, "约1:3");
  const put = store.updateMark;
  store.updateMark = async () => {
    throw Error("disk full");
  };
  await shelf.saveMark({ ...mark, note: "留住这段" });
  assert.equal(shelf.snapshot().markError, true);
  assert.equal(shelf.snapshot().marks[0]!.note, "留住这段");
  store.updateMark = put;
  await shelf.retryMarks();
  assert.equal(shelf.snapshot().markError, false);
  assert.equal((await readMarks(store, [book]))[0]!.note, "留住这段");
});
test("a failed delete retries deletion and never becomes a write", async () => {
  const { store } = memory();
  const s = new PersonalShelf(store);
  const ref = { book: "John", chapter: 1, verse: 3 };
  await s.locate(ref);
  await s.add(async () => sample("<p>万物</p>"), counts);
  const [book] = s.snapshot().books;
  await s.open(book!, 1, 0);
  const mark = newMark(s.snapshot().reading!, ref, "约1:3");
  await s.saveMark(mark);
  const commit = store.updateMark;
  store.updateMark = async () => {
    throw Error("busy");
  };
  await s.saveMark(mark, true);
  assert.equal(s.snapshot().markError, true);
  assert.equal(s.snapshot().marks.length, 1);
  store.updateMark = commit;
  await s.retryMarks();
  assert.equal(s.snapshot().marks.length, 0);
  assert.deepEqual(await store.marks(book!.id), []);
});
test("two readers retain new text on recolor, conflicting edits and stale deletion", async () => {
  const { store } = memory();
  const ref = { book: "John", chapter: 1, verse: 3 };
  const a = new PersonalShelf(store),
    b = new PersonalShelf(store);
  await a.locate(ref);
  await a.add(async () => sample("<p>万物</p>"), counts);
  const [book] = a.snapshot().books;
  await a.open(book!, 1, 0);
  const mark = { ...newMark(a.snapshot().reading!, ref, "约1:3"), note: "原文" };
  await a.saveMark(mark);
  await b.locate(ref);
  await a.saveMark({ ...mark, note: "新笔记" });
  await b.saveMark({ ...mark, ink: "rose" });
  assert.equal(b.snapshot().marks[0]?.note, "新笔记");
  await a.saveMark({ ...a.snapshot().marks[0]!, note: "甲的修改" });
  await b.saveMark({ ...b.snapshot().marks[0]!, note: "乙的修改" });
  await a.saveMark(a.snapshot().marks[0]!, true);
  const [persisted] = await store.marks(book!.id);
  assert.match(persisted!.note, /甲的修改/);
  assert.match(persisted!.note, /乙的修改/);
  assert.equal(persisted!.ink, "rose");
});
test("encrypted shelf moves between WebCrypto and native, rejects damage and never overwrites", async () => {
  const ref = { book: "John", chapter: 1, verse: 3 };
  const source = memory(),
    target = memory();
  const a = new PersonalShelf(source.store),
    b = new PersonalShelf(target.store);
  await a.locate(ref);
  await b.locate(ref);
  await a.add(async () => sample("<p>万物</p><p>选中此行</p>"), counts);
  const [book] = a.snapshot().books;
  await a.open(book!, 1, 1);
  await a.link();
  await a.saveMark({ ...newMark(a.snapshot().reading!, ref, "约1:3"), note: "私人批注" });
  a.close();
  await a.add(async () => sample("<p>另一卷</p>"), counts);
  const pass = "迁移密码-12345678";
  const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  await assert.rejects(a.backup("short", random), /至少/);
  const data = await a.backup(pass, random, book!.id);
  const full = await a.backup(pass, random);
  assert.equal((await b.inspect(full, pass)).books.length, 2);
  await assert.rejects(b.inspect(data, pass + "x"), /密码错误/);
  const damaged = data.slice();
  damaged[40] = damaged[40]! ^ 1;
  await assert.rejects(b.inspect(damaged, pass), /损坏/);
  await assert.rejects(b.inspect(data.slice(0, 15), pass), /结构/);
  assert.equal(target.db.size, 0);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  const webCrypto = globalThis.crypto;
  let native: Uint8Array;
  try {
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: undefined });
    const preview = await b.inspect(data, pass);
    assert.equal(preview.books.length, 1);
    assert.equal(preview.marks, 1);
    assert.equal(target.db.size, 0);
    const rng = (n: number) => webCrypto.getRandomValues(new Uint8Array(n));
    assert.equal(await b.restore(preview, rng), 0);
    assert.deepEqual(target.db.get(book!.id), source.db.get(book!.id));
    native = await b.backup(pass, rng);
  } finally {
    Object.defineProperty(globalThis, "crypto", descriptor);
  }
  assert.equal(b.snapshot().hits[0]?.link[4], 0);
  await b.open(book!);
  assert.equal(b.snapshot().reading?.line, 1);
  await b.saveMark({ ...b.snapshot().marks[0]!, note: "本机新内容" });
  b.close();
  const preview = await b.inspect(native, pass);
  assert.equal(await b.restore(preview, random), 1);
  assert.equal((await target.store.marks(book!.id))[0]?.note, "本机新内容");
  const copy = b.snapshot().books.find((v) => v.id !== book!.id)!;
  const [mark] = await target.store.marks(copy.id);
  assert.equal(mark?.note, "私人批注");
  assert.equal(mark?.id, copy.id);
  assert.deepEqual(mark?.anchor?.ref, ref);
});
