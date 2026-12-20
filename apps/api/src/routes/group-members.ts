import { groupActions, groupPermissions, createId } from "@logoshome/shared";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "../env";
import type { AuthVars } from "../middleware/auth";
import { conversations as groups, conversationMembers as members } from "../db/schema";
import { areFriends } from "../services/access-graph";
import { enforceRateLimit } from "../services/rate-limit";
import { notifyConversation } from "./channels";

export const groupRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
const change = z
  .object({
    action: z.enum(groupActions),
    userId: z.string().min(1).max(128),
    revision: z.string().min(1).max(128),
    hours: z.union([z.literal(1), z.literal(24), z.literal(168)]).optional(),
  })
  .strict();

groupRoutes.post("/:id/members", async (c) => {
  const actorId = c.get("userId");
  const groupId = c.req.param("id");
  const parsed = change.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || (parsed.data.action === "mute") !== !!parsed.data.hours)
    return c.json({ error: "invalid_group_change" }, 400);
  const { action, userId, revision, hours } = parsed.data;
  const limit = await enforceRateLimit(c.env.DB, "group:edit:" + actorId, 60, 60000);
  if (!limit.ok) return c.json({ error: "rate_limited" }, 429);
  const db = drizzle(c.env.DB);
  const rows = await db
    .select({
      id: members.id,
      userId: members.userId,
      role: members.role,
      mutedUntil: members.mutedUntil,
      version: groups.groupRevision,
    })
    .from(members)
    .innerJoin(groups, eq(groups.id, members.conversationId))
    .where(and(eq(groups.id, groupId), eq(groups.kind, "group")));
  const actor = rows.find((m) => m.userId === actorId);
  const target = rows.find((m) => m.userId === userId);
  if (!actor) return c.json({ error: "forbidden" }, 403);
  if (actor.version !== revision) return c.json({ error: "group_changed" }, 409);
  if (!groupPermissions(actor, target).includes(action)) return c.json({ error: "forbidden" }, 403);
  if (action === "add" && !(await areFriends(db, actorId, userId)))
    return c.json({ error: "friends_required" }, 403);

  // D1 executes the batch transactionally. Only the request which advances
  // the expected revision may mutate rows, even for a concurrent handover.
  const sql = c.env.DB;
  const next = crypto.randomUUID();
  const claim = sql
    .prepare(
      `UPDATE conversations SET group_revision=?,
    created_by=CASE WHEN ?='transfer' THEN ? ELSE created_by END
    WHERE id=? AND kind='group' AND group_revision=?`,
    )
    .bind(next, action, userId, groupId, revision);
  const won = "EXISTS (SELECT 1 FROM conversations WHERE id=? AND group_revision=?)";
  const now = Date.now();
  const update = () => {
    if (action === "add")
      return sql
        .prepare(
          `INSERT INTO conversation_members
      (id,conversation_id,user_id,role,joined_at,last_read_at)
      SELECT ?,?,?,'member',?,? WHERE ${won}`,
        )
        .bind(createId("cm"), groupId, userId, now, now, groupId, next);
    const scope = `conversation_id=? AND user_id=? AND ${won}`;
    const args = [groupId, userId, groupId, next];
    if (action === "remove" || action === "leave")
      return sql.prepare("DELETE FROM conversation_members WHERE " + scope).bind(...args);
    if (action === "transfer")
      return sql
        .prepare(
          `UPDATE conversation_members SET role=CASE WHEN user_id=? THEN 'owner' ELSE 'member' END,
        muted_until=NULL WHERE conversation_id=? AND user_id IN (?,?) AND ${won}`,
        )
        .bind(userId, groupId, actorId, userId, groupId, next);
    if (action === "promote" || action === "demote")
      return sql
        .prepare("UPDATE conversation_members SET role=?, muted_until=NULL WHERE " + scope)
        .bind(action === "promote" ? "admin" : "member", ...args);
    return sql
      .prepare("UPDATE conversation_members SET muted_until=? WHERE " + scope)
      .bind(hours ? now + hours * 3600000 : null, ...args);
  };
  const batch = [claim, update()];
  if (action === "add") {
    batch.push(sql.prepare("UPDATE group_requests SET status='approved' WHERE conversation_id=? AND user_id=? AND " + won)
      .bind(groupId, userId, groupId, next));
  }
  const [result] = await sql.batch(batch);
  if (!result?.meta.changes) return c.json({ error: "group_changed" }, 409);
  if (action === "remove" || action === "leave") {
    // Scope revocation to this membership, including all devices and unused tickets.
    const rooms = c.env.CHAT_UPDATES;
    if (rooms && target)
      await rooms
        .get(rooms.idFromName(groupId))
        .fetch("https://updates/revoke", { headers: { "X-Membership": target.id } })
        .catch(() => {});
  }
  notifyConversation(c, groupId);
  return c.json({ revision: next });
});

export function matchesGroupAudience(
  body: { ciphertext: string; ratchetHeader: string },
  sender: string,
  peers: string[],
) {
  if (body.ratchetHeader !== "group-fanout:v1" || !peers.length) return false;
  try {
    const blob = JSON.parse(body.ciphertext);
    return (
      blob?.v === 1 &&
      blob.from === sender &&
      blob.envelopes &&
      typeof blob.envelopes === "object" &&
      !Array.isArray(blob.envelopes) &&
      Object.keys(blob.envelopes).length === peers.length &&
      peers.every(
        (id) =>
          Object.hasOwn(blob.envelopes, id) &&
          typeof blob.envelopes[id]?.ciphertext === "string" &&
          typeof blob.envelopes[id]?.ratchetHeader === "string",
      )
    );
  } catch {
    return false;
  }
}
