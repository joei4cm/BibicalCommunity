import { CallLink, iceRecovery, adaptiveMedia } from "@logoshome/shared";
import {
  attachLocalMedia,
  createOffer,
  createPeerConnection,
  handleRemoteAnswer,
  handleRemoteIce,
  handleRemoteOffer,
  openSignalingChannel,
  type PeerCallbacks,
  type SignalingMessage,
} from "./webrtc";

export type CallSession = {
  pc: RTCPeerConnection;
  localStream: MediaStream;
  channel: CallLink | ReturnType<typeof openSignalingChannel>;
  /** Renegotiate after screen capture and send `screen-offer` on the signaling channel. */
  sendScreenOffer: () => Promise<void>;
  /** Notify peer that screen share ended (no SDP). */
  sendScreenStop: () => void;
  /** Best-effort hangup without tearing down media (pagehide). */
  signalHangup: () => void;
  close: () => void;
};

function sendOnChannel(channel: CallLink | ReturnType<typeof openSignalingChannel>, msg: object) {
  const raw = JSON.stringify(msg);
  if (channel instanceof WebSocket) {
    if (channel.readyState === WebSocket.OPEN) channel.send(raw);
    else channel.addEventListener("open", () => channel.send(raw), { once: true });
  } else {
    channel.send(msg as never);
  }
}

type Signal = {
  type?: string;
  reason?: string;
  sdp?: string;
  candidate?: RTCIceCandidateInit | null;
  peers?: number;
  resume?: boolean;
};

function parseSignal(data: unknown): Signal {
  try {
    const value = typeof data === "string" ? JSON.parse(data) : data;
    return value && typeof value === "object" ? value as Signal : {};
  } catch {
    return {};
  }
}

/** Delay before caller re-offers — covers Accept getUserMedia + listen→session handoff. */
const REOFFER_DEBOUNCE_MS = 1_600;

