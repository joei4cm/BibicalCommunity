import { test } from "node:test";
import assert from "node:assert/strict";
import { refineReferences, speechHints, cleanTranscript, speechMono } from "./mandarin";

test("Mandarin hints are isolated per request and never rewrite homophones", () => {
  const hints = speechHints("zh-CN");
  assert.ok(hints.includes("约翰福音"));
  hints.pop();
  assert.ok(speechHints("zh").includes("启示录"));
  assert.deepEqual(speechHints("ja-JP"), []);
  const text = " 约 翰 福 音 3:16 ， 请 读 ABC https://example.org\n平 安 ";
  assert.equal(
    cleanTranscript(text, "zh-CN"),
    "约翰福音 3:16 ，请读 ABC https://example.org\n平安",
  );
  assert.equal(cleanTranscript("加 利 利", "ja"), "加 利 利");
  assert.equal(cleanTranscript("伽 利 略", "zh-CN"), "伽利略");
});

test("speech downmix recovers phase cancellation without clipping or amplifying near silence", () => {
  const mix = (...channels: number[][]) =>
    speechMono({
      numberOfChannels: channels.length,
      length: channels[0]!.length,
      getChannelData: (i) => Float32Array.from(channels[i]!),
    });
  assert.deepEqual(mix([1, -1], [-1, 1]), Float32Array.of(1, -1));
  assert.deepEqual(mix([0, 0.001]), Float32Array.of(0, 0.001));
  assert.deepEqual(mix([0.05, -0.05]), Float32Array.of(0.2, -0.2));
  assert.deepEqual(mix([0.9, -0.9]), Float32Array.of(0.9, -0.9));
});

test("all 66 book titles are available and only in-range references receive suggestions", () => {
  assert.ok(speechHints("zh-CN").includes("俄巴底亚书"));
  assert.ok(speechHints("zh-CN").length <= 96);
  assert.equal(refineReferences("创世纪第一章，约翰福因 3:16"), "创世记第一章，约翰福音 3:16");
  assert.equal(refineReferences("马太福音第二十八张"), "马太福音第二十八章");
  const ordinary = "电影创世纪，创世纪第51章，照片第三张，启事录，马可福音3张，创世纪2篇";
  assert.equal(refineReferences(ordinary), ordinary);
});
