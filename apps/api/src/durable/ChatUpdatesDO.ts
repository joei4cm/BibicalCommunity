import { randomToken } from "../services/crypto";

// One hibernating room per conversation. Only the Worker can publish, after a
// successful insert. Never relay client frames, identities, receipts or bodies.
export class ChatUpdatesDO implements DurableObject {
  private tickets = new Map<string, number>();
  constructor(private state: DurableObjectState) {}

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    const now = Date.now();
    if (path === "/ticket") {
      // Single-use, short-lived, deliberately not persisted. If the room
      // restarts before upgrade the client can simply request another.
      for (const [token, expiry] of this.tickets) if (expiry <= now) this.tickets.delete(token);
      if (this.tickets.size >= 256) return new Response(null, { status: 429 });
      const ticket = randomToken();
      this.tickets.set(ticket, now + 15000);
      return Response.json({ ticket }, { headers: { "Cache-Control": "no-store" } });
    }
    if (path === "/notify") {
      for (const ws of this.state.getWebSockets()) {
        try {
          if (ws.deserializeAttachment()?.until > now) ws.send("changed");
          else ws.close(1000, "renew");
        } catch {
          /* disconnected while broadcasting */
        }
      }
      return new Response(null, { status: 204 });
    }
    const token = req.headers.get("Sec-WebSocket-Protocol") ?? "";
    const expires = this.tickets.get(token);
    if (
      path !== "/watch" ||
      !expires ||
      expires <= now ||
      req.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    ) {
      return new Response(null, { status: 403 });
    }
    this.tickets.delete(token);
    const { 0: client, 1: server } = new WebSocketPair();
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ until: now + 600000 });
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": token },
    });
  }
  async webSocketMessage(ws: WebSocket) {
    ws.close(1008, "receive only");
  }
  async webSocketClose(ws: WebSocket) {
    ws.close(1000);
  }
}
