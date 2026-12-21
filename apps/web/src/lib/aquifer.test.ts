import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  aquiferMatches,
  aquiferNotes,
  aquiferReader,
  aquiferPassage,
  BOOK_LIST,
  type AquiferArticle,
} from "@logoshome/bible";
import { verseCount } from "./reading.ts";

const cache = new Map<string, Record<string, unknown>>();
const shelf = aquiferReader(async <T>(part: string, key: string) => {
  if (!cache.has(part)) {
    const packed = readFileSync(
      new URL("../../public/study/aquifer-" + part + ".pack", import.meta.url),
    );
    assert.ok(packed.length < 3 * 1024 * 1024);
    cache.set(part, JSON.parse(gunzipSync(packed).toString()));
  }
  const value = cache.get(part)![key];
  assert.ok(value, key);
  return value as T;
});

test("offline Aquifer articles, ranges and verse links resolve against the bundled edition", async () => {
  const seen = new Set<string>();
  function check(item: AquiferArticle) {
    assert.ok(!seen.has(item.id), item.id);
    seen.add(item.id);
    assert.ok(item.text.trim() && item.title.trim());
    assert.doesNotMatch(item.text, /[\x00-\x08\x0b\x0c\x0e-\x1f]/);
    assert.doesNotMatch(item.text, /<\/?(?:script|p|data|span|h1)\b/i);
    for (const code of item.refs) {
      const { book, chapter, verse } = aquiferPassage(code);
      assert.ok(verse > 0 && verse <= verseCount(book, chapter));
    }
  }
  const index = await shelf.catalog();
  assert.equal(index.length, 1752);
  for (const entry of index) check(await shelf.article(entry));
  for (const book of BOOK_LIST) {
    const { notes, intro } = await shelf.book(book.id);
    assert.ok(intro && notes.length);
    for (const note of notes) {
      check(note);
      assert.ok(note.end >= note.start);
      for (const n of [note.start, note.end])
        assert.ok(
          n % 1000 > 0 && n % 1000 <= verseCount(book.id, Math.floor(n / 1000)),
          note.title,
        );
    }
  }
  assert.equal(seen.size, 18675);
});
test("rank exact Chinese titles and specific notes first, include cross-chapter context", async () => {
  const index = await shelf.catalog();
  assert.equal(aquiferMatches(index, "书卷导论").length, 66);
  assert.equal(aquiferMatches(index, "復活")[0]?.title, "复活");
  assert.equal(aquiferMatches(index, "加利利")[0]?.kind, "dictionary");
  assert.equal(aquiferNotes((await shelf.book("John")).notes, 1, 3)[0]?.title, "约翰福音 1:3");
  assert.ok(aquiferNotes((await shelf.book("Exod")).notes, 36, 1).length);
  const ps = await shelf.book("Ps");
  for (const verse of [1, 7])
    assert.equal(aquiferNotes(ps.notes, 142, verse)[0]?.title, "诗篇 142:" + verse);
});
