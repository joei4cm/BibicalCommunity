import { createId, canPublish, channelRoles, type ChannelRole } from "@logoshome/shared";
import { z } from "zod";
import { openField } from "../services/field-crypto";
import { enforceRateLimit } from "../services/rate-limit";
import { Hono, type Context } from "hono";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { Env } from "../env";
import type { AuthVars } from "../middleware/auth";
import * as schema from "../db/schema";
import { sha256Hex } from "../services/crypto";

// Mounted below chatRoutes' requireAuth. Links are private to the owner's friends.
export const channelRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
channelRoutes.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});

export function notifyConversation(
  c: Context<{ Bindings: Env; Variables: AuthVars }>,
  conversationId: string,
) {
  const rooms = c.env.CHAT_UPDATES;
  if (rooms)
    c.executionCtx.waitUntil(
      rooms
        .get(rooms.idFromName(conversationId))
        .fetch("https://updates/notify")
        .catch(() => undefined),
    );
}

export function subscriberEnvelope(ciphertext: string, user: string): string | null {
  try {
    const blob = JSON.parse(ciphertext);
    const mine = blob?.envelopes?.[user];
    if (!mine?.ratchetHeader || !mine.ciphertext) return null;
    return JSON.stringify({ v: 1, from: blob.from, envelopes: { [user]: mine } });
  } catch {
    return null;
  }
}

// Preview and redemption accept a token in the body only. Both use the same
// eligibility rules, evaluated at the write for concurrent rotation/removal.
const invitation = z
  .object({
    token: z.string().regex(/^[a-f0-9]{48}$/),
    apply: z.boolean().optional(),
  })
  .strict();
const eligible = `
  FROM group_invites i JOIN conversations g ON g.id=i.conversation_id AND g.kind='channel'
  LEFT JOIN conversation_members m ON m.conversation_id=g.id AND m.user_id=?1
  WHERE i.token_hash=?2 AND i.expires_at>?3
  AND NOT EXISTS (SELECT 1 FROM group_requests r WHERE r.conversation_id=g.id
    AND r.user_id=?1 AND r.status='removed')
  AND (m.id IS NOT NULL OR EXISTS (SELECT 1 FROM friendships f
    WHERE f.user_a_id=min(?1,g.created_by) AND f.user_b_id=max(?1,g.created_by)))`;

channelRoutes.post("/invitation", async (c) => {
  const db = c.env.DB;
  const user = c.get("userId");
  const input = invitation.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invite_invalid" }, 400);
  const { token, apply } = input.data;
  if (
    !(
      await enforceRateLimit(
        db,
        "channel:" + (apply ? "join:" : "preview:") + user,
        apply ? 12 : 60,
        60000,
      )
    ).ok
  )
    return c.json({ error: "rate_limited" }, 429);
  const hash = await sha256Hex(token);
  const now = Date.now();
  if (apply) {
    // A fresh membership ID also invalidates watches from a prior subscription.
    const added = await db
      .prepare(
        `INSERT INTO conversation_members(id,conversation_id,user_id,role,joined_at,last_read_at)
   SELECT ?4,g.id,?1,'subscriber',?3,?3 ${eligible} AND m.id IS NULL RETURNING conversation_id AS id`,
      )
      .bind(user, hash, now, createId("cm"))
      .first<{ id: string }>();
    if (added) {
      notifyConversation(c, added.id);
      return c.json({ id: added.id });
    }
  }
  const row = await db
    .prepare(
      `SELECT g.id,g.title,i.expires_at AS expiresAt,m.id AS member,
    (SELECT count(*) FROM conversation_members WHERE conversation_id=g.id AND role<>'owner') AS subscriberCount ${eligible}`,
    )
    .bind(user, hash, now)
    .first<{
      id: string;
      title: string;
      expiresAt: number;
      subscriberCount: number;
      member: string | null;
    }>();
  if (!row || (apply && !row.member)) return c.json({ error: "invite_invalid" }, 404);
  return c.json({
    id: row.member ? row.id : undefined,
    title: row.title,
    expiresAt: row.expiresAt,
    subscriberCount: row.subscriberCount,
  });
});

channelRoutes.get("/:id", async (c) => {
  const user = c.get("userId");
  const { results } = await c.env.DB.prepare(
    `SELECT g.title,g.group_revision AS revision,me.role,other.user_id AS peer
    FROM conversations g JOIN conversation_members me ON me.conversation_id=g.id AND me.user_id=?
    JOIN conversation_members other ON other.conversation_id=g.id
    WHERE g.kind='channel' AND g.id=?`,
  )
    .bind(user, c.req.param("id"))
    .all<{ title: string; revision: string; role: string; peer: string }>();
  const me = results[0];
  if (!me) return c.json({ error: "forbidden" }, 403);
  return c.json({
    title: me.title,
    revision: me.revision,
    subscriberCount: results.length - 1,
    peerUserIds: canPublish(me.role)
      ? results.filter((r) => r.peer !== user).map((r) => r.peer)
      : undefined,
  });
});

