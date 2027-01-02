import { actionRoutes, reactionsFor } from "./message-actions";
import { outboxGrant, verifyOutbox, type BackgroundPost } from "../services/outbox";
import { bodyLimit } from "hono/body-limit";
import { canPublish, voiceAudience } from "@logoshome/shared";
import { boardRoutes } from "./group-board";
import { groupRoutes, matchesGroupAudience } from "./group-members";
import { type Context, Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { and, asc, desc, eq, gt, inArray, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { createId, privacySettingsSchema } from "@logoshome/shared";
import type { Env } from "../env";
import * as schema from "../db/schema";
import { requireAuth, type AuthVars } from "../middleware/auth";
import { openField } from "../services/field-crypto";
import { areFriends, isConversationMember } from "../services/access-graph";
import { directMessage } from "../services/direct";
import { mintCallId } from "../services/call-push";
import { enforceRateLimit } from "../services/rate-limit";
import { channelRoutes, notifyConversation, subscriberEnvelope } from "./channels";

export const chatRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
// This endpoint has its own proof bound to the exact body. It must never
// authenticate other API routes or extend the lifetime of a login.
chatRoutes.post("/outbox", bodyLimit({ maxSize: 17 * 1024 * 1024 }), async (c) => {
  const sid = c.req.header("X-Outbox-Session") ?? "";
  const proof = c.req.header("X-Outbox-Proof") ?? "";
  const item = await verifyOutbox(c.env, sid, proof, await c.req.text());
  if (!item) return c.json({ error: "unauthorized" }, 401);
  const db = drizzle(c.env.DB, { schema });
  const [session] = await db
    .select({ userId: schema.sessions.userId, deviceId: schema.sessions.deviceId })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(
      and(
        eq(schema.sessions.id, sid),
        gt(schema.sessions.expiresAt, Date.now()),
        eq(schema.users.tombstoned, false),
      ),
    )
    .limit(1);
  if (!session) return c.json({ error: "unauthorized" }, 401);
  c.set("userId", session.userId);
  c.set("deviceId", session.deviceId);
  c.set("sessionId", sid);
  return postMessage(
    c,
    item.conversationId,
    {
      ratchetHeader: item.ratchetHeader,
      ciphertext: item.ciphertext,
      requestId: item.requestId,
      contentType: "msg",
    },
    item,
  );
});
chatRoutes.use("*", requireAuth);
chatRoutes.post("/outbox/grant", async (c) => {
  const session = c.get("sessionId");
  const key = await outboxGrant(c.env, session);
  c.header("Cache-Control", "no-store");
  return key
    ? c.json({ session, key, userId: c.get("userId") })
    : c.json({ error: "unavailable" }, 503);
});
chatRoutes.route("/", boardRoutes);
chatRoutes.route("/channels", channelRoutes);
chatRoutes.route("/conversations", groupRoutes);
chatRoutes.route("/conversations", actionRoutes);

type MemberRow = { userId: string; lastReadAt: number | null };

/** Latest peer lastReadAt that peers allow sharing (WhatsApp-style read ticks). */
async function sharedPeerLastReadAt(
  db: ReturnType<typeof drizzle>,
  members: MemberRow[],
  selfUserId: string,
): Promise<number | null> {
  const peers = members.filter((m) => m.userId !== selfUserId);
  if (peers.length === 0) return null;
  const users = await db
    .select({ id: schema.users.id, privacyJson: schema.users.privacyJson })
    .from(schema.users)
    .where(
      inArray(
        schema.users.id,
        peers.map((p) => p.userId),
      ),
    );
  const privacyById = new Map(
    users.map((u) => {
      try {
        return [u.id, privacySettingsSchema.parse(JSON.parse(u.privacyJson))] as const;
      } catch {
        return [u.id, privacySettingsSchema.parse({})] as const;
      }
    }),
  );
  let max = 0;
  for (const p of peers) {
    const privacy = privacyById.get(p.userId) ?? privacySettingsSchema.parse({});
    if (!privacy.shareReadReceipts) continue;
    const at = p.lastReadAt ?? 0;
    if (at > max) max = at;
  }
  return max > 0 ? max : null;
}

const CALL_MAX_PEERS_DM = 2;
const CALL_MAX_PEERS_GROUP = 16;

const createConvoSchema = z.object({
  kind: z.enum(["dm", "group", "seminar", "channel"]),
  title: z.string().optional(),
  memberIds: z.array(z.string().min(1)),
  disappearingTtlSec: z.number().int().positive().optional(),
});

/** Ciphertext courier only: Zod .strict() rejects unknown plaintext body fields. */
const sendMessageSchema = z
  .object({
    requestId: z.string().uuid().optional(),
    ratchetHeader: z.string(),
    ciphertext: z.string(),
    contentType: z.enum(["msg", "receipt", "wipe", "control"]).default("msg"),
    expiresAt: z.number().optional(),
  })
  .strict();

chatRoutes.post("/conversations", async (c) => {
  const body = createConvoSchema.parse(await c.req.json());
  const db = drizzle(c.env.DB, { schema });
  const selfId = c.get("userId");
  const members = Array.from(new Set([selfId, ...body.memberIds]));
  const peers = members.filter((id) => id !== selfId);
  if (body.kind === "channel") {
    const name = body.title?.trim();
    if (!name || name.length > 80) return c.json({ error: "invalid_channel_title" }, 400);
    body.title = name;
  } else if (!body.memberIds.length) return c.json({ error: "members_required" }, 400);
  if (body.kind === "dm") {
    if (peers.length !== 1) return c.json({ error: "dm_requires_one_peer" }, 400);
    if (!(await areFriends(db, selfId, peers[0]!))) {
      return c.json({ error: "friends_required" }, 403);
    }
  } else {
    // Groups, seminars and private channels: each invitee must already be a friend (consent gate).
    for (const peerId of peers) {
      if (!(await areFriends(db, selfId, peerId))) {
        return c.json({ error: "friends_required", userId: peerId }, 403);
      }
    }
  }
  const id = createId("convo");
  const now = Date.now();
  await db.batch([
    db.insert(schema.conversations).values({
      id,
      kind: body.kind,
      title: body.title,
      disappearingTtlSec: body.disappearingTtlSec,
      createdBy: selfId,
      createdAt: now,
    }),
    ...members.map((userId) => {
      const subscriber = body.kind === "channel" && userId !== selfId;
      return db.insert(schema.conversationMembers).values({
        id: createId("cm"),
        conversationId: id,
        userId,
        role: userId === selfId ? "owner" : subscriber ? "subscriber" : "member",
      });
    }),
  ]);
  return c.json({ id }, 201);
});

chatRoutes.get("/conversations", async (c) => {
  const db = drizzle(c.env.DB, { schema });
  const userId = c.get("userId");

  // Memberships + aggregates in parallel — these were the list TTFB bottleneck.
  const [memberships, unreadRows, lastRows] = await Promise.all([
    db.select().from(schema.conversationMembers).where(eq(schema.conversationMembers.userId, userId)),
    c.env.DB.prepare(
      `SELECT m.conversation_id AS conversationId, COUNT(*) AS n
       FROM messages m
       INNER JOIN conversation_members cm
         ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
       LEFT JOIN devices d ON d.id = m.sender_device_id
       WHERE IFNULL(cm.archived, 0) = 0
         AND IFNULL(m.tombstoned, 0) = 0
         AND m.content_type = 'msg'
         AND m.recalled_at IS NULL AND (m.expires_at IS NULL OR m.expires_at > ?)
         AND m.created_at > IFNULL(cm.last_read_at, 0)
         AND (d.user_id IS NULL OR d.user_id != ?)
       GROUP BY m.conversation_id`,
    )
      .bind(userId, Date.now(), userId)
      .all<{ conversationId: string; n: number }>(),
    c.env.DB.prepare(
      `SELECT conversation_id AS conversationId, MAX(created_at) AS lastAt
       FROM messages
       WHERE IFNULL(tombstoned, 0) = 0
         AND conversation_id IN (
           SELECT conversation_id FROM conversation_members WHERE user_id = ?
         )
       GROUP BY conversation_id`,
    )
      .bind(userId)
      .all<{ conversationId: string; lastAt: number }>(),
  ]);

  const unreadByConvo = new Map<string, number>();
  for (const row of unreadRows.results ?? []) {
    unreadByConvo.set(row.conversationId, Number(row.n ?? 0));
  }
  const lastAtByConvo = new Map<string, number>();
  for (const row of lastRows.results ?? []) {
    lastAtByConvo.set(row.conversationId, Number(row.lastAt ?? 0));
  }

  const convoIds = memberships.map((m) => m.conversationId);
  const membershipByConvo = new Map(memberships.map((m) => [m.conversationId, m]));

  const [convos, allMembers] = await Promise.all([
    convoIds.length === 0
      ? Promise.resolve([])
      : db.select({
          id: schema.conversations.id,
          kind: schema.conversations.kind,
          title: schema.conversations.title,
          createdBy: schema.conversations.createdBy,
          createdAt: schema.conversations.createdAt,
          groupRevision: schema.conversations.groupRevision,
          disappearingTtlSec: schema.conversations.disappearingTtlSec,
          pendingCount: sql<number>`(SELECT count(*) FROM group_requests q
            JOIN group_invites i ON i.conversation_id=q.conversation_id
            WHERE q.conversation_id=conversations.id AND q.status='pending' AND i.expires_at>${Date.now()})`,
        }).from(schema.conversations).where(inArray(schema.conversations.id, convoIds)),
    convoIds.length === 0
      ? Promise.resolve([] as (typeof schema.conversationMembers.$inferSelect)[])
      : db
          .select()
          .from(schema.conversationMembers)
          .where(inArray(schema.conversationMembers.conversationId, convoIds)),
  ]);

  const membersByConvo = new Map<string, typeof allMembers>();
  for (const row of allMembers) {
    const list = membersByConvo.get(row.conversationId) ?? [];
    list.push(row);
    membersByConvo.set(row.conversationId, list);
  }

  const peerIds = [...new Set(allMembers
    .filter((m) => m.role !== "subscriber")
    .map((m) => m.userId).filter((id) => id !== userId))];
  const peerUsers =
    peerIds.length === 0
      ? []
      : await db
          .select({
            id: schema.users.id,
            uid: schema.users.uid,
            nicknameCt: schema.users.nicknameCt,
            privacyJson: schema.users.privacyJson,
          })
          .from(schema.users)
          .where(inArray(schema.users.id, peerIds));

  const peerLabelEntries = await Promise.all(
    peerUsers.map(async (u) => {
      const nickname = await openField(c.env, u.id, "nickname", u.nicknameCt);
      return [u.id, { userId: u.id, uid: u.uid, nickname }] as const;
    }),
  );
  const peerLabelById = new Map(peerLabelEntries);

  const privacyById = new Map(
    peerUsers.map((u) => {
      try {
        return [u.id, privacySettingsSchema.parse(JSON.parse(u.privacyJson))] as const;
      } catch {
        return [u.id, privacySettingsSchema.parse({})] as const;
      }
    }),
  );

  function peerLastReadFast(members: MemberRow[]): number | null {
    const peers = members.filter((m) => m.userId !== userId);
    if (peers.length === 0) return null;
    let max = 0;
    for (const p of peers) {
      const privacy = privacyById.get(p.userId) ?? privacySettingsSchema.parse({});
      if (!privacy.shareReadReceipts) continue;
      const at = p.lastReadAt ?? 0;
      if (at > max) max = at;
    }
    return max > 0 ? max : null;
  }

  const conversations = [];
  for (const convo of convos) {
    const m = membershipByConvo.get(convo.id);
    if (!m) continue;
    const all = membersByConvo.get(convo.id) ?? [];
    const members = convo.kind === "channel" && m.role !== "owner"
      ? all.filter((row) => row.userId === userId || row.role === "owner")
      : all;
    const peerUserIds = members.map((row) => row.userId).filter((id) => id !== userId);
    conversations.push({
      id: convo.id,
      kind: convo.kind,
      title: convo.title,
      disappearingTtlSec: convo.disappearingTtlSec,
      createdBy: convo.createdBy,
      createdAt: convo.createdAt,
      group: convo.kind === "group" ? {
        revision: convo.groupRevision,
        pendingCount: m.role === "owner" || m.role === "admin" ? convo.pendingCount : undefined,
        members: members.map(({ userId, role, mutedUntil }) => ({ userId, role, mutedUntil })),
      } : undefined,
      memberIds: members.map((row) => row.userId),
      peerUserIds,
      peers: peerUserIds
        .map((id) => peerLabelById.get(id))
        .filter((p): p is { userId: string; uid: string; nickname: string | null } => Boolean(p)),
      unreadCount: unreadByConvo.get(convo.id) ?? 0,
      lastMessageAt: Math.max(m.joinedAt, lastAtByConvo.get(convo.id) ?? convo.createdAt),
      channelRevision: convo.kind === "channel" ? convo.groupRevision : undefined,
      subscriberCount: convo.kind === "channel" ? all.length - 1 : undefined,
      peerLastReadAt: convo.kind === "channel" ? null : peerLastReadFast(members),
      membership: {
        id: m.id,
        role: m.role,
        joinedAt: m.joinedAt,
        archived: m.archived,
        lastReadAt: m.lastReadAt ?? null,
      },
    });
  }
  conversations.sort((a, b) => (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt));
  return c.json({ conversations });
});

/** Mark a conversation as read up to `at` (default: now). Clears chat badge for that thread. */
chatRoutes.post("/conversations/:id/read", async (c) => {
  const conversationId = c.req.param("id");
  const body = z
    .object({ at: z.number().int().positive().optional() })
    .parse(await c.req.json().catch(() => ({})));
  const db = drizzle(c.env.DB, { schema });
  const userId = c.get("userId");
  const member = (
    await db
      .select()
      .from(schema.conversationMembers)
      .where(
        and(
          eq(schema.conversationMembers.conversationId, conversationId),
          eq(schema.conversationMembers.userId, userId),
        ),
      )
      .limit(1)
  )[0];
  if (!member) return c.json({ error: "forbidden" }, 403);
  // Other devices and delayed retries must never rewind the shared cursor.
  const now = Date.now();
  const at = Math.min(body.at ?? now, now);
  const [updated] = await db
    .update(schema.conversationMembers)
    .set({ lastReadAt: sql`max(coalesce(${schema.conversationMembers.lastReadAt}, 0), ${at})` })
    .where(eq(schema.conversationMembers.id, member.id))
    .returning({ lastReadAt: schema.conversationMembers.lastReadAt });
  return c.json({ ok: true, lastReadAt: updated?.lastReadAt ?? at });
});

const patchConvoSchema = z.object({
  disappearingTtlSec: z.number().int().positive().nullable().optional(),
  archived: z.boolean().optional(),
});

chatRoutes.patch("/conversations/:id", async (c) => {
  const body = patchConvoSchema.parse(await c.req.json());
  const conversationId = c.req.param("id");
  const db = drizzle(c.env.DB, { schema });
  const userId = c.get("userId");

  const member = (
    await db
      .select()
      .from(schema.conversationMembers)
      .where(
        and(
          eq(schema.conversationMembers.conversationId, conversationId),
          eq(schema.conversationMembers.userId, userId),
        ),
      )
      .limit(1)
  )[0];
  if (!member) return c.json({ error: "forbidden" }, 403);

  // TTL is owner-only; archive is per-member (hide from own inbox).
  if (body.disappearingTtlSec !== undefined) {
    if (member.role !== "owner") return c.json({ error: "forbidden" }, 403);
    const changed = await db
      .update(schema.conversations)
      .set({ disappearingTtlSec: body.disappearingTtlSec })
      .where(and(eq(schema.conversations.id, conversationId),
        sql`EXISTS (SELECT 1 FROM conversation_members WHERE id=${member.id} AND role='owner')`))
      .returning({ id: schema.conversations.id });
    if (!changed.length) return c.json({ error: "forbidden" }, 403);
  }
  if (body.archived !== undefined) {
    await db
      .update(schema.conversationMembers)
      .set({ archived: body.archived })
      .where(eq(schema.conversationMembers.id, member.id));
  }

  const convo = (
    await db
      .select()
      .from(schema.conversations)
      .where(eq(schema.conversations.id, conversationId))
      .limit(1)
  )[0];
  const updatedMember = (
    await db
      .select()
      .from(schema.conversationMembers)
      .where(eq(schema.conversationMembers.id, member.id))
      .limit(1)
  )[0];

  return c.json({
    id: conversationId,
    disappearingTtlSec: convo?.disappearingTtlSec ?? null,
    membership: {
      id: updatedMember?.id ?? member.id,
      role: updatedMember?.role ?? member.role,
      archived: updatedMember?.archived ?? member.archived,
    },
  });
});

chatRoutes.post("/conversations/:id/watch", async (c) => {
  const rooms = c.env.CHAT_UPDATES;
  if (!rooms) return c.json({ error: "unavailable" }, 503);
  const user = c.get("userId");
  const id = c.req.param("id");
  const rl = await enforceRateLimit(c.env.DB, `chat:watch:${user}`, 60, 60000);
  if (!rl.ok) return c.json({ error: "rate_limited" }, 429);
  const lookup = c.env.DB.prepare(
    "SELECT id FROM conversation_members WHERE conversation_id=? AND user_id=?",
  ).bind(id, user);
  const membership = await lookup.first<string>("id");
  if (!membership) return c.json({ error: "forbidden" }, 403);
  const ticket = await rooms.get(rooms.idFromName(id)).fetch("https://updates/ticket", {
    headers: { "X-Membership": membership },
  });
  // A removal may have committed and invalidated tickets during issuance.
  if (membership !== await lookup.first<string>("id")) return c.json({ error: "forbidden" }, 403);
  return ticket;
});

chatRoutes.post("/conversations/:id/messages", async (c) =>
  postMessage(c, c.req.param("id"), sendMessageSchema.parse(await c.req.json())),
);
async function postMessage(
  c: Context<{ Bindings: Env; Variables: AuthVars }>,
  conversationId: string,
  body: z.infer<typeof sendMessageSchema>,
  background?: BackgroundPost,
) {
  const rl = await enforceRateLimit(c.env.DB, `chat:msgsend:${c.get("userId")}`, 60, 60_000);
  if (!rl.ok) {
    return c.json({ error: "rate_limited", retryAfterSec: rl.retryAfterSec }, 429);
  }

  const db = drizzle(c.env.DB, { schema });
  const member = (
    await db
      .select()
      .from(schema.conversationMembers)
      .where(
        and(
          eq(schema.conversationMembers.conversationId, conversationId),
          eq(schema.conversationMembers.userId, c.get("userId")),
        ),
      )
      .limit(1)
  )[0];
  if (!member) return c.json({ error: "forbidden" }, 403);

  const convo = (
    await db
      .select()
      .from(schema.conversations)
      .where(eq(schema.conversations.id, conversationId))
      .limit(1)
  )[0];
  if (convo?.kind === "channel") {
    if (!canPublish(member.role)) return c.json({ error: "forbidden" }, 403);
    if (body.ratchetHeader !== "group-fanout:v1" || body.contentType !== "msg")
      return c.json({ error: "invalid_channel_post" }, 400);
  }
  if (convo?.kind === "dm") {
    const selfId = c.get("userId");
    const members = await db
      .select()
      .from(schema.conversationMembers)
      .where(eq(schema.conversationMembers.conversationId, conversationId));
    const peer = members.map((m) => m.userId).find((id) => id !== selfId);
    if (peer && !(await areFriends(db, selfId, peer))) {
      return c.json({ error: "friends_required" }, 403);
    }
  }
  if (background) {
    // Disappearing messages and channels requiring a fresh directory stay
    // in the foreground queue. Never rebuild an audience in a background job.
    if (!convo || convo.disappearingTtlSec || (convo.kind !== "dm" && convo.kind !== "group"))
      return c.json({ error: "audience_changed" }, 409);
    const peers = await db
      .select({ id: schema.conversationMembers.userId })
      .from(schema.conversationMembers)
      .where(eq(schema.conversationMembers.conversationId, conversationId));
    const recipients = peers.map((p) => p.id).filter((id) => id !== member.userId);
    if (
      !recipients.length ||
      voiceAudience({
        ...convo,
        membership: member,
        peerUserIds: recipients,
        group: convo.kind === "group" ? { revision: convo.groupRevision } : undefined,
      }) !== background.audience ||
      (convo.kind === "group" && !matchesGroupAudience(body, member.userId, recipients))
    )
      return c.json({ error: "audience_changed" }, 409);
    if ((member.mutedUntil ?? 0) > Date.now()) return c.json({ error: "group_muted" }, 403);
    if (background.media) {
      if (!c.env.MEDIA) return c.json({ error: "media_unavailable" }, 503);
      let bytes: Uint8Array;
      try {
        bytes = Uint8Array.from(atob(background.media), (ch) => ch.charCodeAt(0));
      } catch {
        return c.json({ error: "invalid_media" }, 400);
      }
      const key = "media/" + member.userId + "/" + background.requestId;
      await c.env.MEDIA.put(key, bytes, {
        onlyIf: { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: "application/octet-stream" },
      });
    }
  }
  const expiresAt =
    body.expiresAt ??
    (convo?.disappearingTtlSec ? Date.now() + convo.disappearingTtlSec * 1000 : undefined);

  // Bound the public message ID to the authenticated sender and thread.
  // A unique primary key resolves concurrent retries in a single insert.
  let id: string;
  if (body.requestId) {
    const scope = JSON.stringify([c.get("userId"), conversationId, body.requestId]);
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope));
    id = "msg_" + Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
  } else {
    id = createId("msg");
  }
  const createdAt = Date.now();
  let rejection = "group_changed";
  const insert = async () => {
    if (convo?.kind === "group" || convo?.kind === "channel") {
      if (convo.kind === "channel") rejection = "channel_changed";
      const roster = await db
        .select()
        .from(schema.conversationMembers)
        .where(eq(schema.conversationMembers.conversationId, conversationId));
      const sender = roster.find((row) => row.id === member.id);
      const peers = roster.filter((row) => row.id !== member.id).map((row) => row.userId);
      if (!sender || (convo.kind === "channel" && !canPublish(sender.role))) return 0;
      if ((sender.mutedUntil ?? 0) > createdAt) {
        rejection = "group_muted";
        return 0;
      }
      if (!matchesGroupAudience(body, sender.userId, peers)) return 0;

      // Check the revision again at insertion, not just when reading the roster.
      // A conflicting membership change cannot race a stale recipient list into D1.
      const result = await c.env.DB.prepare(
        `INSERT INTO messages
        (id,conversation_id,sender_device_id,ratchet_header,ciphertext,content_type,created_at,expires_at)
        SELECT ?,?,?,?,?,?,?,? FROM conversations WHERE id=? AND kind=? AND group_revision=?
        ON CONFLICT(id) DO NOTHING`,
      )
        .bind(
          id,
          conversationId,
          c.get("deviceId"),
          body.ratchetHeader,
          body.ciphertext,
          body.contentType,
          createdAt,
          expiresAt ?? null,
          conversationId,
          convo.kind,
          convo.groupRevision,
        )
        .run();
      return result.meta.changes;
    }
    const result = await db
      .insert(schema.messages)
      .values({
        id,
        conversationId,
        senderDeviceId: c.get("deviceId"),
        ratchetHeader: body.ratchetHeader,
        ciphertext: body.ciphertext,
        contentType: body.contentType,
        createdAt,
        expiresAt,
      })
      .onConflictDoNothing({ target: schema.messages.id })
      .returning({ id: schema.messages.id });
    return result.length;
  };
  if (!(await insert())) {
    // A lost acknowledgement can be recovered after a mute or roster change.
    // This returns the old receipt only. No additional message is published.
    const [original] = await db
      .select({
        id: schema.messages.id,
        createdAt: schema.messages.createdAt,
        expiresAt: schema.messages.expiresAt,
      })
      .from(schema.messages)
      .where(and(eq(schema.messages.id, id), eq(schema.messages.conversationId, conversationId)))
      .limit(1);
    if (!original && (convo?.kind === "group" || convo?.kind === "channel")) {
      return c.json({ error: rejection }, rejection === "group_muted" ? 403 : 409);
    }
    if (!original) return c.json({ error: "message_unavailable" }, 409);
    return c.json(original);
  }
  // Delivery is durable in D1. A notification failure must never cause a resend.
  notifyConversation(c, conversationId);
  if (body.contentType === "msg" && c.env.CHAT_UPDATES)
    c.executionCtx.waitUntil(
      directMessage(c.env, conversationId, member.userId, createdAt).catch(() =>
        console.warn("Direct message delivery unavailable"),
      ),
    );
  return c.json({ id, createdAt, expiresAt }, 201);
}
chatRoutes.get("/conversations/:id/messages", async (c) => {
  const conversationId = c.req.param("id");
  const db = drizzle(c.env.DB, { schema });
  const member = (
    await db
      .select({
        id: schema.conversationMembers.id,
        userId: schema.conversationMembers.userId,
        role: schema.conversationMembers.role,
        lastReadAt: schema.conversationMembers.lastReadAt,
        kind: schema.conversations.kind,
        joinedAt: schema.conversationMembers.joinedAt,
        groupRevision: schema.conversations.groupRevision,
        boardRevision: schema.conversations.boardRevision,
        messageRevision: schema.conversations.messageRevision,
      })
      .from(schema.conversationMembers)
      .innerJoin(schema.conversations, eq(schema.conversations.id, schema.conversationMembers.conversationId))
      .where(
        and(
          eq(schema.conversationMembers.conversationId, conversationId),
          eq(schema.conversationMembers.userId, c.get("userId")),
        ),
      )
      .limit(1)
  )[0];
  if (!member) return c.json({ error: "forbidden" }, 403);

  const rl = await enforceRateLimit(c.env.DB, `chat:msgget:${c.get("userId")}`, 120, 60_000);
  if (!rl.ok) {
    return c.json({ error: "rate_limited", retryAfterSec: rl.retryAfterSec }, 429);
  }

  const now = Date.now();
  // Batch-expire disappearing messages for this thread (avoid N+1 updates on poll).
  await db
    .update(schema.messages)
    .set({ tombstoned: true, ratchetHeader: "", ciphertext: "" })
    .where(
      and(
        eq(schema.messages.conversationId, conversationId),
        eq(schema.messages.tombstoned, false),
        lte(schema.messages.expiresAt, now),
      ),
    );

  const before = Number(c.req.query("before") ?? 0);
  const beforeId = c.req.query("beforeId");
  const afterId = c.req.query("afterId");
  const afterRaw = Number(c.req.query("after") ?? "0");
  if (
    !Number.isSafeInteger(before) ||
    before < 0 ||
    !Number.isSafeInteger(afterRaw) ||
    afterRaw < 0 ||
    (before && afterRaw)
  ) {
    return c.json({ error: "invalid_cursor" }, 400);
  }
  const after = afterRaw;
  const limitRaw = Number(c.req.query("limit") ?? "100");
  const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(200, Math.floor(limitRaw)) : 100;
  const filters = [
    eq(schema.messages.conversationId, conversationId),
    eq(schema.messages.tombstoned, false),
  ];
  if (member.kind === "group" || member.kind === "channel") {
    filters.push(gt(schema.messages.createdAt, member.joinedAt));
    filters.push(sql`EXISTS (SELECT 1 FROM conversation_members WHERE id=${member.id})`);
  }
  const since = Number(c.req.query("sinceChange")??-1);
  if (!Number.isSafeInteger(since) || since < -1) return c.json({error:"invalid_cursor"},400);
  const changed = since>=0 && since<member.messageRevision && !before
    ? await db.select().from(schema.messages).where(and(...filters,gt(schema.messages.changeSeq,since)))
        .orderBy(asc(schema.messages.changeSeq)).limit(100) : [];
  const revision = changed.length===100 ? changed[99]!.changeSeq : member.messageRevision;

  // Timestamp alone is ambiguous for simultaneous messages. Legacy clients
  // can still use a bare timestamp for strictly earlier/later pages.
  const { createdAt, id } = schema.messages;
  if (before > 0) {
    const older = lt(createdAt, before);
    filters.push(beforeId ? or(older, and(eq(createdAt, before), lt(id, beforeId)))! : older);
  }
  if (after > 0) {
    const newer = gt(createdAt, after);
    filters.push(afterId ? or(newer, and(eq(createdAt, after), gt(id, afterId)))! : newer);
  }

  // Incremental: oldest-first after cursor. Full: newest page, then reverse for UI order.
  const page = await db
    .select()
    .from(schema.messages)
    .where(and(...filters))
    .orderBy(after > 0 ? asc(createdAt) : desc(createdAt), after > 0 ? asc(id) : desc(id))
    .limit(limit + 1);
  const hasMore = page.length > limit;
  const rows = page.slice(0, limit);
  if (!after) rows.reverse();

  // Resolve sender user ids so clients can mark "mine" across devices.
  const combined = [...rows,...changed];
  const reactions = await reactionsFor(c.env.DB,combined.map(m=>m.id),member.userId);
  const senderDeviceIds = Array.from(new Set(combined.map((m) => m.senderDeviceId)));
  const senderDevices =
    senderDeviceIds.length > 0
      ? await db
          .select({ id: schema.devices.id, userId: schema.devices.userId })
          .from(schema.devices)
          .where(inArray(schema.devices.id, senderDeviceIds))
      : [];
  const senderUserByDevice = new Map(senderDevices.map((d) => [d.id, d.userId]));

  // Only expose the subscriber's own delivery envelope, never the audience list.
  const present = (m: typeof schema.messages.$inferSelect) => {
    const mine = senderUserByDevice.get(m.senderDeviceId) === member.userId;
    const restricted = member.kind === "channel" && member.role !== "owner" &&
      !(mine && canPublish(member.role));
    const ciphertext = restricted && !m.recalledAt
      ? mine ? "" : subscriberEnvelope(m.ciphertext, member.userId)
      : m.ciphertext;
    if (ciphertext === null) return [];
    return [{
      id: m.id,
      senderDeviceId: m.senderDeviceId,
      senderUserId: senderUserByDevice.get(m.senderDeviceId) ?? null,
      ratchetHeader: m.ratchetHeader,
      ciphertext,
      editedAt:m.editedAt,
      recalledAt:m.recalledAt,
      changeSeq:m.changeSeq,
      reactions:reactions.get(m.id)??[],
      contentType: m.contentType,
      createdAt: m.createdAt,
      expiresAt: m.expiresAt,
    }];
  };
  const live = rows.flatMap(present);

  // Mark read only when something newer than the stored cursor arrived.
  // Idle polls used to write last_read_at every few seconds.
  const newest = live.reduce((max, m) => Math.max(max, m.createdAt), 0);
  let lastReadAt = member.lastReadAt ?? 0;
  // Legacy clients rely on implicit reads. Viewport-aware clients acknowledge separately.
  if (!before && c.req.query("read") !== "manual" && newest > lastReadAt) {
    lastReadAt = newest;
    await db
      .update(schema.conversationMembers)
      .set({
        lastReadAt: sql`max(coalesce(${schema.conversationMembers.lastReadAt}, 0), ${lastReadAt})`,
      })
      .where(eq(schema.conversationMembers.id, member.id));
  }

  const cm = schema.conversationMembers;
  let subscriberCount: number | undefined;
  let peerLastReadAt: number | null = null;
  if (member.kind === "channel") {
    const [count] = await db.select({ n: sql<number>`count(*)` }).from(cm)
      .where(and(eq(cm.conversationId, conversationId), sql`${cm.role}<>'owner'`));
    subscriberCount = count?.n ?? 0;
  } else {
    const members = await db.select({ userId: cm.userId, lastReadAt: cm.lastReadAt })
      .from(cm).where(eq(cm.conversationId, conversationId));
    peerLastReadAt = await sharedPeerLastReadAt(db, members, c.get("userId"));
  }

  return c.json({ messages: live, updates:changed.flatMap(present), messageRevision:revision,
    channelRevision: member.kind==="channel"?member.groupRevision:undefined,
    lastReadAt, peerLastReadAt, subscriberCount, hasMore,
    boardRevision: member.kind === "group" || member.kind === "channel" ? member.boardRevision : undefined,
    groupRevision: member.kind === "group" ? member.groupRevision : undefined });
});

