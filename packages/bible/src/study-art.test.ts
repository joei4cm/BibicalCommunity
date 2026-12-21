import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { BOOK_LIST } from "./books.js";
import { parseRef } from "./refs.js";
import { artForVerse, STUDY_ART } from "./study-art.js";

test("each illustration and all three readings are present in the offline bundle", () => {
  const root = new URL("../../../apps/web/public/", import.meta.url);
  const corpus = JSON.parse(
    gunzipSync(readFileSync(new URL("corpus/cuvs-v1.pack", root))).toString(),
  );
  assert.equal(new Set(STUDY_ART.map((item) => item.id)).size, STUDY_ART.length);
  for (const item of STUDY_ART) {
    const file = readFileSync(new URL("atlas/" + item.id + ".jpg", root));
    assert.equal(file.readUInt16BE(0), 0xffd8);
    assert.equal(new Set(item.refs).size, 3);
    for (const [ref, first, last] of item.anchors) {
      const p = parseRef(ref);
      assert.ok(p?.verseStart && first >= 1 && first <= p.verseStart && p.verseStart <= last, ref);
      const verses = corpus[BOOK_LIST.findIndex((b) => b.id === p.book)][p.chapter - 1];
      assert.ok(verses[p.verseStart - 1] && verses.length >= last, ref);
      for (let verse = first; verse <= last; verse++) {
        assert.equal(artForVerse(p.book, p.chapter, verse), item, ref);
      }
    }
  }
});

test("illustrations respect passage boundaries and combined verse ranges", () => {
  assert.equal(artForVerse("John", 1, 18)?.id, "dawn");
  assert.equal(artForVerse("John", 1, 19), undefined);
  assert.equal(artForVerse("John", 4, 14)?.id, "well");
  assert.equal(artForVerse("Matt", 4, 17, 18)?.id, "boat");
  assert.equal(artForVerse("Matt", 4, 17), undefined);
});
