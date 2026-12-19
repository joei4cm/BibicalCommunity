import type { CallEvent, ChatPayload } from "./chat-payload";

export type EndReason = "local-hangup" | "peer-hangup" | "peer-declined";

export function callOutcome(
  role: "caller" | "callee" | null,
  connected: boolean,
  reason: EndReason,
): CallEvent {
  if (connected) return "ended";
  if (reason === "peer-declined") return "declined";
  if (reason === "local-hangup") return role === "caller" ? "canceled" : "declined";
  return "missed";
}

// Both endpoints can write an encrypted control message. A timeout must not
// hide an explicit decline or a completed call just because it decrypted first.
const priority = { missed: 0, canceled: 1, declined: 2, ended: 3 };
export function mergeCallRecords<T extends { payload: ChatPayload | null }>(rows: T[]): T[] {
  const best = new Map<string, T>();
  for (const row of rows) {
    const call = row.payload;
    if (call?.kind !== "call" || !call.callId) continue;
    const previous = best.get(call.callId)?.payload;
    if (
      previous?.kind !== "call" ||
      priority[call.event] > priority[previous.event] ||
      (call.event === "ended" && (call.durationSec ?? 0) > (previous.durationSec ?? 0))
    )
      best.set(call.callId, row);
  }
  return rows.filter(
    ({ payload: p }, index) =>
      p?.kind !== "call" || !p.callId || best.get(p.callId) === rows[index],
  );
}
