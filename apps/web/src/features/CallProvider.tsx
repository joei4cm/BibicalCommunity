import { onCallAlert, closeCallAlert } from "../lib/call-alerts";
import { CallLink } from "@logoshome/shared";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { CallOverlay, type CallPhase } from "../components/CallOverlay";
import { api, apiWsUrl, getToken } from "../lib/api";
import { startCallSession, type CallSession } from "../lib/call-session";
import { callOutcome, type EndReason } from "../lib/call-record";
import type { CallEvent } from "../lib/chat-payload";
import { showAppNotification, loadNotifyPrefs } from "../lib/notify";
import { labelFromPeer, loadPeerLabelCache, mergePeerLabels } from "../lib/peer-labels";
import { fetchConversationsList } from "../lib/conversations-fetch";
import { postControlMessage } from "../lib/post-control-message";
import { canStartScreenShare, probeDisplayMedia } from "../lib/screen-share";
import { buildIceServersFromTurnResponse, turnResponseHasRelay } from "../lib/turn-ice";
import { startScreenShare, stopScreenShare } from "../lib/webrtc";
import { NotifyHost } from "./NotifyHost";

type ConvoRow = {
  id: string;
  kind: "dm" | "group" | "seminar" | "channel";
  title: string | null;
  peerUserIds?: string[];
  peers?: { userId: string; uid: string; nickname: string | null }[];
  createdAt?: number;
  /** Latest activity — preferred when ranking which DMs to listen on. */
  lastMessageAt?: number;
  unreadCount?: number;
  membership: { archived: boolean };
};

/** Cap concurrent call-listen sockets — most recent / unread DMs first. */
const MAX_CALL_LISTEN = 16;
/** First boot only: let Bible chapter paint before opening call-listen sockets. */
const LISTEN_DEFER_MS = 200;
/** Defer first conversations/friends sync off the critical boot path. */
const CONVERSATIONS_DEFER_MS = 600;
/** Backoff when a listen WebSocket drops (mobile browsers kill idle WS). */
const LISTEN_RECONNECT_MS = 1_200;
/** Give up if ICE never reaches connected (mobile NAT / missing TURN). */
const CONNECTING_TIMEOUT_MS = 28_000;

type CallMeta = {
  conversationId: string | null;
  callId: string | null;
  role: "caller" | "callee" | null;
  phase: CallPhase;
  connectedAt: number | null;
  ringingAt: number | null;
  video: boolean;
};

type CallContextValue = {
  /** True while a full WebRTC session owns the room (listen sockets closed). */
  callSessionActive: boolean;
  /** Start an outbound call for a conversation (ChatPanel call button). */
  startOutboundCall: (conversationId: string, opts?: { video?: boolean; peerLabel?: string }) => void;
  shareScreen: (conversationId?: string | null) => Promise<void>;
  endScreen: () => Promise<void>;
  screenShareReady: boolean;
};

const CallContext = createContext<CallContextValue | null>(null);

export function useCall(): CallContextValue {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error("useCall must be used within CallProvider");
  return ctx;
}

function labelFor(c: ConvoRow | undefined, peerLabels: Record<string, string>): string {
  if (!c) return "…";
  if (c.title) return c.title;
  const peer = c.peerUserIds?.[0];
  if (peer && peerLabels[peer]) return peerLabels[peer];
  const enriched = (c.peers ?? []).find((p) => p.userId === peer) ?? c.peers?.[0];
  if (enriched) return labelFromPeer(enriched, peer);
  if (peer) return peer.slice(0, 10);
  return "…";
}

function pickListenDmIds(conversations: ConvoRow[]): string[] {
  return conversations
    .filter((c) => c.kind === "dm" && !c.membership.archived)
    .sort((a, b) => {
      const ur = (b.unreadCount ?? 0) - (a.unreadCount ?? 0);
      if (ur !== 0) return ur;
      const aAt = a.lastMessageAt ?? a.createdAt ?? 0;
      const bAt = b.lastMessageAt ?? b.createdAt ?? 0;
      return bAt - aAt;
    })
    .slice(0, MAX_CALL_LISTEN)
    .map((c) => c.id)
    .sort();
}

const EMPTY_META: CallMeta = {
  conversationId: null,
  callId: null,
  role: null,
  phase: "idle",
  connectedAt: null,
  ringingAt: null,
  video: false,
};

