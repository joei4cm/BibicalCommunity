import { CallLink, iceRecovery, adaptiveMedia } from "@logoshome/shared";
/**
 * Mobile call session — mirrors apps/web/src/lib/call-session.ts using RN WebRTC.
 * Caller sends ring + offer; callee answers an existing / buffered offer (no second offer).
 */
import {
  attachLocalMedia,
  createOffer,
  createPeerConnection,
  handleRemoteAnswer,
  handleRemoteIce,
  handleRemoteOffer,
  openSignalingChannel,
  type IceServerConfig,
  type PeerCallbacks,
  type RnMediaStream,
  type SignalingChannel,
  type SignalingMessage,
  MediaStream,
} from "./webrtc";

export type CallSession = {
  pc: ReturnType<typeof createPeerConnection>;
  localStream: RnMediaStream;
  remoteStream: RnMediaStream | null;
  channel: SignalingChannel;
  close: () => void;
};

function parseSignal(data: unknown): {
  type?: string;
  sdp?: string;
  candidate?: Record<string, unknown> | null;
  peers?: number;
  resume?: boolean;
} {
  if (typeof data === "string") {
    try {
      return JSON.parse(data) as {
        type?: string;
        sdp?: string;
        candidate?: Record<string, unknown> | null;
        peers?: number;
        resume?: boolean;
      };
    } catch {
      return {};
    }
  }
  if (data && typeof data === "object") {
    return data as {
      type?: string;
      sdp?: string;
      candidate?: Record<string, unknown> | null;
      peers?: number;
      resume?: boolean;
    };
  }
  return {};
}

function iceToJson(
  cand: { toJSON?: () => Record<string, unknown> } | null,
): Record<string, unknown> | null {
  if (!cand) return null;
  if (typeof cand.toJSON === "function") return cand.toJSON();
  return cand as unknown as Record<string, unknown>;
}

