import assert from "node:assert/strict";

// Use a real 125-second mono WAV, real decoder, audio tracks and segment
// callbacks. Only recognition is synthetic. Accelerate the playback clock.
export async function checkLongVoice(page) {
  const result = await page.evaluate(async () => {
    const { transcribeVoice } = await import("/src/lib/local-speech.ts");
    const pcm = new ArrayBuffer(44 + 125 * 32000);
    const header = new DataView(pcm);
    const str = (offset, s) => new Uint8Array(pcm).set(new TextEncoder().encode(s), offset);
    str(0, "RIFF");
    str(8, "WAVEfmt ");
    str(36, "data");
    for (const [offset, value] of [
      [4, pcm.byteLength - 8],
      [16, 16],
      [24, 16000],
      [28, 32000],
      [40, pcm.byteLength - 44],
    ])
      header.setUint32(offset, value, true);
    for (const [offset, value] of [
      [20, 1],
      [22, 1],
      [32, 2],
      [34, 16],
    ])
      header.setUint16(offset, value, true);
    const samples = new Int16Array(pcm, 44);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i * 0.1) * 3200;
    const src = URL.createObjectURL(new Blob([pcm], { type: "audio/wav" }));
    const original = window.SpeechRecognition;
    const start = AudioBufferSourceNode.prototype.start;
    const durations = [];
    const tracks = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      durations.push(this.buffer.duration);
      this.playbackRate.value = 32;
      return start.apply(this, args);
    };
    window.SpeechRecognition = class {
      processLocally = false;
      static async available() {
        return "available";
      }
      start(track) {
        if (!this.processLocally) throw Error("not local");
        tracks.push(track);
      }
      stop() {
        this.onresult({ results: [{ 0: { transcript: "片段" + tracks.length }, isFinal: true }] });
        this.onend();
      }
      abort() {}
    };
    try {
      const ac = new AbortController();
      let done = [];
      try {
        await transcribeVoice(src, "zh-CN", ac.signal, (p) => {
          done = p.words;
          if (p.done === 1) ac.abort();
        });
      } catch (e) {
        if (e.name !== "AbortError") throw e;
      }
      const text = await transcribeVoice(
        src,
        "zh-CN",
        new AbortController().signal,
        () => {},
        done,
      );
      return { text, durations, done, closed: tracks.every((t) => t.readyState === "ended") };
    } finally {
      window.SpeechRecognition = original;
      AudioBufferSourceNode.prototype.start = start;
      URL.revokeObjectURL(src);
    }
  });
  assert.deepEqual(result.done, ["片段1"]);
  assert.equal(result.text, "片段1\n片段2\n片段3");
  assert.ok(result.closed && result.durations.every((t) => t <= 55));
  assert.ok(Math.abs(result.durations.reduce((a, b) => a + b, 0) - 125) < 0.001);
  console.log("125-second audio decode, partial transcript, resume and cleanup passed");
}
