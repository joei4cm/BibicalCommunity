import type { Env } from "../env";
import { readPrivacy } from "./privacy-policy";

// One hibernating socket per device registration, never one per conversation.
// Only the Worker can call these Durable Object endpoints.
export function directRoom(env: Env, key: string) {
  const rooms = env.CHAT_UPDATES!;
  return rooms.get(rooms.idFromName("android-direct:" + key));
}

type Device = {
  destination: string;
  userId: string;
  privacy: string;
  call_key: string | null;
  messages: number;
  since: number;
  room: string | null;
  deadline: number | null;
  video: number | null;
};

const active = `SELECT d.*, u.id AS userId,u.privacy_json AS privacy
  FROM android_direct d JOIN sessions s ON s.id=d.session_id
  JOIN users u ON u.id=s.user_id JOIN devices v ON v.id=s.device_id
  `;
const eligible = " WHERE u.tombstoned=0 AND v.revoked=0 AND s.expires_at>?";

export function directDevice(env: Env, key: string) {
  return env.DB.prepare(active + eligible + " AND d.destination=?")
    .bind(Date.now(), key)
    .first<Device>();
}

async function send(env: Env, key: string, data: object) {
  await directRoom(env, key).fetch("https://updates/direct-event", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function disconnect(env: Env, key?: string) {
  if (key && env.CHAT_UPDATES) await directRoom(env, key).fetch("https://updates/direct-close");
}

function ring(room: string, deadline: number, video: boolean, ended = false) {
  return {
    kind: ended ? "call-ended" : "incoming-call",
    conversationId: room,
    expires: String(deadline),
    video: String(video),
    systemCall: "1",
  };
}

// Read after subscribing, so events racing the initial snapshot are either
// replayed or delivered live. The device deduplicates both paths.
export async function snapshot(env: Env, key: string) {
  const d = await directDevice(env, key);
  if (!d) return null;
  const prefs = readPrivacy(d.privacy);
  const events: object[] = [];
  if (prefs?.notifyCalls && d.call_key && d.room && d.deadline && d.deadline > Date.now()) {
    const member = await env.DB.prepare(
      "SELECT 1 FROM conversation_members WHERE user_id=? AND conversation_id=? AND archived=0",
    )
      .bind(d.userId, d.room)
      .first();
    if (member) events.push(ring(d.room, d.deadline, !!d.video, d.video === null));
  }
  if (prefs?.notifyMessages && d.messages) {
    const row = await env.DB.prepare(
      `SELECT MAX(m.created_at) AS at FROM messages m
        JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=?
        JOIN devices v ON v.id=m.sender_device_id
        WHERE cm.archived=0 AND m.tombstoned=0 AND m.recalled_at IS NULL AND v.user_id<>?
        AND m.content_type='msg' AND (m.expires_at IS NULL OR m.expires_at>?)
        AND m.created_at>MAX(?,IFNULL(cm.last_read_at,0))`,
    )
      .bind(d.userId, d.userId, Date.now(), d.since)
      .first<{ at: number | null }>();
    if (row?.at) events.push({ kind: "message", at: row.at });
  }
  return events;
}

async function recipients(env: Env, room: string, sender: string, calls: boolean, at: number) {
  const filter = calls
    ? " AND d.call_key IS NOT NULL AND c.kind='dm'"
    : " AND d.messages=1 AND d.since<? AND IFNULL(m.last_read_at,0)<?";
  const rows = await env.DB.prepare(
    active +
      `
    JOIN conversation_members m ON m.user_id=u.id
    JOIN conversations c ON c.id=m.conversation_id
    ${eligible} AND u.id<>? AND m.conversation_id=? AND m.archived=0 ${filter}
    AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?)`,
  )
    .bind(Date.now(), sender, room, ...(calls ? [] : [at, at]), room, sender)
    .all<Device>();
  return rows.results.filter(
    (d) => readPrivacy(d.privacy)?.[calls ? "notifyCalls" : "notifyMessages"],
  );
}

export async function directMessage(env: Env, room: string, sender: string, at: number) {
  if (!env.CHAT_UPDATES) return;
  const list = await recipients(env, room, sender, false, at);
  // Bound simultaneous subrequests, including for large channels.
  for (let i = 0; i < list.length; i += 12) {
    await Promise.allSettled(
      list.slice(i, i + 12).map((d) => send(env, d.destination, { kind: "message", at })),
    );
  }
}

export async function directCall(
  env: Env,
  room: string,
  sender: string,
  deadline: number,
  lifecycle: { signal: AbortSignal; video?: boolean; waitUntil: (p: Promise<unknown>) => void },
) {
  const list = await recipients(env, room, sender, true, deadline);
  await Promise.allSettled(
    list.map(async ({ destination: key }) => {
      if (lifecycle.signal.aborted || Date.now() >= deadline) return;
      const saved = await env.DB.prepare(
        `UPDATE android_direct SET room=?,deadline=?,video=?
      WHERE destination=? AND call_key IS NOT NULL AND (deadline IS NULL OR deadline<?)`,
      )
        .bind(room, deadline, Number(!!lifecycle.video), key, deadline)
        .run();
      if (!saved.meta.changes) return;
      const end = async () => {
        await env.DB.prepare(
          "UPDATE android_direct SET video=NULL WHERE destination=? AND deadline=?",
        )
          .bind(key, deadline)
          .run();
        if (Date.now() < deadline) await send(env, key, ring(room, deadline, false, true));
      };
      if (lifecycle.signal.aborted) return end();
      lifecycle.signal.addEventListener("abort", () => lifecycle.waitUntil(end().catch(() => {})), {
        once: true,
      });
      await send(env, key, ring(room, deadline, !!lifecycle.video));
    }),
  );
}