/**
 * App-shell call host for installed PWA / web: keeps DM ring listen alive on every
 * tab (Bible, Plans, Me, …), not only while ChatPanel is mounted.
 */
export function CallProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [conversations, setConversations] = useState<ConvoRow[]>([]);
  const [peerLabels, setPeerLabels] = useState<Record<string, string>>(() => loadPeerLabelCache());
  const [callOpen, setCallOpen] = useState(false);
  const [callPhase, setCallPhase] = useState<CallPhase>("idle");
  const [callVideo, setCallVideo] = useState(false);
  const [callNote, setCallNote] = useState<string | null>(null);
  const [peerLabel, setPeerLabel] = useState("…");
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [callSessionActive, setCallSessionActive] = useState(false);
  const [selfUserId, setSelfUserId] = useState(() => localStorage.getItem("lh.userId"));
  /** Bumped to force listen-socket rebind after close / visibility wake. */
  const [listenEpoch, setListenEpoch] = useState(0);
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const attempt = useRef(0);
  const captured = useRef<MediaStream | null>(null);
  const cameraSender = useRef<RTCRtpSender | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [switching, setSwitching] = useState(false);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(id);
  }, [notice]);
  const [micMuted, setMicMuted] = useState(false);

  const callRef = useRef<CallSession | null>(null);
  const expiresAt = useRef(0);
  const pendingOfferRef = useRef<string | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const incomingConvoRef = useRef<string | null>(null);
  const answeringRef = useRef(false);
  const conversationsRef = useRef<ConvoRow[]>([]);
  const peerLabelsRef = useRef<Record<string, string>>({});
  const metaRef = useRef<CallMeta>({ ...EMPTY_META });
  const selfUserIdRef = useRef<string | null>(null);
  const postedCallIdsRef = useRef<Set<string>>(new Set());
  const roomPaths = useRef(new Map<string, string>());
  const listenSocksRef = useRef<Map<string, WebSocket>>(new Map());
  const listenBootedRef = useRef(false);
  const listenReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callSessionActiveRef = useRef(false);
  const connectingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endCallRef = useRef<(reason: EndReason) => void>(() => {});

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);
  useEffect(() => {
    peerLabelsRef.current = peerLabels;
  }, [peerLabels]);
  useEffect(() => {
    selfUserIdRef.current = selfUserId;
  }, [selfUserId]);
  useEffect(() => {
    callSessionActiveRef.current = callSessionActive;
  }, [callSessionActive]);

  useEffect(() => {
    if (selfUserId) return;
    const load = () => {
      if (!getToken() || !navigator.onLine) return;
      void api<{ id?: string; userId?: string }>("/v1/me")
        .then((me) => setSelfUserId(me.id ?? me.userId ?? null))
        .catch(() => undefined);
    };
    load();
    window.addEventListener("online", load);
    return () => window.removeEventListener("online", load);
  }, [selfUserId]);

  const scheduleListenWake = useCallback(() => {
    if (listenReconnectTimerRef.current) return;
    listenReconnectTimerRef.current = setTimeout(() => {
      listenReconnectTimerRef.current = null;
      if (callSessionActiveRef.current) return;
      // Drop dead sockets so the listen effect re-opens them.
      for (const [id, sock] of [...listenSocksRef.current]) {
        if (sock.readyState === WebSocket.CLOSING || sock.readyState === WebSocket.CLOSED) {
          listenSocksRef.current.delete(id);
        }
      }
      setListenEpoch((n) => n + 1);
    }, LISTEN_RECONNECT_MS);
  }, []);

  const refreshConversations = useCallback(async () => {
    if (!getToken()) {
      setConversations([]);
      return;
    }
    if (!navigator.onLine) return;
    const [convoRes, friendsRes] = await Promise.allSettled([
      fetchConversationsList(),
      api<{
        friends: { user: { id: string; uid: string | null; nickname: string | null } }[];
      }>("/v1/friends"),
    ]);
    if (convoRes.status === "fulfilled") {
      const list = (Array.isArray(convoRes.value) ? convoRes.value : []) as ConvoRow[];
      setConversations(list);
      const fromPeers: Record<string, string> = {};
      for (const c of list) {
        for (const p of c.peers ?? []) {
          fromPeers[p.userId] = labelFromPeer(p, p.userId);
        }
      }
      if (Object.keys(fromPeers).length > 0) {
        setPeerLabels((prev) => mergePeerLabels(prev, fromPeers));
      }
    }
    if (friendsRes.status === "fulfilled") {
      const next: Record<string, string> = {};
      for (const f of friendsRes.value.friends ?? []) {
        next[f.user.id] = f.user.nickname || f.user.uid || f.user.id.slice(0, 10);
      }
      setPeerLabels((prev) => mergePeerLabels(prev, next));
    }
  }, []);

  useEffect(() => {
    const update = (e: Event) => setConversations((e as CustomEvent<ConvoRow[]>).detail);
    window.addEventListener("lh:conversations", update);
    const boot = window.setTimeout(() => void refreshConversations(), CONVERSATIONS_DEFER_MS);
    const timer = window.setInterval(() => void refreshConversations(), 90_000);
    return () => {
      window.removeEventListener("lh:conversations", update);
      window.clearTimeout(boot);
      window.clearInterval(timer);
    };
  }, [refreshConversations]);

  const setPhase = useCallback((phase: CallPhase) => {
    setCallPhase(phase);
    metaRef.current.phase = phase;
    if (phase === "connected") {
      const at = metaRef.current.connectedAt ?? Date.now();
      metaRef.current.connectedAt = at;
      setConnectedAt(at);
    }
    if (phase !== "connected") {
      setConnectedAt(null);
    }
    if (phase === "incoming" && !metaRef.current.ringingAt) {
      metaRef.current.ringingAt = Date.now();
    }
  }, []);

  const postCallRecord = useCallback(async (event: CallEvent, meta: CallMeta) => {
    if (!meta.conversationId) return;
    const dedupeKey = meta.callId ?? `${meta.conversationId}:${event}:${meta.ringingAt ?? 0}`;
    if (postedCallIdsRef.current.has(dedupeKey)) return;
    postedCallIdsRef.current.add(dedupeKey);
    const convo = conversationsRef.current.find((c) => c.id === meta.conversationId);
    const durationSec =
      event === "ended" && meta.connectedAt
        ? Math.max(0, Math.round((Date.now() - meta.connectedAt) / 1000))
        : undefined;
    try {
      await postControlMessage({
        conversationId: meta.conversationId,
        peerUserIds: convo?.peerUserIds ?? [],
        selfUserId: selfUserIdRef.current,
        kind: convo?.kind ?? "dm",
        payload: {
          v: 1,
          kind: "call",
          event,
          callId: meta.callId ?? undefined,
          durationSec,
          video: meta.video,
          direction: meta.role === "callee" ? "in" : "out",
        },
      });
    } catch {
      postedCallIdsRef.current.delete(dedupeKey);
    }
  }, []);

  const clearCallUi = useCallback(() => {
    if (metaRef.current.conversationId) closeCallAlert(metaRef.current.conversationId, expiresAt.current);
    expiresAt.current = 0;
    attempt.current++;
    cameraSender.current = null;
    setCameraOn(false);
    setSwitching(false);
    setFacing("user");
    callRef.current?.close();
    callRef.current = null;
    pendingOfferRef.current = null;
    pendingIceRef.current = [];
    incomingConvoRef.current = null;
    answeringRef.current = false;
    setCallSessionActive(false);
    setRemoteStream(null);
    captured.current?.getTracks().forEach((track) => track.stop());
    captured.current = null;
    setLocalStream(null);
    setCallOpen(false);
    setPhase("idle");
    setCallNote(null);
    setConnectedAt(null);
    setMicMuted(false);
    if (connectingTimerRef.current) {
      clearTimeout(connectingTimerRef.current);
      connectingTimerRef.current = null;
    }
    metaRef.current = { ...EMPTY_META };
    setCallVideo(false);
  }, [setPhase]);

  const endCall = useCallback(
    (reason: EndReason) => {
      const meta = { ...metaRef.current };
      if (meta.phase === "idle") return;
      if (
        reason === "local-hangup" &&
        !callRef.current &&
        meta.role === "callee" &&
        meta.conversationId
      ) {
        const sock = listenSocksRef.current.get(meta.conversationId);
        if (sock?.readyState === WebSocket.OPEN)
          sock.send(JSON.stringify({ type: "hangup", reason: "declined" }));
      }
      const event = callOutcome(meta.role, !!meta.connectedAt || meta.phase === "connected", reason);
      clearCallUi();
      void postCallRecord(event, meta);
    },
    [clearCallUi, postCallRecord],
  );
  endCallRef.current = endCall;

  const hangup = useCallback(() => {
    endCall("local-hangup");
  }, [endCall]);

  const armConnectingWatchdog = useCallback(() => {
    if (connectingTimerRef.current) clearTimeout(connectingTimerRef.current);
    connectingTimerRef.current = setTimeout(() => {
      connectingTimerRef.current = null;
      const phase = metaRef.current.phase;
      if (phase === "connected" || phase === "idle" || phase === "incoming") return;
      setNotice(t("chat.callTimeout"));
      endCallRef.current("local-hangup");
    }, CONNECTING_TIMEOUT_MS);
  }, [t]);

  const prepareIce = useCallback(async (): Promise<RTCIceServer[]> => {
    const fallback: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
    // Closed beta: refuse STUN-only — cross-NAT mobile calls never connect without TURN.
    const turn = await api<{
      username?: string;
      credential?: string;
      uris: string[];
      ttl: number;
      iceServers?: RTCIceServer[];
      hasRelay?: boolean;
      note?: string;
    }>("/v1/calls/turn-credentials", { method: "POST", body: "{}" });
    if (!turnResponseHasRelay(turn)) {
      throw new Error(t("chat.turnRelayMissing"));
    }
    const iceServers = buildIceServersFromTurnResponse(turn, fallback);

    return iceServers;
  }, [t]);

  const toggleMic = useCallback(() => {
    setMicMuted((prev) => {
      const next = !prev;
      const stream = callRef.current?.localStream ?? null;
      if (stream) {
        for (const track of stream.getAudioTracks()) track.enabled = !next;
      }
      return next;
    });
  }, []);

  const runCall = useCallback(
    async (
      conversationId: string,
      asAnswerer: boolean,
      opts?: { video?: boolean; peerLabel?: string },
    ) => {
      if (answeringRef.current || callRef.current) return;
      if (asAnswerer && expiresAt.current && Date.now() >= expiresAt.current) {
        endCall("peer-hangup");
        return;
      }
      if (asAnswerer) closeCallAlert(conversationId, expiresAt.current);
      const current = ++attempt.current;
      const active = () => current === attempt.current;
      answeringRef.current = true;
      setNotice("");
      window.dispatchEvent(new Event("lh:call-start"));
      const video = opts?.video ?? false;
      setCallVideo(video);
      if (opts?.peerLabel) setPeerLabel(opts.peerLabel);
      else {
        const c = conversationsRef.current.find((x) => x.id === conversationId);
        setPeerLabel(labelFor(c, peerLabelsRef.current));
      }
      setCallNote(null);
      setCallOpen(true);
      // Leave "incoming" immediately so a late re-ring cannot flash Accept again.
      // Callee shows connecting (ICE in progress); caller keeps "Calling…".
      const nextPhase: CallPhase = asAnswerer ? "connecting" : "outgoing";
      setPhase(nextPhase);
      metaRef.current = {
        ...metaRef.current,
        conversationId,
        role: asAnswerer ? "callee" : "caller",
        callId: asAnswerer ? metaRef.current.callId : crypto.randomUUID(),
        video,
        phase: nextPhase,
        connectedAt: null,
      };
      setConnectedAt(null);
      let early: MediaStream | undefined;
      armConnectingWatchdog();
      try {
        // Begin capture synchronously from the user's tap (iOS user activation).
        early = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: video ? { facingMode: "user" } : false,
        });
        if (!active()) {
          early.getTracks().forEach((t) => t.stop());
          return;
        }
        captured.current = early;
        setLocalStream(early);
        setCameraOn(video);
        const res = await api<{
          callId: string;
          signalingPath: string;
          note?: string;
        }>("/v1/chat/calls", {
          method: "POST",
          body: JSON.stringify({ conversationId }),
        });
        if (!active()) return;
        const iceServers = await prepareIce();
        if (!active()) return;
        const initialOfferSdp = asAnswerer ? pendingOfferRef.current : null;
        const initialIceCandidates = asAnswerer ? [...pendingIceRef.current] : [];
        const listener = listenSocksRef.current.get(conversationId);
        listenSocksRef.current.delete(conversationId);
        listener?.close(1000, "replaced");
        setCallSessionActive(true);
        const token = getToken();
        const wsUrl = token
          ? apiWsUrl(
              `${res.signalingPath}?token=${encodeURIComponent(token)}&conversationId=${encodeURIComponent(conversationId)}`,
            )
          : null;
        const session = await startCallSession({
          wsUrl,
          iceServers,
          refreshIce: prepareIce,
          role: asAnswerer ? "callee" : "caller",
          video,
          initialOfferSdp,
          initialIceCandidates,
          existingLocalStream: early,
          inviteId: metaRef.current.callId ?? undefined,
          onRemoteStream: (stream) => {
            if (!active()) return;
            // Attach media early; do NOT mark connected until ICE succeeds.
            setRemoteStream(stream);
            if (metaRef.current.phase === "outgoing" || metaRef.current.phase === "incoming") {
              setPhase("connecting");
            }
          },
          onNote: (m) => {
            if (!active()) return;
            if (m === "signal-error") return;
            if (m === "signal-reconnecting" || m === "signal-restored") {
              const pc = callRef.current?.pc;
              const restored = m === "signal-restored" && pc?.connectionState === "connected" &&
                pc.iceConnectionState !== "disconnected" && pc.iceConnectionState !== "failed";
              setCallNote(restored ? null : t("chat.reconnecting"));
              return;
            }
            if (m === "signal-closed") {
              setNotice(t("chat.callFailed"));
              endCall("peer-hangup");
              return;
            }
            // Ignore peer-ring on the session socket — re-offer must not reopen Accept UI.
            if (m === "peer-ring") return;
            if (m === "peer-hangup" || m === "peer-declined") {
              endCall(m);
              return;
            }
            if (m === "answered-remote-offer" || m === "got-remote-answer") {
              if (metaRef.current.phase !== "connected") setPhase("connecting");
              return;
            }
            if (m.startsWith("pc:")) {
              const state = m.slice(3);
              if (state === "connected") {
                if (connectingTimerRef.current) {
                  clearTimeout(connectingTimerRef.current);
                  connectingTimerRef.current = null;
                }
                setCallNote(null);
                setPhase("connected");
                return;
              }
              if (state === "failed" || state === "disconnected") {
                setPhase("connecting");
                setCallNote(t("chat.reconnecting"));
                armConnectingWatchdog();
                return;
              }
              // connecting / disconnected / new / closed — keep status UI, no log spam
              if (state === "connecting" && metaRef.current.phase !== "connected") {
                setPhase("connecting");
              }
              return;
            }
            // Quiet diagnostic chatter (reoffer / ice-restart / peer-joined).
            if (
              m.startsWith("reoffer:") ||
              m.startsWith("ice-restart") ||
              m === "peer-joined" ||
              m.startsWith("got-") ||
              m.startsWith("answered-") ||
              m.startsWith("sent-")
            ) {
              return;
            }
            setCallNote((prev) => (prev ? `${prev} · ${m}` : m));
          },
        });
        if (!active()) {
          session.close();
          return;
        }
        cameraSender.current = session.pc.getSenders().find((s) => s.track?.kind === "video") ?? null;
        callRef.current = session;
        pendingOfferRef.current = null;
        pendingIceRef.current = [];
        incomingConvoRef.current = null;
        setLocalStream(session.localStream);
        setMicMuted(false);
      } catch (e) {
        early?.getTracks().forEach((track) => track.stop());
        if (!active()) return;
        const reason = e instanceof Error ? e.message : "";
        setNotice(
          !early
            ? t(video ? "chat.cameraDenied" : "chat.micDenied")
            : reason === "turn_relay_required" || reason === t("chat.turnRelayMissing")
              ? t("chat.relayUnavailable")
              : t("chat.callFailed"),
        );
        if (asAnswerer) endCall("local-hangup");
        else clearCallUi();
      } finally {
        if (active()) answeringRef.current = false;
      }
    },
    [armConnectingWatchdog, clearCallUi, endCall, prepareIce, setPhase, t],
  );

  const acceptIncoming = useCallback(() => {
    if (incomingConvoRef.current)
      void runCall(incomingConvoRef.current, true, { video: metaRef.current.video });
  }, [runCall]);

  const startOutboundCall = useCallback(
    (conversationId: string, opts?: { video?: boolean; peerLabel?: string }) => {
      if (metaRef.current.phase !== "idle") return;
      const c = conversationsRef.current.find((row) => row.id === conversationId);
      if (c && c.kind !== "dm") {
        setNotice(t("chat.callDmOnly"));
        return;
      }
      void runCall(conversationId, false, opts);
    },
    [runCall, t],
  );

  async function changeCamera(next: "user" | "environment" | null) {
    const session = callRef.current;
    const sender = cameraSender.current;
    if (!session || !sender || switching) return;
    setSwitching(true);
    let nextTrack: MediaStreamTrack | undefined;
    try {
      const stream = session.localStream;
      const old = stream.getVideoTracks()[0];
      if (next) {
        const captureCamera = () =>
          navigator.mediaDevices.getUserMedia({
            video: { facingMode: next === facing ? next : { exact: next } },
            audio: false,
          });
        const capture = await captureCamera().catch(async (error) => {
          // Some mobile camera services allow only one open lens.
          if (error.name !== "NotReadableError" || !old || callRef.current !== session) throw error;
          old.stop();
          stream.removeTrack(old);
          setCameraOn(false);
          return captureCamera();
        });
        nextTrack = capture.getVideoTracks()[0];
        if (!nextTrack) throw new Error("camera_unavailable");
      }
      if (callRef.current !== session) {
        nextTrack?.stop();
        return;
      }
      await sender.replaceTrack(nextTrack ?? null);
      if (callRef.current !== session) {
        nextTrack?.stop();
        return;
      }
      if (old) {
        old.stop();
        stream.removeTrack(old);
      }
      if (nextTrack && next) {
        stream.addTrack(nextTrack);
        setFacing(next);
      }
      setLocalStream(new MediaStream(stream.getTracks()));
      setCameraOn(!!nextTrack);
      setCallNote(null);
    } catch {
      nextTrack?.stop();
      if (callRef.current === session) setCallNote(t("chat.cameraUnavailable"));
    } finally {
      if (callRef.current === session) setSwitching(false);
    }
  }

  const shareScreen = useCallback(
    async (conversationId?: string | null) => {
      const gate = probeDisplayMedia();
      if (!gate.available) {
        setCallNote((prev) => `${prev ?? ""} · ${t("chat.screenShareUnavailable")} (${gate.reason})`);
        return;
      }
      if (!callRef.current) {
        if (!conversationId) return;
        startOutboundCall(conversationId);
        // Wait briefly for the session to attach.
        for (let i = 0; i < 40 && !callRef.current; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      if (!callRef.current) return;
      try {
        await startScreenShare(callRef.current.pc);
        await callRef.current.sendScreenOffer();
        setCallNote((prev) => `${prev ?? ""} · screen-share-on · screen-offer`);
      } catch (e) {
        setCallNote(e instanceof Error ? e.message : "screen_share_failed");
      }
    },
    [startOutboundCall, t],
  );

  const endScreen = useCallback(async () => {
    if (!callRef.current) return;
    await stopScreenShare(callRef.current.pc, callRef.current.localStream);
    callRef.current.sendScreenStop();
    setCallNote((prev) => `${prev ?? ""} · screen-share-off`);
  }, []);

  const screenShareReady = canStartScreenShare();

  const [priority, setPriority] = useState(() =>
    new URLSearchParams(location.search).get("conversation"),
  );
  useEffect(
    () =>
      onCallAlert((id) => {
        if (callRef.current || answeringRef.current || incomingConvoRef.current) return;
        setPriority(id);
        const sock = listenSocksRef.current.get(id);
        if (sock && !incomingConvoRef.current) {
          listenSocksRef.current.delete(id);
          sock.close();
        }
        setListenEpoch((x) => x + 1);
      }),
    [],
  );
  const callListenKey = useMemo(() => {
    const ids = pickListenDmIds(conversations);
    if (priority && /^[\w-]{1,100}$/.test(priority))
      return [priority, ...ids.filter((id) => id !== priority)].join("|");
    return ids.join("|");
  }, [conversations, priority]);

  const alertIncoming = useCallback(
    (conversationId: string) => {
      if (loadNotifyPrefs().notifyCalls && document.visibilityState === "visible")
        navigator.vibrate?.([180, 100, 180]);
      if (document.visibilityState === "visible") return;
      showAppNotification({
        kind: "call",
        title: t("notify.incomingCall"),

        tag: `lh-call-${conversationId}`,
        force: true,
        onClickUrl: `/app/chat?conversation=${encodeURIComponent(conversationId)}`,
      });
    },
    [t],
  );

  // Global DM ring listen — keep sockets stable across list refreshes (add/remove only).
  useEffect(() => {
    if (!getToken()) {
      for (const [, sock] of listenSocksRef.current) sock.close();
      listenSocksRef.current.clear();
      return;
    }
    // Preserve unrelated listeners. Reopening all rooms after every call hits
    // the room creation rate limit for users with a full conversation list.
    if (callSessionActive) return;
    const dmIds = callListenKey ? callListenKey.split("|").filter(Boolean) : [];
    const wanted = new Set(dmIds);
    for (const [id, sock] of [...listenSocksRef.current]) {
      if (!wanted.has(id)) {
        sock.close();
        listenSocksRef.current.delete(id);
      } else if (sock.readyState === WebSocket.CLOSING || sock.readyState === WebSocket.CLOSED) {
        listenSocksRef.current.delete(id);
      }
    }
    const missing = dmIds.filter((id) => !listenSocksRef.current.has(id));
    if (missing.length === 0) return;

    let closed = false;
    const defer = priority || listenBootedRef.current ? 0 : LISTEN_DEFER_MS;
    listenBootedRef.current = true;
    const deferTimer = window.setTimeout(() => {
      void (async () => {
        await Promise.all(
          missing.map(async (conversationId) => {
            if (closed || !navigator.onLine || listenSocksRef.current.has(conversationId)) return;
            try {
              let signalingPath = roomPaths.current.get(conversationId);
              if (!signalingPath) {
                const res = await api<{ signalingPath: string }>("/v1/chat/calls", {
                  method: "POST",
                  body: JSON.stringify({ conversationId }),
                });
                signalingPath = res.signalingPath;
                roomPaths.current.set(conversationId, signalingPath);
              }
              if (closed) return;
              const url = apiWsUrl(
                `${signalingPath}?token=${encodeURIComponent(getToken()!)}&conversationId=${encodeURIComponent(conversationId)}`,
              );
              const sock = new WebSocket(url + "&listen=1");
              sock.onmessage = (ev) => {
                if (callRef.current || listenSocksRef.current.get(conversationId) !== sock) return;
                if (incomingConvoRef.current && incomingConvoRef.current !== conversationId) return;
                try {
                  const msg = JSON.parse(String(ev.data)) as {
                    type?: string;
                    reason?: string;
                    sdp?: string;
                    candidate?: RTCIceCandidateInit | null;
                    video?: boolean;
                    inviteId?: string;
                    expires?: number;
                  };
                  if (msg.type === "hangup") {
                    if (incomingConvoRef.current === conversationId) {
                      if (msg.reason === "answered-elsewhere") clearCallUi();
                      else endCallRef.current(msg.reason === "declined" ? "peer-declined" : "peer-hangup");
                    }
                    return;
                  }
                  if (
                    msg.type === "ice" &&
                    msg.candidate &&
                    incomingConvoRef.current === conversationId
                  ) {
                    pendingIceRef.current.push(msg.candidate);
                    return;
                  }
                  if (msg.type !== "ring" && msg.type !== "offer") return;
                  if (msg.type === "offer" && incomingConvoRef.current !== conversationId) return;
                  if (msg.expires && msg.expires <= Date.now()) return;
                  if (msg.type === "ring") expiresAt.current = msg.expires ?? Date.now() + 28000;
                  if (msg.type === "offer" && msg.sdp) {
                    if (pendingOfferRef.current !== msg.sdp) pendingIceRef.current = [];
                    pendingOfferRef.current = msg.sdp;
                  }
                  if (answeringRef.current) return;
                  const first = metaRef.current.phase !== "incoming";
                  const video =
                    msg.type === "offer" ? /^m=video [1-9]/m.test(msg.sdp ?? "") : msg.video === true;
                  incomingConvoRef.current = conversationId;
                  const c = conversationsRef.current.find((x) => x.id === conversationId);
                  const label = labelFor(c, peerLabelsRef.current);
                  setPeerLabel(label);
                  const inviteId =
                    typeof msg.inviteId === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(msg.inviteId)
                      ? msg.inviteId
                      : null;
                  metaRef.current = {
                    conversationId,
                    callId: inviteId ?? metaRef.current.callId ?? crypto.randomUUID(),
                    role: "callee",
                    phase: "incoming",
                    connectedAt: null,
                    ringingAt: metaRef.current.ringingAt ?? Date.now(),
                    video,
                  };
                  setCallVideo(video);
                  setCallOpen(true);
                  setPhase("incoming");
                  if (first) {
                    window.dispatchEvent(new Event("lh:call-start"));
                    alertIncoming(conversationId);
                  }
                } catch {
                  /* ignore */
                }
              };
              sock.onclose = (event) => {
                if (
                  event.reason === "replaced" &&
                  incomingConvoRef.current === conversationId &&
                  !answeringRef.current
                )
                  clearCallUi();
                if (listenSocksRef.current.get(conversationId) === sock) {
                  listenSocksRef.current.delete(conversationId);
                  if (!callSessionActiveRef.current) scheduleListenWake();
                }
              };
              sock.onerror = () => {
                try {
                  sock.close();
                } catch {
                  /* ignore */
                }
              };
              listenSocksRef.current.set(conversationId, sock);
            } catch (error) {
              // A delayed alert may refer to a room we have since left.
              // Never drain the listener budget retrying a rejected invitation.
              if (error instanceof Error && error.message === "forbidden") {
                if (!closed && priority === conversationId) setPriority(null);
                return;
              }
              /* listen optional per convo — retry on next wake */
              if (!closed) scheduleListenWake();
            }
          }),
        );
      })();
    }, defer);

    return () => {
      closed = true;
      window.clearTimeout(deferTimer);
      // Do not close live sockets here — effect re-runs on list refresh; we
      // only close on unmount / active call via the callSessionActive branch.
    };
  }, [
    alertIncoming,
    clearCallUi,
    callSessionActive,
    callListenKey,
    priority,
    listenEpoch,
    postCallRecord,
    scheduleListenWake,
    setPhase,
  ]);

  // Foreground wake: repair listen sockets killed while backgrounded.
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (metaRef.current.phase === "incoming" && Date.now() >= expiresAt.current)
        endCallRef.current("peer-hangup");
      if (callSessionActiveRef.current) {
        const link = callRef.current?.channel;
        if (link instanceof CallLink) link.probe();
        return;
      }
      if (!getToken()) return;
      void refreshConversations();
      scheduleListenWake();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
    };
  }, [refreshConversations, scheduleListenWake]);

  useEffect(() => {
    return () => {
      attempt.current++;
      captured.current?.getTracks().forEach((t) => t.stop());
      callRef.current?.close();
      if (listenReconnectTimerRef.current) {
        clearTimeout(listenReconnectTimerRef.current);
        listenReconnectTimerRef.current = null;
      }
      if (connectingTimerRef.current) {
        clearTimeout(connectingTimerRef.current);
        connectingTimerRef.current = null;
      }
      for (const [, sock] of listenSocksRef.current) sock.close();
      listenSocksRef.current.clear();
    };
  }, []);

  // Best-effort hangup when the tab is killed / navigated away mid-call.
  useEffect(() => {
    const onHide = () => {
      if (metaRef.current.phase === "idle") return;
      try {
        endCallRef.current("local-hangup");
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("pagehide", onHide);

    return () => {
      window.removeEventListener("pagehide", onHide);
    };
  }, []);

  const value = useMemo(
    () => ({
      callSessionActive,
      startOutboundCall,
      shareScreen,
      endScreen,
      screenShareReady,
    }),
    [callSessionActive, startOutboundCall, shareScreen, endScreen, screenShareReady],
  );

  useEffect(() => {
    if (callPhase !== "incoming") return;
    const timer = window.setTimeout(
      () => endCallRef.current("peer-hangup"),
      Math.max(0, expiresAt.current - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [callPhase]);

  return (
    <CallContext.Provider value={value}>
      {children}
      <NotifyHost />
      {notice && (
        <div role="alert" className="call-notice">
          {notice}
        </div>
      )}
      <CallOverlay
        pc={callRef.current?.pc}
        open={callOpen}
        phase={callPhase}
        peerLabel={peerLabel}
        note={callNote}
        connectedAt={connectedAt}
        localStream={localStream}
        remoteStream={remoteStream}
        video={callVideo}
        micMuted={micMuted}
        onAccept={acceptIncoming}
        onHangup={hangup}
        onToggleMic={callRef.current ? toggleMic : undefined}
        cameraOn={cameraOn}
        facing={facing}
        switching={switching}
        onToggleVideo={
          callVideo && cameraSender.current
            ? () => void changeCamera(cameraOn ? null : facing)
            : undefined
        }
        onFlipCamera={() => void changeCamera(facing === "user" ? "environment" : "user")}
      />
    </CallContext.Provider>
  );
}
