import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import test from "node:test";
import assert from "node:assert/strict";
import {
  classicBooks,
  classicWeek,
  classicDay,
  BOOK_LIST,
  parseRef,
  sanitizeCorpusVerses,
  classicKeys,
  searchClassics,
  classicsForVerse,
  studyCitations,
} from "@logoshome/bible";
import { canonicalRef } from "./study-search.ts";

test("offline classics have stable numbering and bidirectional Scripture links", () => {
  const corpus: string[][][] = JSON.parse(
    gunzipSync(
      readFileSync(new URL("../../public/corpus/cuvs-v1.pack", import.meta.url)),
    ).toString(),
  );
  const sizes = { hc: 129, wsc: 107, creed: 4, father: 12 };
  for (const key of classicKeys) {
    const book = classicBooks[key];
    assert.equal(book.length, sizes[key]);
    book.forEach((row, i) => {
      assert.equal(row.id, key + "-" + (i + 1));
      assert.equal(row.number, i + 1);
      assert.ok(row.body && row.title && row.section && row.refs.length);
      assert.equal(row.refs.length, new Set(row.refs).size);
      for (const ref of row.refs) {
        assert.equal(canonicalRef(ref), ref);
        const { book, chapter, verseStart, verseEnd } = parseRef(ref)!;
        const lines = corpus[BOOK_LIST.findIndex((b) => b.id === book)]![chapter - 1]!;
        const verses = sanitizeCorpusVerses<{ verse: number; verseEnd?: number; text: string }>(
          lines.map((text, i) => ({ verse: i + 1, text })),
        );
        assert.ok(
          verses.some((v) => v.verse === verseStart),
          ref,
        );
        assert.ok(
          verses.some((v) => (v.verseEnd ?? v.verse) === (verseEnd ?? verseStart)),
          ref,
        );
        assert.ok(classicsForVerse(ref.split("-")[0]!).includes(row));
      }
    });
  }
  assert.ok(classicsForVerse("John.1.3").includes(classicBooks.creed[1]!));
  assert.ok(!classicsForVerse("John.1.4").includes(classicBooks.creed[1]!));
});
test("look up a catechism by question or Lord's Day, a creed by short title and a father by name", () => {
  for (const [q, id] of [
    ["HC 21", "hc-21"],
    ["海德堡第１问", "hc-1"],
    ["小要理 1", "wsc-1"],
    ["WSC 107", "wsc-107"],
    ["尼西亞信經", "creed-2"],
  ] as const) {
    assert.equal(searchClassics(q)[0]?.id, id);
    assert.deepEqual(studyCitations(q), []);
  }
  assert.equal(searchClassics("奥古斯丁").filter((i) => i.series === "father").length, 4);
  assert.deepEqual(
    searchClassics("主日 52").map((i) => i.number),
    [127, 128, 129],
  );
  assert.deepEqual(
    Array.from({ length: 52 }, (_, i) => searchClassics("主日 " + (i + 1))).flat(),
    classicBooks.hc,
  );
  assert.deepEqual(searchClassics("hc 130"), []);
  assert.deepEqual(searchClassics(" "), []);
});

test("the seven reading groups link three distinct articles back to each day", () => {
  assert.equal(classicWeek.length, 7);
  for (const day of classicWeek) {
    assert.equal(new Set(day.readings).size, 3);
    for (const item of day.readings) assert.equal(classicDay(item), day);
  }
});
