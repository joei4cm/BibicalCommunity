import { canPublish, channelRoles, type ChannelRole } from "@logoshome/shared";
import { z } from "zod";
import { openField } from "../services/field-crypto";
import { enforceRateLimit } from "../services/rate-limit";
import { Hono, type Context } from "hono";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { Env } from "../env";
import type { AuthVars } from "../middleware/auth";
import * as schema from "../db/schema";
import { areFriends } from "../services/access-graph";

// Mounted below chatRoutes' requireAuth. A code identifies the channel, not an
// access credential. Only a friend of its owner can use it to subscribe.
export const channelRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
export const subscriptionId = (id: string, user: string) => "sub:" + id + ":" + user;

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

async function accessible(
  db: ReturnType<typeof drizzle>,
  id: string,
  user: string,
  preview = false,
) {
  const [row] = await db
    .select()
    .from(schema.conversations)
    .where(and(eq(schema.conversations.id, id), eq(schema.conversations.kind, "channel")));
  if (!row) return;
  if (row.createdBy === user || (await areFriends(db, user, row.createdBy))) return row;
  // Existing members retain access. Only a friend can create a new subscription.
  if (!preview) return;
  const m = schema.conversationMembers;
  const [existing] = await db
    .select({ id: m.id })
    .from(m)
    .where(and(eq(m.conversationId, id), eq(m.userId, user)));
  if (existing) return row;
}

channelRoutes.get("/:id", async (c) => {
  const db = drizzle(c.env.DB);
  const user = c.get("userId");
  const channel = await accessible(db, c.req.param("id"), user, true);
  if (!channel) return c.json({ error: "forbidden" }, 403);
  const people = await db
    .select({ id: schema.conversationMembers.userId, role: schema.conversationMembers.role })
    .from(schema.conversationMembers)
    .where(eq(schema.conversationMembers.conversationId, channel.id));
  const publish = canPublish(people.find((p) => p.id === user)?.role);
  return c.json({
    title: channel.title,
    subscriberCount: people.length - 1,
    peerUserIds: publish ? people.filter((p) => p.id !== user).map((p) => p.id) : undefined,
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
    role: z.enum(channelRoles),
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

channelRoutes.post("/:id/subscribe", async (c) => {
  const db = drizzle(c.env.DB);
  const user = c.get("userId");
  const channel = await accessible(db, c.req.param("id"), user);
  if (!channel) return c.json({ error: "forbidden" }, 403);
  if (channel.createdBy !== user) {
    const added = await db
      .insert(schema.conversationMembers)
      .values({
        id: subscriptionId(channel.id, user),
        userId: user,
        conversationId: channel.id,
        role: "subscriber",
        lastReadAt: Date.now(),
        joinedAt: Date.now(),
      })
      .onConflictDoNothing()
      .returning({ id: schema.conversationMembers.id });
    if (added.length) notifyConversation(c, channel.id);
  }
  return c.json({ id: channel.id });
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
        eq(m.id, subscriptionId(c.req.param("id"), c.get("userId"))),
      ),
    )
    .returning({ id: m.id });
  if (removed.length) notifyConversation(c, c.req.param("id"));
  return c.json({ ok: true });
});
