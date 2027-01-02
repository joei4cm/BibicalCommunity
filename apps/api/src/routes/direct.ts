import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "../env";
import { requireAuth, type AuthVars } from "../middleware/auth";
import { sha256Hex } from "../services/crypto";
import { directDevice, directRoom, disconnect } from "../services/direct";

export const directRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const setup = z
  .object({ destination: digest, callKeyHash: digest.optional(), messages: z.boolean() })
  .strict();

directRoutes.post("/", requireAuth, async (c) => {
  if (!c.env.CHAT_UPDATES) return c.json({ error: "unavailable" }, 503);
  const data = setup.safeParse(await c.req.json().catch(() => null)).data;
  if (!data || (!data.messages && !data.callKeyHash))
    return c.json({ error: "invalid_direct" }, 400);
  const session = c.get("sessionId");
  // Keep unread and in-flight call recovery intact on a settings change.
  // A listener is rotated only when its credential actually changes.
  const old = await c.env.DB.prepare("SELECT destination FROM android_direct WHERE session_id=?")
    .bind(session)
    .first<{ destination: string }>();
  const saved = await c.env.DB.prepare(
    `INSERT INTO android_direct(session_id,destination,call_key,messages,since)
    SELECT ?,?,?,?,? WHERE NOT EXISTS (
      SELECT 1 FROM android_direct WHERE destination=? AND session_id<>?
    )
    ON CONFLICT(session_id) DO UPDATE SET destination=excluded.destination,call_key=excluded.call_key,
    messages=excluded.messages,
    since=CASE WHEN destination=excluded.destination AND messages=1 THEN since ELSE excluded.since END,
    room=CASE WHEN destination=excluded.destination AND call_key=excluded.call_key THEN room END,
    deadline=CASE WHEN destination=excluded.destination AND call_key=excluded.call_key THEN deadline END,
    video=CASE WHEN destination=excluded.destination AND call_key=excluded.call_key THEN video END`,
  )
    .bind(
      session,
      data.destination,
      data.callKeyHash ?? null,
      +data.messages,
      Date.now(),
      data.destination,
      session,
    )
    .run();
  if (!saved.meta.changes) return c.json({ error: "direct_in_use" }, 409);
  if (old && old.destination !== data.destination)
    c.executionCtx.waitUntil(disconnect(c.env, old.destination));
  return c.json({ ok: true });
});

directRoutes.delete("/", requireAuth, async (c) => {
  const old = await c.env.DB.prepare(
    "DELETE FROM android_direct WHERE session_id=? RETURNING destination",
  )
    .bind(c.get("sessionId"))
    .first<{ destination: string }>();
  if (old) await disconnect(c.env, old.destination);
  return c.json({ ok: true });
});

// The ongoing notification has no account bearer. It can retire only
// its own listener, including when a newer registration races the stop.
directRoutes.delete("/ws", async (c) => {
  const secret = c.req.header("authorization")?.match(/^Direct ([a-f0-9]{64})$/)?.[1];
  if (!secret) return c.text("Unauthorized", 401);
  const key = await sha256Hex(secret);
  const old = await c.env.DB.prepare("DELETE FROM android_direct WHERE destination=?")
    .bind(key)
    .run();
  if (old.meta.changes) await disconnect(c.env, key);
  return c.body(null, 204);
});

directRoutes.get("/ws", async (c) => {
  if (!c.env.CHAT_UPDATES) return c.text("Unavailable", 503);
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket")
    return c.text("WebSocket required", 426);
  const secret = c.req.header("authorization")?.match(/^Direct ([a-f0-9]{64})$/)?.[1];
  if (!secret) return c.text("Unauthorized", 401);
  const key = await sha256Hex(secret);
  if (!(await directDevice(c.env, key))) return c.text("Forbidden", 403);
  return directRoom(c.env, key).fetch("https://updates/direct", {
    headers: { Upgrade: "websocket", "X-Direct": key },
  });
});
