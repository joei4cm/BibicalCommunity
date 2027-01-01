import type { Env } from "../env";
import { directDevice, snapshot } from "../services/direct";
import { randomToken } from "../services/crypto";

// One hibernating room per conversation. Only the Worker can publish, after a
// successful insert. Never relay client frames, identities, receipts or bodies.
export class ChatUpdatesDO implements DurableObject {
  private tickets = new Map<string, { expiry: number; membership: string | null }>();
  constructor(
    private state: DurableObjectState,
    private env?: Env,
  ) {}

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    const now = Date.now();
    if (
      path === "/direct" &&
      this.env &&
      req.headers.get("Upgrade")?.toLowerCase() === "websocket"
    ) {
      const key = req.headers.get("X-Direct");
      if (!key) return new Response(null, { status: 403 });
      for (const old of this.state.getWebSockets()) old.close(4001, "replaced");
      const { 0: client, 1: server } = new WebSocketPair();
      this.state.acceptWebSocket(server);
      server.serializeAttachment({ direct: key });
      // Attach before the snapshot. A new message cannot be lost in between.
      this.state.waitUntil(
        snapshot(this.env, key)
          .then((events) => {
            if (!events) return server.close(4003, "revoked");
            for (const item of events) server.send(JSON.stringify(item));
            server.send(JSON.stringify({ kind: "ready", probe: true }));
          })
          .catch(() => server.close(1011, "retry")),
      );
      return new Response(null, { status: 101, webSocket: client });
    }
    if (path === "/direct-event" || path === "/direct-close") {
      const body = path === "/direct-event" ? await req.text() : "";
      for (const ws of this.state.getWebSockets()) {
        try {
          if (body) ws.send(body);
          else {
            ws.send(JSON.stringify({ kind: "revoked" }));
            ws.close(4003, "revoked");
          }
        } catch {
          /* a reconnect reads a fresh snapshot */
        }
      }
      return new Response(null, { status: 204 });
    }
    const membership = req.headers.get("X-Membership");
    if (path === "/ticket") {
      // Single-use, short-lived, deliberately not persisted. If the room
      // restarts before upgrade the client can simply request another.
      for (const [token, { expiry }] of this.tickets) if (expiry <= now) this.tickets.delete(token);
      if (this.tickets.size >= 256) return new Response(null, { status: 429 });
      const ticket = randomToken();
      this.tickets.set(ticket, { expiry: now + 15000, membership });
      return Response.json({ ticket }, { headers: { "Cache-Control": "no-store" } });
    }
    if (path === "/revoke" && membership) {
      for (const [token, entry] of this.tickets) {
        if (entry.membership === membership) this.tickets.delete(token);
      }
      for (const ws of this.state.getWebSockets()) {
        try {
          const attached = ws.deserializeAttachment()?.membership;
          // Signal once so clients re-check access before a slow close handshake.
          if (!attached || attached === membership) {
            if (ws.readyState === WebSocket.OPEN) ws.send("changed");
            ws.close(1000, "membership changed");
          }
        } catch {
          /* already closed */
        }
      }
      return new Response(null, { status: 204 });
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
    const entry = this.tickets.get(token);
    if (
      path !== "/watch" ||
      !entry ||
      entry.expiry <= now ||
      req.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    ) {
      return new Response(null, { status: 403 });
    }
    this.tickets.delete(token);
    const { 0: client, 1: server } = new WebSocketPair();
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ until: now + 600000, membership: entry.membership });
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": token },
    });
  }
  async webSocketMessage(ws: WebSocket, message?: string | ArrayBuffer) {
    // A single fixed control frame is allowed on registered direct listeners.
    // Never reflect client data or turn chat subscriptions into a relay.
    if (message === "probe" && this.env) {
      const a = ws.deserializeAttachment();
      if (a?.direct) {
        const now = Date.now();
        if (a.checked && now - a.checked < 3000) {
          ws.send('{"kind":"busy"}');
          return;
        }
        ws.serializeAttachment({ direct: a.direct, checked: now });
        if (!(await directDevice(this.env, a.direct))) {
          ws.send('{"kind":"revoked"}');
          ws.close(4003, "revoked");
          return;
        }
        ws.send('{"kind":"alive"}');
        return;
      }
    }
    ws.close(1008, "receive only");
  }
  async webSocketClose(ws: WebSocket) {
    ws.close(1000);
  }
}
