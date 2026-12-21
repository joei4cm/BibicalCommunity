import { Hono } from "hono";
import { z } from "zod";
import { createId, mayManageGroup, type GroupBoard, type GroupPreview } from "@logoshome/shared";
import type { Env } from "../env";
import type { AuthVars } from "../middleware/auth";
import { randomToken, sha256Hex } from "../services/crypto";
import { openField, sealField } from "../services/field-crypto";
import { enforceRateLimit } from "../services/rate-limit";
import { notifyConversation } from "./channels";

export const boardRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
for (const route of ["/group-invite", "/conversations/:id/board"])
  boardRoutes.use(route, async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  });

const invitation = z
  .object({ token: z.string().regex(/^[a-f0-9]{48}$/), apply: z.boolean().optional() })
  .strict();
boardRoutes.post("/group-invite", async (c) => {
  const user = c.get("userId");
  const input = invitation.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invite_invalid" }, 400);
  const { apply, token } = input.data;
  const db = c.env.DB;
  const guard = await enforceRateLimit(
    db,
    (apply ? "join:" : "preview:") + user,
    apply ? 12 : 60,
    60000,
  );
  if (!guard.ok) return c.json({ error: "rate_limited" }, 429);
  const hash = await sha256Hex(token);
  if (apply) {
    const id = createId("join");
    const now = Date.now();
    // Insert from the current unexpired link. Repeated requests are idempotent,
    // including after a decision. A replacement link starts a new queue.
    const [added, changed] = await db.batch<{ id: string }>([
      db
        .prepare(
          `INSERT INTO group_requests (id,conversation_id,user_id,created_at)
      SELECT ?,i.conversation_id,?,? FROM group_invites i JOIN conversations g ON g.id=i.conversation_id AND g.kind='group'
      WHERE i.token_hash=? AND i.expires_at>? AND NOT EXISTS
      (SELECT 1 FROM conversation_members WHERE conversation_id=i.conversation_id AND user_id=?)
      ON CONFLICT(conversation_id,user_id) DO NOTHING`,
        )
        .bind(id, user, now, hash, now, user),
      db
        .prepare(
          `UPDATE conversations SET board_revision=? WHERE id=
       (SELECT conversation_id FROM group_requests WHERE id=?) RETURNING id`,
        )
        .bind(crypto.randomUUID(), id),
    ]);
    if (added?.meta.changes && changed?.results[0])
      notifyConversation(c, String(changed.results[0].id));
  }
  const info = await db
    .prepare(
      `SELECT g.id,g.title,i.expires_at AS expiresAt,
    CASE WHEN m.id IS NOT NULL THEN 'joined'
         WHEN r.status='pending' THEN 'pending'
         WHEN r.id IS NOT NULL THEN 'declined' ELSE 'available' END as status
    FROM group_invites i JOIN conversations g ON g.id=i.conversation_id AND g.kind='group'
    LEFT JOIN conversation_members m ON m.conversation_id=g.id AND m.user_id=?
    LEFT JOIN group_requests r ON r.conversation_id=g.id AND r.user_id=?
    WHERE i.token_hash=? AND i.expires_at>?`,
    )
    .bind(user, user, hash, Date.now())
    .first<GroupPreview & { id: string }>();
  if (!info) return c.json({ error: "invite_invalid" }, 404);
  return c.json({
    title: info.title ?? "",
    expiresAt: info.expiresAt,
    status: info.status,
    conversationId: info.status === "joined" ? info.id : undefined,
  } satisfies GroupPreview);
});

