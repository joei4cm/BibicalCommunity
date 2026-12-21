import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { BOOK_LIST, STUDY_PATHS, studyNote, STRONGS_ZH, pathsForVerse } from "@logoshome/bible";
import { matchEaston, makeLexicon, canonicalRef, searchText } from "./study-search.ts";
import { passage } from "./reading.ts";
const resource = (file: string) => readFileSync(new URL("../../public/" + file, import.meta.url));
const corpus: string[][][] = JSON.parse(gunzipSync(resource("corpus/cuvs-v1.pack")).toString());
const easton = JSON.parse(resource("study/easton.json").toString());
const strongs = JSON.parse(resource("study/strongs.json").toString());

test("reading paths have offline pictures, real dictionary headwords, distinct valid verses and Strong’s keys", () => {
  const names = new Set();
  for (const path of STUDY_PATHS) {
    assert.ok(!names.has(path.title.en));
    names.add(path.title.en);
    const note = studyNote(path.title.en);
    assert.ok(note && note.summary.length > 40 && note.aliases.length > 0, path.title.en);
    assert.ok(resource("atlas/" + path.art + ".jpg").length);
    assert.ok(easton[path.title.en].length);
    assert.equal(matchEaston(path.title.zh, easton)[0], path.title.en);
    for (const id of path.words) assert.ok(strongs[id]);
    assert.equal(new Set(path.refs).size, 3);
    for (const ref of path.refs) {
      const p = passage(ref);
      assert.ok(p?.verseStart, ref);
      const verse =
        corpus[BOOK_LIST.findIndex((b) => b.id === p.book)]![p.chapter - 1]![p.verseStart - 1];
      assert.ok(verse && verse.length > 3, ref);
      assert.ok(pathsForVerse(ref, verse, "zh").includes(path));
    }
  }
});
test("multi-word search includes late books, preserves scope and has no 60-hit cutoff", () => {
  const results = searchText(corpus, ["加利利"], "all", "John", 1);
  assert.ok(results.length > 60);
  assert.ok(results.some((v) => v.book === "John"));
  assert.equal(
    ["nt", "ot"].flatMap((scope) => searchText(corpus, ["加利利"], scope as "nt" | "ot", "John", 1))
      .length,
    results.length,
  );
  assert.deepEqual(
    searchText(corpus, ["太初", "道"], "chapter", "John", 1).map((v) => v.verse),
    [1, 2],
  );
  assert.ok(searchText(corpus, ["道"], "book", "John", 1).every((v) => v.book === "John"));
  assert.equal(canonicalRef("约 3:16–18"), "John.3.16-18");
  assert.equal(canonicalRef("约 3:99"), null);
});
test("lexical lookup ranks the actual lemma ahead of gloss mentions and tolerates unaccented forms", () => {
  const find = makeLexicon(strongs);
  assert.equal(find("G0026")[0], "G26");
  assert.equal(find("αγαπη")[0], "G26");
  assert.equal(find("agape")[0], "G26");
  assert.equal(find("爱心")[0], "G26");
  assert.equal(find("加利利")[0], "G1056");
  assert.equal(find("提比哩亚海")[0], "G1056");
  assert.equal(matchEaston("提比哩亚海", easton)[0], "Galilee");
  for (const id of Object.keys(STRONGS_ZH)) assert.ok(strongs[id], id);
  assert.deepEqual(
    matchEaston("constructor", easton).filter((x) => x === "constructor"),
    [],
  );
});