const favoriteSchema = z.object({
  messageId: z.string().min(1),
  ciphertext: z.string().min(1),
  iv: z.string().min(1),
});

chatRoutes.post("/favorites", async (c) => {
  const body = favoriteSchema.parse(await c.req.json());
  const db = drizzle(c.env.DB, { schema });
  const userId = c.get("userId");
  const existing = await db
    .select({ id: schema.messageFavorites.id })
    .from(schema.messageFavorites)
    .where(
      and(
        eq(schema.messageFavorites.userId, userId),
        eq(schema.messageFavorites.messageId, body.messageId),
      ),
    )
    .limit(1);
  if (existing[0]) {
    return c.json({ id: existing[0].id, already: true });
  }
  const id = createId("fav");
  await db.insert(schema.messageFavorites).values({
    id,
    userId,
    messageId: body.messageId,
    ciphertext: body.ciphertext,
    iv: body.iv,
    createdAt: Date.now(),
  });
  return c.json({ id }, 201);
});

chatRoutes.get("/favorites", async (c) => {
  const db = drizzle(c.env.DB, { schema });
  const rows = await db
    .select()
    .from(schema.messageFavorites)
    .where(eq(schema.messageFavorites.userId, c.get("userId")));
  return c.json({
    favorites: rows.map((f) => ({
      id: f.id,
      messageId: f.messageId,
      ciphertext: f.ciphertext,
      iv: f.iv,
      createdAt: f.createdAt,
    })),
  });
});