const path = "/conversations/:id/board";
boardRoutes.get(path, async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const user = c.get("userId");
  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT g.board_revision AS revision,g.notice_ct AS notice,m.role,
    p.id AS pin,p.created_at AS createdAt,p.expires_at AS expiresAt,
    i.expires_at AS deadline,i.token_ct AS link
    FROM conversations g JOIN conversation_members m ON m.conversation_id=g.id AND m.user_id=?
    LEFT JOIN messages p ON p.id=g.pinned_id AND p.conversation_id=g.id
      AND p.content_type='msg' AND p.tombstoned=0 AND p.recalled_at IS NULL AND p.created_at>m.joined_at
      AND (p.expires_at IS NULL OR p.expires_at>?)
    LEFT JOIN group_invites i ON i.conversation_id=g.id AND i.expires_at>? AND (m.role='owner' OR (g.kind='group' AND m.role='admin'))
    WHERE g.kind IN ('group','channel') AND g.id=?`,
    )
    .bind(user, now, now, id)
    .first<{
      revision: string;
      notice: string | null;
      role: string;
      pin: string | null;
      createdAt: number;
      expiresAt: number | null;
      deadline: number;
      link: string | null;
    }>();
  if (!row) return c.json({ error: "forbidden" }, 403);
  const board: GroupBoard = {
    revision: row.revision,
    notice: (await openField(c.env, id, "notice", row.notice)) ?? "",
    pin: row.pin ? { id: row.pin, createdAt: row.createdAt, expiresAt: row.expiresAt } : null,
  };
  if (mayManageGroup(row.role) && row.link) {
    const token = await openField(c.env, id, "invite", row.link);
    if (token) board.invite = { token, expiresAt: row.deadline };
    const pending = await db
      .prepare(
        `SELECT r.id,u.uid,u.id AS userId,u.nickname_ct AS nickname,r.created_at AS createdAt
     FROM group_requests r JOIN users u ON u.id=r.user_id
     JOIN group_invites i ON i.conversation_id=r.conversation_id AND i.token_ct=?
     WHERE r.conversation_id=? AND r.status='pending' ORDER BY r.created_at LIMIT 100`,
      )
      .bind(row.link, id)
      .all<{
        id: string;
        uid: string;
        userId: string;
        nickname: string | null;
        createdAt: number;
      }>();
    board.requests = await Promise.all(
      pending.results.map(async (p) => ({
        id: p.id,
        uid: p.uid,
        nickname: await openField(c.env, p.userId, "nickname", p.nickname),
        createdAt: p.createdAt,
      })),
    );
  }
  return c.json(board);
});

const key = z.string().min(1).max(128);
const revision = { revision: key };
const edit = z.union([
  z
    .object({ ...revision, action: z.literal("notice"), text: z.string().trim().max(1000) })
    .strict(),
  z.object({ ...revision, action: z.literal("pin"), messageId: key.nullable() }).strict(),
  z
    .object({
      ...revision,
      action: z.literal("invite"),
      hours: z.union([z.literal(1), z.literal(24), z.literal(168)]),
    })
    .strict(),
  z.object({ ...revision, action: z.literal("revoke") }).strict(),
  z.object({ ...revision, action: z.enum(["approve", "decline"]), requestId: key }).strict(),
]);
boardRoutes.post(path, async (c) => {
  const id = c.req.param("id");
  const user = c.get("userId");
  const db = c.env.DB;
  const parsed = edit.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_group_change" }, 400);
  if (!(await enforceRateLimit(db, "board:" + user, 60, 60000)).ok)
    return c.json({ error: "rate_limited" }, 429);
  const data = parsed.data;
  const manager = await db
    .prepare(
      `SELECT m.id,m.joined_at AS joinedAt,m.role,g.kind FROM conversation_members m
    JOIN conversations g ON g.id=m.conversation_id
    WHERE g.id=? AND m.user_id=? AND (
      (g.kind='group' AND m.role IN ('owner','admin')) OR
      (g.kind='channel' AND m.role IN ('owner','publisher')))`,
    )
    .bind(id, user)
    .first<{ id: string; joinedAt: number; role: string; kind: string }>();
  if (!manager) return c.json({ error: "forbidden" }, 403);

  if (manager.kind === "channel") {
    if (
      data.action === "approve" ||
      data.action === "decline" ||
      (manager.role !== "owner" && data.action !== "notice" && data.action !== "pin")
    )
      return c.json({ error: "forbidden" }, 403);
  }

  // Each batch claims a new random revision under live authority. Dependent
  // writes only execute for the winner. An approval also advances the roster.
  const next = crypto.randomUUID();
  const won = "EXISTS (SELECT 1 FROM conversations WHERE id=? AND board_revision=?)";
  const claim = (
    fields: string,
    values: (string | null)[] = [],
    condition = "",
    args: (number | string)[] = [],
  ) =>
    db
      .prepare(
        `UPDATE conversations SET board_revision=? ${fields}
     WHERE id=? AND kind=? AND board_revision=? AND EXISTS
     (SELECT 1 FROM conversation_members WHERE id=? AND role=?) ${condition}`,
      )
      .bind(next, ...values, id, manager.kind, data.revision, manager.id, manager.role, ...args);
  const now = Date.now();
  const statements: D1PreparedStatement[] = [];
  if (data.action === "notice") {
    statements.push(
      claim(",notice_ct=?", [data.text ? await sealField(c.env, id, "notice", data.text) : null]),
    );
  } else if (data.action === "pin") {
    statements.push(
      claim(
        ",pinned_id=?",
        [data.messageId],
        data.messageId
          ? `AND EXISTS(SELECT 1 FROM messages WHERE id=? AND conversation_id=? AND content_type='msg'
       AND created_at>? AND tombstoned=0 AND recalled_at IS NULL AND (expires_at IS NULL OR expires_at>?))`
          : "",
        data.messageId ? [data.messageId, id, manager.joinedAt, now] : [],
      ),
    );
  } else if (data.action === "invite" || data.action === "revoke") {
    statements.push(
      claim(""),
      db
        .prepare("DELETE FROM group_requests WHERE conversation_id=? AND " + won)
        .bind(id, id, next),
      db.prepare("DELETE FROM group_invites WHERE conversation_id=? AND " + won).bind(id, id, next),
    );
    if (data.action === "invite") {
      const token = randomToken(24);
      statements.push(
        db
          .prepare(
            `INSERT INTO group_invites(conversation_id,token_hash,token_ct,expires_at)
        SELECT ?,?,?,? WHERE ${won}`,
          )
          .bind(
            id,
            await sha256Hex(token),
            await sealField(c.env, id, "invite", token),
            now + data.hours * 3600000,
            id,
            next,
          ),
      );
    }
  } else {
    const accept = data.action === "approve";
    statements.push(
      claim(
        accept ? ",group_revision=?" : "",
        accept ? [crypto.randomUUID()] : [],
        `AND EXISTS (SELECT 1 FROM group_requests r JOIN group_invites i ON i.conversation_id=r.conversation_id
        WHERE r.id=? AND r.status='pending' AND r.conversation_id=? AND i.expires_at>?
        AND NOT EXISTS(SELECT 1 FROM conversation_members m WHERE m.conversation_id=r.conversation_id AND m.user_id=r.user_id))`,
        [data.requestId, id, now],
      ),
    );
    if (accept)
      statements.push(
        db
          .prepare(
            `INSERT INTO conversation_members(id,conversation_id,user_id,role,joined_at,last_read_at)
       SELECT ?,conversation_id,user_id,'member',?,? FROM group_requests WHERE id=? AND ${won}`,
          )
          .bind(createId("cm"), now, now, data.requestId, id, next),
      );
    statements.push(
      db
        .prepare("UPDATE group_requests SET status=? WHERE id=? AND " + won)
        .bind(accept ? "approved" : "declined", data.requestId, id, next),
    );
  }
  const [result] = await db.batch(statements);
  if (!result?.meta.changes) return c.json({ error: "group_changed" }, 409);
  notifyConversation(c, id);
  return c.json({ revision: next });
});
