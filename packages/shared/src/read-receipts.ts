/** WhatsApp / Telegram style: single tick = sent, double = peer has read. */
export function messageReceiptState(
  createdAt: number,
  peerLastReadAt: number | null | undefined,
): "sent" | "read" {
  if (peerLastReadAt != null && peerLastReadAt >= createdAt) return "read";
  return "sent";
}

/** Match badge eligibility on the server. Local echoes never advance a read cursor. */
type ReceiptRow = {
  id: string;
  createdAt: number;
  senderUserId?: string | null;
  contentType?: string;
  expiresAt: number | null;
  recalledAt?: number | null;
};
export function unreadMessages<T extends ReceiptRow>(
  rows: readonly T[],
  self: string | null,
  through: number,
  now: number,
) {
  return rows.filter(
    (m) =>
      self &&
      m.senderUserId !== self &&
      m.createdAt > through &&
      !m.id.startsWith("temp_") &&
      !m.recalledAt &&
      m.contentType === "msg" &&
      (m.expiresAt == null || m.expiresAt > now),
  );
}

export function chatMatches(query: string, fields: (string | null | undefined)[]) {
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase();
  const terms = normalize(query).trim().split(/\s+/);
  if (!terms[0]) return true;
  const haystack = normalize(fields.join(" "));
  return terms.every((term) => haystack.includes(term));
}
