/**
 * WebRTC signaling Durable Object — SDP/ICE fan-out only. No media.
 *
 * Also buffers the latest ring/offer **and trickle ICE** so a late-joining
 * callee still receives the call after the caller already signaled
 * (listen socket → accept handoff). Without ICE replay, early host/srflx
 * candidates sent while the callee was only listening are lost and many
 * calls never leave `checking`.
 */
import { isCallSignalType } from "@logoshome/shared";

import type { Env } from "../env";
import { notifyCall, invitationMs as BUFFER_TTL_MS } from "../services/call-push";

type SessionMeta = {
  userId: string;
  conversationId: string;
  active: boolean;
  nativeExpires?: number;
  device?: string;
  resumeToken?: string;
};

type BufferedInvite = {
  ring?: string;
  dismiss?: () => void;
  offer?: string;
  ice: string[];
  from: string;
  at: number;
};

const MAX_BUFFERED_ICE = 64;
const DEFAULT_MAX_PEERS = 16;

export class CallRoomDO implements DurableObject {
  private sessions = new Map<WebSocket, SessionMeta>();
  // Restored from the active socket after hibernation. During a drop the existing
  // 25s grace timer keeps the owner in memory. Never persist a new invitation.
  private owner?: SessionMeta;
  private buffered: BufferedInvite | null = null;

  private grace = new Map<string, ReturnType<typeof setTimeout>>();
  private expiry?: ReturnType<typeof setTimeout>;
  private ended = false;

  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {
    // A hibernated room wakes with live sockets but an empty JS heap.
    for (const ws of state.getWebSockets()) {
      const meta = ws.deserializeAttachment() as SessionMeta | null;
      if (meta?.userId) this.sessions.set(ws, meta);
      if (meta?.active && meta.nativeExpires && meta.resumeToken) this.owner = meta;
    }
  }

