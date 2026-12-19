import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  clipPreview,
  readPlainSync,
  writePlainSync,
  trimThread,
  upsertPreview,
  type StoredChatMessage,
} from "./chat-local.ts";

function msg(id: string, createdAt: number, expiresAt: number | null = null): StoredChatMessage {
  return {
    id,
    senderDeviceId: "dev",
    ratchetHeader: "h",
    ciphertext: "c",
    contentType: "msg",
    createdAt,
    expiresAt,
  };
}

describe("chat local cache", () => {
  it("drops expired rows and keeps the newest 80", () => {
    const rows = Array.from({ length: 90 }, (_, i) => msg(`m${i}`, i + 1));
    rows.push(msg("gone", 10, 1));
    const kept = trimThread(rows, 50);
    assert.equal(kept.length, 80);
    assert.equal(kept[0]?.id, "m10");
    assert.equal(kept.at(-1)?.id, "m89");
    assert.equal(
      kept.some((m) => m.id === "gone"),
      false,
    );
  });

  it("does not replay optimistic messages after closing a conversation", () => {
    const kept = trimThread([msg("temp_pending", 4), msg("server", 3)]);
    assert.deepEqual(
      kept.map((m) => m.id),
      ["server"],
    );
  });

  it("clips previews and forgets ciphertext placeholders", () => {
    assert.equal(clipPreview("  你好\n世界  "), "你好 世界");
    const map = upsertPreview({}, "c1", "[ciphertext]", 2);
    assert.deepEqual(map, {});
    const next = upsertPreview({}, "c1", "平安", 3);
    assert.equal(next.c1?.text, "平安");
  });
});

it("keeps temporary messages out of localStorage and preserves long envelopes", () => {
  const data = new Map<string, string>([["lh.userId", "user_a"]]);
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    },
  });
  try {
    const long = JSON.stringify({ v: 1, kind: "text", text: "a".repeat(5000), replyTo: "msg_parent" });
    writePlainSync("msg_long", long);
    assert.equal(readPlainSync("msg_long"), long);
    writePlainSync("msg_ttl", "temporary", Date.now() + 60000);
    assert.equal(readPlainSync("msg_ttl"), "temporary");
    assert.equal(data.has("lh.msg.msg_ttl"), false);
    data.set("lh.userId", "user_b");
    assert.equal(readPlainSync("msg_ttl"), null);
    writePlainSync("msg_gone", "expired", Date.now() - 1);
    assert.equal(readPlainSync("msg_gone"), null);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