/** Start a call: open signaling WS, attach media, create offer, handle inbound SDP/ICE. */
export async function startCallSession(opts: {
  wsUrl: string | null;
  iceServers: RTCIceServer[];
  refreshIce?: () => Promise<RTCIceServer[]>;
  /** caller sends offer; callee waits for remote offer then answers. */
  role?: "caller" | "callee";
  video?: boolean;
  inviteId?: string;
  /** Offer SDP already received on a listen socket (applied after media attach). */
  initialOfferSdp?: string | null;
  /** Trickle ICE collected on the listen socket before Accept. */
  initialIceCandidates?: RTCIceCandidateInit[] | null;
  /**
   * Media already captured in a user-gesture turn (iOS/PWA). When set, skips a
   * second getUserMedia after awaits that would lose the gesture.
   */
  existingLocalStream?: MediaStream | null;
  onRemoteStream?: (stream: MediaStream) => void;
  onNote?: (msg: string) => void;
}): Promise<CallSession> {
  const sendSignal = (msg: SignalingMessage | object) => sendOnChannel(channel, msg);
  const role = opts.role ?? "caller";

  /** When answering a screen-offer, reply with screen-answer (not plain answer). */
  let answerAsScreen = false;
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
  let hangupSent = false;

  let reofferTimer: ReturnType<typeof setTimeout> | null = null;
  let pc!: RTCPeerConnection;
  /** ICE that arrived before remote description was set. */
  const pendingRemoteIce: RTCIceCandidateInit[] = [...(opts.initialIceCandidates ?? [])];

  const flushPendingIce = async () => {
    if (!pc.remoteDescription) return;
    const queued = pendingRemoteIce.splice(0, pendingRemoteIce.length);
    for (const candidate of queued) {
      try {
        await handleRemoteIce(pc, candidate);
      } catch {
        /* stale candidate */
      }
    }
  };

  const remoteTracks = new Map<string, MediaStreamTrack>();
  const callbacks: PeerCallbacks = {
    onLocalDescription: (desc) => {
      if (desc.type === "offer") {
        sendSignal({ type: "offer", inviteId: opts.inviteId, sdp: desc.sdp ?? "" });
      } else if (desc.type === "answer") {
        if (answerAsScreen) {
          sendSignal({ type: "screen-answer", sdp: desc.sdp ?? "" });
          answerAsScreen = false;
        } else {
          sendSignal({ type: "answer", sdp: desc.sdp ?? "" });
        }
      }
    },
    onIceCandidate: (cand) => sendSignal({ type: "ice", candidate: cand?.toJSON() ?? null }),
    onTrack: (ev) => {
      // Some mobile stacks deliver separate streamless audio and video tracks.
      // Keep both and notify React even when the browser reuses its stream.
      for (const track of [...(ev.streams[0]?.getTracks() ?? []), ev.track])
        remoteTracks.set(track.kind, track);
      opts.onRemoteStream?.(new MediaStream([...remoteTracks.values()]));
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

  pc = createPeerConnection(callbacks, { iceServers: opts.iceServers });
  const localStream = await attachLocalMedia(
    pc,
    {
      audio: true,
      video: opts.video ?? false,
    },
    opts.existingLocalStream ?? undefined,
  ).catch((error) => {
    pc.close();
    throw error;
  });

  const channel = opts.wsUrl ? new CallLink(opts.wsUrl, opts.onNote) : openSignalingChannel(null);

  // A brief outage can leave the same pair selected. In that case the
  // engine never emits a second connectionstatechange after renegotiation.
  function reconcileConnection() {
    if (closed || pc.connectionState !== "connected" ||
      (pc.iceConnectionState !== "connected" && pc.iceConnectionState !== "completed")) return false;
    callbacks.onConnectionStateChange?.("connected");
    return true;
  }

  async function applyRemoteOffer(sdp: string, asScreen = false) {
    // Skip exact duplicate replay (listen buffer + Accept initialOfferSdp).
    if (!asScreen && pc.remoteDescription?.type === "offer" && pc.remoteDescription.sdp === sdp) {
      if (pc.localDescription?.type === "answer")
        sendSignal({ type: "answer", sdp: pc.localDescription.sdp });
      return;
    }
    // Renegotiation (ICE restart / late reoffer) must be answered even when we
    // already have a remote description — the old guard dropped those offers.
    answerAsScreen = asScreen;
    const restarting = !!pc.remoteDescription && !asScreen;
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
    opts.onNote?.(asScreen ? "answered-screen-offer" : "answered-remote-offer");
  }

  /**
   * Caller: if peer joins after our first offer was missed, resend local SDP only.
   * Do NOT send another `ring` — that reopens Accept UI on PWA callees mid-answer.
   */
  async function maybeReoffer(reason: string) {
    if (role !== "caller" || gotRemoteAnswer || reofferInFlight) return;
    if (pc.remoteDescription) return;
    reofferInFlight = true;
    try {
      // Prefer ICE restart so fresh candidates are gathered for the late joiner
      // (listen-socket ICE was often dropped before Accept).
      if (typeof pc.restartIce === "function" && pc.localDescription) {
        pc.restartIce();
      }
      await createOffer(pc, callbacks);
      opts.onNote?.(`reoffer:${reason}`);
    } catch (e) {
      opts.onNote?.(e instanceof Error ? `reoffer-failed:${e.message}` : "reoffer-failed");
    } finally {
      reofferInFlight = false;
    }
  }

  /** Debounce reoffer so Accept handoff peer-joined doesn't glare with the buffered answer. */
  function scheduleReoffer(reason: string) {
    if (role !== "caller" || gotRemoteAnswer || pc.remoteDescription) return;
    if (reofferTimer) clearTimeout(reofferTimer);
    reofferTimer = setTimeout(() => {
      reofferTimer = null;
      void maybeReoffer(reason);
    }, REOFFER_DEBOUNCE_MS);
  }

  const signalHangup = () => {
    if (hangupSent) return;
    hangupSent = true;
    try {
      if (channel instanceof WebSocket) {
        if (channel.readyState === WebSocket.OPEN) {
          channel.send(JSON.stringify({ type: "hangup" }));
        }
      } else {
        channel.send({ type: "hangup" } as never);
      }
    } catch {
      /* best-effort */
    }
  };

  const onMessage = async (ev: MessageEvent | CustomEvent) => {
    const raw = "data" in ev ? ev.data : (ev as CustomEvent).detail;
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
      if (role === "caller" && pc.localDescription && !pc.remoteDescription) {
        // Glare / echo — ignore own fan-out style offers while calling out.
        return;
      }
      await applyRemoteOffer(msg.sdp, false);
    } else if (msg.type === "screen-offer" && msg.sdp) {
      await applyRemoteOffer(msg.sdp, true);
    } else if ((msg.type === "answer" || msg.type === "screen-answer") && msg.sdp) {
      if (pc.signalingState !== "have-local-offer") return;
      if (reofferTimer) {
        clearTimeout(reofferTimer);
        reofferTimer = null;
      }
      await handleRemoteAnswer(pc, { type: "answer", sdp: msg.sdp });
      if (gotRemoteAnswer && msg.type === "answer") quality.negotiated();
      if (!reconcileConnection() && !gotRemoteAnswer && role === "caller" && !closed)
        recovery.watchInitial();
      gotRemoteAnswer = true;
      await flushPendingIce();
      opts.onNote?.(msg.type === "screen-answer" ? "got-screen-answer" : "got-remote-answer");
    } else if (msg.type === "ice") {
      if (msg.candidate) {
        if (!pc.remoteDescription) pendingRemoteIce.push(msg.candidate);
        else await handleRemoteIce(pc, msg.candidate);
      } else {
        await handleRemoteIce(pc, null);
      }
    } else if (msg.type === "screen") {
      opts.onNote?.("peer-screen");
    } else if (msg.type === "hangup") {
      opts.onNote?.(msg.reason === "declined" ? "peer-declined" : "peer-hangup");
    } else if (msg.type === "ring") {
      opts.onNote?.("peer-ring");
    } else if (msg.type === "peer-joined") {
      opts.onNote?.("peer-joined");
      scheduleReoffer("peer-joined");
    } else if (msg.type === "joined" && typeof msg.peers === "number" && msg.peers >= 2) {
      // Late join into a room that already has the peer (listen already up).
      scheduleReoffer("joined-multi");
    }
  };

  // Accept can race with replayed SDP and trickled ICE. Serialize them so
  // the initial offer is answered once, before subsequent negotiations.
  let closed = false;
  let queue = Promise.resolve();
  const receive = (ev: MessageEvent | CustomEvent) => {
    queue = queue
      .then(() => {
        if (!closed) return onMessage(ev);
      })
      .catch(() => {
        if (!closed) opts.onNote?.("signal-error");
      });
  };
  if (channel instanceof CallLink) {
    channel.addEventListener("message", (ev) => receive(ev as MessageEvent));
    channel.addEventListener("close", () => {
      if (!closed) opts.onNote?.("signal-closed");
    });
  } else channel.addEventListener("message", (ev) => receive(ev as CustomEvent));
  queue = (async () => {
    if (role === "caller") {
      sendSignal({ type: "ring", video: !!opts.video, inviteId: opts.inviteId });
      await createOffer(pc, callbacks);
    } else if (opts.initialOfferSdp) {
      await applyRemoteOffer(opts.initialOfferSdp, false);
    } else await flushPendingIce();
  })();
  try {
    await queue;
  } catch (error) {
    closed = true;
    quality.stop();
    recovery.stop();
    signalHangup();
    localStream.getTracks().forEach((track) => track.stop());
    pc.close();
    channel.close();
    throw error;
  }

  return {
    pc,
    localStream,
    channel,
    sendScreenOffer: async () => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sdp = pc.localDescription?.sdp ?? offer.sdp ?? "";
      sendSignal({ type: "screen-offer", sdp });
      opts.onNote?.("sent-screen-offer");
    },
    sendScreenStop: () => {
      sendSignal({ type: "screen" });
      opts.onNote?.("sent-screen-stop");
    },
    signalHangup,
    close: () => {
      if (closed) return;
      closed = true;
      quality.stop();
      recovery.stop();
      if (reofferTimer) {
        clearTimeout(reofferTimer);
        reofferTimer = null;
      }
      signalHangup();
      for (const t of localStream.getTracks()) t.stop();
      pc.close();
      if (channel instanceof WebSocket) channel.close();
      else channel.close();
    },
  };
}
