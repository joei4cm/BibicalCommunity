import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  aquiferReader,
  aquiferMatches,
  aquiferPassage,
  BOOK_LIST,
  lensBody,
  lensSummary,
  orderSenses,
  type WordHit,
} from "@logoshome/bible";
import { verseCount } from "./reading.ts";

const cache = new Map<string, Record<string, unknown>>();
const reader = aquiferReader(async <T>(part: string, key: string) => {
  if (!cache.has(part)) {
    const bytes = readFileSync(
      new URL("../../public/study/aquifer-" + part + ".pack", import.meta.url),
    );
    assert.ok(bytes.length < 3 * 1024 * 1024);
    cache.set(part, JSON.parse(gunzipSync(bytes).toString()));
  }
  const value = cache.get(part)![key];
  assert.ok(value, key);
  return value as T;
});

test("all Chinese notes, term links and UBS sense links resolve in CUV numbering", async () => {
  const terms = new Set((await reader.catalog()).map((x) => x.id));
  const notes = { context: new Set(), note: new Set(), question: new Set() };
  const byVerse = new Map<number, Set<string>>();
  let verseTotal = 0;
  for (const [i, book] of BOOK_LIST.entries()) {
    for (let chapter = 1; chapter <= book.chapters; chapter++) {
      const page = await reader.verse(book.id, chapter, 1, verseCount(book.id, chapter));
      for (const note of page.notes) {
        notes[note.kind].add(note.id);
        assert.ok(lensSummary(note) && lensBody(note), note.title);
        assert.doesNotMatch(note.text, /[\x00-\x09\x0b-\x1f]|<\/?(?:p|data|span|script|h1)\b/i);
        for (const ref of [note.start, note.end])
          assert.ok(
            ref % 1000 > 0 && ref % 1000 <= verseCount(book.id, Math.floor(ref / 1000)),
            note.title,
          );
        for (const term of note.terms ?? []) assert.ok(terms.has(term));
      }
      for (let verse = 1; verse <= verseCount(book.id, chapter); verse++) {
        const one = await reader.verse(book.id, chapter, verse);
        if (one.words.length) {
          verseTotal++;
          byVerse.set(
            (i + 1) * 1000000 + chapter * 1000 + verse,
            new Set(one.words.map((x) => x[0])),
          );
        }
      }
    }
  }
  assert.deepEqual([notes.note.size, notes.question.size, notes.context.size], [28073, 15210, 751]);
  assert.equal(verseTotal, 31080);
  await reader.search("λόγος");
  const hits = cache.get("lens-index")!["lens-index"] as WordHit[];
  assert.equal(new Set(hits.map((x) => x[0])).size, 13068);
  let senses = 0;
  for (const [key, lemma] of hits) {
    const article = await reader.word(key);
    assert.equal(article.lemma, lemma);
    for (const sense of article.senses) {
      senses++;
      assert.match(sense.gloss + sense.definition, /[一-龥]/);
      for (const code of sense.refs) {
        const { book, chapter, verse } = aquiferPassage(code);
        assert.ok(verse > 0 && verse <= verseCount(book, chapter));
        assert.ok(byVerse.get(code)?.has(key), key + " " + code);
      }
    }
  }
  assert.equal(senses, 24488);
});
test("search by Chinese gloss, unpointed Hebrew, Greek or Strong's number and prioritize contextual senses", async () => {
  for (const [q, key] of [
    ["אלהים", "h396"],
    ["H0430", "h396"],
    ["G3056", "g3076"],
    ["λογος", "g3076"],
    ["爱心关怀", "g26"],
  ] as const)
    assert.ok(
      (await reader.search(q)).some((hit) => hit[0] === key),
      q,
    );
  const john = await reader.verse("John", 1, 1);
  assert.equal(john.words.filter((w) => w[0] === "g3076").length, 1);
  const first = orderSenses(await reader.word("g3076"), john.here)[0]!;
  assert.equal(first.current, true);
  assert.match(first.gloss, /道/);
  assert.ok(first.refs.includes(43001014));
  const psalm = await reader.verse("Ps", 51, 1);
  assert.ok(psalm.words.some((w) => w[0] === "h2414"));
  assert.ok(
    (await reader.verse("Gen", 1, 1)).words.some((w) => w[0] === "h396" && w[2].includes("上帝")),
  );
  assert.ok((await reader.verse("Joel", 2, 28)).words.some((w) => w[2].includes("灵")));
  assert.equal(aquiferMatches(await reader.catalog(), "圣经辞典").length, 2775);
  assert.equal(aquiferMatches(await reader.catalog(), "翻译词典").length, 961);
});
