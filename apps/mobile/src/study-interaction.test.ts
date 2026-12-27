import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { verseOffset } from "./verse-offset";

// Exercise the shipping components against both actual bundled databases.
// Only the native bridge, OS storage, and host view primitives are simulated.
execFileSync("python3", ["scripts/bundle-cuvs.py"]);
registerHooks({
  resolve(name, context, next) {
    if (name.startsWith("@logoshome/")) return next(name, { ...context, conditions: ["import"] });
    return next(name, context);
  },
});
const React = require("react");
const { act, create } = require("react-test-renderer");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
function native(id: string, exports: unknown) {
  const filename = require.resolve(id);
  require.cache[filename] = { filename, loaded: true, exports } as NodeModule;
}
require.extensions[".jpg"] = require.extensions[".db"] = (module) => {
  module.exports = 1;
};
native("react-native", {
  ...Object.fromEntries(
    "View Text Image TextInput Pressable ScrollView ActivityIndicator Modal SafeAreaView"
      .split(" ")
      .map((k) => [k, k]),
  ),
  KeyboardAvoidingView: "KeyboardAvoidingView",
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ width: 390 }),
  Keyboard: { dismiss() {} },
  StyleSheet: { create: (s) => s, hairlineWidth: 1 },
});
let shared: Uint8Array;
native("expo-sharing", { isAvailableAsync: async () => true, shareAsync: async () => {} });
native("expo-document-picker", {
  getDocumentAsync: async () => ({ canceled: false, assets: [{ uri: "file:///sample.epub" }] }),
});
native("expo-file-system/next", {
  Paths: { cache: { uri: "file:///cache/" } },
  File: class {
    size = 1000;
    constructor(public uri: string) {}
    create() {}
    write(data: Uint8Array) {
      shared = data;
    }
    bytes() {
      if (shared) return shared;
      return execFileSync("python3", [
        "-c",
        `
import sys,zipfile
with zipfile.ZipFile(sys.stdout.buffer,"w") as z:
 z.writestr("META-INF/container.xml",'<container><rootfile full-path="b.opf"/></container>')
 z.writestr("b.opf",'<package><title>同行</title><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><itemref idref="a"/></package>')
 z.writestr("a.xhtml",'<html><body><h1>约翰福音 1:3</h1><p>万物</p></body></html>')
`,
      ]);
    }
  },
});
native("expo-sqlite", {
  importDatabaseFromAssetAsync: async () => {},
  openDatabaseAsync: async (name: string) => {
    const db =
      name === "personal-books-v1.db"
        ? new DatabaseSync(":memory:")
        : new DatabaseSync("assets/" + name, { readOnly: true });
    return {
      runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
      async withExclusiveTransactionAsync(run) {
        db.exec("BEGIN");
        try {
          await run(this);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      execAsync: async (sql) => db.exec(sql),
      getFirstAsync: async (sql, ...args) => db.prepare(sql).get(...args),
      getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
    };
  },
});
let clipboard = "";
native("expo-clipboard", {
  setStringAsync: async (text) => {
    clipboard = text;
    return true;
  },
});
const storage = new Map<string, string>();
let fail = false;
native("@react-native-async-storage/async-storage", {
  getItem: async (key) => storage.get(key) ?? null,
  removeItem: async (key) => {
    storage.delete(key);
  },
  setItem: async (key, value) => {
    if (fail) throw Error("disk full");
    storage.set(key, value);
  },
});
native("./locale", { useLocale: () => ({ locale: "zh-CN" }) });
let token = "";
native("./api", {
  getToken: () => token,
  hydrateToken: async () => {},
  getApiBase: () => "example",
});
native("expo-crypto", {
  randomUUID: () => crypto.randomUUID(),
  getRandomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  digestStringAsync: async (_, v) => "stamp" + v.length,
});
const { StudySheet } = require("./StudySheet");
const { useStudyClips } = require("./StudyClips");
function Reader({ initial = "", ...props }) {
  const [text, edit] = React.useState(initial);
  const [verse, onVerse] = React.useState(3);
  return React.createElement(StudySheet, {
    ...props,
    verse,
    onVerse,
    clips: useStudyClips(),
    draft: { translationId: "cuvs", text, edit },
  });
}
const { bundledChapter } = require("./bundled-bible");
const { studyCitations, combineCitations, STUDY_PATHS } = require("@logoshome/bible");
const { comparisonKey, rememberStudyOwner } = require("./study-owner");
const { restoreComparison, passageCard } = require("./study-comparison");

test("native lookup → cross-book comparison → restore → full chapter", async () => {
  const chapter = await bundledChapter("John", 1);
  let jumped;
  let tree;
  const mount = () =>
    act(async () => {
      tree = create(
        React.createElement(Reader, {
          ...chapter,
          title: "约翰福音 1",
          verse: 3,
          onJump: (...args) => (jumped = args),
        }),
      );
    });
  const id = (testID) => tree.root.findByProps({ testID });
  const press = (testID) =>
    act(async () => {
      const button = id(testID);
      assert.ok(!button.props.disabled, testID);
      await button.props.onPress();
    });
  const search = async (text) => {
    await act(async () => id("study-query").props.onChangeText(text));
    await act(async () => await wait(230));
  };
  await mount();
  await press("parallel-text");
  assert.match(JSON.stringify(tree.toJSON()), /万物都是借着祂造的/);
  await press("parallel-find");
  await act(async () => id("parallel-input").props.onChangeText("１：３"));
  await press("parallel-hit-ccb-43-1");
  await press("parallel-filter-1");
  assert.ok(id("parallel-hit-188905"));
  await press("parallel-filter-0");
  await act(async () => id("parallel-input").props.onChangeText("吞灭"));
  assert.ok(id("parallel-hit-ccb-43-2"));
  await press("parallel-find");
  await press("lens-note");
  assert.match(JSON.stringify(tree.toJSON()), /万物是藉/);
  await press("clip-lens-note-0");
  await press("clip-verse");
  await press("lens-question");
  assert.equal(id("lens-question-0").props.accessibilityState.expanded, false);
  await press("lens-question-0");
  assert.equal(id("lens-question-0").props.accessibilityState.expanded, true);
  await press("lens-context");
  await press("lens-term-233143");
  assert.ok(id("aq-body-term-233143"));
  await press("clip-article-term-233143");
  await press("aq-back");
  await press("clips-open");
  await press("clips-first-1");
  await act(async () => id("clips-search").props.onChangeText("翻译注释 万物"));
  await press("clips-copy");
  assert.match(clipboard, /UWTranslationNotes/);
  assert.doesNotMatch(clipboard, /CUVS/);
  await act(async () => id("clips-search").props.onChangeText(""));
  await press("clips-copy");
  assert.match(clipboard, /万物[\s\S]*约翰福音 1:3[\s\S]*翻译注释[\s\S]*UWTranslationNotes/);
  clipboard = "";
  assert.equal(tree.root.findAllByProps({ testID: "clips-write" }).length, 0);
  await press("clips-remove-0");
  await act(async () => tree.root.findByType("Modal").props.onRequestClose());
  await press("lens-words");
  await press("lens-open-g1109");
  assert.ok(id("ubs-g1109"));
  await press("ubs-ref-43001010");
  assert.deepEqual(jumped, ["John", 1, 10]);
  await press("ubs-back");
  await press("related-creed-2");
  assert.ok(id("classic-creed-2"));
  await press("classic-back");
  const key = await comparisonKey();
  const pinned = () => JSON.parse(storage.get(key)!);
  assert.match(JSON.stringify(tree.toJSON()), /道就是神/);
  await press("aq-intro");
  assert.ok(id("aq-body-340915"));
  await act(async () => tree.root.findByType("Modal").props.onRequestClose());
  await press("study-tab-studyTabDict");
  await press("classic-week");
  await press("classic-day-1");
  assert.ok(id("classic-father-9"));
  await press("classic-related-wsc-1");
  assert.ok(id("classic-wsc-1"));
  await press("classic-back");
  await press("classic-book-hc");
  await press("classic-next");
  assert.ok(id("classic-hc-2"));
  await press("classic-index");
  await press("classic-pick-129");
  assert.ok(id("classic-hc-129"));
  await press("classic-back");
  await search("小要理 1");
  await press("classic-result-wsc-1");
  await press("classic-ref-0");
  assert.deepEqual(jumped, ["1Cor", 10, 31]);
  await press("classic-back");
  await search("恩典");
  await press("aq-result-term-390731");
  assert.ok(id("aq-body-term-390731"));
  await press("aq-back");
  await search("H430");
  await press("ubs-result-h396");
  assert.ok(id("ubs-h396"));
  await press("ubs-back");
  await search("λογος");
  await press("ubs-result-g3076");
  assert.ok(id("ubs-g3076"));
  await press("ubs-back");
  await search("加利利");
  await press("aq-result-340949");
  assert.ok(id("aq-body-340949"));
  await press("aq-back");
  await press("aq-result-700383");
  await press("aq-ref-700383-40004019");
  assert.deepEqual(jumped, ["Matt", 4, 19]);
  await press("aq-back");
  await search("");
  await press("study-example");
  await act(async () => await wait(230));
  assert.ok(id("jump-Rom.5.8"));
  await search("爱心");
  const text = JSON.stringify(tree.toJSON());
  assert.ok(text.includes("G26") && text.indexOf("G26") < text.indexOf("H157"));
  await press("clip-strong-G26");
  await press("clips-open");
  await press("clips-copy");
  assert.match(clipboard, /爱心[\s\S]*Strong’s · G26 · ἀγάπη/);
  clipboard = "";
  await press("clips-close");
  await search("提比哩亚海");
  assert.match(JSON.stringify(tree.toJSON()), /G1056/);
  await press("study-route-Galilee");
  assert.match(JSON.stringify(tree.toJSON()), /约翰福音 6:1/);
  await press("compare-group");
  assert.deepEqual(pinned(), ["Matt.4.18", "Mark.4.35", "John.21.1"]);
  await press("context-Mark.4.35");
  assert.equal(id("context-Mark.4.35").props.accessibilityState.expanded, true);
  await press("up-Mark.4.35");
  assert.equal(pinned()[0], "Mark.4.35");
  assert.equal(clipboard, "");
  await press("compare-copy");
  assert.match(clipboard, /马可福音 4:35[\s\S]*马太福音 4:18[\s\S]*提比哩亚海/);
  fail = true;
  await press("pin-John.1.3");
  assert.equal(pinned().length, 3);
  fail = false;
  await press("compare-retry");
  assert.equal(pinned().length, 4);
  await act(async () => tree.root.findByType("Modal").props.onRequestClose());
  await press("study-back");
  assert.equal(id("study-query").props.value, "提比哩亚海");
  await search("约3:16–17；罗5:8");
  await press("compare-group");
  assert.deepEqual(pinned().slice(4), ["John.3.16-17", "Rom.5.8"]);
  await press("compare-copy");
  assert.match(clipboard, /神爱世人[\s\S]*定世人的罪[\s\S]*基督/);
  await act(async () => tree.unmount());
  await mount();
  await press("clips-open");
  await press("clips-copy");
  assert.match(clipboard, /Strong’s · G26/);
  await press("clips-backup");
  assert.match(JSON.stringify(tree.toJSON()), /仅摘录/);
  await press("library-transfer");
  await press("compare-open");
  await press("remove-John.1.3");
  assert.equal(pinned().length, 5);
  await press("compare-close");
  await press("study-tab-studyTabDict");
  await search("创1:1；罗5:99");
  assert.equal(tree.root.findAllByProps({ testID: "compare-group" }).length, 0);
  await search("创1:1；诗23:1");
  await press("compare-group");
  assert.equal(pinned().length, 5);
  await press("compare-close");
  await press("study-tab-studyTabCrossrefs");
  await press("pin-Gen.1.1");
  assert.equal(pinned().at(-1), "Gen.1.1");
  await press("study-tab-library");
  await press("epub-import");
  await act(async () => id("epub-query").props.onChangeText("万物"));
  await press("epub-search");
  await press("epub-result");
  await press("epub-split");
  assert.ok(id("epub-verse-3").props.accessibilityState.selected);
  await press("epub-mark");
  await act(async () => id("epub-note").props.onChangeText("从创造想到感恩"));
  await press("epub-ink-green");
  await press("epub-done");
  await press("epub-close");
  await press("epub-clear");
  await act(async () => id("epub-query").props.onChangeText("感恩"));
  await press("epub-search");
  await press("epub-mark-hit");
  await press("epub-mark");
  assert.equal(id("epub-note").props.value, "从创造想到感恩");
  await press("epub-close");
  await press("epub-clear");
  await press("study-tab-studyTabCommentary");
  await press("epub-hit");
  assert.equal(id("epub-line-0").props.accessibilityState.selected, true);
  await press("epub-line-1");
  await press("epub-link");
  await press("epub-close");
  await press("study-tab-library");
  await press("epub-open");
  assert.equal(id("epub-line-1").props.accessibilityState.selected, true);
  await press("epub-close");
  const { sqliteBooks } = require("./epub-library");
  assert.equal((await sqliteBooks("other").list()).length, 0);
  const secret = "端到端换机密语-2026";
  await press("library-transfer");
  await act(async () => id("library-password").props.onChangeText(secret));
  await act(async () => id("library-confirm").props.onChangeText(secret));
  await press("library-run");
  assert.equal(Buffer.from(shared).subarray(0, 8).toString(), "GLBOOK03");
  assert.ok(!Buffer.from(shared).includes("UWTranslationNotes"));
  await press("clips-open");
  await press("clips-remove-0");
  await press("clips-close");
  await press("epub-remove");
  await press("epub-confirm");
  assert.equal(tree.root.findAllByProps({ testID: "epub-open" }).length, 0);
  await press("library-transfer");
  await press("library-switch");
  await act(async () => id("library-password").props.onChangeText(secret));
  await press("library-run");
  assert.match(id("library-clips").props.children, /新增 1 · 重复 2/);
  assert.equal(tree.root.findAllByProps({ testID: "epub-open" }).length, 0);
  await press("library-restore");
  await press("clips-open");
  await press("clips-copy");
  assert.match(clipboard, /UWTranslationNotes/);
  await press("clips-close");
  const raw = await sqliteBooks(await comparisonKey()).get("clips", "tray");
  assert.ok(raw.iv && raw.ciphertext && !JSON.stringify(raw).includes("UWTranslationNotes"));
  await press("epub-open");
  assert.equal(id("epub-line-1").props.accessibilityState.selected, true);
  await press("epub-mark");
  assert.equal(id("epub-note").props.value, "从创造想到感恩");
  await press("epub-close");
  assert.ok(id("compare-group"));
  await press("compare-open");
  await press("read-John.3.16-17");
  assert.deepEqual(jumped, ["John", 3, 16]);
  await act(async () => tree.unmount());
  const owner = sqliteBooks(await comparisonKey());
  const [book] = await owner.list();
  const rows = await owner.dump(book.id);
  const other = sqliteBooks("other");
  await other.insert(book.id, rows);
  await assert.rejects(
    other.restore(
      new Map([
        ["added", rows],
        [book.id, rows],
      ]),
    ),
  );
  assert.equal((await other.list()).length, 1);
  await owner.wipe();
  await assert.rejects(owner.insert(book.id, rows));
  assert.deepEqual(await owner.list(), []);
  assert.deepEqual(await owner.marks(book.id), []);
  assert.equal((await other.list()).length, 1);
});
test("every route resolves on the offline edition, including context and merged verses", async () => {
  for (const path of STUDY_PATHS)
    for (const ref of path.refs) {
      const data = await passageCard(ref, "zh", bundledChapter);
      assert.ok(data?.text, ref);
    }
  const fake = async () => ({
    verses: [
      { verse: 1, text: "A" },
      { verse: 2, verseEnd: 3, text: "B" },
      { verse: 4, text: "C" },
    ],
  });
  const merged = await passageCard("John.1.3", "zh", fake);
  assert.equal(merged.key, "John.1.2-3");
  assert.equal(merged.after, "4 C");
  assert.equal(await passageCard("John.1.2-5", "zh", fake), null);
});
test("citation normalization, atomic limit and damaged local state", () => {
  assert.deepEqual(studyCitations("约翰福音第３章１６节、John 3:16；罗5:8"), [
    "John.3.16",
    "Rom.5.8",
  ]);
  assert.deepEqual(studyCitations("创1:1；约3:17-16"), []);
  assert.deepEqual(studyCitations("G26"), []);
  assert.deepEqual(restoreComparison("bad"), []);
  assert.deepEqual(restoreComparison('[null,"x","John.1.2","John.1.2"]'), ["John.1.2"]);
  assert.equal(combineCitations(["a", "b", "c", "d", "e"], ["f", "g"]), null);
});
test("comparison keys isolate guests, accounts and stale sessions", async () => {
  const guest = await comparisonKey();
  token = "one";
  await rememberStudyOwner(token, "A");
  const a = await comparisonKey();
  token = "second";
  const legacy = await comparisonKey();
  await rememberStudyOwner(token, "B");
  const b = await comparisonKey();
  assert.equal(new Set([guest, a, legacy, b]).size, 4);
  token = "new login";
  await rememberStudyOwner(token, "A");
  assert.equal(await comparisonKey(), a);
  token = "";
});
test("chapter jump follows native line wrapping, including a merged target", () => {
  const verses = [
    { verse: 1, text: "太初有道" },
    { verse: 2, verseEnd: 3, text: "第二句" },
  ];
  const lines = [
    { text: "1 太初", y: 0 },
    { text: "有道 ", y: 30 },
    { text: "2-3 第二句", y: 60 },
  ];
  assert.equal(verseOffset(verses, 3, lines, String), 60);
  assert.equal(verseOffset(verses, 4, lines, String), null);
});

test("native journal uses the WebCrypto envelope, survives rekeying and stays private in SQLite", async () => {
  const { encryptJson, decryptJson, NOTE_KEY_STORAGE } = require("./note-crypto");
  const { studyVault } = require("./study-vault");
  const { sqliteBooks } = require("./epub-library");
  const { PersonalShelf } = require("@logoshome/bible");
  token = "migration-token";
  await rememberStudyOwner(token, "vault-a");
  const scope = await comparisonKey(),
    store = sqliteBooks(scope);
  const origin = studyVault(scope, store);
  const record = await encryptJson({ text: "新的默想", journalId: "daily.2026-4-1" }, "note");
  const key = await crypto.subtle.importKey(
    "jwk",
    JSON.parse(storage.get(NOTE_KEY_STORAGE)!),
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: Buffer.from(record.iv, "base64"),
      additionalData: new TextEncoder().encode("note"),
    },
    key,
    Buffer.from(record.ciphertext, "base64"),
  );
  assert.equal(JSON.parse(new TextDecoder().decode(plain)).text, "新的默想");
  await assert.rejects(decryptJson(record.ciphertext, record.iv, "wrong"));
  const saved = {
    ...record,
    userId: "vault-a",
    id: "ann_1",
    kind: "note",
    book: "John",
    chapter: 1,
    verseStart: 3,
    translationId: "cuvs",
    updatedAt: 1,
  };
  assert.deepEqual(await origin.pull([saved, { ...saved, id: "ann_2", iv: "bad" }], decryptJson), {
    count: 1,
    unavailable: 1,
  });
  const random = (n) => crypto.getRandomValues(new Uint8Array(n));
  const pass = "my-new-password-fixture";
  const archive = await new PersonalShelf(store, origin).backup(
    pass,
    random,
    "notes",
    await origin.list(),
  );
  await store.wipe();
  storage.delete(NOTE_KEY_STORAGE);
  await require("./study-vault").clearJournalKey(scope);
  const next = sqliteBooks(scope),
    vault = studyVault(scope, next);
  const shelf = new PersonalShelf(next, vault);
  await shelf.restore(await shelf.inspect(archive, pass), random);
  assert.equal((await vault.list())[0]?.text, "新的默想");
  assert.ok(!(await next.dump("journal")).get("ann_1").includes("新的默想"));
  const { LibraryTransfer } = require("./LibraryTransfer");
  let tree, jumped;
  await act(async () => {
    tree = create(
      React.createElement(LibraryTransfer, {
        shelf,
        jump: (...args) => {
          jumped = args;
        },
      }),
    );
  });
  const field = (testID) => tree.root.findByProps({ testID });
  const press = (testID) =>
    act(async () => {
      await field(testID).props.onPress();
    });
  await press("study-notes");
  await press("jump-ann_1");
  assert.deepEqual(jumped, ["John", 1, 3]);
  await press("edit-ann_1");
  assert.equal(field("study-editor").props.value, "新的默想");
  await act(async () => field("study-editor").props.onChangeText("接续昨天的灵修"));
  await press("study-copy");
  assert.deepEqual(
    (await vault.list()).map((n) => n.text).sort(),
    ["新的默想", "接续昨天的灵修"].sort(),
  );
  await act(async () => tree.unmount());
  token = "";
  await assert.rejects(vault.list(), /账号/);
});

test("native cross-verse clips append to existing writing and persist only in the encrypted journal", async () => {
  const { studyVault } = require("./study-vault");
  const { sqliteBooks } = require("./epub-library");
  token = "clip-token";
  await rememberStudyOwner(token, "clip-user");
  const scope = await comparisonKey();
  const chapter = await bundledChapter("John", 1);
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(Reader, { ...chapter, title: "约翰福音 1", initial: "原有想法" }),
    );
  });
  const press = (testID) =>
    act(async () => {
      await tree.root.findByProps({ testID }).props.onPress();
    });
  await press("clip-verse");
  const flick = (dx, dy) =>
    act(async () => {
      const passage = tree.root.findByProps({ testID: "study-passage" }).props;
      passage.onTouchStart({ nativeEvent: { pageX: 180, pageY: 50, touches: [{}] } });
      passage.onTouchMove({ nativeEvent: { pageX: 180 + dx, pageY: 50 + dy, touches: [{}] } });
      passage.onTouchEnd({ nativeEvent: { pageX: 180 + dx, pageY: 50 + dy, touches: [] } });
    });
  await flick(-90, 85);
  assert.equal(tree.root.findByType(StudySheet).props.verse, 3);
  await flick(-90, 3);
  assert.equal(tree.root.findByType(StudySheet).props.verse, 4);
  await press("clip-verse");
  await press("clips-open");
  await press("clips-write");
  const store = sqliteBooks(scope);
  const entries = await studyVault(scope, store).list();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].journalId, "verse.cuvs.John.1.4.4");
  assert.match(entries[0].text, /^原有想法[\s\S]*1:3[\s\S]*1:4/);
  assert.ok(!(await store.dump("journal")).get(entries[0].id).includes("原有想法"));
  assert.equal(tree.root.findByProps({ testID: "clips-write" }).props.disabled, true);
  await act(async () => tree.unmount());
  token = "";
});
