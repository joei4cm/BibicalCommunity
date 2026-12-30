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

test("reference matching requires a plausible book, unit and chapter and keeps the original numbers", () => {
  assert.equal(refineReferences("约汉福因第三章，彼得后舒 2:4"), "约翰福音第三章，彼得后书 2:4");
  assert.equal(refineReferences("起事录最后一章"), "启示录最后一章");
  const source = "彼得后舒第十章，起事录音，路加福因的照片，约汉福因，只有第三张。";
  assert.equal(refineReferences(source), source);
});

test("16 kHz rumble filtering suppresses bass, preserves midrange and doesn't change clean speech", () => {
  const clean = Float32Array.from(
    { length: 16000 },
    (_, i) => 0.5 * Math.sin((2 * Math.PI * 800 * i) / 16000),
  );
  const mix = clean.map((v, i) => v + 0.45 * Math.sin((2 * Math.PI * 55 * i) / 16000));
  const original = mix.slice();
  const filter = (data: Float32Array) =>
    speechMono({ length: data.length, numberOfChannels: 1, getChannelData: () => data });
  assert.deepEqual(filter(clean), clean);
  const result = filter(mix);
  const amplitude = (hz: number) => {
    let a = 0,
      b = 0;
    for (let i = 1600; i < result.length; i++) {
      const rad = (2 * Math.PI * hz * i) / 16000;
      a += result[i]! * Math.sin(rad);
      b += result[i]! * Math.cos(rad);
    }
    return (2 * Math.hypot(a, b)) / (result.length - 1600);
  };
  assert.ok(amplitude(55) < 0.05 && Math.abs(amplitude(800) - 0.5) < 0.01);
  assert.deepEqual(mix, original);
});
