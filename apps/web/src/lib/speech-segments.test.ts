import assert from "node:assert/strict";
import { test } from "node:test";
import { speechSegments, recognizeSegments, type SpeechProgress } from "./speech-segments";

test("five minutes of audio use quiet cuts without losing or duplicating any PCM frames", () => {
  const samples = new Float32Array(300 * 16000).fill(0.33);
  samples.fill(0, 44 * 16000, 45 * 16000);
  const parts = speechSegments(samples);
  assert.ok(parts[0]!.length / 16000 > 44 && parts[0]!.length / 16000 < 45);
  let pos = 0;
  for (const part of parts) {
    assert.equal(part.buffer, samples.buffer);
    assert.equal(part.byteOffset, pos * 4);
    assert.ok(part.length > 0 && part.length <= 55 * 16000);
    pos += part.length;
  }
  assert.equal(pos, samples.length);
});

test("cancel preserves completed segments, resume starts at first incomplete part", async () => {
  const parts = speechSegments(new Float32Array(121 * 16000));
  const controller = new AbortController();
  let last: SpeechProgress | undefined;
  let count = 0;
  await assert.rejects(
    recognizeSegments(
      parts,
      controller.signal,
      async () => {
        if (++count === 2) controller.abort();
        return "第" + count + "段";
      },
      (p) => (last = p),
    ),
    /abort/i,
  );
  assert.equal(last?.done, 1);
  let next = 1;
  const result = await recognizeSegments(
    parts,
    new AbortController().signal,
    async (data) => {
      assert.equal(data, parts[next++]);
      return "第" + next + "段";
    },
    () => {},
    last?.words,
  );
  assert.equal(result, "第1段\n第2段\n第3段");
});

test("a silent segment is skipped, but recognition errors stop the job", async () => {
  const parts = speechSegments(new Float32Array(65 * 16000));
  const run = (reason: string) =>
    recognizeSegments(
      parts,
      new AbortController().signal,
      async (part) => {
        if (part === parts[0]) throw Error(reason);
        return "第二段";
      },
      () => {},
    );
  assert.equal(await run("speechEmpty"), "第二段");
  await assert.rejects(run("speechUnavailable"), /speechUnavailable/);
});