/** Start a call: open signaling WS, attach media, create offer or answer. */
export async function startCallSession(opts: {
  wsUrl: string | null;
  iceServers: IceServerConfig[];
  refreshIce?: () => Promise<IceServerConfig[]>;
  /** caller sends offer; callee waits for remote offer then answers. */
  role?: "caller" | "callee";
  video?: boolean;
  /** Offer SDP already received on a listen socket (applied after media attach). */
  initialOfferSdp?: string | null;
  /** Trickle ICE collected on the listen socket before Accept. */
  initialIceCandidates?: Record<string, unknown>[] | null;
  onRemoteStream?: (stream: RnMediaStream) => void;
  onNote?: (msg: string) => void;
}): Promise<CallSession> {
  const sendSignal = (msg: SignalingMessage | object) => channel.send(msg);
  const role = opts.role ?? "caller";

  let credentialsAt = Date.now();
  async function refreshIce() {
    if (!opts.refreshIce || Date.now() - credentialsAt < 240000) return;
    const iceServers = await opts.refreshIce();
    if (!closed) {
      pc.setConfiguration({ iceServers });
      credentialsAt = Date.now();
    }
  }
  const quality = adaptiveMedia((kind) => pc.getSenders().find((sender) => sender.track?.kind === kind));
  let gotRemoteAnswer = false;
  const recovery = iceRecovery(async () => {
    if (closed || reofferInFlight || (channel instanceof CallLink && !channel.ready)) return;
    // One-sided network changes may be visible only to the answerer.
    // Preserve the live signaling connection and let only the caller offer.
    if (role === "callee") {
      if (pc.remoteDescription) sendSignal({ type: "ice-restart" });
      return;
    }
    if (!gotRemoteAnswer) return;
    reofferInFlight = true;
    try {
      await refreshIce();
      if (closed) return;
      const offer = await pc.createOffer({ iceRestart: true });
      if (closed) return;
      await pc.setLocalDescription(offer);
      if (!closed) callbacks.onLocalDescription?.(offer);
    } finally {
      reofferInFlight = false;
    }
  });
  let reofferInFlight = false;
  const pendingRemoteIce: Array<Record<string, unknown> | null> = [
    ...(opts.initialIceCandidates ?? []),
  ];

  const session = {
    pc: null as unknown as ReturnType<typeof createPeerConnection>,
    localStream: null as unknown as RnMediaStream,
    remoteStream: null,
    channel: null as unknown as SignalingChannel,
    close: () => undefined,
  } as CallSession;

  const callbacks: PeerCallbacks = {
    onLocalDescription: (desc) => {
      if (desc.type === "offer") {
        sendSignal({ type: "offer", sdp: desc.sdp ?? "" });
      } else if (desc.type === "answer") {
        sendSignal({ type: "answer", sdp: desc.sdp ?? "" });
      }
    },
    onIceCandidate: (cand) =>
      sendSignal({
        type: "ice",
        candidate: iceToJson(cand as { toJSON?: () => Record<string, unknown> } | null),
      }),
    onTrack: (ev) => {
      const stream =
        ev.streams[0] ??
        (new MediaStream(ev.track ? [ev.track as never] : []) as unknown as RnMediaStream);
      session.remoteStream = stream;
      opts.onRemoteStream?.(stream);
    },
    onConnectionStateChange: (state) => {
      opts.onNote?.(`pc:${state}`);
      if (state === "connected") {
        recovery.stop();
        quality.connected(pc);
      } else if (state === "disconnected" || state === "failed") {
        quality.disconnected();
        recovery.schedule(state);
      }
    },
  };

  const pc = createPeerConnection(callbacks, { iceServers: opts.iceServers });
  // Audio-first: video permission failures on Android often blocked entire calls.
  const localStream = await attachLocalMedia(pc, {
    audio: true,
    video: opts.video ?? false,
  }).catch((e) => {
    pc.close();
    throw e;
  });
  const channel = opts.wsUrl ? new CallLink(opts.wsUrl, opts.onNote) : openSignalingChannel(null);
  session.channel = channel;
  session.pc = pc;
  session.localStream = localStream;

  async function flushPendingIce() {
    if (!pc.remoteDescription) return;
    const queued = pendingRemoteIce.splice(0, pendingRemoteIce.length);
    for (const candidate of queued) {
      try {
        await handleRemoteIce(pc, candidate);
      } catch {
        /* stale */
      }
    }
  }

  // A brief outage can leave the same pair selected. In that case the
  // engine never emits a second connectionstatechange after renegotiation.
  function reconcileConnection() {
    if (closed || pc.connectionState !== "connected" ||
      (pc.iceConnectionState !== "connected" && pc.iceConnectionState !== "completed")) return false;
    callbacks.onConnectionStateChange?.("connected");
    return true;
  }

  async function applyRemoteOffer(sdp: string) {
    if (pc.remoteDescription?.sdp === sdp) {
      if (pc.localDescription?.type === "answer")
        sendSignal({ type: "answer", sdp: pc.localDescription.sdp });
      return;
    }
    const restarting = !!pc.remoteDescription;
    if (restarting) {
      await refreshIce();
      if (closed) return;
    }
    await handleRemoteOffer(pc, { type: "offer", sdp }, callbacks);
    if (restarting) {
      quality.negotiated();
      reconcileConnection();
    }
    await flushPendingIce();
    opts.onNote?.("answered-remote-offer");
  }

  /**
   * Caller: if peer joins after our first offer was missed, restart ICE + re-offer.
   * Do NOT send another `ring` — that reopens Accept UI on the callee mid-answer.
   */
  async function maybeReoffer(reason: string) {
    if (role !== "caller" || gotRemoteAnswer || reofferInFlight) return;
    if (pc.remoteDescription) return;
    reofferInFlight = true;
    try {
      const pcAny = pc as { restartIce?: () => void };
      if (typeof pcAny.restartIce === "function" && pc.localDescription) {
        pcAny.restartIce();
      }
      await createOffer(pc, callbacks);
      opts.onNote?.(`reoffer:${reason}`);
    } catch (e) {
      opts.onNote?.(e instanceof Error ? `reoffer-failed:${e.message}` : "reoffer-failed");
    } finally {
      reofferInFlight = false;
    }
  }

  const onMessage = async (ev: { data?: unknown; detail?: unknown }) => {
    const raw = ev.data ?? ev.detail;
    const msg = parseSignal(raw);
    if (!msg.type) return;
    if (msg.type === "ice-restart") {
      if (role === "caller" && gotRemoteAnswer) recovery.schedule("peer-request");
      return;
    }
    if (msg.resume && (msg.type === "peer-joined" || msg.type === "joined") && gotRemoteAnswer) {
      recovery.schedule("resume");
      return;
    }
    if (msg.type === "offer" && msg.sdp) {
      if (role === "caller" && pc.localDescription) {
        // Glare — ignore peer offers while we are the outbound caller.
        return;
      }
      await applyRemoteOffer(msg.sdp);
    } else if (msg.type === "screen-offer" && msg.sdp) {
      await applyRemoteOffer(msg.sdp);
    } else if ((msg.type === "answer" || msg.type === "screen-answer") && msg.sdp) {
      if (pc.signalingState !== "have-local-offer") return;
      await handleRemoteAnswer(pc, { type: "answer", sdp: msg.sdp });
      if (gotRemoteAnswer && msg.type === "answer") quality.negotiated();
      if (!reconcileConnection() && !gotRemoteAnswer && role === "caller" && !closed)
        recovery.watchInitial();
      gotRemoteAnswer = true;
      await flushPendingIce();
      opts.onNote?.(msg.type === "screen-answer" ? "got-screen-answer" : "got-remote-answer");
    } else if (msg.type === "ice") {
      if (msg.candidate && !pc.remoteDescription) pendingRemoteIce.push(msg.candidate);
      else await handleRemoteIce(pc, msg.candidate ?? null);
    } else if (msg.type === "hangup") {
      opts.onNote?.("peer-hangup");
    } else if (msg.type === "ring") {
      opts.onNote?.("peer-ring");
    } else if (msg.type === "peer-joined") {
      opts.onNote?.("peer-joined");
      if (!gotRemoteAnswer && !reofferTimer)
        reofferTimer = setTimeout(() => {
          reofferTimer = undefined;
          if (!closed) void maybeReoffer("peer-joined");
        }, 1600);
    } else if (msg.type === "joined" && typeof msg.peers === "number" && msg.peers >= 2) {
      // The initial offer already goes to every present listener.
    }
  };

  let reofferTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  session.close = () => {
    if (closed) return;
    closed = true;
    quality.stop();
    if (reofferTimer) clearTimeout(reofferTimer);
    recovery.stop();
    try {
      sendSignal({ type: "hangup" });
    } catch {
      /* already disconnected */
    }
    for (const track of localStream.getTracks()) track.stop();
    pc.close();
    channel.close();
  };
  let queue = (async () => {
    if (role === "caller") {
      sendSignal({ type: "ring", video: !!opts.video });
      await createOffer(pc, callbacks);
    } else if (opts.initialOfferSdp) await applyRemoteOffer(opts.initialOfferSdp);
  })();
  channel.addEventListener("message", (ev) => {
    queue = queue
      .then(() => {
        if (!closed) return onMessage(ev);
      })
      .catch(() => {
        if (!closed) opts.onNote?.("signal-error");
      });
  });
  channel.addEventListener("close", () => {
    if (!closed) opts.onNote?.("signal-closed");
  });
  try {
    await queue;
  } catch (e) {
    session.close();
    throw e;
  }
  return session;
}
