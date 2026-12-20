import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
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

async function accessible(db: ReturnType<typeof drizzle>, id: string, user: string) {
  const [row] = await db
    .select()
    .from(schema.conversations)
    .where(and(eq(schema.conversations.id, id), eq(schema.conversations.kind, "channel")));
  if (row && (row.createdBy === user || (await areFriends(db, user, row.createdBy)))) return row;
}

channelRoutes.get("/:id", async (c) => {
  const db = drizzle(c.env.DB);
  const user = c.get("userId");
  const channel = await accessible(db, c.req.param("id"), user);
  if (!channel) return c.json({ error: "forbidden" }, 403);
  const subscribers = await db
    .select({ id: schema.conversationMembers.userId })
    .from(schema.conversationMembers)
    .where(
      and(
        eq(schema.conversationMembers.conversationId, channel.id),
        eq(schema.conversationMembers.role, "subscriber"),
      ),
    );
  return c.json({
    title: channel.title,
    subscriberCount: subscribers.length,
    peerUserIds: channel.createdBy === user ? subscribers.map((s) => s.id) : undefined,
  });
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
        eq(m.role, "subscriber"),
      ),
    )
    .returning({ id: m.id });
  if (removed.length) notifyConversation(c, c.req.param("id"));
  return c.json({ ok: true });
});
