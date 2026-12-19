import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  loadReaderPlace,
  localReaderPath,
  migrateReaderStorage,
  saveLocalReaderPlace,
} from "./reader-place.ts";
import { loadReaderHistory, recordReaderVisitLocal } from "./reader-history.ts";

describe("reader history local", () => {
  const mem = new Map<string, string>();

  beforeEach(() => {
    mem.clear();
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
      clear: () => mem.clear(),
      key: () => null,
      length: 0,
    };
  });

  afterEach(() => {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });

  it("keeps guest, migrated and second-account reading separate", () => {
    const place = { tid: "cuvs", bookSlug: "john", chapter: 3 };
    recordReaderVisitLocal(place);
    mem.set("lh.token", "session");
    mem.set("lh.userId", "reader1");
    migrateReaderStorage();
    saveLocalReaderPlace({ ...place, chapter: 2 });
    assert.equal(localReaderPath(), "/app/read/john/2");
    assert.deepEqual(loadReaderPlace(), place);
    assert.equal(loadReaderHistory().length, 1);
    mem.set("lh.userId", "reader2");
    migrateReaderStorage();
    assert.equal(loadReaderPlace(), null);
    assert.deepEqual(loadReaderHistory(), []);
    recordReaderVisitLocal({ ...place, chapter: 4 });
    mem.set("lh.userId", "reader1");
    assert.deepEqual(loadReaderPlace(), place);
    assert.equal(loadReaderHistory().length, 1);
  });

  it("does not adopt unowned legacy history on a subsequent login", () => {
    recordReaderVisitLocal({ tid: "cuvs", bookSlug: "john", chapter: 1 });
    migrateReaderStorage();
    mem.set("lh.token", "session");
    mem.set("lh.userId", "another-reader");
    migrateReaderStorage();
    assert.equal(loadReaderPlace(), null);
    assert.deepEqual(loadReaderHistory(), []);
  });

  it("records visits and dedupes by place", () => {
    recordReaderVisitLocal({ tid: "cuvs", bookSlug: "esth", chapter: 1 });
    recordReaderVisitLocal({ tid: "cuvs", bookSlug: "john", chapter: 3 });
    recordReaderVisitLocal({ tid: "cuvs", bookSlug: "esth", chapter: 1 });
    const hist = loadReaderHistory();
    assert.equal(hist[0]?.bookSlug, "esth");
    assert.equal(hist.filter((h) => h.bookSlug === "esth" && h.chapter === 1).length, 1);
    assert.ok(hist.some((h) => h.bookSlug === "john"));
  });
});
