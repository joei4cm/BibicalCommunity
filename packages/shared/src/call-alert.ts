// A push only prioritizes a room. The authenticated ring is still required.
export function callAlertRoom(data?: Record<string, unknown>, now = Date.now()) {
  const expires = Number(data?.expires);
  return data?.kind === "incoming-call" &&
    typeof data.conversationId === "string" &&
    /^[\w-]{1,100}$/.test(data.conversationId) &&
    Number.isFinite(expires) &&
    expires > now
    ? data.conversationId
    : null;
}

export function callAlertHandler(wake: (room: string) => void) {
  const seen = new Map<string, number>();
  return (data?: Record<string, unknown>) => {
    const now = Date.now();
    const room = callAlertRoom(data, now);
    if (!room) return;
    for (const [key, expires] of seen) if (expires <= now) seen.delete(key);
    const expires = Number(data?.expires);
    if ((seen.get(room) ?? 0) >= expires) return;
    seen.set(room, expires);
    wake(room);
  };
}