/** Remove a favorite by the underlying chat message id (toggle / archive list). */
chatRoutes.delete("/favorites/:messageId", async (c) => {
  const messageId = c.req.param("messageId");
  if (!messageId) return c.json({ error: "missing_message_id" }, 400);
  const db = drizzle(c.env.DB, { schema });
  const userId = c.get("userId");
  const deleted = await db
    .delete(schema.messageFavorites)
    .where(
      and(eq(schema.messageFavorites.userId, userId), eq(schema.messageFavorites.messageId, messageId)),
    )
    .returning({ id: schema.messageFavorites.id });
  return c.json({ ok: true, removed: deleted.length });
});

chatRoutes.post("/calls", async (c) => {
  const rl = await enforceRateLimit(c.env.DB, `chat:calls:${c.get("userId")}`, 20, 60_000);
  if (!rl.ok) {
    return c.json({ error: "rate_limited", retryAfterSec: rl.retryAfterSec }, 429);
  }
  const body = z
    .object({ conversationId: z.string(), callId: z.string().optional() })
    .parse(await c.req.json());
  const db = drizzle(c.env.DB, { schema });
  const userId = c.get("userId");
  if (!(await isConversationMember(db, body.conversationId, userId))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const convo = (
    await db
      .select()
      .from(schema.conversations)
      .where(eq(schema.conversations.id, body.conversationId))
      .limit(1)
  )[0];
  if (convo?.kind === "channel") return c.json({ error: "forbidden" }, 403);
  const maxPeers = convo?.kind === "dm" ? CALL_MAX_PEERS_DM : CALL_MAX_PEERS_GROUP;
  // Deterministic unguessable room (HMAC) so both peers join the same DO after authz.
  const callId = await mintCallId(c.env, body.conversationId);
  if (body.callId && body.callId !== callId) {
    return c.json({ error: "call_id_mismatch" }, 400);
  }
  const id = c.env.CALL_ROOM.idFromName(callId);
  const stub = c.env.CALL_ROOM.get(id);
  const url = new URL(c.req.url);
  url.pathname = `/room/${callId}`;
  url.searchParams.set("conversationId", body.conversationId);
  url.searchParams.set("userId", userId);
  url.searchParams.set("maxPeers", String(maxPeers));
  return c.json({
    callId,
    maxPeers,
    signalingPath: `/v1/calls/${callId}/ws`,
    note: "Media is P2P WebRTC after signaling; TURN credentials minted separately.",
    doId: id.toString(),
    probe: await (await stub.fetch(url)).json(),
  });
});
