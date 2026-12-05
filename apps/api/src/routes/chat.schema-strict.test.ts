import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

/**
 * Mirrors apps/api/src/routes/chat.ts sendMessageSchema.
 * SECURITY/ARCHITECTURE: chat bodies are ciphertext-only; unknown plaintext
 * fields must be rejected (Zod strict), not silently stripped.
 */
const sendMessageSchema = z
  .object({
    ratchetHeader: z.string(),
    ciphertext: z.string(),
    contentType: z.enum(["msg", "receipt", "wipe", "control"]).default("msg"),
    expiresAt: z.number().optional(),
  })
  .strict();

describe("chat sendMessageSchema strictness", () => {
  it("accepts ciphertext-only payloads", () => {
    const parsed = sendMessageSchema.parse({
      ratchetHeader: "h",
      ciphertext: "abc",
      contentType: "msg",
    });
    assert.equal(parsed.ciphertext, "abc");
  });

  it("rejects plaintext extras (text/body/preview)", () => {
    for (const extra of [
      { text: "hello" },
      { body: "hello" },
      { preview: "hello" },
      { plaintext: "hello" },
    ]) {
      assert.throws(() =>
        sendMessageSchema.parse({
          ratchetHeader: "h",
          ciphertext: "abc",
          ...extra,
        }),
      );
    }
  });
});
