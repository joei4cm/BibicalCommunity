import { z } from "zod";
import type { Env } from "../env";
import { hmacHex } from "./crypto";

// Only the authenticated WebView receives the session-bound signing material.
// System upload tasks receive a signature for exactly one encrypted payload.
export async function outboxGrant(env: Env, session: string) {
  const pepper =
    env.HANDLE_PEPPER || (env.ENVIRONMENT === "development" ? "dev-handle-pepper" : null);
  if (!pepper) return null;
  return hmacHex(pepper, "galilee-outbox-v1:" + session);
}
export const deliverySchema = z
  .object({
    conversationId: z.string().min(1).max(128),
    audience: z.string().max(8192),
    deadline: z.number().int().positive(),
    requestId: z.string().uuid(),
    ratchetHeader: z.string().max(65536),
    ciphertext: z
      .string()
      .min(1)
      .max(4 * 1024 * 1024),
    media: z
      .string()
      .max(12 * 1024 * 1024)
      .optional(),
  })
  .strict();
export type BackgroundPost = z.infer<typeof deliverySchema>;
export async function verifyOutbox(env: Env, session: string, signature: string, raw: string) {
  if (!session || session.length > 128 || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const secret = await outboxGrant(env, session);
  if (!secret) return null;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const bytes = Uint8Array.from(signature.match(/../g)!, (b) => parseInt(b, 16));
  if (!(await crypto.subtle.verify("HMAC", key, bytes, encoder.encode(raw)))) return null;
  try {
    const parsed = deliverySchema.safeParse(JSON.parse(raw));
    if (
      !parsed.success ||
      parsed.data.deadline < Date.now() ||
      parsed.data.deadline > Date.now() + 86400000
    )
      return null;
    return parsed.data;
  } catch {
    return null;
  }
}