  private openPeers(): WebSocket[] {
    return [...this.sessions.keys()].filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  private uniqueUserIds(): Set<string> {
    return new Set([...this.sessions.values()].map((s) => s.userId));
  }

  /** Listen → Accept opens a second socket for the same user; replace the old one. */
  private dropUserSockets(userId: string, keep?: WebSocket) {
    for (const [ws, meta] of [...this.sessions]) {
      if (meta.userId !== userId || ws === keep) continue;
      this.sessions.delete(ws);
      try {
        if (!meta.active && this.buffered && this.buffered.from !== userId)
          ws.send('{"type":"hangup","reason":"answered-elsewhere"}');
        ws.close(1000, "replaced");
      } catch {
        /* already closed */
      }
    }
  }

  // The scoped credential never grants a standing listener for future calls.
  private closeNativeSockets() {
    for (const [ws, session] of this.sessions) {
      if (!session.nativeExpires) continue;
      this.sessions.delete(ws);
      try {
        ws.close(1000, "ended");
      } catch {
        /* already closed */
      }
    }
  }

  private clearBuffer() {
    clearTimeout(this.expiry ?? null);
    this.buffered?.dismiss?.();
    this.buffered = null;
  }

  private end() {
    this.clearBuffer();
    this.owner = undefined;
    this.ended = true;
    for (const timer of this.grace.values()) clearTimeout(timer);
    this.grace.clear();
    // Keep the terminal state available to a temporarily offline participant.
    this.expiry = setTimeout(() => {
      this.ended = false;
    }, 26000);
  }

  private pruneBuffer() {
    if (this.buffered && Date.now() - this.buffered.at > BUFFER_TTL_MS) {
      this.end();
    }
  }

  private ensureBuffer(fromUserId: string): BufferedInvite {
    if (!this.buffered || this.buffered.from !== fromUserId) {
      this.buffered = { ice: [], from: fromUserId, at: Date.now() };
    }
    return this.buffered;
  }

  private pending(userId: string, expires: number) {
    return (
      !this.owner &&
      !!this.buffered?.ring &&
      this.buffered.from !== userId &&
      this.buffered.at + BUFFER_TTL_MS === expires &&
      Date.now() < expires
    );
  }

  private fanout(fromWs: WebSocket, text: string, fromUserId: string | undefined) {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      fromWs.send(JSON.stringify({ type: "error", error: "invalid_json" }));
      return;
    }
    const session = this.sessions.get(fromWs);
    if (!session || !payload || typeof payload !== "object") return;
    const type = payload.type;
    if (type === "ping") {
      fromWs.send('{"type":"pong"}');
      return;
    }
    if (session.nativeExpires) {
      if (!session.active && !this.pending(session.userId, session.nativeExpires)) {
        fromWs.send('{"type":"hangup","reason":"expired"}');
        return;
      }
      if (type === "accept-native" && !session.active) {
        session.active = true;
        session.resumeToken = crypto.randomUUID();
        this.owner = session;
        fromWs.serializeAttachment(session);
        this.dropUserSockets(session.userId, fromWs);
        fromWs.send(JSON.stringify({ type: "native-accepted", resumeToken: session.resumeToken }));
        return;
      }
      if (!["hangup", "answer", "screen-answer", "ice", "ice-restart"].includes(String(type))) return;
    }
    if (!isCallSignalType(type)) {
      fromWs.send(JSON.stringify({ type: "error", error: "invalid_type" }));
      return;
    }

    if (!session.active && type !== "hangup") return;
    if (!session.active && (!this.buffered || this.buffered.from === session.userId)) return;
    const from = fromUserId ?? "anonymous";
    // Older native clients send a bare hangup when the user rejects the invite.
    if (!session.active && type === "hangup" && !payload.reason) payload.reason = "declined";
    const stamped = type === "ice-restart"
      ? JSON.stringify({ type, from: fromUserId })
      : JSON.stringify({ ...payload, from: fromUserId });

    if (type === "ring") {
      if (this.buffered?.ring || this.owner) return;
      for (const timer of this.grace.values()) clearTimeout(timer);
      this.grace.clear();
      this.ended = false;
      this.clearBuffer();
      const buf = this.ensureBuffer(from);
      const expires = buf.at + BUFFER_TTL_MS;
      buf.ring = JSON.stringify({ ...payload, from, expires });
      // A live, bounded timer keeps the pending invite in memory across idle
      // socket periods. Never write SDP or ICE to persistent storage.
      this.expiry = setTimeout(() => {
        if (this.buffered !== buf) return;
        this.end();
        for (const peer of this.openPeers()) peer.send('{"type":"hangup","reason":"expired"}');
        this.closeNativeSockets();
      }, BUFFER_TTL_MS);
      const controller = new AbortController();
      const delivery = notifyCall(this.env, session.conversationId, from, expires, {
        video: payload.video === true,
        signal: controller.signal,
        waitUntil: (task) => this.state.waitUntil(task),
      }).catch(() => {
        console.warn("Call notification unavailable");
      });
      this.state.waitUntil(delivery);
      buf.dismiss = () => controller.abort();
    } else if (type === "offer" && this.buffered?.from === from) {
      this.buffered.offer = stamped;
      this.buffered.ice = [];
    } else if (type === "ice" && this.buffered?.from === from) {
      if (this.buffered.ice.length < MAX_BUFFERED_ICE) this.buffered.ice.push(stamped);
    } else if (type === "hangup") {
      this.end();
    } else if (type === "answer") {
      this.clearBuffer();
    }

    for (const peer of this.openPeers()) {
      if (peer !== fromWs) peer.send(type === "ring" ? this.buffered!.ring! : stamped);
    }
    if (type === "hangup") this.closeNativeSockets();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      const userId = url.searchParams.get("userId") ?? "anonymous";
      const nativeExpires =
        url.pathname === "/native" ? Number(url.searchParams.get("expires")) : undefined;
      const native = nativeExpires !== undefined;
      const device = native ? (request.headers.get("X-Call-Device") ?? undefined) : undefined;
      const ticket = native ? request.headers.get("X-Call-Resume") : null;
      if (native) {
        const valid = ticket
          ? this.owner?.resumeToken === ticket &&
            this.owner.userId === userId &&
            this.owner.nativeExpires === nativeExpires &&
            this.owner.device === device
          : this.pending(userId, nativeExpires);
        if (!device || !valid) return Response.json({ error: "expired" }, { status: 410 });
      }
      const maxRaw = Number(url.searchParams.get("maxPeers") ?? DEFAULT_MAX_PEERS);
      const maxPeers =
        Number.isFinite(maxRaw) && maxRaw > 0
          ? Math.min(Math.floor(maxRaw), 32)
          : DEFAULT_MAX_PEERS;
      // DM rooms use maxPeers=2 (caller + callee). Counting sockets (not users) made
      // Accept fail with room_full while the callee's listen WS was still open.
      const active = !!ticket || url.searchParams.get("listen") !== "1";
      const resume = !!ticket || (active && url.searchParams.get("resume") === "1");
      if (
        !active &&
        (this.grace.has(userId) ||
          [...this.sessions.values()].some((m) => m.userId === userId && m.active))
      ) {
        return Response.json({ error: "already_in_call" }, { status: 409 });
      }
      if (!ticket && this.owner?.userId === userId)
        return Response.json({ error: "already_in_call" }, { status: 409 });
      if (active) {
        clearTimeout(this.grace.get(userId) ?? null);
        this.grace.delete(userId);
      }
      // Let a phone and a desktop both listen without continually evicting
      // each other. Only an actual answer may take ownership of the call.
      if (active) this.dropUserSockets(userId);
      else if ([...this.sessions.values()].filter((s) => s.userId === userId).length >= 8)
        return Response.json({ error: "listener_limit" }, { status: 429 });
      if (!this.uniqueUserIds().has(userId) && this.uniqueUserIds().size >= maxPeers) {
        return Response.json({ error: "room_full", maxPeers }, { status: 403 });
      }
      this.state.acceptWebSocket(server);
      const meta: SessionMeta = {
        userId,
        active,
        nativeExpires,
        device,
        resumeToken: ticket ?? undefined,
        conversationId: url.searchParams.get("conversationId") ?? "",
      };
      if (ticket) this.owner = meta;
      server.serializeAttachment(meta);
      this.sessions.set(server, meta);
      if (resume && this.ended) {
        server.send('{"type":"hangup"}');
        return new Response(null, { status: 101, webSocket: client });
      }
      this.pruneBuffer();

      const peers = this.uniqueUserIds().size;
      const iceServers = nativeExpires
        ? JSON.parse(decodeURIComponent(request.headers.get("X-Call-Ice")!))
        : undefined;
      server.send(JSON.stringify({ type: "joined", userId, peers, maxPeers, resume, iceServers }));

      // Notify existing peers so the caller can re-offer if the first offer was missed.
      const peerJoined = JSON.stringify({ type: "peer-joined", userId, peers, resume });
      for (const peer of this.openPeers()) {
        if (peer !== server && this.sessions.get(peer)?.userId !== userId) peer.send(peerJoined);
      }

      // Replay buffered invite to the late joiner (accept after listen teardown).
      if (this.buffered && this.buffered.from !== userId) {
        if (!ticket && this.buffered.ring) server.send(this.buffered.ring);
        if (this.buffered.offer) server.send(this.buffered.offer);
        for (const ice of this.buffered.ice) server.send(ice);
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    return Response.json({
      ok: true,
      room: url.pathname,
      peers: this.sessions.size,
      conversationId: url.searchParams.get("conversationId"),
      hasBufferedInvite: Boolean(this.buffered),
      bufferedIce: this.buffered?.ice.length ?? 0,
    });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const text = typeof message === "string" ? message : new TextDecoder().decode(message);
    const from = this.sessions.get(ws)?.userId;
    this.fanout(ws, text, from);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean) {
    const meta = this.sessions.get(ws);
    try {
      ws.close(1000, "closed");
    } catch {
      /* transport already lost */
    }
    this.sessions.delete(ws);
    if (!meta?.active || this.ended) return;
    const { userId } = meta;
    if ([...this.sessions.values()].some((s) => s.userId === userId)) return;
    // A transport drop is not an explicit decline. Allow either peer to
    // rejoin, including simultaneous Wi-Fi handovers.
    clearTimeout(this.grace.get(userId) ?? null);
    this.grace.set(
      userId,
      setTimeout(() => {
        this.end();
        const hangup = JSON.stringify({
          type: "hangup",
          from: userId,
          reason: "peer-disconnect",
          code,
        });
        for (const peer of this.openPeers()) peer.send(hangup);
        this.closeNativeSockets();
      }, 25000),
    );
  }
}
