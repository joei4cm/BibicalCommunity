import { Hono } from "hono";
import { z } from "zod";
import { canModerate, canPublish, emojis, type Reaction } from "@logoshome/shared";
import { drizzle } from "drizzle-orm/d1";
import type { AuthVars } from "../middleware/auth";
import type { Env } from "../env";
import { areFriends } from "../services/access-graph";
import { enforceRateLimit } from "../services/rate-limit";
import { notifyConversation, subscriberEnvelope } from "./channels";
import { matchesGroupAudience } from "./group-members";

export const actionRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("react"), emoji: z.enum(emojis).nullable() }).strict(),
  z.object({ action: z.literal("recall") }).strict(),
  z
    .object({
      action: z.literal("edit"),
      editedAt: z.number().int().nonnegative(),
      ratchetHeader: z.string().min(1),
      ciphertext: z.string().min(1),
    })
    .strict(),
]);

actionRoutes.patch("/:id/messages/:message", async (c) => {
  const db = c.env.DB;
  const user = c.get("userId");
  const { id, message } = c.req.param();
  const body = actionSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid_action" }, 400);
  const data = body.data;
  if (!(await enforceRateLimit(db, "actions:" + user, 120, 60000)).ok)
    return c.json({ error: "rate_limited" }, 429);
  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT g.kind,g.group_revision AS revision, m.id AS membership,m.role,m.muted_until AS mutedUntil,
   d.user_id AS author,p.ciphertext,p.edited_at AS editedAt,p.created_at AS createdAt
   FROM messages p JOIN conversations g ON g.id=p.conversation_id
   JOIN conversation_members m ON m.conversation_id=g.id AND m.user_id=?
   JOIN devices d ON d.id=p.sender_device_id
   WHERE p.id=? AND g.id=? AND p.content_type='msg' AND p.tombstoned=0 AND p.recalled_at IS NULL
   AND p.created_at>m.joined_at AND (p.expires_at IS NULL OR p.expires_at>?)`,
    )
    .bind(user, message, id, now)
    .first<{
      kind: string;
      revision: string;
      membership: string;
      role: string;
      mutedUntil: number | null;
      author: string;
      ciphertext: string;
      editedAt: number | null;
      createdAt: number;
    }>();
  if (!row) return c.json({ error: "forbidden" }, 403);
  const channel = row.kind === "channel";
  const own = row.author === user;
  if (!own && channel && !subscriberEnvelope(row.ciphertext, user))
    return c.json({ error: "forbidden" }, 403);
  if (data.action === "recall") {
    if (!own && !(channel && canModerate(row.role))) return c.json({ error: "forbidden" }, 403);
  } else {
    if ((row.mutedUntil ?? 0) > now) return c.json({ error: "group_muted" }, 403);
    if (data.action === "edit" && (!own || (channel && !canPublish(row.role))))
      return c.json({ error: "forbidden" }, 403);
    if (row.kind === "dm" || data.action === "edit") {
      const { results } = await db
        .prepare(
          "SELECT user_id AS id FROM conversation_members WHERE conversation_id=? AND user_id<>?",
        )
        .bind(id, user)
        .all<{ id: string }>();
      const peers = results.map((r) => r.id);
      if (row.kind === "dm") {
        if (!peers[0] || !(await areFriends(drizzle(db), user, peers[0])))
          return c.json({ error: "friends_required" }, 403);
      } else if (data.action === "edit") {
        // An edit cannot expose the original content to later arrivals.
        if (
          !matchesGroupAudience(data, user, peers) ||
          !matchesGroupAudience(
            { ratchetHeader: "group-fanout:v1", ciphertext: row.ciphertext },
            user,
            peers,
          )
        )
          return c.json({ error: "audience_changed" }, 409);
      }
    }
  }
  // Recheck membership, role revision, expiry and the edit version at the write.
  const guard = `id=? AND conversation_id=? AND tombstoned=0 AND recalled_at IS NULL
   AND (expires_at IS NULL OR expires_at>?)
   AND EXISTS(SELECT 1 FROM conversation_members m JOIN conversations g ON g.id=m.conversation_id
     WHERE m.id=? AND m.role=? AND g.group_revision=?)`;
  const args = [message, id, Date.now(), row.membership, row.role, row.revision];
  let editedAt: number | undefined;
  const batch: D1PreparedStatement[] = [];
  if (data.action === "edit") {
    editedAt = Math.max(now, (row.editedAt ?? 0) + 1);
    batch.push(
      db
        .prepare(
          "UPDATE messages SET ratchet_header=?,ciphertext=?,edited_at=? WHERE " +
            guard +
            " AND coalesce(edited_at,0)=?",
        )
        .bind(data.ratchetHeader, data.ciphertext, editedAt, ...args, data.editedAt),
    );
  } else if (data.action === "recall") {
    batch.push(
      db
        .prepare("UPDATE messages SET recalled_at=?,ratchet_header='',ciphertext='' WHERE " + guard)
        .bind(now, ...args),
      db
        .prepare(
          "DELETE FROM message_reactions WHERE message_id=? AND EXISTS(SELECT 1 FROM messages WHERE id=? AND recalled_at IS NOT NULL)",
        )
        .bind(message, message),
    );
  } else {
    // Touch the same row to advance its change cursor in the same transaction.
    batch.push(db.prepare("UPDATE messages SET edited_at=edited_at WHERE " + guard).bind(...args));
    batch.push(
      data.emoji
        ? db
            .prepare(
              `INSERT INTO message_reactions(message_id,user_id,emoji)
     SELECT id,?,? FROM messages WHERE ${guard}
     ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=excluded.emoji`,
            )
            .bind(user, data.emoji, ...args)
        : db
            .prepare(
              "DELETE FROM message_reactions WHERE user_id=? AND message_id IN (SELECT id FROM messages WHERE " +
                guard +
                ")",
            )
            .bind(user, ...args),
    );
  }
  const [write] = await db.batch(batch);
  if (!write?.meta.changes) return c.json({ error: "message_changed" }, 409);
  notifyConversation(c, id);
  return c.json({ ok: true, editedAt });
});

// Resolve a whole page in one query. No reactor identities leave the server.
export async function reactionsFor(db: D1Database, ids: string[], user: string) {
  const index = new Map<string, Reaction[]>();
  if (!ids.length) return index;
  const { results } = await db
    .prepare(
      `SELECT message_id AS id,emoji,count(*) AS n,max(user_id=?) AS mine
  FROM message_reactions WHERE message_id IN (SELECT value FROM json_each(?))
  GROUP BY message_id,emoji ORDER BY n DESC,emoji`,
    )
    .bind(user, JSON.stringify(ids))
    .all<{ id: string; emoji: Reaction["emoji"]; n: number; mine: number }>();
  for (const row of results) {
    const bucket = index.get(row.id) ?? [];
    bucket.push({ emoji: row.emoji, count: row.n, mine: !!row.mine });
    index.set(row.id, bucket);
  }
  return index;
}