channelRoutes.get("/:id/team", async (c) => {
  const id = c.req.param("id");
  const user = c.get("userId");
  const db = c.env.DB;
  const row = await db
    .prepare(
      "SELECT group_revision AS revision FROM conversations WHERE id=? AND kind='channel' AND created_by=?",
    )
    .bind(id, user)
    .first<{ revision: string }>();
  if (!row) return c.json({ error: "forbidden" }, 403);
  const { results } = await db
    .prepare(
      `SELECT u.id AS userId,u.nickname_ct AS nickname,u.uid,m.role
  FROM conversation_members m JOIN users u ON u.id=m.user_id
  WHERE m.conversation_id=? AND m.user_id<>? ORDER BY m.role='subscriber',u.uid`,
    )
    .bind(id, user)
    .all<{ userId: string; nickname: string | null; uid: string; role: ChannelRole }>();
  const readers = await Promise.all(
    results.map(async (r) => ({
      ...r,
      nickname: await openField(c.env, r.userId, "nickname", r.nickname),
    })),
  );
  return c.json({ revision: row.revision, readers }, 200, { "Cache-Control": "private, no-store" });
});

const grant = z
  .object({
    userId: z.string().min(1).max(128),
    role: z.enum([...channelRoles, "remove"]),
    revision: z.string().min(1).max(128),
  })
  .strict();
channelRoutes.patch("/:id/team", async (c) => {
  const id = c.req.param("id");
  const user = c.get("userId");
  const db = c.env.DB;
  const input = grant.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_role" }, 400);
  const { userId, role, revision } = input.data;
  if (
    user === userId ||
    !(await db
      .prepare("SELECT id FROM conversations WHERE id=? AND kind='channel' AND created_by=?")
      .bind(id, user)
      .first())
  )
    return c.json({ error: "forbidden" }, 403);
  if (!(await enforceRateLimit(db, "channel:team:" + user, 60, 60000)).ok)
    return c.json({ error: "rate_limited" }, 429);
  if (role === "remove") {
    // A personal exclusion lasts for this link only. Keep the link usable by
    // other friends. Rotation clears exclusions in the same batch as the link.
    const guard = `FROM conversation_members m JOIN conversations g ON g.id=m.conversation_id
     WHERE g.id=? AND m.user_id=? AND m.role<>'owner' AND g.kind='channel'
       AND g.created_by=? AND g.group_revision=?`;
    const args = [id, userId, user, revision];
    const [, removed] = await db.batch([
      db
        .prepare(
          `INSERT INTO group_requests(id,conversation_id,user_id,status,created_at)
       SELECT ?,g.id,m.user_id,'removed',? ${guard} AND EXISTS
        (SELECT 1 FROM group_invites WHERE conversation_id=g.id)
       ON CONFLICT(conversation_id,user_id) DO UPDATE SET status='removed'`,
        )
        .bind(createId("join"), Date.now(), ...args),
      db
        .prepare(`DELETE FROM conversation_members WHERE id IN (SELECT m.id ${guard})`)
        .bind(...args),
    ]);
    if (!removed?.meta.changes) return c.json({ error: "channel_changed" }, 409);
    notifyConversation(c, id);
    return c.json({ ok: true });
  }
  const result = await db
    .prepare(
      `UPDATE conversation_members SET role=? WHERE conversation_id=? AND user_id=? AND role<>'owner'
    AND EXISTS (SELECT 1 FROM conversations WHERE id=? AND created_by=? AND kind='channel' AND group_revision=?)`,
    )
    .bind(role, id, userId, id, user, revision)
    .run();
  if (!result.meta.changes) return c.json({ error: "channel_changed" }, 409);
  notifyConversation(c, id);
  return c.json({ ok: true });
});

// Legacy clients can confirm an existing membership, never create one by ID.
channelRoutes.post("/:id/subscribe", async (c) => {
  const id = c.req.param("id");
  const member = await c.env.DB.prepare(
    `SELECT m.id FROM conversation_members m JOIN conversations g
   ON g.id=m.conversation_id WHERE g.id=? AND g.kind='channel' AND m.user_id=?`,
  )
    .bind(id, c.get("userId"))
    .first();
  return member ? c.json({ id }) : c.json({ error: "forbidden" }, 403);
});

channelRoutes.delete("/:id/subscribe", async (c) => {
  const m = schema.conversationMembers;
  const removed = await drizzle(c.env.DB)
    .delete(m)
    .where(
      and(
        eq(m.userId, c.get("userId")),
        eq(m.conversationId, c.req.param("id")),
        inArray(m.role, [...channelRoles]),
        sql`EXISTS(SELECT 1 FROM conversations WHERE id=${c.req.param("id")} AND kind='channel')`,
      ),
    )
    .returning({ id: m.id });
  if (removed.length) notifyConversation(c, c.req.param("id"));
  return c.json({ ok: true });
});
