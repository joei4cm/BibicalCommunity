import { test } from "node:test";
import assert from "node:assert/strict";
import { qualitySampler, watchCallQuality } from "./call-quality";
test("quality selects active route, handles counter resets and suppresses rapid recovery flicker", () => {
  const sample = qualitySampler();
  const stats = (n: number, d: number) => [
    { id: "t", type: "transport", selectedCandidatePairId: "active" },
    {
      id: "stale",
      type: "candidate-pair",
      nominated: true,
      state: "succeeded",
      currentRoundTripTime: 2,
    },
    { id: "active", type: "candidate-pair", currentRoundTripTime: 0.048 },
    { id: "audio", type: "inbound-rtp", packetsReceived: n, packetsLost: d, jitter: 0.012 },
  ];
  assert.equal(sample([]), undefined);
  assert.equal(sample(stats(100, 90))?.level, "good");
  assert.deepEqual(sample(stats(190, 100)), { level: "poor", rtt: 48, loss: 10, jitter: 12 });
  assert.equal(sample(stats(290, 100))?.level, "poor");
  assert.equal(sample(stats(390, 100))?.level, "good");
  assert.equal(sample(stats(5, 0))?.loss, undefined);
  assert.equal(
    sample([{ id: "remote", type: "remote-inbound-rtp", roundTripTime: 0.33 }])?.level,
    "fair",
  );
});
test("late stats cannot affect a subsequent call", async () => {
  let calls = 0;
  const stop = watchCallQuality(
    async () => [],
    () => calls++,
  );
  stop();
  await Promise.resolve();
  assert.equal(calls, 0);
});
