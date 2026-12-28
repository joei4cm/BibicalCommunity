import NetInfo from "@react-native-community/netinfo";
import { mobileVoiceDisk } from "../src/voice-disk";
import {
  type Outgoing,
  voiceTarget,
  voiceAudience,
  watchCallQuality,
  type CallQuality,
} from "@logoshome/shared";
import { useMessageTools } from "../src/MessageTools";
import { canPublish, channelInvitePath, channelInviteToken, type ChannelPreview, type MessageActivity } from "@logoshome/shared";
import { JoinGroup, GroupTools, useMobileBoard } from "../src/GroupBoard";
import InCallManager from "react-native-incall-manager";
import { toggleCallPush } from "../src/call-alerts";
import { GroupMembers } from "../src/GroupMembers";
import { CallLink, type GroupInfo } from "@logoshome/shared";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AppState,
  Alert,
  DeviceEventEmitter,
  Platform,
  Modal,
  Text,
  View,
  StyleSheet,
  Pressable,
  ScrollView,
  TextInput,
  ActivityIndicator,
} from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useChatDraft } from "../src/use-chat-draft";
import { randomUUID } from "expo-crypto";
import { type Clip, createVoiceDrafts, uploadVoice, PlayVoice, RecordVoice } from "../src/VoiceMessage";
import { useVisibleReceipt } from "../src/use-visible-receipt";
import { type VoiceDelivery, VoiceQueue, unreadMessages, chatMatches, messageReceiptState, t, parseChatPayload, formatCallDuration } from "@logoshome/shared";
import { api, getApiBase, getToken, hydrateToken } from "../src/api";
import { startCallSession, type CallSession } from "../src/call-session";
import { ensureBase64Globals } from "../src/crypto-polyfill";
import { decryptGroupFanout, encryptGroupFanout, isGroupFanoutHeader } from "../src/group-fanout";
import { useLocale } from "../src/locale";
import { decryptMobileMessage, encryptMobileMessage } from "../src/session-crypto";
import { humanizeStatus } from "../src/status";
import { buildIceServersFromTurnResponse, turnResponseHasRelay } from "../src/turn-ice";
import { RTCView, signalingWsUrl, type RnMediaStream } from "../src/webrtc";

ensureBase64Globals();

type Conversation = {
  id: string;
  kind: string;
  title: string | null;
  channelRevision?: string;
  group?: GroupInfo;
  peers?: { userId: string; nickname?: string | null; uid?: string | null }[];
  disappearingTtlSec: number | null;
  peerUserIds?: string[];
  subscriberCount?: number;
  peerLastReadAt?: number | null;
  unreadCount?: number;
  membership: { id: string; role: string; archived: boolean; lastReadAt?: number | null };
};

type Friend = { id: string; uid: string; nickname?: string | null };

type ChatMessage = MessageActivity & {
  id: string;
  contentType?: string;
  senderDeviceId?: string;
  senderUserId?: string | null;
  ratchetHeader: string;
  ciphertext: string;
  createdAt: number;
  expiresAt: number | null;
};

const TTL_OPTIONS = [
  { labelKey: "chat.ttlOff" as const, value: null as number | null },
  { labelKey: "chat.ttl1h" as const, value: 3600 },
  { labelKey: "chat.ttl1d" as const, value: 86400 },
  { labelKey: "chat.ttl7d" as const, value: 604800 },
];

/**
 * Mobile chat parity with web ChatPanel:
 * product x25519 (peer-scoped) → degraded bootstrap; group fan-out:v1; WebRTC + TURN.
 */
