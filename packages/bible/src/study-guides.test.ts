import { test } from "node:test";
import assert from "node:assert/strict";
import { BOOK_LIST } from "./books.js";
import { buildPartnerDeepLink, weDevoteReference } from "./partners.js";
import { STUDY_GUIDES, guideForVerse, studySections } from "./study-guides.js";
import { assertAllowedContentSource } from "./content-policy.js";

test("WeDevote round trips chapter and verse URLs across the canon without tracking fields", () => {
  for (const { id, chapters } of BOOK_LIST) {
    for (const ref of [id + "." + chapters, id + ".1.1"]) {
      const link = buildPartnerDeepLink("weread", ref);
      assert.equal(weDevoteReference(link + "?source=example#top"), ref);
    }
  }
  assert.equal(weDevoteReference(" https://wd.bible/rom.2.26.cunps "), "Rom.2.26");
  assert.equal(weDevoteReference("https://wd.bible/bible/verse/1co.15.54.rcuvs"), "1Cor.15.54");
  for (const bad of [
    "https://wd.bible.invalid/jhn.1.1.cunps",
    "https://wd.bible@other.test/jhn.1.1.cunps",
    "http://wd.bible/jhn.1.1.cunps",
    "https://wd.bible/jhn.22.1.cunps",
    "https://wd.bible/bible/zzz.2.cunps",
    "https://wd.bible/verse/psa.119.177.cunps",
    "https://wd.bible/jhn.1.1.cunps/path",
  ]) {
    assert.equal(weDevoteReference(bad), null);
  }
});

test("each topic has three distinct readings and an Endao book page", () => {
  assert.equal(STUDY_GUIDES.length, 5);
  for (const guide of STUDY_GUIDES) {
    assert.match(guide.url, /^https:\/\/ebook\.endao\.co\/zh-CN\/book\/\d+$/);
    assertAllowedContentSource(guide.id, guide.title, guide.url);
    assert.equal(new Set(guide.refs).size, 3);
    for (const ref of guide.refs) assert.equal(guideForVerse(ref), guide);
  }
  assert.equal(guideForVerse("John.1.1"), undefined);
});

test("outlines use verse boundaries rather than offsets and preserve untitled continuations", () => {
  assert.deepEqual(
    studySections("1Cor", 11, [
      { verse: 1 },
      { verse: 2 },
      { verse: 3, verseEnd: 4 },
      { verse: 17 },
    ]),
    [
      { index: 0, start: 1, end: 1, title: undefined },
      { index: 1, start: 2, end: 4, title: "礼拜时蒙头的问题" },
      { index: 3, start: 17, end: 17, title: "圣餐时的混乱" },
    ],
  );
  assert.deepEqual(studySections("John", 1, []), []);
});
