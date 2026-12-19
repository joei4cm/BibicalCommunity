import type { StoredChatMessage } from "./chat-local";

export type MessageCursor = Pick<StoredChatMessage, "createdAt" | "id">;

export function byMessageTime(a: MessageCursor, b: MessageCursor) {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
}

/** Reconcile a page with local sends, without cutting off older pages on refresh. */
export function mergeMessagePage(
  current: StoredChatMessage[],
  incoming: StoredChatMessage[],
  kind: "initial" | "older" | "refresh" | "incremental",
  hasMore: boolean,
  startedWith: Set<string>,
  now: number,
) {
  const rows = new Map(incoming.map((m) => [m.id, m]));
  const echoes = new Set(incoming.map((m) => m.ciphertext));
  for (const m of current) {
    if (rows.has(m.id)) continue;
    if (m.id.startsWith("temp_")) {
      if (!echoes.has(m.ciphertext)) rows.set(m.id, m);
      continue;
    }
    const outsideWindow =
      kind === "older" ||
      kind === "incremental" ||
      (kind === "refresh" && hasMore && incoming[0] && byMessageTime(m, incoming[0]) < 0);
    if (outsideWindow || !startedWith.has(m.id)) rows.set(m.id, m);
  }
  return [...rows.values()].filter((m) => m.expiresAt == null || m.expiresAt > now).sort(byMessageTime);
}
