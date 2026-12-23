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
  const db = new Map<string, EpubRows>();
  const store: EpubStore = {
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
