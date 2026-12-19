import { test } from "node:test";
import assert from "node:assert/strict";
import { callOutcome, mergeCallRecords } from "./call-record";
import type { CallEvent, ChatPayload } from "./chat-payload";

test("distinguishes decline, caller cancellation, timeout and an established call", () => {
  assert.equal(callOutcome("caller", false, "peer-declined"), "declined");
  assert.equal(callOutcome("caller", false, "local-hangup"), "canceled");
  assert.equal(callOutcome("callee", false, "local-hangup"), "declined");
  assert.equal(callOutcome("caller", false, "peer-hangup"), "missed");
  assert.equal(callOutcome("callee", true, "peer-hangup"), "ended");
});

test("merges endpoint records independent of arrival order and keeps distinct redials", () => {
  const row = (event: CallEvent, callId = "a", durationSec?: number) => ({
    payload: { v: 1, kind: "call", event, callId, durationSec, video: false } as ChatPayload,
  });
  const declined = row("declined"),
    missed = row("missed"),
    redial = row("missed", "b");
  assert.deepEqual(mergeCallRecords([missed, declined, redial]), [declined, redial]);
  assert.deepEqual(mergeCallRecords([declined, missed, redial]), [declined, redial]);
  const longer = row("ended", "a", 42);
  assert.deepEqual(mergeCallRecords([missed, row("ended", "a", 0), longer]), [longer]);
});
