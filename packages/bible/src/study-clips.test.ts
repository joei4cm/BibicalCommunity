import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendClips,
  clipRange,
  clipLimit,
  noteClip,
  prependClip,
  toggleClip,
} from "./study-clips.js";

test("study excerpts retain question, answer, range and one license across repeated draft edits", () => {
  const one = noteClip("John", {
    kind: "question",
    title: "问题",
    id: "q",
    start: 1003,
    end: 1005,
    text: "# 谁？\n万物",
  });
  assert.equal(clipRange("John", { start: 1051, end: 2001 }), "约翰福音 1:51–2:1");
  const two = { ...one, text: "另一段" };
  const first = appendClips("原稿  ", [one, one]);
  assert.match(first, /^原稿  \n\n│ 谁？\n│ 万物\n— 约翰福音 1:3–5 · 经文问答/);
  const next = appendClips(first, [one, two]);
  assert.equal(next, appendClips(next, [two, one]));
  assert.equal(next.split("万物").length, 2);
  assert.equal(next.split("CC BY-SA").length, 2);
  assert.match(next, /UWTranslationQuestions/);
});
test("bounded study tray can still remove or prioritize clips at capacity", () => {
  const items = Array.from({ length: clipLimit }, (_, i) => ({
    source: "书 " + i,
    text: "相同内容",
  }));
  assert.equal(toggleClip(items, { source: "满", text: "新" }), items);
  assert.equal(prependClip(items, 2)[0], items[2]);
  assert.deepEqual(toggleClip(items, { ...items[0]! }), items.slice(1));
});