export default function MessagesScreen() {
  const { locale } = useLocale();
  const router = useRouter();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [plaintexts, setPlaintexts] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<"dm" | "group" | "channel">("dm");
  const [compose, setCompose] = useState(false);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [filter, setFilter] = useState("");
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [title, setTitle] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [composerHeight, setComposerHeight] = useState(40);
  const [note, setNote] = useState<string | null>(null);
  const [route, setRoute] = useState<"speaker" | "earpiece" | "external">("earpiece");
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState(false);
  const speaker = route === "speaker";
  const [quality,setQuality] = useState<CallQuality>();
  const [recovering, setRecovering] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [alertStatus, setAlertStatus] = useState("");
  const { room, wake } = useLocalSearchParams<{ room?: string; wake?: string }>();
  const [listenEpoch, setListenEpoch] = useState(0);
  const [callNote, setCallNote] = useState<string | null>(null);
  const [callPhase, setCallPhase] = useState<"idle" | "incoming" | "outgoing" | "connected">("idle");
  const [busy, setBusy] = useState(false);
  const [chatQuery, setChatQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [selfUserId, setSelfUserId] = useState<string | null>(null);
  const [selfDeviceId, setSelfDeviceId] = useState<string | null>(null);
  const [remoteStreamUrl, setRemoteStreamUrl] = useState<string | null>(null);
  const [callSessionActive, setCallSessionActive] = useState(false);
  const [video, setVideo] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [localUrl, setLocalUrl] = useState("");
  const attempt = useRef(0);
  const callRef = useRef<CallSession | null>(null);
  const pendingOfferRef = useRef<string | null>(null);
  const pendingIceRef = useRef<Record<string, unknown>[]>([]);
  const expiresAt = useRef(0);
  const incomingConvoRef = useRef<string | null>(null);
  const listenSocksRef = useRef<Map<string, WebSocket>>(new Map());
  const messagesRef = useRef<ChatMessage[]>([]);

  useEffect(() => {
    void hydrateToken()
      .then(async () => {
        if (getToken())
          setPushEnabled((await api<{ registered: boolean }>("/v1/calls/push")).registered);
      })
      .catch(() => {});
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      const link = callRef.current?.channel;
      if (link instanceof CallLink) link.probe();
      else setListenEpoch((n) => n + 1);
    });
    return () => listener.remove();
  }, []);

  useEffect(() => {
    if (!localUrl) return;
    let active = true;
    setRouteBusy(false);
    setRouteError(false);
    setRoute(video ? "speaker" : "earpiece");
    const listener =
      Platform.OS === "android"
        ? DeviceEventEmitter.addListener("onAudioDeviceChanged", ({ selectedAudioDevice }) => {
            if (active) setRoute(androidOutput(selectedAudioDevice));
          })
        : DeviceEventEmitter.addListener("WiredHeadset", ({ isPlugged }) => {
            if (active) setRoute(isPlugged ? "external" : video ? "speaker" : "earpiece");
          });
    InCallManager.start({ media: video ? "video" : "audio", auto: true });
    if (Platform.OS === "ios")
      void InCallManager.getIsWiredHeadsetPluggedIn()
        .then(({ isWiredHeadsetPluggedIn }) => {
          if (active && isWiredHeadsetPluggedIn) setRoute("external");
        })
        .catch(() => {});
    return () => {
      active = false;
      listener.remove();
      InCallManager.stop();
    };
  }, [!!localUrl, video]);

  function androidOutput(device: string) {
    return device === "SPEAKER_PHONE" ? "speaker" : device === "EARPIECE" ? "earpiece" : "external";
  }

  async function toggleRoute() {
    const session = callRef.current;
    if (!session || routeBusy) return;
    setRouteBusy(true);
    setRouteError(false);
    try {
      if (Platform.OS === "android") {
        const target = speaker ? "EARPIECE" : "SPEAKER_PHONE";
        const { selectedAudioDevice } = await InCallManager.chooseAudioRoute(target);
        if (callRef.current !== session) return;
        setRoute(androidOutput(selectedAudioDevice));
        setRouteError(selectedAudioDevice !== target);
      } else {
        InCallManager.setForceSpeakerphoneOn(!speaker);
        const wired = await InCallManager.getIsWiredHeadsetPluggedIn();
        if (callRef.current === session)
          setRoute(!speaker ? "speaker" : wired.isWiredHeadsetPluggedIn ? "external" : "earpiece");
      }
    } catch {
      if (callRef.current === session) setRouteError(true);
    } finally {
      if (callRef.current === session) setRouteBusy(false);
    }
  }

  const selected = conversations.find((c) => c.id === selectedId) ?? null;
  const endpoint = getApiBase();
  const recordings = useMemo(
    () => createVoiceDrafts(selfUserId ? mobileVoiceDisk(endpoint, selfUserId) : undefined),
    [endpoint, selfUserId],
  );
  const savingOfflineText = useRef(false);
  const [connected, setConnected] = useState<boolean | null>(null);
  useEffect(
    () =>
      NetInfo.addEventListener((info) =>
        setConnected(
          info.isConnected === false || info.isInternetReachable === false ? false : info.isConnected,
        ),
      ),
    [],
  );
  const voiceDrafts = useSyncExternalStore(recordings.subscribe, recordings.snapshot);
  useEffect(() => {
    void recordings.restore();
    return recordings.clear;
  }, [recordings]);
  const queued = useMemo(
    () =>
      [...voiceDrafts]
        .filter(([key]) => key.startsWith("take:"))
        .sort((a, b) => (a[1].delivery.queuedAt ?? 0) - (b[1].delivery.queuedAt ?? 0)),
    [voiceDrafts],
  );
  const voiceQueue = useMemo(() => new VoiceQueue(), [selectedId, selected?.membership.id]);
  const channelRevision = useRef(selected?.channelRevision);
  channelRevision.current = selected?.channelRevision;
  const groupRevision = useRef(selected?.group?.revision);
  groupRevision.current = selected?.group?.revision;
  const mutedUntil = selected?.group?.members.find(m => m.userId === selfUserId)?.mutedUntil ?? 0;
  const [, tick] = useState(0);
  useEffect(() => {
    const delay = mutedUntil - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => tick(v => v + 1), delay + 50);
    return () => clearTimeout(timer);
  }, [mutedUntil]);
  const muted = mutedUntil > Date.now();
  const alone = selected?.group?.members.length === 1;
  const isChannel = selected?.kind === "channel";
  const readOnly = isChannel && !canPublish(selected.membership.role);
  const { store: composer, snapshot: draft } = useChatDraft(
    getApiBase(), selfUserId, readOnly ? null : selected?.id ?? null,
  );
  // Only a non-optimistic row from this sender can acknowledge an outstanding post.
  useEffect(() => {
    const post = draft.pending;
    if (!post || !composer || draft.sending) return;
    const delivered = messages.find(m => !m.id.startsWith("temp_") &&
      m.senderUserId === selfUserId && m.ciphertext === post.ciphertext &&
      m.ratchetHeader === post.ratchetHeader);
    if (delivered) {
      setPlaintexts(prev => ({ ...prev, [delivered.id]: post.text }));
      void composer.confirm(post.requestId);
    }
  }, [composer, draft.pending, draft.sending, messages, selfUserId]);
  const activeId = useRef(selectedId);
  activeId.current = selectedId;
  const peer = selected?.peerUserIds?.[0] ?? null;

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const refresh = useCallback(async () => {
    await hydrateToken();
    if (!getApiBase()) {
      setNote("api_base_required");
      return;
    }
    if (!getToken()) {
      setNote("login_required");
      return;
    }
    const res = await api<{ conversations: Conversation[] }>("/v1/chat/conversations");
    if ((groupRevision.current || channelRevision.current) && !res.conversations.some(c => c.id === activeId.current))
      setSelectedId(null);
    setConversations(
      res.conversations.filter((c) => (showArchived ? c.membership.archived : !c.membership.archived)),
    );
    setNote(null);
  }, [showArchived]);

  const board = useMobileBoard(
    selected?.group || isChannel ? selected.id : undefined,
    selected?.membership.role,
    refresh,
    isChannel,
  );
  function voicePreview(membership: string) {
    const waiting=queued.find(([,r])=>r.membership===membership);
    if(waiting)return " · "+t(locale,waiting[1].failed?"chat.queueReview":"chat.queueWaiting");
    const row = voiceDrafts.get(membership);
    if (!row?.clip) return "";
    const label = t(locale, row.delivery.pending ? "draft.pending" : "chat.draftLabel");
    return ` · ${label} · ${t(locale,"chat.voice")} ${formatCallDuration(Math.ceil(row.clip.durationMs / 1000))}`;
  }
  const visibleChats = conversations.filter(c => chatMatches(chatQuery, [
    voiceDrafts.get(c.membership.id)?.clip ? t(locale, "chat.voice") : undefined,
    c.title, ...(c.peers ?? []).flatMap(p => [p.nickname, p.uid]),
  ]));
  const unread = unreadMessages(messages, selfUserId, selected?.membership.lastReadAt ?? 0, Date.now());
  const latestUnread = unread.at(-1);
  const confirmRead = useCallback((id: string, at: number) => {
    if (activeId.current !== id) return;
    const remaining = unreadMessages(messagesRef.current, selfUserId, at, Date.now()).length;
    setConversations(prev => prev.map(c => c.id !== id || (c.membership.lastReadAt ?? 0) > at
      ? c : { ...c, unreadCount: remaining, membership: { ...c.membership, lastReadAt: at } }));
  }, [selfUserId]);
  const scroll = useRef<ScrollView>(null);
  const { viewport, bubble, check } = useVisibleReceipt(selected?.id,
    callPhase === "idle" && latestUnread && plaintexts[latestUnread.id] != null &&
    plaintexts[latestUnread.id] !== "[ciphertext]"
      ? latestUnread.createdAt : undefined, confirmRead);
  const threadOffset = useRef(0);
  const pinOffset = useRef<{ id: string; y: number } | null>(null);
  async function locatePin(id: string, at: number) {
    if (!selectedId || !selfUserId) return;
    if (pinOffset.current?.id === id && messages.some((m) => m.id === id)) {
      scroll.current?.scrollTo({ y: threadOffset.current + pinOffset.current.y - 16 });
      return;
    }
    try {
      const page = await api<{ messages: ChatMessage[] }>(
        `/v1/chat/conversations/${selectedId}/messages?before=${at + 1}&limit=50`,
      );
      const message = page.messages.find((m) => m.id === id);
      if (!message) throw new Error("missing");
      const plain =
        plaintexts[id] ||
        (await decryptGroupFanout({
          conversationId: selectedId,
          selfUserId,
          ratchetHeader: message.ratchetHeader,
          ciphertext: message.ciphertext,
        }));
      const payload = parseChatPayload(plain);
      if (activeId.current !== selectedId) return;
      Alert.alert(
        t(locale, "board.pinned"),
        payload?.kind === "media"
          ? payload.name
          : payload?.kind === "text"
            ? payload.text
            : t(locale, "chat.locked"),
      );
    } catch {
      if (activeId.current === selectedId) Alert.alert(t(locale, "chat.replyMissing"));
    }
  }
  const changes = useRef<number | undefined>(undefined);
  const request = useRef(0);
  const tools = useMessageTools({
    locale,selected,threads:conversations,self:selfUserId,messages,plaintexts,muted,refresh,
    reload: async id => { await loadMessages(id,"incremental"); },open:setSelectedId
  });
  const loadMessages = useCallback(
    async (conversationId: string, mode: "full" | "incremental" = "full") => {
      const seq = ++request.current;
      const prior = new Map(messagesRef.current.map(m=>[m.id,m]));
      const known = mode === "incremental" ? messagesRef.current : [];
      const after = known.length > 0 ? known.reduce((max, m) => Math.max(max, m.createdAt), 0) : 0;
      let qs = after > 0 ? `?after=${after}&limit=100` : mode === "full" ? "?limit=50" : "?limit=100";
      qs += "&read=manual";
      if (changes.current != null && after) qs+="&sinceChange="+changes.current;
      const res = await api<{
        updates?:ChatMessage[];
        messageRevision?:number;
        channelRevision?:string;
        boardRevision?: string;
        groupRevision?: string;
        messages: ChatMessage[];
        lastReadAt?: number;
        peerLastReadAt?: number | null;
        subscriberCount?: number;
      }>(`/v1/chat/conversations/${conversationId}/messages${qs}`).catch(e => {
        if (e instanceof Error && e.message === "forbidden" && activeId.current === conversationId) {
          setSelectedId(null);
          void refresh().catch(() => {});
        }
        throw e;
      });
      if (activeId.current !== conversationId || seq!==request.current) return;
      changes.current=res.messageRevision;
      if (res.channelRevision!==undefined && res.channelRevision!==channelRevision.current)
        void refresh().catch(()=>{});
      if (res.boardRevision !== undefined)
        board.signalChange(conversationId + ":" + res.boardRevision + ":" + res.groupRevision);
      if (res.groupRevision !== undefined && res.groupRevision !== groupRevision.current)
        void refresh().catch(() => {});
      setConversations(prev => {
        const row = prev.find(c => c.id === conversationId);
        const count = row?.kind === "channel" ? res.subscriberCount : undefined;
        if (!row) return prev;
        const through = Math.max(res.lastReadAt ?? 0, row.membership.lastReadAt ?? 0);
        const unreadCount = row.membership.archived ? 0 : Math.max(
          unreadMessages(messagesRef.current, selfUserId, through, Date.now()).length,
          through === (row.membership.lastReadAt ?? 0) ? row.unreadCount ?? 0 : 0,
        );
        if (row.peerLastReadAt === res.peerLastReadAt && row.subscriberCount === count &&
          row.unreadCount === unreadCount && row.membership.lastReadAt === through) return prev;
        return prev.map(c => c.id === conversationId
          ? { ...c, peerLastReadAt: res.peerLastReadAt, subscriberCount: count,
              unreadCount, membership: { ...c.membership, lastReadAt: through } } : c);
      });
      const now = Date.now();
      const incoming = res.messages.filter((m) => m.expiresAt == null || m.expiresAt > now);
      const knownIds = new Set(known.map((m) => m.id));
      const fresh = after > 0 ? incoming.filter((m) => !knownIds.has(m.id)) : incoming;
      const updates=new Map((res.updates??[]).filter(m=>knownIds.has(m.id)).map(m=>[m.id,m]));
      if (after > 0 && !fresh.length && !updates.size && known.every(m=>m.expiresAt==null||m.expiresAt>now)) return;
      const live =
        after > 0
          ? [...known.map(m=>updates.get(m.id)??m).filter((m) => m.expiresAt == null || m.expiresAt > now), ...fresh].sort(
              (a, b) => a.createdAt - b.createdAt,
            )
          : incoming;
      messagesRef.current = live;
      setMessages(live);
      const toDecode = after > 0 ? [...fresh,...Array.from(updates.values()).filter(m=>
        m.recalledAt || m.editedAt!==prior.get(m.id)?.editedAt)] : live;
      const decoded: Record<string, string> = {};
      const CONCURRENCY = 8;
      for (let i = 0; i < toDecode.length; i += CONCURRENCY) {
        const chunk = toDecode.slice(i, i + CONCURRENCY);
        const parts = await Promise.all(
          chunk.map(async (m) => {
            try {
              const remembered=tools.remembered(m);
              if(remembered!=null)return [m.id,remembered] as const;
              if (isGroupFanoutHeader(m.ratchetHeader) && selfUserId) {
                return [
                  m.id,
                  await decryptGroupFanout({
                    conversationId,
                    ratchetHeader: m.ratchetHeader,
                    ciphertext: m.ciphertext,
                    selfUserId,
                  }),
                ] as const;
              }
              const pt = await decryptMobileMessage(
                conversationId,
                m.ratchetHeader,
                m.ciphertext,
                peer,
                selfUserId,
              );
              return [m.id, pt ?? "[ciphertext]"] as const;
            } catch {
              return [m.id, "[ciphertext]"] as const;
            }
          }),
        );
        if (activeId.current !== conversationId || seq!==request.current) return;
        for (const [id, text] of parts) decoded[id] = text;
        if (i + CONCURRENCY < toDecode.length) {
          setPlaintexts((prev) => ({ ...prev, ...Object.fromEntries(parts) }));
        }
      }
      setPlaintexts((prev) => {
        for (const [id, text] of Object.entries(decoded)) {
          if (text === "[ciphertext]" && prev[id] &&
            (prior.get(id)?.editedAt??0)===(live.find(m=>m.id===id)?.editedAt??0)) decoded[id] = prev[id]!;
        }
        return after > 0 ? { ...prev, ...decoded } : decoded;
      });
    },
    [peer, selfUserId, refresh, selected?.membership.id, board.signalChange],
  );

  useEffect(() => {
    void (async () => {
      await hydrateToken();
      if (!getToken()) return;
      try {
        const me = await api<{ id?: string; userId?: string }>("/v1/me");
        setSelfUserId(me.id ?? me.userId ?? null);
      } catch {
        setSelfUserId(null);
      }
      try {
        const stored = await AsyncStorage.getItem("lh.deviceId");
        setSelfDeviceId(stored);
      } catch {
        setSelfDeviceId(null);
      }
    })();
  }, []);

  useEffect(() => {
    void refresh().catch((e) => setNote(e instanceof Error ? e.message : "error"));
  }, [refresh]);

  useEffect(() => {
    changes.current=undefined;
    messagesRef.current = [];
    setMessages([]);
    setPlaintexts({});
    if (!selectedId) return;
    void loadMessages(selectedId).catch((e) => setNote(e instanceof Error ? e.message : "error"));
  }, [selectedId, loadMessages]);

  /** Soft realtime: incremental poll (not full re-decrypt every 2.5s). */
  useEffect(() => {
    if (!selectedId) return;
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      const mode = ticks % 12 === 0 ? "full" : "incremental";
      void loadMessages(selectedId, mode).catch(() => {});
    }, 5_000);
    return () => clearInterval(timer);
  }, [selectedId, loadMessages]);

  useEffect(() => {
    return () => {
      attempt.current++;
      callRef.current?.close();
      callRef.current = null;
      for (const sock of listenSocksRef.current.values()) sock.close();
      listenSocksRef.current.clear();
    };
  }, []);

  function invitationError(e: unknown) {
    Alert.alert(t(locale, e instanceof Error && e.message === "invite_invalid"
      ? "channel.invalid" : "channel.failed"));
  }

  async function subscription(action: { token: string } | { leave: string }) {
    setBusy(true);
    try {
      let id: string | null = null;
      if ("token" in action) {
        const result = await api<{ id: string }>(channelInvitePath, {
          method: "POST",
          body: JSON.stringify({ token: action.token, apply: true }),
        });
        id = result.id;
      } else {
        await api("/v1/chat/channels/" + action.leave + "/subscribe", { method: "DELETE" });
      }
      await refresh();
      setSelectedId(id);
      setShowArchived(false);
      setCode("");
      setJoining(false);
      setCompose(false);
    } catch (e) {
      invitationError(e);
    } finally {
      setBusy(false);
    }
  }

  async function previewChannel() {
    const token = channelInviteToken(code);
    if (!token) return Alert.alert(t(locale, "channel.invalid"));
    setBusy(true);
    try {
      const preview = await api<ChannelPreview>(channelInvitePath, {
        method: "POST",
        body: JSON.stringify({ token }),
      });
      const count = t(locale, "channel.subscribers").replace("{{count}}", String(preview.subscriberCount));
      const description = [
        t(locale, "channel.private") + " · " + count,
        t(locale, "board.expires") + " " + new Date(preview.expiresAt).toLocaleString(locale),
        t(locale, preview.id ? "channel.subscribed" : "channel.hint"),
      ].join("\n");
      Alert.alert(preview.title, description, [
        { text: t(locale, "landing.close"), style: "cancel" },
        {
          text: t(locale, preview.id ? "channel.open" : "channel.subscribe"),
          onPress: () => void subscription({ token }),
        },
      ]);
    } catch (e) {
      invitationError(e);
    } finally {
      setBusy(false);
    }
  }

  async function createConversation() {
    setBusy(true);
    try {
      await hydrateToken();
      if (!getToken()) {
        setNote("login_required");
        return;
      }
      if (kind === "dm") {
        const existing = conversations.find(c => c.kind === "dm" && c.peerUserIds?.[0] === memberIds[0]);
        if (existing) {
          setSelectedId(existing.id);
          setCompose(false);
          return;
        }
      }
      const res = await api<{ id: string }>("/v1/chat/conversations", {
        method: "POST",
        body: JSON.stringify({
          kind,
          title: kind === "dm" ? undefined : title.trim() || undefined,
          memberIds,
        }),
      });
      setMemberIds([]);
      setCompose(false);
      setShowArchived(false);
      setTitle("");
      await refresh();
      setSelectedId(res.id);
      setNote(null);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function patchTtl(ttl: number | null) {
    if (!selectedId) return;
    setBusy(true);
    try {
      await api(`/v1/chat/conversations/${selectedId}`, {
        method: "PATCH",
        body: JSON.stringify({ disappearingTtlSec: ttl }),
      });
      await refresh();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function archiveConversation(archived: boolean) {
    if (!selectedId) return;
    setBusy(true);
    try {
      await api(`/v1/chat/conversations/${selectedId}`, {
        method: "PATCH",
        body: JSON.stringify({ archived }),
      });
      if (archived) setSelectedId(null);
      await refresh();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function send(envelope?: string, retry = false, delivery?: VoiceDelivery, thread = selected) {
    const session = getToken();
    const server = getApiBase();
    if (!thread || !session || !selfUserId || (!delivery?.target && (readOnly || muted || alone))) return false;
    const isChannel = thread.kind === "channel";
    if(!envelope&&!retry&&connected===false&&composer&&draft.ready&&!draft.pending&&!draft.sending){
      if (savingOfflineText.current) return false;
      savingOfflineText.current = true;
      try {
        const stored = await recordings.enqueueText(draft.text.trim(), voiceTarget(thread));
        if (stored && composer.read().revision === draft.revision) await composer.edit("");
        return stored;
      } finally {
        savingOfflineText.current = false;
      }
    }
    const attempt = envelope ? undefined : composer?.begin(retry);
    if (!envelope && !attempt) return false;
    const conversationId = thread.id;
    const text = envelope ?? attempt!.text;
    let peers = thread.peerUserIds ?? [];
    let expiresAt = thread.disappearingTtlSec
      ? Date.now() + thread.disappearingTtlSec * 1000
      : undefined;
    const tempId = `temp_${Date.now().toString(36)}`;
    let requestId: string | undefined;
    let painted = false;
    try {
      let ratchetHeader: string;
      let ciphertext: string;
      let mode: string;

      if (isChannel && !attempt?.pending && !delivery?.pending) {
        const audience = await api<{ revision?: string; peerUserIds: string[] }>("/v1/chat/channels/" + conversationId);
        if (delivery?.target && audience.revision !== thread.channelRevision) throw new Error("channel_changed");
        peers = audience.peerUserIds??[];
        if (!peers.length || !selfUserId) throw new Error("channel_empty");
      }
      const pending = delivery?.pending ?? attempt?.pending;
      if (pending) {
        ({ ratchetHeader, ciphertext, mode, expiresAt } = pending);
      } else if ((thread.kind === "group" || isChannel) && peers.length >= 1 && selfUserId) {
        const fanout = await encryptGroupFanout({
          conversationId,
          plaintext: text,
          fromUserId: selfUserId,
          peerUserIds: peers,
        });
        ratchetHeader = fanout.ratchetHeader;
        ciphertext = fanout.ciphertext;
        mode = fanout.degradedPeers.length > 0 ? "degraded" : "group-fanout";
      } else {
        const enc = await encryptMobileMessage(conversationId, text, peers[0] ?? null, selfUserId);
        ratchetHeader = enc.ratchetHeader;
        ciphertext = enc.ciphertext;
        mode = enc.mode;
      }

      if (getToken() !== session || getApiBase() !== server) throw new Error("send_cancelled");
      if (delivery) {
        delivery.pending ??= { requestId: randomUUID(), plaintext: text, ratchetHeader, ciphertext, mode, expiresAt };
        requestId = delivery.pending.requestId;
        await delivery.checkpoint?.();
      } else requestId = await attempt?.prepare({ ratchetHeader, ciphertext, mode, expiresAt });
      if (getToken() !== session || getApiBase() !== server) throw new Error("send_cancelled");
      const createdAt = Date.now();
      const optimistic: ChatMessage = {
        id: tempId,
        senderDeviceId: selfDeviceId ?? undefined,
        senderUserId: selfUserId,
        ratchetHeader,
        ciphertext,
        createdAt,
        expiresAt: expiresAt ?? null,
      };
      if (!delivery && activeId.current !== conversationId) throw new Error("send_cancelled");
      const alreadyVisible = delivery && messagesRef.current.some(m =>
        !m.id.startsWith("temp_") && m.senderUserId === selfUserId &&
        m.ciphertext === ciphertext && m.ratchetHeader === ratchetHeader);
      if (!alreadyVisible && activeId.current === conversationId) {
        setMessages((prev) => {
          const next = [...prev, optimistic];
          messagesRef.current = next;
          return next;
        });
        setPlaintexts((p) => ({ ...p, [tempId]: text }));
        painted = true;
      }

      const res = await api<{ id: string; createdAt:number }>(`/v1/chat/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ requestId, ratchetHeader, ciphertext, contentType: "msg", expiresAt }),
      });
      if (requestId && !delivery) await composer?.confirm(requestId);
      if (activeId.current !== conversationId) return true;
      setMessages((prev) => {
        const rest = prev.filter((m) => m.id !== tempId && m.id !== res.id);
        const base = prev.find((m) => m.id === res.id || m.id === tempId) ?? optimistic;
        const next = [...rest, { ...base, id: res.id, createdAt:res.createdAt, ratchetHeader, ciphertext }].sort(
          (a, b) => a.createdAt - b.createdAt,
        );
        messagesRef.current = next;
        return next;
      });
      setPlaintexts((p) => {
        const next = { ...p };
        delete next[tempId];
        next[res.id] = text;
        return next;
      });
      if (mode === "degraded") {
        setNote("chat_degraded_no_peer_keys");
      } else {
        setNote(null);
      }
      void loadMessages(conversationId, "incremental").catch(() => {});
      return true;
    } catch (e) {
      const changed = e instanceof Error && (["group_changed","group_muted","channel_changed"].includes(e.message)||(isChannel&&e.message==="forbidden"));
      if (changed && delivery) delivery.pending = undefined;
      else if (changed && requestId) await composer?.rejectAudience(requestId);
      if (activeId.current !== conversationId) return false;
      if (changed) {
        void refresh().catch(() => {});
        Alert.alert(t(locale, "group.changed"));
      }
      if (painted) {
        setMessages((prev) => {
          const next = prev.filter((m) => m.id !== tempId);
          messagesRef.current = next;
          return next;
        });
        setPlaintexts((p) => {
          const next = { ...p };
          delete next[tempId];
          return next;
        });
      }
      if (!delivery && !changed && (!composer?.read().pending || envelope)) setNote(e instanceof Error ? e.message : "error");
      return false;
    } finally {
      attempt?.finish();
    }
  }


  async function deliverQueued({ clip, text }: Outgoing<Clip>, delivery: VoiceDelivery) {
    const session = getToken();
    const target = delivery.target;
    if (!target || !session || !selfUserId || endpoint !== getApiBase()) return false;
    const list = await api<{ conversations: Conversation[] }>("/v1/chat/conversations");
    const thread = list.conversations.find(
      (c) => c.id === target.id && c.membership.id === target.membership,
    );
    if (
      !thread ||
      session !== getToken() ||
      voiceAudience(thread) !== target.audience ||
      (thread.kind === "channel" && !canPublish(thread.membership.role)) ||
      (thread.group?.members.find((m) => m.userId === selfUserId)?.mutedUntil ?? 0) > Date.now() ||
      (delivery.pending?.expiresAt ?? Infinity) <= Date.now()
    )
      return false;
    if (text) return send(text, false, delivery, thread);
    if (!clip) return false;
    const raw = delivery.pending?.plaintext ?? (await uploadVoice(clip, locale, session, endpoint));
    if (session !== getToken() || endpoint !== getApiBase()) return false;
    return send(raw, false, delivery, thread);
  }
  useEffect(() => {
    if (!connected || busy || callPhase !== "idle" || !queued.length) return;
    const run = () => {
      if (AppState.currentState === "active") void recordings.drain(deliverQueued);
    };
    const timer = setTimeout(run, 350);
    const watch = AppState.addEventListener("change", run);
    return () => {
      clearTimeout(timer);
      watch.remove();
    };
  }, [recordings, queued, connected, busy, callPhase]);
  async function prepareIce() {
    try {
      const turn = await api<{
        username?: string;
        credential?: string;
        uris: string[];
        ttl: number;
        iceServers?: { urls: string | string[]; username?: string; credential?: string }[];
        hasRelay?: boolean;
      }>("/v1/calls/turn-credentials", { method: "POST", body: "{}" });
      if (turnResponseHasRelay(turn)) return buildIceServersFromTurnResponse(turn);
    } catch {
      /* Give a single actionable error below. */
    }
    throw new Error("turn_relay_required");
  }

  async function startCall(asAnswerer = false, wantsVideo = false) {
    if (callSessionActive || busy) return;
    if (asAnswerer && expiresAt.current <= Date.now()) {
      hangup();
      return;
    }
    const epoch = ++attempt.current;
    const current = () => epoch === attempt.current;
    const conversationId = (asAnswerer ? incomingConvoRef.current : null) ?? selectedId;
    if (!conversationId) return;
    if (asAnswerer && conversationId !== selectedId) {
      setSelectedId(conversationId);
    }
    setBusy(true);
    setCallNote(null);
    setVideo(wantsVideo);
    setCameraOn(wantsVideo);
    setCallPhase("outgoing");
    setRecovering(false);
    const initialOfferSdp = asAnswerer ? pendingOfferRef.current : null;
    const initialIceCandidates = asAnswerer ? [...pendingIceRef.current] : [];
    try {
      callRef.current?.close();
      callRef.current = null;
      setRemoteStreamUrl(null);
      // Drop this DM's listen socket before the session WS (DM maxPeers=2).
      const listenSock = listenSocksRef.current.get(conversationId);
      if (listenSock) {
        listenSocksRef.current.delete(conversationId);
        try {
          listenSock.close(1000, "replaced");
        } catch {
          /* ignore */
        }
      }
      setCallSessionActive(true);

      const res = await api<{ callId: string; signalingPath: string; note?: string }>(
        "/v1/chat/calls",
        {
          method: "POST",
          body: JSON.stringify({ conversationId }),
        },
      );

      const iceServers = await prepareIce();
      if (!current()) return;
      const token = getToken();
      const base = getApiBase();
      const wsUrl =
        token && base ? signalingWsUrl(base, res.signalingPath, token, conversationId) : null;

      const session = await startCallSession({
        wsUrl,
        iceServers,
        refreshIce: prepareIce,
        role: asAnswerer ? "callee" : "caller",
        video: wantsVideo,
        initialOfferSdp,
        initialIceCandidates,
        onRemoteStream: (stream: RnMediaStream) => {
          if (current()) setRemoteStreamUrl(stream.toURL());
        },
        onNote: (m) => {
          if (!current()) return;
          if (m === "pc:connected") {
            setRecovering(false);
            setCallPhase("connected");
          }
          if (m === "signal-reconnecting" || m === "pc:failed" || m === "pc:disconnected")
            setRecovering(true);
          if (m === "signal-restored" && callRef.current?.pc.connectionState === "connected" &&
            !["failed", "disconnected"].includes(callRef.current.pc.iceConnectionState))
            setRecovering(false);
          if (m === "peer-hangup" || m === "signal-closed") hangup();
        },
      });
      if (!current()) {
        session.close();
        return;
      }
      callRef.current = session;
      setLocalUrl(session.localStream.toURL());
      pendingOfferRef.current = null;
      pendingIceRef.current = [];
      incomingConvoRef.current = null;
    } catch (e) {
      if (!current()) return;
      hangup();
      setCallNote(
        t(
          locale,
          e instanceof Error && e.message === "turn_relay_required"
            ? "chat.relayUnavailable"
            : "chat.callFailed",
        ),
      );
    } finally {
      if (current()) setBusy(false);
    }
  }

  function hangup() {
    attempt.current++;
    setBusy(false);
    setLocalUrl("");
    setElapsed(0);
    setRecovering(false);
    setMicMuted(false);
    setCameraOn(false);
    setVideo(false);
    const sock = listenSocksRef.current.get(incomingConvoRef.current ?? "");
    if (sock?.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "hangup" }));
    callRef.current?.close();
    callRef.current = null;
    setRemoteStreamUrl(null);
    setCallSessionActive(false);
    setCallPhase("idle");
    pendingOfferRef.current = null;
    pendingIceRef.current = [];
    incomingConvoRef.current = null;
    setCallNote(null);
  }

  useEffect(() => {
    if (callPhase === "idle") return;
    if (callPhase === "connected") {
      const at = Date.now();
      const timer = setInterval(() => setElapsed(Math.floor((Date.now() - at) / 1000)), 1000);
      return () => clearInterval(timer);
    }
    const timeout = setTimeout(
      () => {
        hangup();
        setCallNote(t(locale, "chat.callTimeout"));
      },
      callPhase === "incoming" ? Math.max(0, expiresAt.current - Date.now()) : 35000,
    );
    return () => clearTimeout(timeout);
  }, [callPhase]);

  useEffect(() => {
    setQuality(undefined);
    if (callPhase !== "connected" || recovering) return;
    return watchCallQuality(async () => {
      const stats = await callRef.current?.pc.getStats();
      return stats ? Array.from(stats.values()) : [];
    },setQuality);
  }, [callPhase,recovering]);
  useEffect(() => {
    if (!recovering) return;
    const timer = setTimeout(() => {
      hangup();
      setCallNote(t(locale, "chat.callTimeout"));
    }, 28000);
    return () => clearTimeout(timer);
  }, [recovering]);

  // A resumed WebSocket can remain OPEN but no longer deliver the buffered invite.
  useEffect(() => {
    if (!room || !wake || callRef.current || incomingConvoRef.current) return;
    const stale = listenSocksRef.current.get(room);
    listenSocksRef.current.delete(room);
    stale?.close();
    void hydrateToken().then(() => setListenEpoch((n) => n + 1));
  }, [room, wake]);

  // Listen on active DM rooms so inbound ring/offer shows Accept (web parity).
  useEffect(() => {
    if (callSessionActive) {
      for (const [, sock] of listenSocksRef.current) sock.close();
      listenSocksRef.current.clear();
      return;
    }
    const token = getToken();
    const base = getApiBase();
    if (!token || !base) return;

    const dmIds = conversations
      .filter((c) => c.kind === "dm" && !c.membership.archived)
      .map((c) => c.id)
      .slice(0, 8);
    if (room && /^[\w-]{1,100}$/.test(room)) {
      const index = dmIds.indexOf(room);
      if (index >= 0) dmIds.splice(index, 1);
      dmIds.unshift(room);
    }
    const wanted = new Set(dmIds);
    for (const [id, sock] of [...listenSocksRef.current]) {
      if (!wanted.has(id) || sock.readyState >= WebSocket.CLOSING) {
        sock.close();
        listenSocksRef.current.delete(id);
      }
    }
    const missing = dmIds.filter((id) => !listenSocksRef.current.has(id));
    if (missing.length === 0) return;

    let closed = false;
    void (async () => {
      for (const conversationId of missing) {
        if (closed) return;
        if (listenSocksRef.current.has(conversationId)) continue;
        try {
          const res = await api<{ signalingPath: string }>("/v1/chat/calls", {
            method: "POST",
            body: JSON.stringify({ conversationId }),
          });
          if (closed) return;
          const url = signalingWsUrl(base, res.signalingPath, token, conversationId);
          const sock = new WebSocket(url + "&listen=1");
          sock.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data)) as {
                type?: string;
                expires?: number;
                video?: boolean;
                sdp?: string;
                candidate?: Record<string, unknown> | null;
              };
              if (
                listenSocksRef.current.get(conversationId) !== sock ||
                (incomingConvoRef.current && incomingConvoRef.current !== conversationId)
              )
                return;
              if (msg.type === "offer" && msg.sdp && incomingConvoRef.current === conversationId) {
                setVideo(/^m=video [1-9]/m.test(msg.sdp));
                pendingOfferRef.current = msg.sdp;
                pendingIceRef.current = [];
                incomingConvoRef.current = conversationId;
                setSelectedId(conversationId);
                setCallPhase("incoming");
                setCallNote(t(locale, "chat.callIncoming"));
              } else if (msg.type === "ice" && msg.candidate) {
                if (incomingConvoRef.current === conversationId) {
                  pendingIceRef.current.push(msg.candidate);
                }
              } else if (msg.type === "ring") {
                expiresAt.current = msg.expires ?? Date.now() + 28000;
                if (expiresAt.current <= Date.now()) return;
                setVideo(msg.video === true);
                incomingConvoRef.current = conversationId;
                setSelectedId(conversationId);
                setCallPhase("incoming");
                setCallNote(t(locale, "chat.callIncoming"));
              } else if (msg.type === "hangup") {
                if (!callRef.current && incomingConvoRef.current === conversationId) {
                  pendingOfferRef.current = null;
                  pendingIceRef.current = [];
                  incomingConvoRef.current = null;
                  setCallPhase("idle");
                  setCallNote(null);
                }
              }
            } catch {
              /* ignore */
            }
          };
          sock.onclose = () => {
            if (listenSocksRef.current.get(conversationId) === sock) {
              listenSocksRef.current.delete(conversationId);
            }
          };
          listenSocksRef.current.set(conversationId, sock);
        } catch {
          /* listen optional per convo */
        }
      }
    })();

    return () => {
      closed = true;
    };
  }, [conversations, callSessionActive, locale, listenEpoch, room]);
  useEffect(() => {
    if (callSessionActive) return;
    const timer = setInterval(() => setListenEpoch((n) => n + 1), 12000);
    return () => clearInterval(timer);
  }, [callSessionActive]);

  return (
    <View ref={viewport} collapsable={false} style={styles.root}>
    <ScrollView ref={scroll} scrollEventThrottle={64} onScroll={check}
      onContentSizeChange={check} onLayout={check} keyboardShouldPersistTaps="handled" style={styles.root} contentContainerStyle={styles.content}>
      <Pressable onPress={() => router.back()} style={styles.back}>
        <Text style={styles.backText}>← {t(locale, "nav.home")}</Text>
      </Pressable>
      <Text style={styles.title}>{t(locale, "home.messages")}</Text>
      <Pressable
        disabled={pushBusy}
        style={styles.ttlChip}
        onPress={async () => {
          setPushBusy(true);
          setAlertStatus("");
          try {
            await toggleCallPush(!pushEnabled);
            setPushEnabled(!pushEnabled);
          } catch (error) {
            setAlertStatus(
              t(
                locale,
                error instanceof Error && error.message === "denied"
                  ? "me.notifyDenied"
                  : "me.pushUnavailable",
              ),
            );
          } finally {
            setPushBusy(false);
          }
        }}
      >
        <Text>{t(locale, pushEnabled ? "me.disableCalls" : "me.enableCalls")}</Text>
      </Pressable>
      {!!alertStatus && <Text style={styles.muted}>{alertStatus}</Text>}
      <Text style={styles.muted}>{t(locale, "chat.cryptoHint")}</Text>
      {note && <Text style={styles.muted}>{humanizeStatus(locale, note)}</Text>}

      <Pressable style={styles.btn} onPress={() => {
        if (!compose) {
          setFilter("");
          setMemberIds([]);
          setTitle("");
          setJoining(false);
          void api<{ friends: { user: Friend }[] }>("/v1/friends")
            .then(res => setFriends(res.friends.map(f => f.user)))
            .catch(() => Alert.alert(t(locale, "channel.failed")));
        }
        setCompose(!compose);
      }}>
        <Text style={styles.btnText}>{t(locale, compose ? "landing.close" : "comms.newChat")}</Text>
      </Pressable>
      {compose && <View style={styles.thread} onLayout={e => { threadOffset.current = e.nativeEvent.layout.y; }}>
        <View style={styles.ttlRow}>
          {(["dm", "group", "channel"] as const).map(mode => (
            <Pressable key={mode} accessibilityRole="button" accessibilityState={{ selected: kind === mode }}
              style={[styles.ttlChip, kind === mode && styles.ttlChipActive]}
              onPress={() => {
                setKind(mode);
                setMemberIds([]);
                setTitle("");
                setFilter("");
                setJoining(false);
              }}>
              <Text style={[styles.ttlChipText, kind === mode && styles.ttlChipTextActive]}>
                {t(locale, mode === "channel" ? "chat.channel" : "chat." + mode)}
              </Text>
            </Pressable>
          ))}
        </View>
        {kind === "group" && (
          <JoinGroup
            open={async (id) => {
              setCompose(false);
              setShowArchived(false);
              await refresh().catch(() => setNote("request_failed"));
              setSelectedId(id);
            }}
          />
        )}
        {kind === "channel" && <Pressable style={styles.btnGhost} onPress={() => setJoining(!joining)}>
          <Text style={styles.btnGhostText}>{t(locale, joining ? "channel.create" : "channel.join")}</Text>
        </Pressable>}
        {joining ? <>
          <TextInput value={code} onChangeText={setCode} style={styles.input}
            placeholder={t(locale, "channel.code")} autoCapitalize="none" autoCorrect={false} />
          <Pressable style={styles.btn} disabled={busy} onPress={() => void previewChannel()}>
            <Text style={styles.btnText}>{t(locale, "channel.preview")}</Text>
          </Pressable>
        </> : <>
          {kind !== "dm" && <>
            <Text style={styles.muted}>{t(locale, kind === "channel" ? "channel.intro" : "channel.groupIntro")}</Text>
            <TextInput style={styles.input} value={title} maxLength={80} onChangeText={setTitle}
              placeholder={t(locale, kind === "channel" ? "channel.name" : "chat.title")} />
          </>}
          <TextInput style={styles.input} value={filter} onChangeText={setFilter}
            placeholder={t(locale, "chat.composeSearch")} />
          {friends.length === 0 && <Text style={styles.muted}>{t(locale, "chat.composeEmpty")}</Text>}
          {friends.filter(f => [f.nickname, f.uid].some(v => v?.toLowerCase().includes(filter.toLowerCase())))
            .map(f => {
              const checked = memberIds.includes(f.id);
              return <Pressable key={f.id} accessibilityRole="checkbox" accessibilityState={{ checked }}
                style={[styles.item, checked && styles.itemActive]}
                onPress={() => setMemberIds(ids => checked ? ids.filter(x => x !== f.id)
                  : kind === "dm" ? [f.id] : [...ids, f.id])}>
                <Text style={styles.itemTitle}>{checked ? "✓ " : ""}{f.nickname || f.uid}</Text>
              </Pressable>;
            })}
          <Pressable style={styles.btn} disabled={busy || (kind === "channel" ? !title.trim() : !memberIds.length)}
            onPress={() => void createConversation()}>
            <Text style={styles.btnText}>{t(locale, kind === "channel" ? "channel.create" : "chat.create")}</Text>
          </Pressable>
        </>}
      </View>}

      <Text style={styles.section}>{t(locale, "home.messages")}</Text>
      <Pressable
        style={[styles.ttlChip, showArchived && styles.ttlChipActive, { marginBottom: 10 }]}
        onPress={() => setShowArchived((v) => !v)}
      >
        <Text style={[styles.ttlChipText, showArchived && styles.ttlChipTextActive]}>
          {t(locale, "chat.archive")}
          {showArchived ? " ✓" : ""}
        </Text>
      </Pressable>
      {conversations.length === 0 && <Text style={styles.muted}>{t(locale, "chat.empty")}</Text>}
      {conversations.length > 0 && <TextInput style={styles.input} value={chatQuery}
        onChangeText={setChatQuery} placeholder={t(locale, "chat.directorySearch")}
        accessibilityLabel={t(locale, "chat.directorySearch")} returnKeyType="search"
        clearButtonMode="while-editing" autoCorrect={false} />}
      {!!chatQuery && !visibleChats.length && <Text style={styles.muted}>{t(locale, "chat.noMatch")}</Text>}
      {visibleChats.map((c) => (
        <Pressable
          key={c.id}
          style={[styles.item, selectedId === c.id && styles.itemActive]}
          onPress={() => { setChatQuery(""); setSelectedId(c.id); }}
        >
          <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
          <Text numberOfLines={1} style={[styles.itemTitle,{flex:1}]}>
            {c.title || (c.kind === "dm" ? c.peers?.[0]?.nickname || c.peers?.[0]?.uid || t(locale, "chat.dm") : t(locale, "chat.group"))}
          </Text>
          {!!c.unreadCount && <Text style={styles.unreadBadge}>{c.unreadCount > 99 ? "99+" : c.unreadCount}</Text>}
          </View>
          <Text style={styles.muted}>
            {t(locale, c.kind === "channel" ? "chat.channel" : c.kind === "dm" ? "chat.dm" : "chat.group")}
            {!!c.group?.pendingCount && ` · ${t(locale,"board.requests")} ${c.group.pendingCount}`}
            {c.disappearingTtlSec ? ` · TTL ${c.disappearingTtlSec}s` : ""}
            {c.membership.archived ? ` · ${t(locale, "chat.archived")}` : ""}
            {voicePreview(c.membership.id)}
            {selectedId === c.id ? ` · ${t(locale, "chat.selected")}` : ""}
          </Text>
        </Pressable>
      ))}

      {selectedId && selected && (
        <View style={styles.thread} onLayout={e => { threadOffset.current = e.nativeEvent.layout.y; }}>
          <Modal visible={callPhase !== "idle"} onRequestClose={hangup} animationType="fade">
            <View style={styles.callSurface} testID="mobile-call">
              {video && remoteStreamUrl && (
                <RTCView
                  streamURL={remoteStreamUrl}
                  style={StyleSheet.absoluteFill}
                  objectFit="cover"
                />
              )}
              <Text style={styles.callName}>
                {selected?.title ||
                  selected?.peers?.[0]?.nickname ||
                  selected?.peers?.[0]?.uid ||
                  t(locale, "chat.dm")}
              </Text>
              <Text style={styles.callCaption}>
                {t(locale, video ? "chat.callVideo" : "chat.callAudio")} ·{" "}
                {recovering
                  ? t(locale, "chat.reconnecting")
                  : callPhase === "incoming"
                    ? t(locale, "chat.callIncoming")
                    : callPhase === "connected"
                      ? formatCallDuration(elapsed)
                      : t(locale, "chat.callConnecting")}
              </Text>
              {quality && callPhase==="connected" && !recovering && <Text style={styles.callCaption}>
                {t(locale, `chat.quality.${quality.level}`)}
                {quality.rtt!=null && ` · ${quality.rtt} ms`}
                {!!quality.loss && ` · ${t(locale,"chat.loss")} ${quality.loss}%`}
              </Text>}
              {routeError && !!localUrl && (
                <Text accessibilityRole="alert" style={styles.callCaption}>
                  {t(locale, "chat.routeFailed")}
                </Text>
              )}
              {video && cameraOn && !!localUrl && (
                <RTCView
                  streamURL={localUrl}
                  style={styles.selfView}
                  mirror
                  zOrder={1}
                  objectFit="cover"
                />
              )}
              <View style={styles.controls}>
                {callPhase === "incoming" ? (
                  <Pressable
                    style={styles.btn}
                    testID="call-accept"
                    onPress={() => void startCall(true, video)}
                  >
                    <Text style={styles.btnText}>{t(locale, "chat.callAccept")}</Text>
                  </Pressable>
                ) : (
                  !!localUrl && (
                    <>
                      <Pressable
                        style={styles.btn}
                        onPress={() => {
                          callRef.current?.localStream
                            .getAudioTracks()
                            .forEach((track) => (track.enabled = micMuted));
                          setMicMuted(!micMuted);
                        }}
                      >
                        <Text style={styles.btnText}>
                          {t(locale, micMuted ? "chat.callUnmute" : "chat.callMute")}
                        </Text>
                      </Pressable>
                      <Pressable
                        style={styles.btn}
                        testID="call-output"
                        accessibilityState={{ selected: speaker }}
                        disabled={routeBusy}
                        onPress={() => void toggleRoute()}
                      >
                        <Text style={styles.btnText}>
                          {t(
                            locale,
                            route === "external"
                              ? "chat.output"
                              : speaker
                                ? "chat.speaker"
                                : "chat.earpiece",
                          )}
                        </Text>
                      </Pressable>
                      {video && (
                        <>
                          <Pressable
                            style={styles.btn}
                            onPress={() => {
                              callRef.current?.localStream
                                .getVideoTracks()
                                .forEach((track) => (track.enabled = !cameraOn));
                              setCameraOn(!cameraOn);
                            }}
                          >
                            <Text style={styles.btnText}>
                              {t(locale, cameraOn ? "chat.cameraOff" : "chat.cameraOn")}
                            </Text>
                          </Pressable>
                          <Pressable
                            disabled={!cameraOn}
                            style={styles.btn}
                            onPress={() =>
                              callRef.current?.localStream.getVideoTracks()[0]?._switchCamera()
                            }
                          >
                            <Text style={styles.btnText}>{t(locale, "chat.flipCamera")}</Text>
                          </Pressable>
                        </>
                      )}
                    </>
                  )
                )}
                <Pressable style={[styles.btn, { backgroundColor: "#bc3446" }]} onPress={hangup}>
                  <Text style={styles.btnText}>
                    {t(locale, callPhase === "incoming" ? "chat.decline" : "chat.hangup")}
                  </Text>
                </Pressable>
              </View>
            </View>
          </Modal>
          {(selected.group || isChannel) && <GroupTools key={"board-" + selected.membership.id} board={board} jump={locatePin} />}
          {selected.group && selfUserId && (
            <GroupMembers key={selected.membership.id} id={selected.id} group={selected.group}
              peers={selected.peers ?? []} self={selfUserId} refresh={refresh}
              leave={() => setSelectedId(null)} />
          )}
          <View style={styles.ttlRow}>
            {selected?.kind === "dm" &&
              [false, true].map((useVideo) => (
                <Pressable
                  key={String(useVideo)}
                  style={styles.btn}
                  disabled={busy || callPhase !== "idle"}
                  onPress={() => void startCall(false, useVideo)}
                >
                  <Text style={styles.btnText}>
                    {t(locale, useVideo ? "chat.callVideo" : "chat.callAudio")}
                  </Text>
                </Pressable>
              ))}
            <Pressable
              style={[styles.btn, styles.btnGhost, busy && styles.btnDisabled]}
              disabled={busy}
              onPress={() => void archiveConversation(!selected?.membership.archived)}
            >
              <Text style={styles.btnGhostText}>
                {selected?.membership.archived
                  ? t(locale, "chat.unarchive")
                  : t(locale, "chat.archive")}
              </Text>
            </Pressable>
          </View>
          {callNote && <Text style={styles.muted}>{callNote}</Text>}
          {tools.dialog}
          {isChannel && selected.membership.role!=="owner" && (
            <Pressable style={styles.btnGhost} onPress={() => Alert.alert(t(locale, "channel.leave"), t(locale, "channel.confirm"), [
              { text: t(locale, "landing.close"), style: "cancel" },
              { text: t(locale, "channel.leave"), style: "destructive", onPress: () => void subscription({ leave: selectedId }) },
            ])}><Text style={styles.btnGhostText}>{t(locale, "channel.leave")}</Text></Pressable>
          )}
          {isChannel && selected.membership.role==="owner" && !!selected.subscriberCount &&
            <Pressable style={styles.btnGhost} onPress={()=>tools.manage()}>
              <Text style={styles.btnGhostText}>{t(locale,"msg.team")}</Text>
            </Pressable>}
          {selected.membership.role === "owner" && <>
          <Text style={styles.label}>{t(locale, "chat.disappearing")}</Text>
          <View style={styles.ttlRow}>
            {TTL_OPTIONS.map((opt) => {
              const active = (selected?.disappearingTtlSec ?? null) === opt.value;
              return (
                <Pressable
                  key={String(opt.value)}
                  style={[styles.ttlChip, active && styles.ttlChipActive, busy && styles.btnDisabled]}
                  disabled={busy}
                  onPress={() => void patchTtl(opt.value)}
                >
                  <Text style={[styles.ttlChipText, active && styles.ttlChipTextActive]}>
                    {t(locale, opt.labelKey)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          </>}
          {busy && <ActivityIndicator color="#0f6b5c" />}
          {messages.length === 0 && <Text style={styles.muted}>{t(locale, isChannel ? "channel.noPosts" : "chat.noMessages")}</Text>}
          {messages.map((m, index) => {
            if(m.recalledAt)return <Text key={m.id} style={styles.muted}>{t(locale,"msg.recalled")}</Text>;
            const payload = parseChatPayload(plaintexts[m.id]);
            const next = messages[index + 1];
            const nextPayload = next && !next.recalledAt && payload?.kind === "media" && payload.voice
              ? parseChatPayload(plaintexts[next.id]) : null;
            const unlocked = !m.id.startsWith("temp_") && !!payload && payload.kind!=="call" && plaintexts[m.id]!=="[ciphertext]";
            const mine = Boolean(
              (selfUserId && m.senderUserId && m.senderUserId === selfUserId) ||
                (selfDeviceId && m.senderDeviceId && m.senderDeviceId === selfDeviceId),
            );
            const isRead =
              mine && messageReceiptState(m.createdAt, selected?.peerLastReadAt) === "read";
            return (
              <Pressable key={m.id} ref={latestUnread?.id === m.id ? bubble : undefined} onLongPress={unlocked?()=>tools.openActions(m):undefined}
                onPress={tools.many&&unlocked?()=>tools.openActions(m):undefined} onLayout={e => {
                if (m.id === board.data?.pin?.id) pinOffset.current = {id: m.id, y: e.nativeEvent.layout.y};
              }} style={[styles.bubble, mine ? styles.bubbleMine : styles.bubblePeer,
                tools.ids.has(m.id) && {borderColor:"#287560",borderWidth:2},
                m.id === board.data?.pin?.id && { borderColor: "#368773", borderWidth: 2 }]}>
                {unread[0]?.id === m.id && <Text style={styles.unreadLine}>{t(locale, "chat.unreadLine")}</Text>}
                {payload?.kind === "media" && payload.voice ? (
                  <PlayVoice
                    locale={locale}
                    media={payload}
                    slot={{ queue: voiceQueue, id: m.id,
                      next: nextPayload?.kind === "media" && nextPayload.voice ? next?.id : undefined }}
                    conversationId={selectedId}
                    disabled={callPhase !== "idle"}
                  />
                ) : (
                  <Text style={styles.body}>
                    {payload?.kind === "media"
                      ? payload.text || payload.name
                      : payload?.kind === "call"
                        ? t(locale, payload.video ? "chat.callVideo" : "chat.callAudio") +
                          " · " +
                          formatCallDuration(payload.durationSec)
                        : payload?.text === "[ciphertext]"
                          ? t(locale, "chat.locked")
                          : (payload?.text ?? "…")}
                  </Text>
                )}
                <View style={styles.metaRow}>
                  {unlocked && !tools.many && <Pressable accessibilityLabel={t(locale,"chat.actions")} hitSlop={8}
                    onPress={()=>tools.openActions(m)}><Text style={styles.btnGhostText}>•••</Text></Pressable>}
                  {m.reactions?.map(r=><Pressable key={r.emoji} disabled={muted||tools.many} onPress={()=>tools.react(m,r.emoji)}>
                    <Text style={r.mine?styles.btnGhostText:styles.muted}>{r.emoji} {r.count}</Text></Pressable>)}
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.muted}>
                    {m.editedAt?t(locale,"msg.edited")+" · ":""}
                    {new Date(m.createdAt).toLocaleString()}
                    {m.expiresAt ? ` · exp ${new Date(m.expiresAt).toLocaleString()}` : ""}
                  </Text>
                  {(selected.group || isChannel) && board.manager && board.data && !m.id.startsWith("temp_") && (
                    <Pressable accessibilityRole="button" disabled={board.busy} hitSlop={8} onPress={() => board.pin(m.id)}>
                      <Text style={styles.btnGhostText}>{t(locale, board.data.pin?.id === m.id ? "board.unpin" : "board.pin")}</Text>
                    </Pressable>
                  )}
                  {mine ? (
                    <Text
                      style={[styles.receipt, isRead && styles.receiptRead]}
                      accessibilityLabel={
                        isRead ? t(locale, "chat.receiptRead") : t(locale, "chat.receiptSent")
                      }
                    >
                      {isRead ? "✓✓" : "✓"}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
          {tools.many ? tools.bulk : muted ? <Text style={styles.muted}>
            {t(locale, "group.until")} {new Date(mutedUntil).toLocaleString(locale)}
          </Text> : alone ? <Text style={styles.muted}>{t(locale, "group.empty")}</Text> : readOnly ? <>
            <Text style={styles.muted}>{t(locale, "channel.reading")}</Text>
          </> : isChannel && !selected.subscriberCount && !draft.pending ? (
            <Text style={styles.muted}>{t(locale, "channel.waiting")}</Text>
          ) : <>
          {draft.failed && <View>
            <Text accessibilityRole="alert" style={styles.muted}>{t(locale, "draft.warning")}</Text>
            {!draft.ready && <Pressable style={styles.btnGhost} onPress={() => void composer?.load()}>
              <Text style={styles.btnGhostText}>{t(locale, "comms.retry")}</Text>
            </Pressable>}
          </View>}
          {draft.pending && !draft.sending && <View style={styles.pendingPost}>
            <Text style={styles.itemTitle}>{t(locale, "draft.pending")}</Text>
            <Text selectable numberOfLines={3}>{draft.pending.text}</Text>
            <View style={styles.ttlRow}>
              <Pressable style={styles.btn} onPress={() => void send(undefined, true)}>
                <Text style={styles.btnText}>{t(locale, "comms.retry")}</Text>
              </Pressable>
              <Pressable style={styles.btnGhost} onPress={() => {
                const id = draft.pending!.requestId;
                Alert.alert(t(locale,"draft.dismiss"), t(locale,"draft.dismissHint"), [
                  { text: t(locale, "landing.close"), style:"cancel" },
                  { text: t(locale, "draft.dismiss"), style:"destructive", onPress: () => void composer?.confirm(id) },
                ]);
              }}>
                <Text style={styles.btnGhostText}>{t(locale,"draft.dismiss")}</Text>
              </Pressable>
            </View>
          </View>}
          {recordings.storageError && <Text accessibilityRole="alert">{t(locale, "chat.voiceStorage")}</Text>}
          {queued
            .filter(([, row]) => row.membership === selected.membership.id)
            .map(([key, row], i) => (
              <View key={key} style={styles.ttlRow}>
                <Text style={styles.muted}>
                  {t(
                    locale,
                    row.failed ? "chat.queueReview" : row.sending ? "common.loading" : "chat.queueWaiting",
                  )}{" "}
                  · {row.text?.slice(0, 20) || formatCallDuration(Math.ceil(row.clip!.durationMs / 1000))}
                </Text>
                {row.failed && i === 0 && (
                  <Pressable
                    style={styles.btnGhost}
                    disabled={!connected || callPhase !== "idle"}
                    onPress={() => void recordings.submitQueued(key, deliverQueued)}
                  >
                    <Text>{t(locale, "comms.retry")}</Text>
                  </Pressable>
                )}
                <Pressable
                  style={styles.btnGhost}
                  disabled={row.sending}
                  onPress={() => recordings.discard(key)}
                >
                  <Text>{t(locale, "chat.queueCancel")}</Text>
                </Pressable>
              </View>
            ))}
          <RecordVoice
            queue={connected===false?async()=>{await recordings.enqueue(selected.membership.id,voiceTarget(selected))}:undefined}
            key={selected.membership.id}
            locale={locale}
            conversationId={selectedId}
            send={(raw,delivery) => send(raw, false, delivery)}
            membership={selected.membership.id}
            store={recordings}
            disabled={!selfUserId || !recordings.ready || busy || callPhase !== "idle"}
          />
          <TextInput
            style={[styles.input, { height: Math.max(40, Math.min(composerHeight, 140)) }]}
            value={draft.text}
            editable={draft.ready}
            onChangeText={text => void composer?.edit(text)}
            multiline
            textAlignVertical="top"
            placeholder={t(locale, isChannel ? "channel.publish" : "chat.message")}
            onContentSizeChange={(e) => {
              setComposerHeight(e.nativeEvent.contentSize.height + 16);
            }}
          />
          <Pressable
            style={[styles.btn, (busy || draft.sending || !!draft.pending || !draft.text.trim()) && styles.btnDisabled]}
            disabled={busy || draft.sending || !!draft.pending || !draft.text.trim()}
            onPress={() => void send()}
          >
            <Text style={styles.btnText}>{t(locale, isChannel ? "channel.publish" : "chat.send")}</Text>
          </Pressable>
          </>}
        </View>
      )}
    </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  unreadBadge: { color:"white", backgroundColor:"#0f6b5c", minWidth:23,
    borderRadius:14, paddingVertical:3, paddingHorizontal:7, textAlign:"center", fontWeight:"700" },
  unreadLine: { color:"#0f6b5c", fontSize:12, fontWeight:"600", marginBottom:5 },
  pendingPost: { backgroundColor: "#e3eee8", borderRadius: 14, padding: 12, gap: 8 },
  callSurface: {
    flex: 1,
    alignItems: "center",
    backgroundColor: "#12383c",
    paddingTop: 84,
    paddingBottom: 50,
    paddingHorizontal: 14,
  },
  callName: { fontSize: 27, color: "white", fontWeight: "700" },
  callCaption: { marginTop: 10, color: "white", fontSize: 17 },
  selfView: { position: "absolute", bottom: 190, right: 20, height: 140, width: 105, borderRadius: 12 },
  controls: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginTop: "auto",
    justifyContent: "center",
    gap: 10,
  },
  root: { flex: 1, backgroundColor: "#f3efe6" },
  content: { padding: 20, paddingBottom: 40, paddingTop: 56 },
  back: { marginBottom: 12 },
  backText: { color: "#0f6b5c", fontWeight: "600", fontSize: 14 },
  title: { fontSize: 22, fontWeight: "700", color: "#1c2b2a" },
  section: { marginTop: 20, marginBottom: 8, fontSize: 15, fontWeight: "600", color: "#1c2b2a" },
  label: { fontSize: 12, fontWeight: "600", color: "#5a6a68", marginBottom: 8 },
  muted: { marginTop: 8, color: "#5a6a68", fontSize: 13, lineHeight: 20 },
  ttlRow: { flexDirection: "row", flexWrap: "wrap", marginBottom: 12, gap: 8 },
  ttlChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: "#e8e2d4",
  },
  ttlChipActive: { backgroundColor: "#0f6b5c" },
  ttlChipText: { color: "#1c2b2a", fontWeight: "600", fontSize: 13 },
  ttlChipTextActive: { color: "#fff" },
  input: {
    borderWidth: 1,
    borderColor: "#cfc6b4",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#fff",
    color: "#1c2b2a",
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 10,
  },
  btn: {
    backgroundColor: "#0f6b5c",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignSelf: "flex-start",
  },
  btnGhost: {
    backgroundColor: "#e8e2d4",
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  btnGhostText: { color: "#1c2b2a", fontWeight: "600" },
  btnAccept: {
    backgroundColor: "#0f6b5c",
  },
  btnDisabled: { opacity: 0.6 },
  btnText: { color: "#fff", fontWeight: "600" },
  incomingBanner: {
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#d5ebe6",
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#0f6b5c",
  },
  incomingTitle: { color: "#0f6b5c", fontWeight: "700", fontSize: 16, marginBottom: 8 },
  callPhase: { color: "#0f6b5c", fontWeight: "600", marginBottom: 8, fontSize: 14 },
  item: {
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cfc6b4",
    backgroundColor: "#fffdf8",
    marginBottom: 8,
  },
  itemActive: { borderColor: "#0f6b5c" },
  itemTitle: { fontWeight: "700", color: "#1c2b2a" },
  thread: { marginTop: 16 },
  bubble: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: "#e8e2d4",
    marginBottom: 8,
    maxWidth: "88%",
  },
  bubbleMine: {
    alignSelf: "flex-end",
    backgroundColor: "#d5ebe6",
  },
  bubblePeer: {
    alignSelf: "flex-start",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
    marginTop: 4,
  },
  receipt: {
    color: "#5a6a68",
    fontSize: 13,
    fontWeight: "600",
  },
  receiptRead: {
    color: "#0f6b5c",
  },
  body: { color: "#1c2b2a", fontSize: 15, lineHeight: 22 },
  remoteVideo: {
    width: "100%",
    height: 220,
    backgroundColor: "#18232b",
    marginBottom: 12,
    borderRadius: 8,
  },
});
