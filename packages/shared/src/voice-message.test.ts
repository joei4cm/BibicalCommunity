import assert from "node:assert/strict";
import { test } from "node:test";
import { nextVoiceRate, voiceDrag, voiceFraction, VoiceQueue } from "./voice-message";

test("voice gesture uses the dominant axis and permits withdrawing from cancel", () => {
  assert.equal(voiceDrag(-71, -60), "hold");
  assert.equal(voiceDrag(-72, -35), "cancel");
  assert.equal(voiceDrag(-23, -20), "hold");
  assert.equal(voiceDrag(-80, -80), "hold");
  assert.equal(voiceDrag(-75, -110), "lock");
  assert.equal(voiceDrag(20, -64), "lock");
  assert.equal(voiceDrag(80, 80), "hold");
});

test("waveform seeks are bounded and speeds wrap", () => {
  assert.deepEqual(
    [-10, 30, 130].map((x) => voiceFraction(x, 100)),
    [0, 0.3, 1],
  );
  assert.equal(voiceFraction(40, 0), 0);
  assert.deepEqual([1, 1.5, 2].map(nextVoiceRate), [1.5, 2, 1]);
});

test("only a natural finish advances once to an available adjacent player", () => {
  const queue = new VoiceQueue();
  const starts: string[] = [];
  const old = queue.register("b", () => starts.push("old"));
  const remove = queue.register("b", () => starts.push("b"));
  old();
  queue.start("a");
  queue.finish("a", "b");
  queue.finish("a", "b");
  queue.start("a");
  queue.pause("a");
  queue.finish("a", "b");
  queue.start("a");
  queue.start("c");
  queue.finish("a", "b");
  queue.finish("c", "missing");
  remove();
  queue.start("a");
  queue.finish("a", "b");
  assert.deepEqual(starts, ["b"]);
});
