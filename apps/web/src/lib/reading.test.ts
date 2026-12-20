import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  BOOK_LIST,
  CHAPTER_GUIDES_ZH,
  bundledCommentaryLanguage,
  STUDY_GUIDES,
  relatedReadings,
  sanitizeCorpusVerses,
} from "@logoshome/bible";
import counts from "./cuvs-counts.json";
import { findVerses, passage, readingLabel, readingPath } from "./reading.ts";
import { guidedPlans, dailyReading, responseFor } from "../features/reading-copy.ts";
import { devotionProgress, nextStep } from "../features/devotion.ts";

describe("reader, plans and reflection", () => {
  it("matches the local edition's books, chapters, verse bounds and merged verses", () => {
    const books: string[][][] = JSON.parse(
      gunzipSync(
        readFileSync(new URL("../../public/corpus/cuvs-v1.pack", import.meta.url)),
      ).toString(),
    );
    assert.equal(books.length, 66);
    assert.equal(books.flat().length, 1189);
    assert.deepEqual(
      books.map((b) => b.length),
      BOOK_LIST.map((b) => b.chapters),
    );
    assert.deepEqual(
      books.map((b) => b.map((c) => c.length)),
      counts,
    );
    for (const chapter of books.flat()) {
      const rows = sanitizeCorpusVerses(chapter.map((text, i) => ({ text, verse: i + 1 })));
      assert.equal(rows[0]?.verse, 1);
      const last = rows.at(-1);
      assert.equal(last?.verseEnd ?? last?.verse, chapter.length);
    }
    assert.match(books[42][6][52], /回家/);
    assert.match(books[42][7][0], /橄榄山/);
    const results = findVerses(books, "太 初 有 道");
    assert.equal(results[0]?.book, "John");
    assert.equal(results[0]?.verse, 1);
    assert.equal(findVerses(books, "神").length, 60);
  });
  it("understands localized references and returns to the correct plan day", () => {
    for (const raw of ["约 3：16–18", "John 3:16-18", "约翰福音第3章16-18节", "John.3.16-18"]) {
      assert.equal(readingLabel(raw, "zh"), "约翰福音 3:16–18");
      assert.equal(
        readingPath(raw, "cuvs", { planId: "x&y", day: 5 }),
        "/app/bible/cuvs/john/3?verse=16&end=18&from=plans&planId=x%26y&day=5",
      );
    }
    assert.equal(passage("Psalm 23")?.book, "Ps");
    for (const raw of [
      "Unknown.1",
      "约 22",
      "约 3:37",
      "约 3:0",
      "John.1.7-2",
      "Ps.119.177",
      "Ps.0",
    ])
      assert.equal(passage(raw), null);
  });
  it("every guided day, daily verse and suggested cross-reference has a destination", () => {
    for (const lang of ["zh", "ja", "en"] as const) {
      for (const guide of guidedPlans(lang))
        guide.days.forEach((day, i) => {
          assert.equal(day.day, i + 1);
          assert.ok(day.note && passage(day.ref), day.ref);
          assert.ok(responseFor(day.ref, "zh").action);
        });
      for (let day = 1; day <= 7; day++)
        assert.ok(passage(dailyReading(new Date(2026, 0, day), lang).ref));
    }
    for (const ref of ["John.1.1", "Ps.23.2", "Gen.1.3", "John.3.16", "Matt.6.9"]) {
      const p = passage(ref)!;
      const links = relatedReadings(p.book, p.chapter, p.verseStart!);
      assert.ok(links.length);
      for (const link of links) assert.ok(passage(link), link);
    }
  });
  it("follows four-step materials even when a step is omitted", () => {
    const steps = ["pause", "read", "pray", "act"] as const;
    assert.equal(nextStep("read", steps), "pray");
    assert.equal(devotionProgress("pray", steps).index, 2);
    assert.equal(devotionProgress("pray", ["pause", "read", "reflect", "pray"]).done, true);
  });
});

it("offline OpenBible links stay in corpus bounds and never point back to themselves", () => {
  const index = JSON.parse(
    gunzipSync(
      readFileSync(new URL("../../public/study/openbible-v1.pack", import.meta.url)),
    ).toString(),
  ) as Record<string, string[]>;
  assert.ok(Object.keys(index).length > 25000);
  assert.ok(index["John.1.3"]?.includes("Col.1.16"));
  const valid = new Set<string>();
  BOOK_LIST.forEach((book, i) =>
    counts[i]!.forEach((count, c) => {
      for (let verse = 1; verse <= count; verse++) valid.add([book.id, c + 1, verse].join("."));
    }),
  );
  for (const [source, refs] of Object.entries(index)) {
    assert.ok(valid.has(source));
    assert.ok(refs.length > 0 && refs.length <= 5);
    assert.equal(refs.length, new Set(refs).size);
    assert.ok(refs.every((ref) => ref !== source && valid.has(ref)));
  }
});

it("keeps every themed study passage within the bundled edition", () => {
  for (const guide of STUDY_GUIDES) {
    for (const ref of guide.refs) assert.ok(passage(ref)?.verseStart, ref);
  }
});

it("distinguishes original chapter guides from English, mixed and translated MHCC entries", () => {
  const root = new URL("../../public/study/mhcc-zh/", import.meta.url);
  const keys: string[] = [];
  const counts = { en: 0, zh: 0, mixed: 0 };
  for (const file of readdirSync(root, { recursive: true })) {
    if (!file.endsWith(".json")) continue;
    const chapter = JSON.parse(readFileSync(new URL(file.replaceAll("\\", "/"), root), "utf8"));
    const key = BOOK_LIST[chapter.book - 1]!.id + "." + chapter.chapter;
    keys.push(key);
    assert.ok(passage(key));
    for (const entry of chapter.entries) counts[bundledCommentaryLanguage(entry.text)]++;
  }
  assert.deepEqual(keys.sort(), Object.keys(CHAPTER_GUIDES_ZH).sort());
  assert.deepEqual(counts, { en: 143, zh: 78, mixed: 7 });
});
