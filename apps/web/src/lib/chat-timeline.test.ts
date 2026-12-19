import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mergeMessagePage } from "./chat-timeline.ts";
import type { StoredChatMessage } from "./chat-local.ts";

function message(id: string, createdAt: number, ciphertext = id): StoredChatMessage {
  return {
    id,
    createdAt,
    ciphertext,
    expiresAt: null,
    senderDeviceId: "d",
    contentType: "msg",
    ratchetHeader: "h",
  };
}
const a = message("msg_a", 1),
  b = message("msg_b", 2),
  c = message("msg_c", 2),
  d = message("msg_d", 3);
const ids = (rows: StoredChatMessage[]) => rows.map((m) => m.id);

describe("message history", () => {
  it("orders equal timestamps by id and ignores overlapping page boundaries", () => {
    const current = [c, d];
    assert.deepEqual(mergeMessagePage(current, [a, b, c], "older", false, new Set(ids(current)), 4), [
      a,
      b,
      c,
      d,
    ]);
  });
  it("reconciles only the fetched window on refresh", () => {
    const current = [a, b, c, d];
    assert.deepEqual(mergeMessagePage(current, [b, d], "refresh", true, new Set(ids(current)), 4), [
      a,
      b,
      d,
    ]);
    assert.deepEqual(mergeMessagePage(current, [b, d], "refresh", false, new Set(ids(current)), 4), [
      b,
      d,
    ]);
  });
  it("retains sends confirmed during a request, removes stale cached rows", () => {
    assert.deepEqual(mergeMessagePage([a, d], [b, c], "initial", true, new Set([a.id]), 4), [b, c, d]);
  });
  it("removes a pending echo exactly once and drops expired rows", () => {
    const pending = message("temp_send", 2, b.ciphertext);
    const another = message("temp_another", 3);
    const current = [{ ...a, expiresAt: 3 }, pending, another];
    assert.deepEqual(mergeMessagePage(current, [b], "incremental", false, new Set(ids(current)), 3), [
      b,
      another,
    ]);
  });
});
