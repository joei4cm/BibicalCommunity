import { warmOutbox, stageOffline, cancelUpload } from "../lib/background-outbox";
import { TeamDialog, TaskDialog, type Task } from "../components/MessageDialog";
import { changeMessage, editText, prepareForward } from "../lib/message-actions";
import { BoardDialog, JoinGroup, useGroupBoard, type BoardTab } from "../components/GroupBoard";
import { canPublish, canModerate, type MessageActivity, type ReactionEmoji, writableThread, mayManageGroup, groupInviteToken, type GroupInfo } from "@logoshome/shared";
import { GroupMembers } from "../components/GroupMembers";
import { useDrafts, type Envelope } from "../lib/drafts";
import { useOnline } from "../hooks/useOnline";
import { rowAction, useChatGestures } from "../hooks/useChatGestures";
import { useThreadReceipt } from "../hooks/useThreadReceipt";
import { useThreadViewport } from "../hooks/useThreadViewport";
import { avatarTone, callRecordLabel, chatPreview } from "../lib/chat-display";
import { VoiceRecorder, type RecordedVoice } from "../components/VoiceRecorder";
import type { VoiceNote } from "../lib/voice-message";
import { watchChat } from "../lib/chat-updates";
import { ChatAttachment } from "../components/ChatAttachment";
import { byMessageTime, mergeMessagePage, type MessageCursor } from "../lib/chat-timeline";
import { ChannelJoin } from "../components/ChannelActions";
import { MessageActions } from "../components/MessageActions";
import { MessageSearch } from "../components/MessageSearch";
import { Fragment, useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { decryptSessionPayload, deriveSessionKey, encryptSessionPayload } from "@logoshome/crypto";
import { voiceDisk } from "../lib/voice-disk";
import { type Outgoing, voiceTarget, voiceAudience, VoiceDrafts, type VoiceDelivery, formatCallDuration, VoiceQueue, chatMatches, unreadMessages, isCoworkerAssemblyConversationTitle, messageReceiptState } from "@logoshome/shared";
import { api, apiUrl, getToken, getApiBase } from "../lib/api";
import { decryptChatMessage, encryptChatMessage, ensureRatchet } from "../lib/secure-chat";
import { decodeStoredChatMessage } from "../lib/chat-decode";
import {
  plainKey, forgetPlain,
  readCachedConversations,
  readChatPreviews,
  readPlainSync,
  readThread,
  writeChatPreview,
  writePlainSync,
  writeThread,
} from "../lib/chat-local";
import { fetchConversationsList } from "../lib/conversations-fetch";
import { encryptGroupFanout } from "../lib/group-fanout";
import { humanizeStatus, isLoadFailureNote, normalizeErrorCode } from "../lib/status";
import { peerHasProductKeys, isProductRatchetHeader } from "../lib/product-signal-chat";
import { hasLocalDeviceKeys, uploadDeviceKeyBundle } from "../lib/upload-device-keys";
import { SheetPortal } from "../components/SheetPortal";
import { EmojiPicker } from "../components/EmojiPicker";
import { ChatVerseText } from "../components/ChatVerseText";
import { CommsLoginGate, isAuthBlocked } from "../components/CommsLoginGate";
import { CommsLoadError } from "../components/CommsLoadError";
import { mergeCallRecords } from "../lib/call-record";
import { useCall } from "./CallProvider";
import {
  Icon,
  IconCheck,
  IconCheckRead,
  IconChevronLeft,
  IconEmoji,
  IconMore,
  IconPhone,
  IconVideo,
  IconPlus,
  IconSearch,
  IconSend,
} from "../components/icons";
import { encodeChatPayload, parseChatPayload, type ChatPayload } from "../lib/chat-payload";
import { labelFromPeer, loadPeerLabelCache, mergePeerLabels } from "../lib/peer-labels";

function readerTranslationId(): string {
  try {
    return localStorage.getItem("lh.bible.translation") ?? "cuvs";
  } catch {
    return "cuvs";
  }
}

type ConversationKind = "dm" | "group" | "seminar" | "channel";

type Conversation = {
  id: string;
  kind: ConversationKind;
  title: string | null;
  disappearingTtlSec: number | null;
  createdBy: string;
  createdAt: number;
  channelRevision?: string;
  group?: GroupInfo;
  subscriberCount?: number;
  memberIds?: string[];
  peerUserIds?: string[];
  /** Server-enriched peer labels (avoids UID flash while friends load). */
  peers?: { userId: string; uid: string; nickname: string | null }[];
  unreadCount?: number;
  /** Latest non-tombstoned message time (falls back to createdAt). */
  lastMessageAt?: number;
  /** Latest peer lastReadAt when they share read receipts (WhatsApp-style ticks). */
  peerLastReadAt?: number | null;
  membership: { id: string; joinedAt?: number; role: string; archived: boolean; lastReadAt?: number | null };
};

type ChatMessage = MessageActivity & {
  id: string;
  senderDeviceId: string;
  senderUserId?: string | null;
  ratchetHeader: string;
  ciphertext: string;
  contentType: string;
  createdAt: number;
  expiresAt: number | null;
};

const TTL_OPTIONS = [
  { labelKey: "chat.ttlOff", value: null as number | null },
  { labelKey: "chat.ttl1h", value: 3600 },
  { labelKey: "chat.ttl1d", value: 86400 },
  { labelKey: "chat.ttl7d", value: 604800 },
];

async function sessionKeyFor(conversationId: string) {
  return deriveSessionKey(`lh-convo:${conversationId}`);
}

export function ChatPanel({
  renderHeader,
  onThreadOpenChange,
  onBadgesMaybeChanged,
}: {
  onThreadOpenChange?: (open: boolean) => void;
  renderHeader: (action?: React.ReactNode) => React.ReactNode;
  onBadgesMaybeChanged?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { startOutboundCall, shareScreen, endScreen, screenShareReady, callSessionActive } = useCall();
  const [searchParams, setSearchParams] = useSearchParams();
  const online = useOnline();
  const [conversations, setConversations] = useState<Conversation[]>(() =>
    readCachedConversations<Conversation>(),
  );
  /** False until first conversations fetch settles (cache can paint earlier). */
  const [listHydrated, setListHydrated] = useState(
    () => readCachedConversations<Conversation>().length > 0 || !getToken(),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [plaintexts, setPlaintexts] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<ConversationKind>("dm");
  const [title, setTitle] = useState("");
  const [groupPick, setGroupPick] = useState<string[]>([]);
  const [selfUserId, setSelfUserId] = useState(() => localStorage.getItem("lh.userId"));
  const drafts = useDrafts("chat", selfUserId);
  const voiceServer = getApiBase();
  useEffect(() => {
    if (online && selfUserId) void warmOutbox().catch(()=>{});
  }, [selfUserId,voiceServer,online]);
  const recordings = useMemo(
    () =>
      new VoiceDrafts<RecordedVoice>(
        undefined,
        selfUserId ? voiceDisk(voiceServer, selfUserId) : undefined,
      ),
    [voiceServer, selfUserId],
  );
  const voiceDrafts = useSyncExternalStore(recordings.subscribe, recordings.snapshot);
  useEffect(() => {
    void recordings.restore();
    const forgetOtherSession = (event: StorageEvent) => {
      if (!event.key || event.key === "lh.userId" || event.key === "lh.apiBase") recordings.clear();
    };
    window.addEventListener("storage", forgetOtherSession);
    window.addEventListener("lh:forget-drafts", recordings.clear);
    return () => {
      window.removeEventListener("storage", forgetOtherSession);
      window.removeEventListener("lh:forget-drafts", recordings.clear);
      recordings.clear();
    };
  }, [recordings]);
  const entry = selectedId ? drafts.entries[selectedId] : undefined;
  const draft = entry?.text ?? "";
  const replyId = entry?.replyId;
  function setDraft(value: string | ((prev: string) => string)) {
    if (selectedId) drafts.edit(selectedId, { text: typeof value === "function" ? value(draft) : value });
  }
  const [teamOpen,setTeamOpen] = useState(false);
  const [task,setTask] = useState<Task|null>(null);
  const [picked,setPicked] = useState<string[]>([]);
  const forwards = useRef(new Map<string,()=>Promise<void>>());
  const [actions, setActions] = useState<{ id: string; x: number; y: number; above?: number } | null>(
    null,
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const gesture = useChatGestures();
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A push or history refresh can confirm delivery even if the POST response
  // was lost. Compare the actual envelope, never the user's plaintext.
  const { clearIfUnchanged } = drafts;
  useEffect(() => {
    const wire = entry?.envelope;
    if (!wire || !selectedId || !selfUserId) return;
    const delivered = messages.find(m =>
      !m.id.startsWith("temp_") && m.senderUserId === selfUserId &&
      m.ciphertext === wire.ciphertext && m.ratchetHeader === wire.ratchetHeader
    );
    if (delivered) {
      clearIfUnchanged(selectedId, entry.revision);
      setNote(previous => previous === "send_failed_draft" ? null : previous);
    }
  }, [clearIfUnchanged, entry, messages, selectedId, selfUserId]);
  const [favorites, setFavorites] = useState<
    { id: string; messageId: string; preview?: string; createdAt?: number }[]
  >([]);
  const [favoriteBusyId, setFavoriteBusyId] = useState<string | null>(null);
  const pinsKey = "lh.chat.pins." + selfUserId;
  const [pins, setPins] = useState<string[]>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(pinsKey) ?? "[]");
      return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  function togglePin(id: string) {
    const next = pins.includes(id) ? pins.filter((p) => p !== id) : [id, ...pins];
    try {
      localStorage.setItem(pinsKey, JSON.stringify(next));
      setPins(next);
    } catch {
      setFlash("chat.pinError");
    }
  }
  const [listTab, setListTab] = useState<"all" | "unread" | "drafts" | "dm" | "group" | "channel" | "archived">("all");
  const [sheet, setSheet] = useState<"none" | "discover" | "compose">("none");
  const [searched, setSearched] = useState(false);
  const [discoverQ, setDiscoverQ] = useState("");
  const [composeFilter, setComposeFilter] = useState("");
  const [discoverHits, setDiscoverHits] = useState<
    { id: string; uid: string; nickname: string | null }[]
  >([]);
  const [peerLabels, setPeerLabels] = useState<Record<string, string>>(() => loadPeerLabelCache());
  const [directory, setDirectory] = useState<
    { userId: string; uid: string | null; nickname: string | null }[]
  >([]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [listQuery, setListQuery] = useState("");
  const [previews, setPreviews] = useState(readChatPreviews);
  const [friendIds, setFriendIds] = useState<Set<string>>(new Set());
  /** False until /v1/friends resolves — don't lock the composer on an empty set. */
  const [friendsReady, setFriendsReady] = useState(false);
  const conversationsRef = useRef<Conversation[]>([]);
  const messageRowsRef = useRef<ChatMessage[]>([]);
  const selfUserIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const onBadgesRef = useRef(onBadgesMaybeChanged);
  onBadgesRef.current = onBadgesMaybeChanged;
  const changeRef = useRef<number | undefined>(undefined);
  const cursorRef = useRef<MessageCursor | null>(null);
  const oldestRef = useRef<MessageCursor | null>(null);
  const [history, setHistory] = useState<"end" | "available" | "loading" | "failed">("end");
  const fetchOlder = useRef<() => void>(() => {});
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const openAtUnread = useRef(false);
  const [unreadStart, setUnreadStart] = useState<string | null>(null);
  const loadedThreadRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const stickToBottomRef = useRef(true);
  const readingPositions = useRef(new Map<string, number>());
  const restoreDistance = useRef<number | undefined>(undefined);
  const resumingHistory = useRef(false);
  const cacheIds = useRef<string[]>([]);
  const fetchedThread = useRef<string | null>(null);
  const selfDeviceId = useMemo(() => localStorage.getItem("lh.deviceId"), []);

  function scrollMessagesToBottom(force = false) {
    const el = messagesRef.current;
    if (!el) return;
    if (!force && !stickToBottomRef.current) return;
    stickToBottomRef.current = true;
    setAwayFromBottom(false);
    openAtUnread.current = false;
    if (force) setReturnTo(null);
    el.scrollTop = el.scrollHeight;
  }

  function onMessagesScroll() {
    const el = messagesRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (el.scrollTop < 55 && dist > 120 && history === "available") fetchOlder.current();
    const near = dist <= 8;
    if (selectedId) {
      if (near) readingPositions.current.delete(selectedId);
      else readingPositions.current.set(selectedId, dist);
    }

    if (near !== stickToBottomRef.current) setAwayFromBottom(!near);
    stickToBottomRef.current = near;
  }

  const selected = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );
  const queued = useMemo(
    () =>
      [...voiceDrafts]
        .filter(([key]) => key.startsWith("take:"))
        .sort((a, b) => (a[1].delivery.queuedAt ?? 0) - (b[1].delivery.queuedAt ?? 0)),
    [voiceDrafts],
  );
  const currentQueue = queued.filter(([, row]) => row.membership === selected?.membership.id);
  const location = useLocation();
  const [joining, setJoining] = useState(false);
  const inviteHash = location.hash.startsWith("#join=") ? location.hash : "";
  const channelHash = location.hash.startsWith("#channel=") ? location.hash : "";
  const [joinChannel, setJoinChannel] = useState(false);
  const joinOpen = !!inviteHash || joining || !!channelHash || joinChannel;
  const channel = selected?.kind === "channel";
  function closeInvite() {
    setJoinChannel(false);
    if (inviteHash || channelHash) setSearchParams(searchParams, { replace: true });
    setJoining(false);
  }
  const [boardTab, setBoardTab] = useState<BoardTab | null>(null);
  const [boardSignal, setBoardSignal] = useState("");
  const boardState = useGroupBoard(
    selected?.group || channel ? selected.id : undefined,
    selected?.membership.role,
    boardSignal,
  );
  const board = boardState.data;
  const manager = channel
    ? canPublish(selected.membership.role)
    : !!selected?.group && mayManageGroup(selected.membership.role);
  const channelOwner = channel && selected.membership.role === "owner";
  const waiting = manager ? (board?.requests?.length ?? 0) : 0;
  const pin = board?.pin;
  const [seek, setSeek] = useState("");
  const quotePages = useRef(0);
  const [returnTo, setReturnTo] = useState<{ id: string; offset: number } | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const mutedUntil = selected?.group?.members.find(m => m.userId === selfUserId)?.mutedUntil ?? 0;
  useEffect(() => {
    setClock(Date.now());
    if (mutedUntil <= Date.now()) return;
    const timer = window.setTimeout(() => setClock(Date.now()), mutedUntil - Date.now() + 50);
    return () => window.clearTimeout(timer);
  }, [mutedUntil]);
  const muted = mutedUntil > clock;
  const alone = selected?.kind === "group" && !selected.peerUserIds?.length;

  const readOnly = channel && !canPublish(selected.membership.role);
  useThreadViewport(selected?.id ?? null, messagesRef, stickToBottomRef);

  const [keyBusy, setKeyBusy] = useState(false);
  const [localKeysReady, setLocalKeysReady] = useState(false);

  async function refreshLocalKeysReady() {
    const has = await hasLocalDeviceKeys();
    setLocalKeysReady(has);
    return has;
  }

  async function noteAfterDegraded(_peerUserId?: string | null) {
    const hasLocal = await refreshLocalKeysReady();
    // Local missing → prompt upload. Local ready but still degraded → waiting on peer
    // (or incompatible backends); never re-prompt self to upload.
    setNote(hasLocal ? "chat_degraded_awaiting_peer" : "chat_degraded_soft");
  }

  async function confirmAndUploadKeys() {
    if (!getToken() || keyBusy) return;
    if (localKeysReady) {
      // Already uploaded — never nag again; explain waiting on peer if needed.
      const peer = selected?.peerUserIds?.[0] ?? null;
      await noteAfterDegraded(peer);
      return;
    }
    if (!window.confirm(t("security.uploadKeysConfirm"))) return;
    setKeyBusy(true);
    try {
      await uploadDeviceKeyBundle();
      setLocalKeysReady(true);
      const peer = selected?.peerUserIds?.[0] ?? null;
      const ready = peer && (await peerHasProductKeys(peer).catch(() => false));
      if (selectedIdRef.current === selectedId) {
        setNote(ready ? null : "chat_degraded_awaiting_peer");
      }
    } catch {
      if (selectedIdRef.current === selectedId) setNote("keys_failed");
    } finally {
      setKeyBusy(false);
    }
  }

  function renderNote(code: string) {
    const text = code === "channel_empty" ? t("channel.waiting") : humanizeStatus(t, code);
    const showUpload =
      ["chat_degraded_soft", "chat_keys_required", "keys_failed"].includes(code) && !localKeysReady;
    if (!showUpload) {
      return (
        <p
          role="status"
          className="muted im-note"
          data-testid={code.startsWith("chat_degraded") ? "chat-keys-tip" : undefined}
        >
          {text}
        </p>
      );
    }
    return (
      <p role="status" className="muted im-note" data-testid="chat-keys-tip">
        {text}{" "}
        <button
          type="button"
          className="im-note-action"
          data-testid="chat-upload-keys-confirm"
          disabled={keyBusy}
          onClick={() => void confirmAndUploadKeys()}
        >
          {t("security.confirmUploadKeys")}
        </button>
      </p>
    );
  }

  useEffect(() => {
    if (!selectedId || !getToken()) return;
    let cancelled = false;
    void hasLocalDeviceKeys()
      .then((has) => {
        if (cancelled) return;
        setLocalKeysReady(has);
        if (!has) setNote((prev) => prev ?? "chat_degraded_soft");
      })
      .catch(() => {
        if (!cancelled) setNote("keys_failed");
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  useEffect(() => {
    onThreadOpenChange?.(Boolean(selectedId));
    return () => onThreadOpenChange?.(false);
  }, [selectedId, onThreadOpenChange]);

  const activeConversations = useMemo(
    () => conversations.filter((c) => !c.membership.archived),
    [conversations],
  );
  const archivedConversations = useMemo(
    () => conversations.filter((c) => c.membership.archived),
    [conversations],
  );
  useEffect(() => {
    if (!openRow) return;
    function outside(e: PointerEvent) {
      if (!(e.target as Element).closest(".row-open")) setOpenRow(null);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") setOpenRow(null);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [openRow]);

  const unreadRows = useMemo(
    () => activeConversations.filter((c) => (c.unreadCount ?? 0) > 0),
    [activeConversations],
  );
  const draftRows = useMemo(() => activeConversations.filter(c => {
    const entry = drafts.entries[c.id];
    return entry?.text.trim() || entry?.replyId || entry?.envelope || voiceDrafts.get(c.membership.id)?.clip || queued.some(([,r])=>r.membership===c.membership.id);
  }), [activeConversations, drafts.entries, voiceDrafts, queued]);
  const filteredActive = useMemo(() => {
    if (listTab === "archived") return [];
    if (listTab === "all") return activeConversations;
    if (listTab === "unread") return unreadRows;
    if (listTab === "drafts") return draftRows;
    if (listTab === "group") {
      // Seminars are calendar items now; legacy seminar chats still appear under groups.
      return activeConversations.filter((c) => c.kind === "group" || c.kind === "seminar");
    }
    return activeConversations.filter((c) => c.kind === listTab);
  }, [activeConversations, listTab, unreadRows, draftRows]);

  const refreshConversations = useCallback(async (opts?: { quiet?: boolean; force?: boolean }) => {
    if (!getToken()) {
      setListHydrated(true);
      if (!opts?.quiet) setNote("login_required");
      return;
    }
    try {
      // Share CallProvider's in-flight/fresh snapshot — don't force a second GET.
      const list = (await fetchConversationsList({ force: opts?.force })) as Conversation[];
      const open = conversationsRef.current.find(row => row.id === selectedIdRef.current);
      if ((open?.kind === "group" || open?.kind === "channel") && !list.some(c => c.membership.id === open.membership.id)) {
        setSelectedId(null);
        setMembersOpen(false);
      }
      conversationsRef.current = list;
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
      if (!opts?.quiet) setNote((prev) => (isLoadFailureNote(prev) ? null : prev));
    } catch (e) {
      if (!opts?.quiet) setNote(normalizeErrorCode(e));
    } finally {
      setListHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!online || selfUserId || !getToken()) return;
    void api<{ id?: string; userId?: string }>("/v1/me")
      .then((me) => setSelfUserId(me.id ?? me.userId ?? null))
      .catch(() => setSelfUserId(null));
  }, [online, selfUserId]);

  // Lightweight friends-only labels on chat mount — full directory is expensive
  // (org-tree decrypt) and only needed for compose/discover.
  useEffect(() => {
    if (!online || !getToken()) return;
    void api<{
      friends: { user: { id: string; uid?: string | null; nickname?: string | null } }[];
    }>("/v1/friends")
      .then((fr) => {
        const map: Record<string, string> = {};
        const ids = new Set<string>();
        for (const f of fr.friends) {
          ids.add(f.user.id);
          map[f.user.id] = f.user.nickname || f.user.uid || f.user.id.slice(0, 10);
        }
        setPeerLabels((prev) => mergePeerLabels(prev, map));
        setFriendIds(ids);
        setFriendsReady(true);
      })
      .catch(() => {
        // Leave the composer usable; the server still enforces friends_required.
        setFriendsReady(false);
      });
  }, [online]);

  const loadDirectory = useCallback(async () => {
    if (!getToken()) return;
    try {
      const dir = await api<{
        contacts: {
          userId: string;
          uid: string | null;
          nickname: string | null;
          source: "directory" | "friend";
        }[];
      }>("/v1/friends/directory");
      const map: Record<string, string> = {};
      for (const c of dir.contacts) {
        map[c.userId] = c.nickname || c.uid || c.userId.slice(0, 10);
      }
      setPeerLabels((prev) => mergePeerLabels(prev, map));
      setDirectory(dir.contacts);
      setFriendIds((prev) => {
        const next = new Set(prev);
        for (const c of dir.contacts) {
          if (c.source === "friend") next.add(c.userId);
        }
        return next;
      });
    } catch {
      /* optional */
    }
  }, []);

  const peerFromQuery = searchParams.get("peer");
  const conversationFromQuery = searchParams.get("conversation");
  useEffect(() => {
    if ((!peerFromQuery && !conversationFromQuery) || !getToken()) return;
    let cancelled = false;
    void (async () => {
      try {
        let list = (await fetchConversationsList()) as Conversation[];
        if (cancelled) return;
        let found = list.find((c) =>
          peerFromQuery
            ? c.kind === "dm" && c.peerUserIds?.includes(peerFromQuery)
            : c.id === conversationFromQuery,
        );
        if (!found) {
          let id = conversationFromQuery;
          if (peerFromQuery) {
            const result = await api<{ id: string }>("/v1/chat/conversations", {
              method: "POST",
              body: JSON.stringify({ kind: "dm", memberIds: [peerFromQuery] }),
            });
            id = result.id;
          }
          list = (await fetchConversationsList({ force: true })) as Conversation[];
          if (cancelled) return;
          found = list.find((c) => c.id === id);
        }
        if (!found) throw new Error("chat.notFound");
        conversationsRef.current = list;
        setConversations(list);
        setListTab(found.membership.archived ? "archived" : "all");
        setSelectedId(found.id);
      } catch (e) {
        if (!cancelled) setNote(normalizeErrorCode(e));
      } finally {
        if (!cancelled)
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              next.delete("peer");
              next.delete("conversation");
              return next;
            },
            { replace: true },
          );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [peerFromQuery, conversationFromQuery, setSearchParams]);

  const plaintextsRef = useRef<Record<string, string>>({});
  useEffect(() => {
    plaintextsRef.current = plaintexts;
  }, [plaintexts]);
  useLayoutEffect(() => {
    messageRowsRef.current = messages;
  }, [messages]);
  useEffect(() => {
    selfUserIdRef.current = selfUserId;
  }, [selfUserId]);

  const loadMessages = useCallback(
    async (conversationId: string, mode: "full" | "incremental" | "older", signal: AbortSignal) => {
      const thread = conversationsRef.current.find(c => c.id === conversationId);
      const initialRows = messageRowsRef.current;
      const older = mode === "older";
      const cursor = older ? oldestRef.current : mode === "incremental" ? cursorRef.current : null;
      const initial = loadedThreadRef.current !== conversationId;
      const direction = older ? "before" : "after";
      const pageSize = initial ? Math.min(200, Math.max(50, (thread?.unreadCount ?? 0) + 10)) : 50;
      const qs = new URLSearchParams({ read: "manual", limit: cursor && !older ? "100" : String(pageSize) });
      if (!older && changeRef.current != null) qs.set("sinceChange", String(changeRef.current));
      if (cursor) {
        qs.set(direction, String(cursor.createdAt));
        qs.set(direction + "Id", cursor.id);
      }
      const res = await api<{
        messages: ChatMessage[];
        updates?: ChatMessage[];
        messageRevision?: number;
        channelRevision?: string;
        lastReadAt?: number;
        peerLastReadAt?: number | null;
        boardRevision?: string;
        groupRevision?: string;
        subscriberCount?: number;
        hasMore?: boolean;
      }>(`/v1/chat/conversations/${conversationId}/messages?${qs}`, { signal });
      if (signal.aborted || selectedIdRef.current !== conversationId) return;
      const now = Date.now();
      if (res.boardRevision !== undefined) setBoardSignal(conversationId+":"+res.boardRevision+":"+res.groupRevision);
      if ((res.channelRevision !== undefined && res.channelRevision !==
        conversationsRef.current.find(row => row.id === conversationId)?.channelRevision) ||
        res.groupRevision !== undefined && res.groupRevision !==
        conversationsRef.current.find(row => row.id === conversationId)?.group?.revision) {
        void refreshConversations({ force: true, quiet: true });
      }
      fetchedThread.current = conversationId;
      if (res.subscriberCount !== undefined && conversationsRef.current.some(
        (row) => row.id === conversationId && row.kind === "channel" && row.subscriberCount !== res.subscriberCount,
      )) {
        setConversations((prev) => {
          const next = prev.map((row) => row.id === conversationId
            ? { ...row, subscriberCount: res.subscriberCount } : row);
          conversationsRef.current = next;
          return next;
        });
      }
      const lastServer = res.messages.at(-1);
      if (!older && lastServer) cursorRef.current = lastServer;
      if (!older && (initial || !oldestRef.current)) {
        oldestRef.current = res.messages[0] ?? null;
        setHistory(res.hasMore && oldestRef.current ? "available" : "end");
      }
      const readAt = Math.max(thread?.membership.lastReadAt ?? 0, res.lastReadAt ?? 0);
      const after = !older && cursor != null;
      const incoming = res.messages.filter((m) => m.expiresAt == null || m.expiresAt > now);
      const durableKnown = initialRows.filter((m) => !m.id.startsWith("temp_"));
      const knownIds = new Set(durableKnown.map((m) => m.id));
      const existing = new Map(initialRows.map(m => [m.id,m]));
      const updates = new Map((res.updates ?? []).filter(m => knownIds.has(m.id)).map(m => [m.id,m]));
      for (const row of incoming) updates.delete(row.id);
      if (!older) changeRef.current = res.messageRevision;
      const fresh = after ? incoming.filter((m) => !knownIds.has(m.id)) : incoming;
      const unread = unreadMessages(fresh, selfUserIdRef.current, readAt, now);
      if (initial && unread.length) {
        openAtUnread.current = !resumingHistory.current;
        setUnreadStart(unread[0]!.id);
      } else if (!older && !stickToBottomRef.current && unread.length) {
        const first = unreadMessages(initialRows, selfUserIdRef.current, readAt, now)[0] ?? unread[0]!;
        setUnreadStart(first.id);
      }
      const unchanged = after
        ? !incoming.length
        : !older &&
          !initial &&
          incoming.length <= initialRows.length &&
          (res.hasMore || incoming.length === initialRows.length) &&
          incoming.every(
            (m, i) =>
              m.id === initialRows[initialRows.length - incoming.length + i]?.id &&
              m.changeSeq === initialRows[initialRows.length - incoming.length + i]?.changeSeq &&
              m.ciphertext === initialRows[initialRows.length - incoming.length + i]?.ciphertext &&
              plaintextsRef.current[m.id] &&
              plaintextsRef.current[m.id] !== "[ciphertext]",
          );
      if (
        !updates.size && unchanged &&
        !initial && readAt === (thread?.membership.lastReadAt ?? 0) &&
        !durableKnown.some((m) => m.expiresAt != null && m.expiresAt <= now)
      ) {
        if (res.peerLastReadAt !== undefined) {
          setConversations((prev) => {
            const cur = prev.find((c) => c.id === conversationId);
            if (cur && cur.peerLastReadAt === res.peerLastReadAt) return prev;
            const next = prev.map((c) =>
              c.id === conversationId ? { ...c, peerLastReadAt: res.peerLastReadAt } : c,
            );
            conversationsRef.current = next;
            return next;
          });
        }
        return;
      }
      const me = selfUserIdRef.current;
      const startedWith = new Set(initialRows.map((m) => m.id));
      if (initial) for (const id of cacheIds.current) startedWith.add(id);
      const mergePage = () =>
        mergeMessagePage(
          updates.size ? messageRowsRef.current.map(m => updates.get(m.id) ?? m) : messageRowsRef.current,
          incoming,
          older ? "older" : initial ? "initial" : after ? "incremental" : "refresh",
          Boolean(res.hasMore),
          startedWith,
          now,
        );
      const live = older ? initialRows : mergePage();
      if (!older) {
        setMessages((prev) => {
          if (
            prev.length === live.length &&
            prev.every(
              (m, i) =>
                m.id === live[i]?.id &&
                m.changeSeq === live[i]?.changeSeq &&
                m.createdAt === live[i]?.createdAt &&
                m.ciphertext === live[i]?.ciphertext,
            )
          ) {
            return prev;
          }
          return live;
        });
        // Keep unread badges until the server confirms the visible cursor.
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  unreadCount: c.membership.archived ? 0 : Math.max(
                    unreadMessages(live, me, Math.max(readAt, c.membership.lastReadAt ?? 0), now).length,
                    res.hasMore && !after && readAt === (c.membership.lastReadAt ?? 0) ? c.unreadCount ?? 0 : 0,
                  ),
                  peerLastReadAt:
                    res.peerLastReadAt !== undefined ? res.peerLastReadAt : c.peerLastReadAt,
                  membership: {
                    ...c.membership,
                    lastReadAt: Math.max(readAt, c.membership.lastReadAt ?? 0),
                  },
                  lastMessageAt: live[live.length - 1]?.createdAt ?? c.lastMessageAt,
                }
              : c,
          );
          conversationsRef.current = next;
          return next;
        });
        if (after && unread.length) onBadgesRef.current?.();
      }
      const convo = conversationsRef.current.find((c) => c.id === conversationId);
      const peer = (convo?.peerUserIds ?? []).find(Boolean) ?? null;
      const prevPt = plaintextsRef.current;
      const toDecode = [...(after ? fresh : incoming), ...updates.values()];
      const decoded: Record<string, string> = {};
      const pending: ChatMessage[] = [];
      for (const m of toDecode) {
        const prior = existing.get(m.id);
        const changed = (prior?.editedAt ?? 0) !== (m.editedAt ?? 0);
        if (m.recalledAt || changed) forgetPlain(plainKey(prior ?? {id:m.id}));
        if (m.recalledAt) {
          forgetPlain(plainKey(m));
          decoded[m.id] = "";
          continue;
        }
        const cached =
          !changed && prevPt[m.id] && prevPt[m.id] !== "[ciphertext]" ? prevPt[m.id] : readPlainSync(plainKey(m));
        if (cached) {
          decoded[m.id] = cached;
        } else {
          pending.push(m);
        }
      }
      // Warm ratchet/session once so the first decode doesn't serialize the whole page behind /v1/keys.
      if (pending.length > 0 && peer && me) {
        try {
          await ensureRatchet(conversationId, peer, me);
        } catch {
          /* keys missing — decode path surfaces degraded tip */
        }
      }
      // Decrypt in parallel — sequential ratchet opens made long threads feel stuck.
      const CONCURRENCY = 8;
      for (let i = 0; i < pending.length; i += CONCURRENCY) {
        const chunk = pending.slice(i, i + CONCURRENCY);
        const parts = await Promise.all(
          chunk.map(async (m) => {
            const text = await decodeStoredChatMessage({
              conversationId,
              messageId: plainKey(m),
              expiresAt: m.expiresAt,
              ratchetHeader: m.ratchetHeader,
              ciphertext: m.ciphertext,
              peerUserId: peer,
              selfUserId: me,
            });
            return [m.id, text] as const;
          }),
        );
        if (signal.aborted || selectedIdRef.current !== conversationId) return;
        for (const [id, text] of parts) decoded[id] = text;
        // Progressive paint so the thread isn't blank until the last message decrypts.
        if (!older && i + CONCURRENCY < pending.length) {
          setPlaintexts((prev) => ({ ...prev, ...Object.fromEntries(parts) }));
        }
      }
      if (signal.aborted || selectedIdRef.current !== conversationId) return;
      if (
        incoming.some(
          (message) =>
            message.senderUserId !== me &&
            isProductRatchetHeader(message.ratchetHeader) &&
            decoded[message.id] &&
            decoded[message.id] !== "[ciphertext]",
        )
      ) {
        setNote((prev) => (prev === "chat_degraded_awaiting_peer" ? null : prev));
      }
      if (older) {
        // Prepend only after decrypting: the final bubble heights determine
        // how far to adjust the scroll position.
        const el = messagesRef.current;
        if (el) {
          anchor.current = { height: el.scrollHeight, top: el.scrollTop };
          stickToBottomRef.current = false;
        }
        oldestRef.current = res.messages[0] ?? null;
        setHistory(res.hasMore && oldestRef.current ? "available" : "end");
        const merged = mergePage();
        const firstUnread = unreadMessages(merged, me, readAt, now)[0];
        if (firstUnread) setUnreadStart(firstUnread.id);
        setMessages(merged);
        setPlaintexts((prev) => ({ ...prev, ...decoded }));
        return;
      }
      void writeThread(conversationId, peer, live).catch(() => {});
      const last = live[live.length - 1];
      const lastText = last?.recalledAt ? t("msg.recalled") : last ? (decoded[last.id] ?? readPlainSync(plainKey(last))) : null;
      if (
        last &&
        last.expiresAt == null &&
        !last.id.startsWith("temp_") &&
        lastText &&
        lastText !== "[ciphertext]"
      ) {
        writeChatPreview(conversationId, chatPreview(lastText), last.createdAt);
        window.dispatchEvent(new Event("lh:chat-previews"));
      }
      if (after) {
        if (Object.keys(decoded).length === 0) return;
        setPlaintexts((prev) => ({ ...prev, ...decoded }));
      } else {
        loadedThreadRef.current = conversationId;
        setPlaintexts((prev) => {
          const prevKeys = Object.keys(prev);
          const nextKeys = Object.keys(decoded);
          if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === decoded[k])) {
            return prev;
          }
          // Keep optimistic sends that were committed during decryption.
          const next = { ...decoded };
          for (const m of messageRowsRef.current) {
            if (prev[m.id] && !(m.id in next)) next[m.id] = prev[m.id]!;
          }
          return next;
        });
      }
    },
    [refreshConversations],
  );

  const loadFavorites = useCallback(async () => {
    if (!getToken()) return;
    try {
      const res = await api<{
        favorites: {
          id: string;
          messageId: string;
          ciphertext: string;
          iv: string;
          createdAt: number;
        }[];
      }>("/v1/chat/favorites");
      const key = await sessionKeyFor("fav");
      const decoded = await Promise.all(
        res.favorites.map(async (f) => {
          let preview = "";
          try {
            preview = await decryptSessionPayload(key, f.iv, f.ciphertext, "fav");
          } catch {
            preview = "";
          }
          return {
            id: f.id,
            messageId: f.messageId,
            preview: preview || undefined,
            createdAt: f.createdAt,
          };
        }),
      );
      setFavorites(decoded);
    } catch {
      /* endpoint may be unavailable in older deploys */
    }
  }, []);

  useEffect(() => {
    if (!online) {
      setListHydrated(true);
      if (!conversationsRef.current.length) setNote("network_error");
      return;
    }
    void refreshConversations().catch((e) => setNote(e instanceof Error ? e.message : "error"));
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void refreshConversations({ quiet: true }).catch(() => {});
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [refreshConversations, online]);

  // Favorites decrypt is off the contact-list critical path.
  useEffect(() => {
    if (!online) return;
    if (listTab === "archived") {
      void loadFavorites();
      return;
    }
    const ric = (
      window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      }
    ).requestIdleCallback;
    if (typeof ric === "function") {
      const id = ric(() => void loadFavorites(), { timeout: 4_000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(() => void loadFavorites(), 2_500);
    return () => window.clearTimeout(t);
  }, [online, listTab, loadFavorites]);

  useEffect(() => {
    const onVis = () => {
      if (!navigator.onLine || document.visibilityState !== "visible") return;
      void refreshConversations({ quiet: true }).catch(() => {});
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [refreshConversations]);

  useEffect(() => {
    const onPreviews = () => setPreviews(readChatPreviews());
    window.addEventListener("lh:chat-previews", onPreviews);
    return () => window.removeEventListener("lh:chat-previews", onPreviews);
  }, []);

  useLayoutEffect(() => {
    selectedIdRef.current = selectedId;
    setBoardTab(null);
    setSeek("");
    setReturnTo(null);
    setMembersOpen(false);
    cursorRef.current = null;
    changeRef.current = undefined;
    oldestRef.current = null;
    anchor.current = null;
    setHistory("end");
    setUnreadStart(null);
    openAtUnread.current = false;
    setSearchOpen(false);
    setTask(null);
    setTeamOpen(false);
    setPicked([]);
    forwards.current.clear();
    setActions(null);
    setFlash(null);
    loadedThreadRef.current = null;
    setEmojiOpen(false);
    setNote(null);
    messageRowsRef.current = [];
    plaintextsRef.current = {};
    setMessages([]);
    setPlaintexts({});
    restoreDistance.current = selectedId ? readingPositions.current.get(selectedId) : undefined;
    resumingHistory.current = restoreDistance.current !== undefined;
    fetchedThread.current = null;
    cacheIds.current = [];
    setAwayFromBottom(false);
    if (!selectedId) return;
    stickToBottomRef.current = true;
    const id = selectedId;
    let disposed = false;
    void readThread(id)
      .then((cached) => {
        if (disposed || !cached || fetchedThread.current === id || messageRowsRef.current.length)
          return;
        const since = conversationsRef.current.find(row => row.id === id)?.membership.joinedAt ?? 0;
        if (since) cached.messages = cached.messages.filter(m => m.createdAt > since);
        cacheIds.current = cached.messages.map((m) => m.id);
        const plains: Record<string, string> = {};
        for (const message of cached.messages) {
          if (message.recalledAt) continue;
          const text = readPlainSync(plainKey(message));
          if (text) plains[message.id] = text;
        }
        setMessages(
          cached.messages
            .slice(-50)
            .filter(
              (m) => !m.id.startsWith("temp_") && (m.expiresAt == null || m.expiresAt > Date.now()),
            ),
        );
        if (Object.keys(plains).length > 0) setPlaintexts(plains);
      })
      .catch(() => {});
    return () => {
      disposed = true;
      selectedIdRef.current = null;
    };
  }, [selectedId, selected?.membership.id, loadMessages]);

  useLayoutEffect(() => {
    const el = messagesRef.current;
    if (el && anchor.current) {
      el.scrollTop = anchor.current.top + el.scrollHeight - anchor.current.height;
      anchor.current = null;
    }
  }, [messages]);

  // Restore the reading position before paint, then follow new messages only
  // when the reader is near the bottom.
  useLayoutEffect(() => {
    const el = messagesRef.current;
    if (!el || !messages.length || messages !== messageRowsRef.current) return;
    if (openAtUnread.current && unreadStart) {
      const marker = el.querySelector<HTMLElement>(".im-unread");
      if (marker) {
        // Heights above the divider change as ciphertext is replaced by text.
        el.scrollTop += marker.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
        if (loadedThreadRef.current === selectedId) openAtUnread.current = false;
        stickToBottomRef.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 8;
        setAwayFromBottom(!stickToBottomRef.current);
        return;
      }
    }
    const distance = restoreDistance.current;
    if (distance !== undefined && el.scrollHeight > el.clientHeight) {
      restoreDistance.current = undefined;
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - distance);
      stickToBottomRef.current = false;
      setAwayFromBottom(true);
    } else scrollMessagesToBottom();
  }, [messages, plaintexts, unreadStart, selectedId]);

  // Expiration must not depend on network availability or polling frequency.
  useEffect(() => {
    const next = messages.reduce((time, m) => Math.min(time, m.expiresAt ?? Infinity), Infinity);
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(
      () => {
        const now = Date.now();
        setMessages((rows) => rows.filter((m) => m.expiresAt == null || m.expiresAt > now));
        setPlaintexts((prev) => {
          const current = { ...prev };
          for (const m of messages) if (m.expiresAt != null && m.expiresAt <= now) delete current[m.id];
          return current;
        });
      },
      Math.min(2147483647, Math.max(1, next - Date.now())),
    );
    return () => window.clearTimeout(timer);
  }, [messages]);
  const [syncState, setSyncState] = useState<"loading" | "ready" | "offline">("loading");
  const pendingReads = useMemo(() => unreadMessages(messages, selfUserId,
    selected?.membership.lastReadAt ?? 0, Date.now()), [messages, selfUserId, selected?.membership.lastReadAt]);
  const latestUnread = pendingReads.at(-1);
  const newCount = Math.max(pendingReads.length, selected?.unreadCount ?? 0);
  const partial = newCount > pendingReads.length && history !== "end";
  const confirmRead = useCallback((id: string, at: number) => {
    if (id !== selectedIdRef.current) return;
    const remaining = unreadMessages(messageRowsRef.current, selfUserIdRef.current, at, Date.now()).length;
    setConversations(prev => {
      const next = prev.map(c => c.id !== id || (c.membership.lastReadAt ?? 0) > at ? c : {
        ...c, unreadCount: remaining, membership: { ...c.membership, lastReadAt: at },
      });
      conversationsRef.current = next;
      return next;
    });
    onBadgesRef.current?.();
    void refreshConversations({quiet:true, force:true});
  }, [refreshConversations]);
  useThreadReceipt(selected?.id,
    online && !awayFromBottom && syncState === "ready" && !callSessionActive &&
    !task && !membersOpen && !boardTab && !teamOpen && !searchOpen && !actions &&
    latestUnread && plaintexts[latestUnread.id] != null && plaintexts[latestUnread.id] !== "[ciphertext]"
      ? latestUnread.createdAt : undefined,
    messagesRef, confirmRead);
  // Only one thread request at a time. Back off on failure, resume on reconnect.
  useEffect(() => {
    if (!selectedId) return;
    let loading = false;
    if (!online) {
      setSyncState("offline");
      return;
    }
    let disposed = false;
    const controller = new AbortController();
    let failures = 0;
    let lastFull = 0;
    let connected = false;
    let queuedUpdate = false;
    let lastRequest = 0;
    let timer: number;
    let queuedHistory = false;
    const tick = async () => {
      if (disposed || loading || document.visibilityState !== "visible") return;
      window.clearTimeout(timer);
      loading = true;
      lastRequest = Date.now();
      const older = queuedHistory;
      if (!older) queuedUpdate = false;
      queuedHistory = false;
      try {
        const full = loadedThreadRef.current !== selectedId || Date.now() - lastFull >= 30000;
        await loadMessages(
          selectedId,
          older ? "older" : full ? "full" : "incremental",
          controller.signal,
        );
        if (!disposed) {
          if (full && !older) lastFull = Date.now();
          failures = 0;
          setSyncState("ready");
        }
      } catch (e) {
        if (!disposed && normalizeErrorCode(e) === "forbidden") {
          setSelectedId(null);
          void refreshConversations({ force: true, quiet: true });
          return;
        }
        if (older) {
          if (!disposed) setHistory("failed");
          return;
        }
        failures++;
        if (!disposed) setSyncState("offline");
      } finally {
        loading = false;
        if (!disposed) {
          const delay = failures ? 2500 * 2 ** Math.min(failures, 3) : connected ? 10000 : 2500;
          timer = window.setTimeout(tick, queuedHistory ? 0 : queuedUpdate ? 650 : delay);
        }
      }
    };
    setSyncState("loading");
    fetchOlder.current = () => {
      if (!oldestRef.current || queuedHistory) return;
      queuedHistory = true;
      setHistory("loading");
      void tick();
    };
    // Coalesce bursts without losing notifications received during decryption.
    function changed() {
      if (disposed || document.hidden) return;
      if (loading) {
        queuedUpdate = true;
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, Math.max(50, 650 - (Date.now() - lastRequest)));
    }
    const stopUpdates = watchChat(
      selectedId,
      (open) => {
        if (open !== connected) {
          connected = open;
          changed();
        }
      },
      changed,
    );
    timer = window.setTimeout(tick, 0);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    const onControl = (ev: Event) => {
      const id = (ev as CustomEvent<{ conversationId?: string }>).detail?.conversationId;
      if (id && id === selectedId) changed();
    };
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("lh:chat-messages", onControl);
    return () => {
      fetchOlder.current = () => {};
      disposed = true;
      stopUpdates();
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("lh:chat-messages", onControl);
    };
  }, [online, selectedId, selected?.membership.id, loadMessages, refreshConversations]);

  function compose() {
    setKind(listTab === "group" || listTab === "channel" ? listTab : "dm");
    setTitle("");
    setGroupPick([]);
    setNote(null);
    setComposeFilter("");
    setSheet("compose");
    void loadDirectory();
  }

  async function openChannel(id: string) {
    closeInvite();
    await refreshConversations({ force: true });
    setSheet("none");
    setListTab("channel");
    setSelectedId(id);
    setNote(null);
  }

  async function unsubscribe(id: string) {
    if (busy || !window.confirm(t("channel.confirm"))) return;
    setBusy(true);
    try {
      await api("/v1/chat/channels/" + id + "/subscribe", { method: "DELETE" });
      setSelectedId(null);
      setListTab("channel");
      await refreshConversations({ force: true });
    } catch {
      setFlash("channel.failed");
    } finally {
      setBusy(false);
    }
  }

  async function createConversation(explicitIds: string[], explicitKind: ConversationKind) {
    if (!getToken()) {
      setNote("login_required");
      return;
    }
    setBusy(true);
    try {
      const useKind = explicitKind;
      const ids = explicitIds.map((s) => s.trim()).filter(Boolean);
      if (ids.length === 0 && useKind !== "channel") {
        setNote("members_required");
        return;
      }
      const res = await api<{ id: string }>("/v1/chat/conversations", {
        method: "POST",
        body: JSON.stringify({
          kind: useKind,
          title: useKind === "dm" ? undefined : title.trim() || undefined,
          memberIds: ids,
        }),
      });
      setGroupPick([]);
      setTitle("");
      setSheet("none");
      await refreshConversations({ force: true });
      setSelectedId(res.id);
      setListTab(useKind === "channel" ? "channel" : "all");
      setNote(null);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function discoverUsers() {
    if (!getToken()) {
      setNote("login_required");
      return;
    }
    const q = discoverQ.trim();
    if (!q || busy) {
      setDiscoverHits([]);
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ results: { id: string; uid: string; nickname: string | null }[] }>(
        `/v1/me/search?q=${encodeURIComponent(q)}`,
      );
      setSearched(true);
      setDiscoverHits(res.results);
      setNote(null);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function requestFriend(userId: string) {
    setBusy(true);
    try {
      await api("/v1/friends/request", { method: "POST", body: JSON.stringify({ userId }) });
      setSheet("none");
      setNote("friend_request_sent");
    } catch (e) {
      setNote(normalizeErrorCode(e));
    } finally {
      setBusy(false);
    }
  }

  async function openOrStartDm(userId: string) {
    if (!friendIds.has(userId)) {
      setNote("friends_required");
      return;
    }
    const existing = conversations.find(
      (c) => c.kind === "dm" && (c.peerUserIds ?? []).includes(userId),
    );
    if (existing) {
      setSelectedId(existing.id);
      setSheet("none");
      setListTab("all");
      return;
    }
    await createConversation([userId], "dm");
  }

  function paintOptimisticMessage(
    tempId: string,
    plaintext: string,
    opts: { expiresAt?: number; ratchetHeader: string; ciphertext: string },
  ) {
    const createdAt = Date.now();
    const deviceId =
      selfDeviceId ||
      (typeof localStorage !== "undefined" ? localStorage.getItem("lh.deviceId") : null) ||
      "";
    const row: ChatMessage = {
      id: tempId,
      senderDeviceId: deviceId,
      senderUserId: selfUserId ?? selfUserIdRef.current,
      ratchetHeader: opts.ratchetHeader,
      ciphertext: opts.ciphertext,
      contentType: "msg",
      createdAt,
      expiresAt: opts.expiresAt ?? null,
    };
    setMessages((prev) => [...prev, row]);
    messageRowsRef.current = [...messageRowsRef.current, row];
    setPlaintexts((prev) => ({ ...prev, [tempId]: plaintext }));
    plaintextsRef.current = { ...plaintextsRef.current, [tempId]: plaintext };
  }

  function dropOptimisticMessage(tempId: string) {
    setMessages((prev) => prev.filter((m) => m.id !== tempId));
    messageRowsRef.current = messageRowsRef.current.filter((m) => m.id !== tempId);
    setPlaintexts((prev) => {
      const next = { ...prev };
      delete next[tempId];
      return next;
    });
    const nextPt = { ...plaintextsRef.current };
    delete nextPt[tempId];
    plaintextsRef.current = nextPt;
  }

  function commitOptimisticMessage(
    tempId: string,
    serverId: string,
    at: number,
    expiresAt: number | undefined,
    plaintext: string,
    ratchetHeader: string,
    ciphertext: string,
    selectedId: string,
  ) {
    writePlainSync(serverId, plaintext, expiresAt);
    if (selectedId) {
      const text = chatPreview(plaintext);
      if (expiresAt == null) {
        writeChatPreview(selectedId, text, at);
        setPreviews((prev) => ({ ...prev, [selectedId]: { text, at } }));
      }
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedId ? { ...c, lastMessageAt: at } : c)),
      );
    }
    if (selectedIdRef.current !== selectedId) return;
    const promote = (rows: ChatMessage[]) => {
      const base = rows.find((m) => m.id === tempId) ?? rows.find((m) => m.id === serverId);
      const rest = rows.filter((m) => m.id !== tempId && m.id !== serverId);
      if (!base) return rows;
      return [
        ...rest,
        {
          ...base,
          id: serverId,
          createdAt: at,
          expiresAt: expiresAt ?? null,
          ratchetHeader,
          ciphertext,
        },
      ].sort(byMessageTime);
    };
    setMessages((prev) => promote(prev));
    messageRowsRef.current = promote(messageRowsRef.current);
    setPlaintexts((prev) => {
      const next = { ...prev };
      delete next[tempId];
      next[serverId] = plaintext;
      return next;
    });
    const nextPt = { ...plaintextsRef.current };
    delete nextPt[tempId];
    nextPt[serverId] = plaintext;
    plaintextsRef.current = nextPt;
  }

  async function sendEncryptedPayload(
    payload: ChatPayload,
    prepare?: (envelope: Envelope) => Promise<void>,
    delivery?: VoiceDelivery,
    thread = selected,
  ) {
    if (!thread) throw new Error("send_cancelled");
    const conversationId = thread.id;
    const channel = thread.kind === "channel";
    const reply = delivery?.target ? delivery.target.replyId : replyId;
    const session = getToken();
    const plaintext = delivery?.pending?.plaintext ?? encodeChatPayload(
      payload.kind !== "call" && reply ? { ...payload, replyTo: reply } : payload,
    );
    let peers = (thread.peerUserIds??[]).filter(Boolean);
    let expiresAt = thread.disappearingTtlSec
      ? Date.now() + thread.disappearingTtlSec * 1000
      : undefined;
    const tempId = `temp_${crypto.randomUUID()}`;
    let painted = false;

    let ratchetHeader: string;
    let ciphertext: string;
    let mode: string;

    try {
      // Always refresh recipients before new broadcasts. Retries use the exact
      // saved envelope, including its original audience.
      if (channel && !delivery?.pending && !(prepare && entry?.envelope)) {
        const audience = await api<{ revision?: string;  peerUserIds?: string[] }>("/v1/chat/channels/" + conversationId);
        if (delivery?.target && audience.revision !== thread.channelRevision)  throw new Error("channel_changed");
        peers = audience.peerUserIds ?? [];
        if (!peers.length || !selfUserId) {
          void refreshConversations({ force: true });
          throw new Error("channel_empty");
        }
      }
      const groupLike = channel || thread.kind === "group" || thread.kind === "seminar";
      if (delivery?.pending) {
        ({ ratchetHeader, ciphertext, mode, expiresAt } = delivery.pending);
      } else if (prepare && entry?.envelope) {
        ({ ratchetHeader, ciphertext, mode, expiresAt } = entry.envelope);
      } else if (groupLike && peers.length >= 1 && selfUserId) {
        const fanout = await encryptGroupFanout({
          conversationId,
          plaintext,
          fromUserId: selfUserId,
          peerUserIds: peers,
          expiresAt,
        });
        ratchetHeader = fanout.ratchetHeader;
        ciphertext = fanout.ciphertext;
        mode = fanout.degradedPeers.length > 0 ? "degraded" : "group-fanout";
      } else {
        const enc = await encryptChatMessage(conversationId, plaintext, peers[0] ?? null, selfUserId);
        ratchetHeader = enc.ratchetHeader;
        ciphertext = enc.ciphertext;
        mode = enc.mode;
      }

      if (delivery) {
        if (!session || session !== getToken()) throw new Error("send_cancelled");
        delivery.pending ??= {
          requestId: crypto.randomUUID(), plaintext, ratchetHeader, ciphertext, mode, expiresAt,
        };
        await delivery.checkpoint?.();
        if (session !== getToken() || voiceServer !== getApiBase() ||
          selfUserId !== localStorage.getItem("lh.userId")) throw new Error("send_cancelled");
      }

      // Show the bubble as soon as ciphertext is ready — do not wait for POST or reload.
      const alreadyVisible = delivery && messageRowsRef.current.some(m =>
        !m.id.startsWith("temp_") && m.senderUserId === selfUserId &&
        m.ciphertext === ciphertext && m.ratchetHeader === ratchetHeader);
      if (!alreadyVisible && selectedIdRef.current === conversationId) {
        paintOptimisticMessage(tempId, plaintext, { expiresAt, ratchetHeader, ciphertext });
        painted = true;
        requestAnimationFrame(() => {
          if (selectedIdRef.current === conversationId) scrollMessagesToBottom(true);
        });
      }

      if (prepare) await prepare({ ratchetHeader, ciphertext, mode, expiresAt });
      const res = await api<{ id: string; createdAt?: number; expiresAt?: number }>(
        `/v1/chat/conversations/${conversationId}/messages`,
        {
          method: "POST",
          body: JSON.stringify({
            requestId: delivery?.pending?.requestId ?? (prepare ? entry?.revision : undefined),
            ratchetHeader,
            ciphertext,
            contentType: "msg",
            expiresAt,
          }),
        },
      );
      commitOptimisticMessage(
        tempId,
        res.id,
        res.createdAt ?? Date.now(),
        res.expiresAt ?? expiresAt,
        plaintext,
        ratchetHeader,
        ciphertext,
        conversationId,
      );
      if (selectedIdRef.current !== conversationId) return;
      // Degraded still decrypts peer-to-peer after v2 seed fix; tip depends on who still needs keys.
      if (mode === "degraded") {
        void noteAfterDegraded(peers[0] ?? null).catch(() => {});
      } else {
        setNote(null);
      }
    } catch (e) {
      if (painted && selectedIdRef.current === conversationId) dropOptimisticMessage(tempId);
      if ((channel || thread.kind === "group") && ["channel_changed","group_muted","group_changed","forbidden"].includes(normalizeErrorCode(e))) {
        void refreshConversations({ force: true, quiet: true });
      }
      throw e;
    }
  }

  async function sendMessage() {
    if (readOnly || muted || alone || busy || !selectedId || !entry || !draft.trim()) return;
    if (dmPeerBlocked) {
      setNote("friends_required");
      return;
    }
    setBusy(true);
    const text = draft.trim();
    if (!navigator.onLine && selected && !entry.envelope) {
      const stored = await recordings.enqueueText(text, voiceTarget(selected, replyId), stageOffline(selected));
      if (stored) drafts.clearIfUnchanged(selectedId,entry.revision);
      setBusy(false);
      return;
    }
    const attempt = drafts.beginSend(selectedId, entry.revision);
    if (!attempt) { setBusy(false); return; }
    setEmojiOpen(false);
    stickToBottomRef.current = true;
    try {
      await sendEncryptedPayload({ v: 1, kind: "text", text }, attempt.prepare);
      attempt.finish(true);
    } catch (e) {
      attempt.finish(false, ["channel_changed", "group_changed", "group_muted"].includes(normalizeErrorCode(e)));
      if (selectedIdRef.current === selectedId) {
        const code = normalizeErrorCode(e);
        setNote(isLoadFailureNote(code) ? "send_failed_draft" : code);
      }
    } finally {
      setBusy(false);
    }
  }

  async function sendAttachment(file: File, voice?: VoiceNote, delivery?: VoiceDelivery, thread = selected) {
    const background = !!delivery?.target;
    if (!thread || !getToken() || (!background && (readOnly || muted || alone || busy || dmPeerBlocked))) return false;
    const selectedId = thread.id;
    if (!background) setBusy(true);
    const session = getToken();
    try {
      const retry = !!delivery?.pending;
      let payload = delivery?.pending ? parseChatPayload(delivery.pending.plaintext) : undefined;
      if (!payload) {
        const minted = await api<{ key: string; putUrl: string }>("/v1/media/upload-url", {
          method: "POST",
        });
        const raw = await file.arrayBuffer();
        const { encryptMediaBlob } = await import("../lib/media-crypto");
        const { ciphertext, contentKey } = await encryptMediaBlob(raw);
        if (getToken() !== session) return false;
        const putRes = await fetch(apiUrl(minted.putUrl), {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${getToken()}`,
            "Content-Type": "application/octet-stream",
          },
          body: ciphertext,
        });
        if (!putRes.ok) throw new Error("media_upload_failed");
        const caption = voice ? "" : draft.trim();

        payload = {
          v: 1,
          kind: "media",
          mediaKey: minted.key,
          mime: file.type || "application/octet-stream",
          name: file.name || "file",
          text: caption || undefined,
          voice,
          enc: contentKey,
        };
      }
      if (getToken() !== session) return false;
      if (selectedIdRef.current === selectedId) {
        setEmojiOpen(false);
        stickToBottomRef.current = true;
      }
      await sendEncryptedPayload(payload, undefined, delivery, thread);

      // Voice notes carry the reply reference but never send the typed caption.
      const sentReply = payload.kind !== "call" ? payload.replyTo : undefined;
      if (!background && entry && (!retry || sentReply === entry.replyId))
        drafts.clearIfUnchanged(selectedId, entry.revision, !!voice);
      requestAnimationFrame(() => {
        if (selectedIdRef.current === selectedId) scrollMessagesToBottom(true);
      });
      return true;
    } catch (e) {
      if (voice) {
        if (delivery && ["channel_changed", "group_changed", "group_muted"].includes(normalizeErrorCode(e)))
          delivery.pending = undefined;
        return false;
      }
      if (selectedIdRef.current === selectedId) setNote(e instanceof Error ? e.message : "error");
      return false;
    } finally {
      if(!background)setBusy(false);
      if (!background && fileInputRef.current) fileInputRef.current.value = "";
    }
  }


  function activeThreadHasMessage(id: string, delivery: VoiceDelivery) {
    const wire = delivery.pending;
    return wire && selectedIdRef.current === id && messageRowsRef.current.some(m =>
      m.senderUserId === selfUserId && !m.id.startsWith("temp_") &&
      m.ciphertext === wire.ciphertext && m.ratchetHeader === wire.ratchetHeader);
  }

  async function deliverQueued({ clip, text }: Outgoing<RecordedVoice>, delivery: VoiceDelivery) {
    const target = delivery.target;
    if (
      !target ||
      !selfUserId ||
      voiceServer !== getApiBase() ||
      localStorage.getItem("lh.userId") !== selfUserId ||
      !getToken()
    )
      return false;
    const session = getToken();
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
    // The system may already have uploaded and posted this envelope while
    // the WebView was asleep. Confirm it with the same idempotency key.
    const confirmed = activeThreadHasMessage(thread.id, delivery);
    if (!confirmed && delivery.pending?.media) {
      const pending = delivery.pending;
      const result = await fetch(apiUrl("/v1/media/put/media/"+selfUserId+"/"+pending.requestId),{
        method:"PUT",headers:{Authorization:"Bearer "+session,"Content-Type":"application/octet-stream"},
        body:Uint8Array.from(atob(delivery.pending.media),c=>c.charCodeAt(0)),
      });
      if(!result.ok || getToken()!==session || getApiBase()!==voiceServer)return false;
    }
    if (text) {
      await sendEncryptedPayload({ v: 1, kind: "text", text }, undefined, delivery, thread);
    } else if (!clip || !(await sendAttachment(clip.file, clip.voice, delivery, thread))) {
      return false;
    }
    if (delivery.scheduled && delivery.pending)
      void cancelUpload(delivery.pending.requestId).catch(() => {});
    return true;
  }
  useEffect(() => {
    if (!online || !selfUserId || busy || callSessionActive || !queued.length) return;
    const run = () => {
      if (navigator.onLine) void recordings.drain(deliverQueued);
    };
    const timer = setTimeout(run, 350);
    document.addEventListener("visibilitychange", run);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [online, selfUserId, busy, callSessionActive, recordings, queued]);
  function resizeComposer() {
    const el = composerRef.current;
    if (!el) return;
    const rootPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const minPx = Math.round(2.55 * rootPx);
    const maxPx = Math.round(7 * rootPx);
    el.style.height = "0px";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, minPx), maxPx)}px`;
  }

  useEffect(() => {
    resizeComposer();
  }, [draft, selectedId]);

  function insertEmoji(emoji: string) {
    const el = composerRef.current;
    if (!el) {
      setDraft((prev) => prev + emoji);
      return;
    }
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + emoji + draft.slice(end);
    setDraft(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
      resizeComposer();
    });
  }

  async function toggleFavoriteMessage(m: ChatMessage) {
    if (favoriteBusyId === m.id || m.id.startsWith("temp_")) return;
    const existing = favorites.find((f) => f.messageId === m.id);
    setFavoriteBusyId(m.id);
    try {
      if (existing) {
        await api(`/v1/chat/favorites/${encodeURIComponent(m.id)}`, { method: "DELETE" });
        setFavorites((prev) => prev.filter((f) => f.messageId !== m.id));
        setNote(null);
        return;
      }
      const text = chatPreview(plaintexts[m.id]);
      if (!text.trim()) return;
      // Stable user-scoped key so archived favorites decrypt without conversation id.
      const key = await sessionKeyFor("fav");
      const enc = await encryptSessionPayload(key, text, "fav");
      await api("/v1/chat/favorites", {
        method: "POST",
        body: JSON.stringify({
          messageId: m.id,
          ciphertext: enc.ciphertext,
          iv: enc.ratchetHeader,
        }),
      });
      await loadFavorites();
      if (selectedIdRef.current === selectedId) setFlash("chat.favorited");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "error");
    } finally {
      setFavoriteBusyId(null);
    }
  }

  async function removeFavoriteByMessageId(messageId: string) {
    if (favoriteBusyId === messageId) return;
    setFavoriteBusyId(messageId);
    try {
      await api(`/v1/chat/favorites/${encodeURIComponent(messageId)}`, { method: "DELETE" });
      setFavorites((prev) => prev.filter((f) => f.messageId !== messageId));
    } catch (e) {
      setNote(e instanceof Error ? e.message : "error");
    } finally {
      setFavoriteBusyId(null);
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
      await refreshConversations({ force: true });
    } catch (e) {
      setNote(e instanceof Error ? e.message : "error");
    } finally {
      setBusy(false);
    }
  }

  async function archiveConversation(archived: boolean, id = selectedId) {
    if (!id || archiving) return;
    setArchiving(true);
    setOpenRow(null);
    try {
      await api(`/v1/chat/conversations/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ archived }),
      });
      await refreshConversations({ force: true });
      if (selectedIdRef.current === id) {
        setSelectedId(null);
        setListTab(archived ? "archived" : "all");
      }
    } catch (e) {
      setNote(normalizeErrorCode(e));
    } finally {
      setArchiving(false);
    }
  }

  function kindLabel(k: ConversationKind) {
    if (k === "channel") return t("chat.channel");
    if (k === "seminar") return t("comms.seminar");
    if (k === "group") return t("chat.group");
    return t("chat.dm");
  }

  function convoLabel(c: Conversation) {
    if (c.kind !== "channel" && isCoworkerAssemblyConversationTitle(c.title)) return t("home.assembly.title");
    if (c.title) return c.title;
    if (c.kind === "dm") {
      const peer = (c.peerUserIds ?? [])[0];
      if (peer && peerLabels[peer]) return peerLabels[peer];
      const enriched = (c.peers ?? []).find((p) => p.userId === peer) ?? c.peers?.[0];
      if (enriched) return labelFromPeer(enriched, peer);
      if (peer) return peer.slice(0, 10);
    }
    return kindLabel(c.kind);
  }

  function formatConvoWhen(ts: number): string {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" });
    }
    return d.toLocaleDateString(i18n.language);
  }

  function avatarLetter(label: string) {
    const s = label.trim();
    return Array.from(s)[0]?.toUpperCase() || "?";
  }

  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.messageId)), [favorites]);
  const voiceQueue = useMemo(() => new VoiceQueue(), [selectedId, selected?.membership.id]);
  const renderedMessages = useMemo(
    () => mergeCallRecords(messages.map((message) => ({
      message,
      payload: message.recalledAt ? null : parseChatPayload(plaintexts[message.id]),
    }))),
    [messages, plaintexts],
  );

  const visibleText = useMemo(
    () =>
      renderedMessages.flatMap(({ message, payload }) => {
        if (!payload || payload.kind === "call" || plaintexts[message.id] === "[ciphertext]") return [];
        return [
          {
            id: message.id,
            text: payload.kind === "media" ? chatPreview(plaintexts[message.id]) : payload.text,
            message,
          },
        ];
      }),
    [renderedMessages, plaintexts, i18n.language],
  );
  const byId = useMemo(() => new Map(visibleText.map((row) => [row.id, row])), [visibleText]);
  const actionItem = actions && byId.get(actions.id);
  const chosen = visibleText.filter(row => picked.includes(row.id));
  const mayRecall = (m: ChatMessage) => m.senderUserId === selfUserId ||
    !!(channel && canModerate(selected.membership.role));
  const beginTask = (kind: Task["kind"],rows:typeof visibleText) => {
    forwards.current.clear();
    setTask({kind,items:rows.map(({message,text}) => ({id:message.id,editedAt:message.editedAt,text}))});
  };
  function reloadThread(id:string) {
    window.dispatchEvent(new CustomEvent("lh:chat-messages",{detail:{conversationId:id}}));
  }
  async function reactTo(m:ChatMessage,emoji:ReactionEmoji) {
    if (!selectedId || muted) return;
    const mine = m.reactions?.some(r => r.mine && r.emoji === emoji);
    try {
      await changeMessage(selectedId,m.id,{action:"react",emoji:mine?null:emoji});
      reloadThread(selectedId);
    } catch { setFlash("msg.failed"); }
  }
  const jump = useCallback((id: string) => {
    const target = document.getElementById("bubble-" + id);
    if (!target) return;
    const el = messagesRef.current;
    if (!el || !el.contains(target)) return;
    const rect = target.getBoundingClientRect();
    el.scrollTop += rect.top - el.getBoundingClientRect().top - Math.max(10, (el.clientHeight - rect.height) / 2);
    target.animate(
      [{ boxShadow: "0 0 0 3px var(--lh-accent)" }, { boxShadow: "0 0 0 3px transparent" }],
      { duration: 1600 },
    );
  }, []);
  function locate(id: string, origin?: string) {
    const el = messagesRef.current;
    if (el && !seek && el.scrollHeight > el.clientHeight) {
      const top = el.getBoundingClientRect().top;
      const source = origin ? document.getElementById("bubble-" + origin) :
        Array.from(el.querySelectorAll<HTMLElement>(".chat-bubble")).find(b => b.getBoundingClientRect().bottom > top);
      if (source) setReturnTo({ id: source.id, offset: source.getBoundingClientRect().top - top });
    }
    quotePages.current = 0;
    if (seek === id) setReturnTo(null);
    setSeek(seek === id ? "" : id);
  }
  useEffect(() => {
    if (!seek) return;
    if (document.getElementById("bubble-" + seek)) {
      jump(seek);
      setSeek("");
      return;
    }
    if ((history === "loading" && online) || syncState === "loading") return;
    // Remote quotes can reference arbitrary IDs. Bound the work per user gesture.
    if (online && history === "available" && (pin?.id === seek || quotePages.current < 5)) {
      quotePages.current++;
      fetchOlder.current();
    } else {
      setSeek("");
      setReturnTo(null);
      setFlash("chat.replyMissing");
    }
  }, [seek, pin?.id, history, messages, jump, online, syncState]);
  function returnToSource() {
    const el = messagesRef.current;
    const source = returnTo && document.getElementById(returnTo.id);
    if (el && source) {
      el.scrollTop += source.getBoundingClientRect().top - el.getBoundingClientRect().top - returnTo.offset;
    } else setFlash("chat.replyMissing");
    setReturnTo(null);
  }
  async function changePin(messageId: string | null) {
    if (!board || !manager || !selectedId) return;
    const prompt = messageId
      ? (pin ? t("board.replace") : t("board.pin")) + "\n" + t(channel?"channel.pinHint":"board.pinHint")
      : t("board.unpin") + "?";
    if (!window.confirm(prompt)) return;
    try {
      await api("/v1/chat/conversations/" + selectedId + "/board", {
        method: "POST",
        body: JSON.stringify({ action: "pin", revision: board.revision, messageId }),
      });
    } catch {
      if (selectedIdRef.current === selectedId) setFlash("board.changed");
    }
    if (selectedIdRef.current === selectedId) void boardState.reload();
  }
  function reply(id: string) {
    if (!selectedId) return;
    drafts.edit(selectedId, { replyId: id });
    requestAnimationFrame(() => composerRef.current?.focus());
  }
  function quote(id: string, origin?: string) {
    const row = byId.get(id);
    if (!row || (row.message.expiresAt && row.message.expiresAt <= Date.now())) {
      if (!row && history !== "end" && online && !messages.some(m => m.id === id)) {
        return <button type="button" className="im-quote" data-testid="quote-locate"
          onClick={() => locate(id, origin)}>
          <strong>{t(seek === id ? "common.loading" : "chat.original")}</strong>
        </button>;
      }
      return <span className="im-quote">{t("chat.replyMissing")}</span>;
    }
    const author =
      row.message.senderUserId === selfUserId
        ? t("chat.me")
        : peerLabels[row.message.senderUserId ?? ""] || (selected && convoLabel(selected));
    return (
      <button type="button" className="im-quote" onClick={() => locate(id, origin)}>
        <strong>{author}</strong>
        <span>{row.text.slice(0, 160)}</span>
      </button>
    );
  }
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 2200);
    return () => clearTimeout(timer);
  }, [flash]);
  useEffect(() => {
    if (!selectedId || teamOpen || task || membersOpen || boardTab || joinOpen || sheet !== "none" || actions || openRow) return;
    const menu = document.querySelector<HTMLDetailsElement>(".im-thread .im-more");
    function dismiss(e: PointerEvent) {
      if (menu?.open && !menu.contains(e.target as Node)) menu.open = false;
    }
    function key(e: KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (searchOpen) document.querySelector<HTMLInputElement>(".im-find input")?.select();
        setSearchOpen(true);
      }
      if (e.key === "Escape") {
        if (picked.length) setPicked([]);
        else if (menu?.open) menu.open = false;
        else if (searchOpen) setSearchOpen(false);
        else if (emojiOpen) setEmojiOpen(false);
        else if (replyId && selectedId) drafts.edit(selectedId, { replyId: undefined });
        else setSelectedId(null);
      }
    }
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", dismiss);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", dismiss);
    };
  }, [selectedId, picked, task, teamOpen, membersOpen, boardTab, joinOpen, sheet, actions, searchOpen, emojiOpen, replyId, openRow]);

  // Typing and toggling menus should not rebuild the whole message history.
  const dmPeerBlocked =
    friendsReady &&
    selected?.kind === "dm" &&
    Boolean(selected.peerUserIds?.[0]) &&
    !friendIds.has(selected.peerUserIds![0]!);

  const messageBubbles = useMemo(() => {
    if (!selected) return null;
    const translationId = readerTranslationId();
    const clock = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" });
    return renderedMessages.map(({ message: m, payload }, idx) => {
      const loading = plaintexts[m.id] == null;
      const prior = renderedMessages[idx - 1];
      const next = renderedMessages[idx + 1];
      const previous = prior?.message;
      const showDate =
        !previous ||
        new Date(previous.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
      const grouped =
        previous &&
        !showDate &&
        !previous.recalledAt && prior?.payload?.kind !== "call" &&
        m.id !== unreadStart &&
        previous.senderUserId === m.senderUserId &&
        m.createdAt - previous.createdAt < 5 * 60_000;
      const separator = (
        <>
          {showDate && (
            <time className="im-day">
              {new Date(m.createdAt).toLocaleDateString(i18n.language, {
                month: "short",
                day: "numeric",
                weekday: "short",
              })}
            </time>
          )}
          {m.id === unreadStart && <span className="im-unread" data-testid="chat-unread-line">
            {t(partial ? "chat.moreUnread" : "chat.unreadLine")}
          </span>}
        </>
      );
      if (m.recalledAt) return <Fragment key={m.id}>{separator}
        <span className="im-recalled" data-testid="message-recalled">{t("msg.recalled")}</span>
      </Fragment>;
      if (!loading && payload?.kind === "call") {
        return (
          <Fragment key={m.id}>
            {separator}
            <div
              className="chat-call-record"
              data-testid="chat-call-record"
              data-call-event={payload.event}
            >
              {payload.video ? (
                <IconVideo className="ui-icon-inline" />
              ) : (
                <IconPhone className="ui-icon-inline" />
              )}
              <span>{callRecordLabel(payload)}</span>
              {selected?.kind === "dm" && (
                <button
                  type="button"
                  className="call-redial"
                  data-testid="call-redial"
                  disabled={busy || dmPeerBlocked || callSessionActive}
                  aria-label={t("chat.redial", { type: t(payload.video ? "chat.callVideo" : "chat.callAudio") })}
                  onClick={() => startOutboundCall(selected.id, {
                    video: !!payload.video,
                    peerLabel: convoLabel(selected),
                  })}
                >
                  {t("chat.callBack")}
                </button>
              )}
              <time dateTime={new Date(m.createdAt).toISOString()}>{clock.format(m.createdAt)}</time>
            </div>
          </Fragment>
        );
      }
      const unlocked = byId.has(m.id) && !m.id.startsWith("temp_") && m.contentType !== "control";
      const mine = Boolean(
        (selfUserId && m.senderUserId && m.senderUserId === selfUserId) ||
          (selfDeviceId && m.senderDeviceId === selfDeviceId),
      );
      const isRead = mine && messageReceiptState(m.createdAt, selected?.peerLastReadAt) === "read";
      return (
        <Fragment key={m.id}>
          {separator}
          <div
            id={"bubble-" + m.id}
            className={"chat-bubble" + (mine ? " is-mine" : " is-peer") + (grouped ? " grouped" : "")}
            data-picked={picked.length && unlocked ? picked.includes(m.id) : undefined}
            onClickCapture={picked.length && unlocked ? e=>{
              e.preventDefault();
              e.stopPropagation();
              if (picked.includes(m.id)) setPicked(picked.filter(id=>id!==m.id));
              else if (picked.length>=20) setFlash("msg.limit");
              else setPicked([...picked,m.id]);
            }:undefined}
            {...(!picked.length && unlocked &&
              gesture(
                "message",
                readOnly ? undefined : () => reply(m.id),
                (x, y) => {
                  const rect = document.getElementById("bubble-" + m.id)?.getBoundingClientRect();
                  setActions({
                    id: m.id,
                    x: rect?.left ?? x,
                    y: rect ? rect.bottom + 6 : y,
                    above: rect?.top,
                  });
                },
              ))}
            onDoubleClick={(e) => {
              if (
                !picked.length && !readOnly && unlocked &&
                !(e.target as HTMLElement).closest("a,button,input,audio,video,.voice-track")
              )
                reply(m.id);
            }}
          >
            {picked.length>0 && unlocked && <button type="button" className="im-pick" aria-pressed={picked.includes(m.id)} aria-label={t("msg.select")}>
              {picked.includes(m.id) && <Icon name="ready"/>}
            </button>}
            {!picked.length && !readOnly && unlocked && (
              <span className="swipe-reply" aria-hidden>
                <Icon name="reply" />
              </span>
            )}
            {payload && payload.kind !== "call" && payload.replyTo && quote(payload.replyTo, m.id)}
            {!grouped && !mine && !channel && selected.kind !== "dm" && m.senderUserId && (
              <strong className="im-author">
                {peerLabels[m.senderUserId] ?? m.senderUserId.slice(0, 10)}
              </strong>
            )}
            {loading && <p className="chat-bubble-text">{t("common.loading")}</p>}
            {!loading && payload?.kind === "media" && (
              <div className="chat-media">
                <ChatAttachment
                  conversationId={selected.id}
                  payload={payload}
                  disabled={callSessionActive}
                  slot={payload.voice ? {
                    queue: voiceQueue, id: m.id,
                    next: next?.payload?.kind === "media" && next.payload.voice ? next.message.id : undefined,
                  } : undefined}
                  onResize={() => scrollMessagesToBottom()}
                />
                {payload.text ? (
                  <ChatVerseText text={payload.text} translationId={translationId} />
                ) : null}
              </div>
            )}
            {!loading && payload?.kind === "text" && (
              <ChatVerseText
                text={plaintexts[m.id] === "[ciphertext]" ? t("chat.locked") : payload.text}
                translationId={translationId}
              />
            )}
            {!loading && !payload && (
              <ChatVerseText
                text={plaintexts[m.id] ?? ""}
                translationId={translationId}
                className="chat-bubble-text muted"
              />
            )}
            {!!m.reactions?.length && <div className="im-reactions">{m.reactions.map(r=>
              <button key={r.emoji} type="button" aria-pressed={r.mine} disabled={!!muted}
                onClick={()=>void reactTo(m,r.emoji)}>{r.emoji} {r.count}</button>)}</div>}
            <div className="muted im-bubble-meta">
              {m.editedAt && <span>{t("msg.edited")}</span>}
              {unlocked ? (
                <button
                  type="button"
                  className="im-action-trigger"
                  aria-label={t("chat.actions") + " " + clock.format(m.createdAt)}
                  title={t("chat.actions")}
                  data-testid={"message-actions-" + m.id}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setActions({ id: m.id, x: rect.left, y: rect.bottom + 4 });
                  }}
                >
                  <time dateTime={new Date(m.createdAt).toISOString()}>
                    {clock.format(m.createdAt)}
                  </time>
                  {favoriteIds.has(m.id) && <Icon name="star" />}
                </button>
              ) : (
                <span>{clock.format(m.createdAt)}</span>
              )}
              {m.expiresAt ? (
                <span>
                  {t("chat.disappearing")} {new Date(m.expiresAt).toLocaleString()}
                </span>
              ) : null}
              {mine && m.contentType !== "control" && (
                <span
                  role="img"
                  className={`im-receipt${isRead ? " is-read" : ""}`}
                  data-testid={
                    m.id.startsWith("temp_")
                      ? "chat-receipt-sending"
                      : isRead
                        ? "chat-receipt-read"
                        : "chat-receipt-sent"
                  }
                  title={
                    m.id.startsWith("temp_")
                      ? t("chat.sending")
                      : isRead
                        ? t("chat.receiptRead")
                        : t("chat.receiptSent")
                  }
                  aria-label={
                    m.id.startsWith("temp_")
                      ? t("chat.sending")
                      : isRead
                        ? t("chat.receiptRead")
                        : t("chat.receiptSent")
                  }
                >
                  {m.id.startsWith("temp_") ? (
                    "…"
                  ) : isRead ? (
                    <IconCheckRead className="ui-icon-receipt" />
                  ) : (
                    <IconCheck className="ui-icon-receipt" />
                  )}
                </span>
              )}
            </div>
          </div>
        </Fragment>
      );
    });
  }, [
    renderedMessages, voiceQueue,
    picked, muted,
    readOnly,
    channel,
    busy,
    dmPeerBlocked,
    callSessionActive,
    startOutboundCall,
    selected,
    plaintexts,
    i18n.language,
    t,
    byId,
    seek, history, online,
    unreadStart, partial,
    peerLabels,
    selfUserId,
    selfDeviceId,
    favoriteIds,
  ]);

  function previewFor(c: Conversation) {
    const latest = previews[c.id];
    return latest && latest.at > (c.membership.joinedAt ?? 0) && latest.at >= (c.lastMessageAt ?? 0)
      ? latest.text : null;
  }

  const visibleConversations = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    const rows = listTab === "archived" ? archivedConversations : filteredActive;
    const sorted = [...rows].sort(
      (a, b) =>
        Number(pins.includes(b.id)) - Number(pins.includes(a.id)) ||
        (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt),
    );
    if (!q) return sorted;
    return sorted.filter(c => chatMatches(q, [
      voiceDrafts.get(c.membership.id)?.clip ? t("chat.voice") : undefined,
      convoLabel(c), drafts.entries[c.id]?.text, previewFor(c), ...(c.peers ?? []).map(p => p.uid),
    ]));
  }, [archivedConversations, filteredActive, listQuery, listTab, peerLabels, pins, t, drafts.entries, previews, voiceDrafts]);

  const matches = useMemo(() => {
    const q = composeFilter.trim().toLowerCase();
    if (!q) return directory;
    return directory.filter((c) =>
      [c.nickname, c.uid].some((value) => value?.toLowerCase().includes(q)),
    );
  }, [directory, composeFilter]);

  const eligible = matches.filter((c) => friendIds.has(c.userId));
  const authBlocked = isAuthBlocked(note);
  const loadFailed = isLoadFailureNote(note);
  const listNote =
    note && !["login_required", "unauthorized", "401"].includes(note) && !loadFailed ? note : null;

  return (
    <div className={`chat-home im-shell${selected ? " is-thread" : ""}`} data-testid="home-chat-panel">
      {(joinChannel || channelHash) && !authBlocked && (
        <ChannelJoin initial={channelHash} key={channelHash} close={closeInvite} joined={openChannel}/>
      )}
      {(joining || inviteHash) && !authBlocked && (
        <JoinGroup
          key={inviteHash}
          initial={groupInviteToken(inviteHash) || inviteHash}
          close={closeInvite}
          open={async (id) => {
            closeInvite();
            setListTab("group");
            await refreshConversations({ force: true });
            setSelectedId(id);
          }}
        />
      )}
      {listNote && sheet === "none" && !selected && !authBlocked && renderNote(listNote)}

      {selected ? (
        <div className="im-thread" data-kind={selected.kind} key={selected.id} data-testid="im-thread">
          {boardTab && (selected.group || channel) && (manager || boardTab === "notice") && (
            <BoardDialog
              channel={channel}
              id={selected.id}
              title={convoLabel(selected)}
              tab={boardTab}
              manager={manager}
              board={board}
              reload={boardState.reload}
              problem={boardState.problem}
              close={() => setBoardTab(null)}
              refresh={() => refreshConversations({ force: true, quiet: true })}
            />
          )}
          {membersOpen && selected.group && selfUserId && (
            <GroupMembers
              id={selected.id}
              title={convoLabel(selected)}
              group={selected.group}
              peers={selected.peers ?? []}
              waiting={waiting}
              tools={(tab) => {
                setMembersOpen(false);
                setBoardTab(tab);
                void boardState.reload();
              }}
              self={selfUserId}
              close={() => setMembersOpen(false)}
              refresh={() => refreshConversations({ force: true })}
              leave={() => {
                setSelectedId(null);
                void refreshConversations({ force: true });
              }}
            />
          )}
          <header className="im-thread-bar">
            <button
              type="button"
              className="btn ghost im-back"
              data-testid="chat-back-list"
              aria-label={t("chat.back")}
              {...rowAction(true, () => setSelectedId(null))}
            >
              <IconChevronLeft />
            </button>
            {selected.group ? (
              <button type="button" className="im-thread-peer" data-testid="group-open"
                aria-haspopup="dialog" aria-label={convoLabel(selected)+" · "+t("group.title")}
                onClick={() => { setMembersOpen(true); void refreshConversations({ force: true, quiet: true }); }}>
                <span className="im-avatar" data-tone={avatarTone(selected.id)} aria-hidden><Icon name="people"/></span>
                <span className="im-thread-title"><strong>{convoLabel(selected)}</strong>
                  <span className="muted">{t("channel.members",{count:selected.group.members.length})} · {t("group.title")} ›</span>
                </span>
              </button>
            ) : <div className="im-thread-peer">
              <span className="im-avatar" data-tone={avatarTone(selected.id)} aria-hidden>
                {channel ? <Icon name="channel" /> : avatarLetter(convoLabel(selected))}
              </span>
              <div className="im-thread-title">
                <strong>{convoLabel(selected)}</strong>
                {selected.kind !== "dm" && (
                  <span className="muted">
                    {channel
                      ? t("channel.subscribers", { count: selected.subscriberCount ?? 0 })
                      : kindLabel(selected.kind) + " · " + t("channel.members", { count: selected.memberIds?.length ?? 0 })}
                  </span>
                )}
              </div>
            </div>}
            <button
              type="button"
              className="btn ghost"
              data-testid="chat-find"
              aria-label={t("chat.find")}
              title={t("chat.find")}
              aria-expanded={searchOpen}
              onClick={() => setSearchOpen(!searchOpen)}
            >
              <IconSearch />
            </button>
            {selected.kind === "dm"
              ? [true, false].map((video) => (
                  <button
                    key={String(video)}
                    type="button"
                    className="btn ghost im-call-btn"
                    data-testid={video ? "chat-call-video" : "chat-call"}
                    disabled={busy || dmPeerBlocked || callSessionActive}
                    aria-label={t(video ? "chat.callVideo" : "chat.callAudio")}
                    title={t(video ? "chat.callVideo" : "chat.callAudio")}
                    onClick={() =>
                      startOutboundCall(selected.id, { video, peerLabel: convoLabel(selected) })
                    }
                  >
                    {video ? <IconVideo /> : <IconPhone />}
                  </button>
                ))
              : null}
            <details className="im-more">
              <summary className="btn ghost" aria-label={t("chat.more")}>
                <IconMore />
              </summary>
              <div className="im-more-menu">
                <button
                  type="button"
                  className="btn ghost"
                  data-testid="pin-chat"
                  onClick={(e) => {
                    togglePin(selected.id);
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  <Icon name="pin" />
                  {t(pins.includes(selected.id) ? "chat.unpin" : "chat.pin")}
                </button>
                {channel && manager && <button type="button" className="btn ghost" data-testid="channel-notice" onClick={e=>{
                  e.currentTarget.closest("details")?.removeAttribute("open");
                  setBoardTab("notice");
                }}><Icon name="channel"/>{t("channel.notice")}</button>}
                {channelOwner && (!!selected.subscriberCount || !!entry?.envelope) && <>
                  <button type="button" data-testid="channel-team" onClick={e=>{
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    setTeamOpen(true);
                  }}><Icon name="people"/>{t("msg.team")}</button>
                  <button type="button" className="btn ghost" data-testid="channel-invite" onClick={e=>{
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    setBoardTab("invite");
                  }}><Icon name="link"/>{t("channel.manageLink")}</button>
                </>}
                {channel && selected.membership.role!=="owner" ? (
                  <button type="button" className="btn ghost" data-testid="channel-leave"
                    disabled={busy} onClick={() => void unsubscribe(selected.id)}>
                    {t("channel.leave")}
                  </button>
                ) : <div className="field">
                  <label>{t("chat.disappearing")}</label>
                  <select
                    value={selected.disappearingTtlSec ?? ""}
                    disabled={busy || selected.membership.role !== "owner"}
                    onChange={(e) => {
                      const raw = e.target.value;
                      void patchTtl(raw === "" ? null : Number(raw));
                    }}
                  >
                    {TTL_OPTIONS.map((opt) => (
                      <option key={String(opt.value)} value={opt.value ?? ""}>
                        {t(opt.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>}
                {callSessionActive && !channel && (
                  <>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={busy || !screenShareReady}
                      onClick={() => void shareScreen(selectedId)}
                    >
                      {t("chat.screenShare")}
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={busy}
                      onClick={() => void endScreen()}
                    >
                      {t("chat.stopShare")}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void archiveConversation(!selected.membership.archived)}
                >
                  {selected.membership.archived ? t("chat.unarchive") : t("chat.archive")}
                </button>
              </div>
            </details>
          </header>

          {board && !!(board.notice || pin || waiting) && (
            <div className="gb-strip">
              {waiting > 0 && (
                <button
                  type="button"
                  data-testid="requests-banner"
                  onClick={() => setBoardTab("requests")}
                >
                  <Icon name="people" />
                  <b>
                    {t("board.requests")} · {waiting}
                  </b>
                </button>
              )}
              {board.notice && (
                <button
                  type="button"
                  data-testid="notice-banner"
                  onClick={() => setBoardTab("notice")}
                >
                  <Icon name="channel" />
                  <b>{t(channel ? "channel.notice" : "board.notice")}</b>
                  <span>{board.notice}</span>
                </button>
              )}
              {pin && (
                <div>
                  <button
                    type="button"
                    data-testid="pin-banner"
                    onClick={() => locate(pin.id)}
                  >
                    <Icon name="pin" />
                    <b>{t("board.pinned")}</b>
                    <span>
                      {seek === pin.id ? t("common.loading") : byId.get(pin.id)?.text || t("board.locate")}
                    </span>
                  </button>
                  {manager && (
                    <button
                      type="button"
                      className="gb-unpin"
                      aria-label={t("board.unpin")}
                      data-testid="pin-clear"
                      onClick={() => void changePin(null)}
                    >
                      <Icon name="close" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {searchOpen && (
            <MessageSearch items={visibleText} jump={jump} close={() => setSearchOpen(false)} />
          )}
          {syncState === "offline" && (
            <div role="status" className="im-banner">
              {t("chat.offline")}{" "}
              {online && <button
                className="im-note-action"
                type="button"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("lh:chat-messages", { detail: { conversationId: selectedId } }),
                  )
                }
              >
                {t("reader.retry")}
              </button>}
            </div>
          )}
          {dmPeerBlocked && (
            <p className="im-banner" data-testid="chat-friends-required">
              {t("chat.friendsRequired")}
            </p>
          )}

          <div
            className="im-messages chat-thread"
            ref={messagesRef}
            data-testid="chat-messages"
            role="log"
            aria-label={t("chat.tabChats")}
            onScroll={onMessagesScroll}
          >
            {history !== "end" && (
              <button
                className="im-history"
                data-testid="chat-older"
                type="button"
                disabled={history === "loading"}
                onClick={() => fetchOlder.current()}
              >
                {t(
                  history === "loading"
                    ? "common.loading"
                    : history === "failed"
                      ? "chat.olderFailed"
                      : "chat.older",
                )}
              </button>
            )}
            {messages.length === 0 && syncState !== "offline" && (
              <p className="muted im-empty">
                {t(syncState === "loading" ? "common.loading" : channel ? "channel.noPosts" : "chat.noMessages")}
              </p>
            )}
            {messageBubbles}
          </div>

          {actions && actionItem && (
            <MessageActions
              position={actions}
              reaction={actionItem.message.reactions?.find(r=>r.mine)?.emoji}
              react={muted?undefined:emoji=>void reactTo(actionItem.message,emoji)}
              select={()=>setPicked([actions.id])}
              edit={!readOnly && !muted && actionItem.message.senderUserId===selfUserId &&
                parseChatPayload(plaintexts[actions.id])?.kind==="text" ? ()=>beginTask("edit",[actionItem]) : undefined}
              forward={actionItem.message.expiresAt==null ? ()=>beginTask("forward",[actionItem]):undefined}
              recall={mayRecall(actionItem.message)?()=>beginTask("recall",[actionItem]):undefined}
              favorite={favoriteIds.has(actions.id)}
              close={() => setActions(null)}
              reply={readOnly ? undefined : () => reply(actions.id)}
              copy={async () => {
                try {
                  await navigator.clipboard.writeText(actionItem.text);
                  setFlash("reader.copied");
                } catch {
                  setFlash("chat.copyFailed");
                }
              }}
              pinned={pin?.id===actions.id}
              onPin={manager&&board&&!actions.id.startsWith("temp_")?()=>void changePin(pin?.id===actions.id?null:actions.id):undefined}
              toggleFavorite={() => void toggleFavoriteMessage(actionItem.message)}
            />
          )}
          {teamOpen && channel && selected.membership.role==="owner" && <TeamDialog id={selected.id}
            close={()=>setTeamOpen(false)} refresh={()=>void refreshConversations({force:true,quiet:true})}/>}
          {task && <TaskDialog task={task} close={()=>{setTask(null);forwards.current.clear()}}
            targets={conversations.filter(c=>c.id!==selected.id && writableThread(c,selfUserId??"")
              && (c.kind!=="dm" || !friendsReady || friendIds.has(c.peerUserIds?.[0]??"")))
              .map(c=>({id:c.id,kind:c.kind,name:convoLabel(c)}))}
            apply={async(index,text,targetId)=>{
              const item=task.items[index]!;
              const m=messageRowsRef.current.find(m=>m.id===item.id);
              if(!selfUserId || !m || m.recalledAt || m.editedAt!==item.editedAt ||
                (m.expiresAt!=null && m.expiresAt<=Date.now())) throw new Error("message_changed");
              const raw=plaintextsRef.current[m.id];
              if(task.kind==="forward"){
                const dest=conversationsRef.current.find(c=>c.id===targetId);
                if(!dest || !raw || raw==="[ciphertext]" || m.expiresAt!=null)throw new Error("message_changed");
                const send=forwards.current.get(m.id)??await prepareForward(selected.id,raw,dest,selfUserId);
                forwards.current.set(m.id,send);
                await send();
              }else{
                if(task.kind==="edit"){
                  const value=await editText(selected,selfUserId,m,raw??"",text);
                  if(selectedIdRef.current===selected.id)setPlaintexts(prev=>({...prev,[m.id]:value}));
                }else await changeMessage(selected.id,m.id,{action:"recall"});
                reloadThread(selected.id);
              }
              if(index===task.items.length-1 && selectedIdRef.current===selected.id){
                setPicked([]);
                if(task.kind==="forward" && targetId){
                  setSelectedId(targetId);
                  void refreshConversations({force:true,quiet:true});
                }
              }
            }}/>}
          <footer className="im-composer">
            {flash && (
              <span role="status" className="im-flash">
                {t(flash)}
              </span>
            )}
            {picked.length ? <div className="im-batch">
              <button type="button" aria-label={t("msg.cancel")} onClick={()=>setPicked([])}><Icon name="close"/></button>
              <strong>{chosen.length}</strong>
              <button type="button" data-testid="batch-recall" aria-label={t("msg.recall")} disabled={!chosen.length||!chosen.every(r=>mayRecall(r.message))} onClick={()=>beginTask("recall",chosen)}><Icon name="trash"/></button>
              <button type="button" data-testid="batch-forward" disabled={!chosen.length||chosen.some(r=>r.message.expiresAt!=null)} onClick={()=>beginTask("forward",chosen)}>{t("msg.forward")} <IconSend/></button>
            </div>:<>
            {drafts.alternatives[selected.id]?.map((other) => (
              <button type="button" key={other.revision} className="draft-alternative"
                data-testid="chat-alternative" onClick={() => drafts.choose(selected.id, other.revision)}>
                <Icon name="compose" />
                <strong>{t(other.envelope ? "draft.pending" : "draft.other")}</strong>
                <span>{other.text || t("chat.reply")}</span>
              </button>
            ))}
            {entry?.envelope && !muted && !alone && (
              <div className="draft-pending" role="status">
                <span>{t("draft.pending")}</span>
                <button type="button" onClick={() => void sendMessage()} disabled={busy || dmPeerBlocked}
                  data-testid="chat-retry">{t("comms.retry")}</button>
              </div>
            )}
            {drafts.failed && <p role="alert" className="im-banner">{t("draft.warning")}</p>}
            {replyId && (
              <div className="im-reply-draft" data-testid="reply-draft">
                <Icon name="reply" />
                {quote(replyId)}
                <button
                  type="button"
                  aria-label={t("chat.replyCancel")}
                  onClick={() => drafts.edit(selected.id, { replyId: undefined })}
                >
                  <Icon name="close" />
                </button>
              </div>
            )}
            {returnTo && !seek && (
              <button type="button" className="jump-return" data-testid="quote-return"
                onClick={returnToSource} aria-label={t("chat.return")} title={t("chat.return")}>
                <Icon name="reply" />
              </button>
            )}
            {awayFromBottom && (
              <button
                type="button"
                className="jump-latest"
                title={t("chat.latest")}
                onClick={() => scrollMessagesToBottom(true)}
              >
                <Icon name="down" />
                <span>{t("chat.latest")}</span> {newCount > 0 && <b>{newCount > 99 ? "99+" : newCount}</b>}
              </button>
            )}
            {note === "channel_changed" ? <p className="im-banner" role="alert">{t("msg.conflict")}</p> : note === "group_changed" ? <p className="im-banner" role="alert">{t("group.changed")}</p> :
              note && note !== "group_muted" && !(note === "send_failed_draft" && entry?.envelope) && renderNote(note)}
            {muted ? (
              <div className="channel-reading" role="status" data-testid="group-muted">
                <Icon name="micOff"/> {t("group.until")} {new Date(mutedUntil).toLocaleString(i18n.language, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              </div>
            ) : alone ? (
              <button type="button" className="btn ghost" onClick={() => setMembersOpen(true)}>{t("group.empty")}</button>
            ) : readOnly ? (
              <div className="channel-reading" data-testid="channel-reading">
                <Icon name="channel" /> {t("channel.reading")}
              </div>
            ) : channel && !selected.subscriberCount && !entry?.envelope ? (
              <div className="channel-waiting">
                <strong>{t("channel.waiting")}</strong>
                <p>{t("channel.inviteHint")}</p>
                <button type="button" className="btn" data-testid="channel-invite" onClick={()=>setBoardTab("invite")}>
                  <Icon name="link"/>{t(board?.invite ? "channel.manageLink" : "board.create")}
                </button>
                <button type="button" className="btn ghost" data-testid="channel-refresh"
                  onClick={() => void refreshConversations({ force: true })}>{t("channel.refresh")}</button>
              </div>
            ) : <>
            {recordings.storageError && <div role="alert">{t("chat.voiceStorage")}</div>}
            {!!currentQueue.length && (
              <div className="voice-queue" data-testid="voice-queue">
                {currentQueue.map(([key, row], i) => (
                  <div key={key}>
                    {row.clip && <Icon name="mic" />}
                    <span>
                      {t(row.failed ? "chat.queueReview" : row.sending ? "common.loading" : row.delivery.scheduled ? "chat.queueSystem" : "chat.queueWaiting")}{" "}
                      · {row.text || formatCallDuration(Math.ceil(row.clip!.voice.durationMs / 1000))}
                    </span>
                    {row.failed && i === 0 && (
                      <button
                        type="button"
                        disabled={!online || callSessionActive}
                        onClick={() => void recordings.submitQueued(key, deliverQueued)}
                      >
                        {t("comms.retry")}
                      </button>
                    )}
                    <button type="button" disabled={row.sending} onClick={async () => {
                        if (row.delivery.scheduled) {
                          try { await cancelUpload(row.id); }
                          catch { setNote("send_failed_draft"); return; }
                        }
                        recordings.discard(key);
                      }}>
                      {t("chat.queueCancel")}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {emojiOpen && <EmojiPicker onPick={insertEmoji} />}
            <div className="im-composer-row">
              <div className="im-composer-tools">
                <button
                  type="button"
                  className="btn ghost im-tool"
                  data-testid="chat-attach-open"
                  aria-label={t("chat.attach")}
                  disabled={busy || dmPeerBlocked}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <IconPlus />
                </button>
                <button
                  type="button"
                  className={`btn ghost im-tool${emojiOpen ? " is-active" : ""}`}
                  data-testid="chat-emoji-open"
                  aria-label={t("chat.emoji")}
                  aria-expanded={emojiOpen}
                  disabled={dmPeerBlocked}
                  onClick={() => setEmojiOpen((v) => !v)}
                >
                  <IconEmoji />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="sr-only"
                  accept="image/*,audio/*,video/*,.pdf,.txt,.doc,.docx"
                  aria-label={t("chat.attach")}
                  tabIndex={-1}
                  data-testid="chat-attach-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void sendAttachment(f);
                  }}
                />
              </div>
              <textarea
                ref={composerRef}
                rows={1}
                className="im-composer-input"
                value={draft}
                aria-label={t(channel ? "channel.publish" : "chat.message")}
                placeholder={t(channel ? "channel.publish" : "chat.message")}
                disabled={dmPeerBlocked || !drafts.ready}
                data-testid="chat-composer"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    e.keyCode !== 229
                  ) {
                    e.preventDefault();
                    void sendMessage();
                  }
                }}
              />
              {!draft.trim() ? (
                <VoiceRecorder key={selected.membership.id}
                  store={recordings}
                  queue={async () => {
                    const saved = await recordings.enqueue(selected.membership.id, voiceTarget(selected, replyId), stageOffline(selected));
                    if (saved && entry && replyId) drafts.clearIfUnchanged(selected.id, entry.revision, true);
                  }}
                  membership={selected.membership.id}
                  disabled={!recordings.ready || !selfUserId || busy || dmPeerBlocked || callSessionActive}
                  send={sendAttachment}
                />
              ) : (
                <button
                  type="button"
                  className="btn im-send"
                  disabled={busy || dmPeerBlocked || !draft.trim()}
                  aria-label={t(channel ? "channel.publish" : "chat.send")}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void sendMessage()}
                >
                  <IconSend />
                  <span className="im-send-label">{t("chat.send")}</span>
                </button>
              )}
            </div>
            </>}
            </>}
          </footer>
        </div>
      ) : (
        <div className="im-welcome">
          <span>{t("chat.pick")}</span>
        </div>
      )}
      <aside className="im-sidebar" aria-label={t("chat.tabChats")}>
        {authBlocked ? (
          <>
            {renderHeader()}
            <CommsLoginGate titleKey="chat.loginGate" testIdPrefix="chat" />
          </>
        ) : (
          <>
            {renderHeader(
              <button
                type="button"
                className="comms-action"
                data-testid="chat-compose-open"
                aria-label={t("comms.newChat")}
                onClick={compose}
              >
                <Icon name="compose" /> {t("comms.newChat")}
              </button>,
            )}
            {listHydrated && loadFailed && visibleConversations.length === 0 ? (
              <CommsLoadError testId="chat-list-error" onRetry={() => void refreshConversations()} />
            ) : (
              <>
                <label className="im-search">
                  <IconSearch className="im-search-icon" />
                  <input
                    type="search"
                    aria-label={t("chat.search")}
                    value={listQuery}
                    onChange={(e) => setListQuery(e.target.value)}
                    placeholder={t("chat.search")}
                    data-testid="chat-search"
                  />
                </label>
                <div
                  className="im-kind-tabs manage-subtabs"
                  role="tablist"
                  data-testid="chat-list-tabs"
                >
                  {(
                    [
                      ["all", "chat.all"],
                      ["unread", "comms.unread"],
                      ["drafts", "chat.draftLabel"],
                      ["dm", "chat.dm"],
                      ["group", "chat.group"],
                      ["channel", "chat.channel"],
                      ["archived", "chat.tabArchived"],
                    ] as const
                  ).filter(([id]) => id !== "drafts" || draftRows.length || listTab === id).map(([id, key]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={listTab === id}
                      className={`manage-subtab${listTab === id ? " is-active" : ""}`}
                      data-testid={`chat-tab-${id}`}
                      onClick={() => {
                        setOpenRow(null);
                        setListTab(id);
                      }}
                    >
                      {t(key)}
                      {id === "drafts" && draftRows.length > 0 && <b> {draftRows.length}</b>}
                      {id === "unread" && unreadRows.length > 0 && <b> {unreadRows.length}</b>}
                    </button>
                  ))}
                </div>

                {listTab === "channel" && (
                  <button type="button" className="gb-join" data-testid="channel-join-link" onClick={()=>setJoinChannel(true)}>
                    <Icon name="link"/>{t("channel.join")}
                  </button>
                )}
                {listTab === "group" && (
                  <button
                    type="button"
                    className="gb-join"
                    data-testid="group-join"
                    onClick={() => setJoining(true)}
                  >
                    <Icon name="link" />
                    {t("board.join")}
                  </button>
                )}
                <ul
                  className="list im-convo-list"
                  data-testid={listTab === "archived" ? "chat-archived-list" : "chat-active-list"}
                >
                  {!listHydrated && visibleConversations.length === 0 && (
                    <li className="im-list-skeleton" aria-busy="true" data-testid="chat-list-loading">
                      <div className="im-skel-item" aria-hidden>
                        <span className="im-skel-avatar" />
                        <span className="im-skel-lines">
                          <span className="im-skel-line is-title" />
                          <span className="im-skel-line is-sub" />
                        </span>
                      </div>
                      <div className="im-skel-item" aria-hidden>
                        <span className="im-skel-avatar" />
                        <span className="im-skel-lines">
                          <span className="im-skel-line is-title" />
                          <span className="im-skel-line is-sub" />
                        </span>
                      </div>
                      <div className="im-skel-item" aria-hidden>
                        <span className="im-skel-avatar" />
                        <span className="im-skel-lines">
                          <span className="im-skel-line is-title" />
                          <span className="im-skel-line is-sub" />
                        </span>
                      </div>
                      <p className="muted im-skel-label">{t("chat.loadingList")}</p>
                    </li>
                  )}
                  {listHydrated && visibleConversations.length === 0 && (
                    <li className="comms-empty" data-testid="chat-list-empty">
                      <strong>
                        {listQuery.trim()
                          ? t("chat.noMatch")
                          : listTab === "drafts" ? t("chat.noDrafts") : listTab === "unread"
                            ? t("chat.noUnread")
                            : listTab === "archived"
                              ? t("chat.archivedEmpty")
                              : t(listTab === "channel" ? "channel.empty" : "chat.empty")}
                      </strong>
                      {listQuery.trim() ? (
                        <button
                          type="button"
                          className="im-note-action"
                          onClick={() => setListQuery("")}
                        >
                          {t("chat.clearSearch")}
                        </button>
                      ) : listTab === "unread" || listTab === "drafts" ? (
                        <button
                          className="im-note-action"
                          type="button"
                          onClick={() => setListTab("all")}
                        >
                          {t("chat.all")}
                        </button>
                      ) : listTab === "channel" || listTab === "group" ? (
                        <button type="button" className="im-note-action" onClick={compose}>
                          <Icon name={listTab === "channel" ? "channel" : "people"} />
                          {t(listTab === "channel" ? "channel.manage" : "chat.composeAsGroup")}
                        </button>
                      ) : listTab !== "archived" ? (
                        <>
                          <p className="muted">{t("chat.emptyHint")}</p>
                          <button
                            type="button"
                            className="im-note-action"
                            onClick={() => setSearchParams({ tab: "contacts" })}
                          >
                            <Icon name="people" /> {t("comms.contacts")} <Icon name="arrow" />
                          </button>
                        </>
                      ) : null}
                    </li>
                  )}
                  {visibleConversations.map((c) => {
                    const label = convoLabel(c);
                    const unread = c.unreadCount ?? 0;
                    const recording = voiceDrafts.get(c.membership.id);
                    const waitingVoice=queued.find(([,r])=>r.membership===c.membership.id)?.[1];
                    const draftText = waitingVoice ? waitingVoice.text || t("chat.voice") : recording?.clip
                      ? t("chat.voice") + " " + formatCallDuration(Math.ceil(recording.clip.voice.durationMs / 1000))
                      : drafts.entries[c.id]?.text.trim() || (drafts.entries[c.id]?.replyId ? t("chat.reply") : "");
                    const preview = previewFor(c);
                    const expanded = openRow === c.id;
                    const pinned = pins.includes(c.id);
                    return (
                      <li key={c.id} className={expanded ? "chat-row row-open" : "chat-row"}>
                        <button
                          type="button"
                          {...gesture(
                            "row",
                            (left) => setOpenRow(left ? c.id : null),
                            () => setOpenRow(c.id),
                          )}
                          onKeyDown={(e) => {
                            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                              e.preventDefault();
                              setOpenRow(e.key === "ArrowLeft" ? c.id : null);
                            }
                          }}
                          aria-expanded={expanded}
                          className={`convo-row convo-row-rich${unread > 0 ? " is-unread" : ""}`}
                          aria-current={selectedId === c.id ? "true" : undefined}
                          onClick={() => (expanded ? setOpenRow(null) : setSelectedId(c.id))}
                        >
                          <span className="im-avatar" data-tone={avatarTone(c.id)} aria-hidden>
                            {c.kind === "channel" ? <Icon name="channel" /> : avatarLetter(label)}
                          </span>
                          <span className="convo-row-main">
                            <strong>
                              {pinned && <Icon name="pin" />}
                              {c.kind === "group" && <Icon name="people" />}
                              {label}
                            </strong>
                            <span className="muted convo-row-preview">
                              {c.group?.pendingCount ? <b className="gb-count">{t("board.requests")} · {c.group.pendingCount} </b>:null}
                              {draftText ? (
                                <>
                                  <b className="draft-label">{t(waitingVoice ? (waitingVoice.failed ? "chat.queueReview" : waitingVoice.delivery.scheduled ? "chat.queueSystem" : "chat.queueWaiting") : recording?.delivery.pending || drafts.entries[c.id]?.envelope ? "draft.pending" : "chat.draftLabel")} · </b>
                                  {draftText}
                                </>
                              ) : preview ? (
                                preview
                              ) : unread > 0 ? (
                                t("chat.unreadPreview", { count: unread })
                              ) : listTab === "archived" ? (
                                t("chat.archived")
                              ) : c.kind !== "dm" ? (
                                kindLabel(c.kind)
                              ) : (
                                t("chat.noMessages")
                              )}
                            </span>
                          </span>
                          <span className="convo-row-meta">
                            {unread > 0 ? (
                              <span className="nav-badge" data-testid="chat-convo-badge">
                                {unread > 99 ? "99+" : unread}
                              </span>
                            ) : null}
                            <span className="muted convo-row-time">
                              {formatConvoWhen(c.lastMessageAt ?? c.createdAt)}
                            </span>
                          </span>
                        </button>
                        <div className="chat-row-actions" aria-hidden={!expanded}>
                          <button
                            type="button"
                            data-testid="row-pin"
                            {...rowAction(expanded, () => {
                              togglePin(c.id);
                              setOpenRow(null);
                            })}
                          >
                            <Icon name="pin" />
                            {t(pinned ? "chat.unpinShort" : "chat.pinShort")}
                          </button>
                          <button
                            type="button"
                            data-testid="row-archive"
                            disabled={archiving}
                            {...rowAction(
                              expanded,
                              () => void archiveConversation(!c.membership.archived, c.id),
                            )}
                          >
                            <Icon name="archive" />
                            {t(c.membership.archived ? "chat.unarchiveShort" : "chat.tabArchived")}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                  {listTab === "archived" && (
                    <li className="chat-favorites-block" data-testid="chat-favorites-list">
                      <strong className="chat-favorites-heading">{t("chat.favorites")}</strong>
                      {favorites.length === 0 ? (
                        <p className="muted" style={{ margin: "0.35rem 0 0" }}>
                          {t("chat.favoritesEmpty")}
                        </p>
                      ) : (
                        <ul className="chat-favorites-items">
                          {favorites.map((f) => (
                            <li key={f.id} data-testid={`chat-favorite-item-${f.id}`}>
                              <span className="chat-favorite-preview">
                                {f.preview?.trim() || t("chat.favoriteEncrypted")}
                              </span>
                              <span className="chat-favorite-actions">
                                {f.createdAt ? (
                                  <span className="muted convo-row-time">
                                    {formatConvoWhen(f.createdAt)}
                                  </span>
                                ) : null}
                                <button
                                  type="button"
                                  className="btn ghost chat-favorite-remove"
                                  data-testid={`chat-favorite-remove-${f.id}`}
                                  disabled={favoriteBusyId === f.messageId}
                                  aria-label={t("chat.unfavorite")}
                                  title={t("chat.unfavorite")}
                                  onClick={() => void removeFavoriteByMessageId(f.messageId)}
                                >
                                  {t("chat.unfavorite")}
                                </button>
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )}
                </ul>
              </>
            )}
          </>
        )}
      </aside>
      {sheet !== "none" && (
        <SheetPortal>
          <div className="sheet-backdrop" role="presentation" onClick={() => setSheet("none")}>
            <div
              className="sheet-panel"
              role="dialog"
              aria-labelledby="chat-sheet-title"
              aria-modal="true"
              data-testid={sheet === "discover" ? "chat-discover-sheet" : "chat-compose-sheet"}
              onKeyDown={(e) => {
                if (e.key === "Escape") setSheet("none");
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sheet-handle" aria-hidden />
              <div className="chat-sheet-head">
                <h3 id="chat-sheet-title" style={{ margin: 0 }}>
                  {sheet === "discover" ? t("chat.discoverFriends") : t("comms.newChat")}
                </h3>
                <button type="button" className="btn ghost" onClick={() => setSheet("none")}>
                  ✕
                </button>
              </div>

              {listNote && renderNote(listNote)}
              {sheet === "discover" && (
                <>
                  <p className="muted">{t("chat.discoverHint")}</p>
                  <div className="field">
                    <label htmlFor="discover-input">{t("me.searchUid")}</label>
                    <input
                      id="discover-input"
                      autoFocus
                      disabled={busy}
                      value={discoverQ}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) void discoverUsers();
                      }}
                      onChange={(e) => {
                        setDiscoverQ(e.target.value);
                        setSearched(false);
                        setDiscoverHits([]);
                        setNote(null);
                      }}
                      placeholder={t("me.searchUid")}
                      data-testid="chat-discover-input"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || !discoverQ.trim()}
                    onClick={() => void discoverUsers()}
                  >
                    {t("me.search")}
                  </button>
                  <ul className="list" style={{ marginTop: "0.75rem" }}>
                    {searched && discoverHits.length === 0 && (
                      <li className="comms-empty">
                        <strong>{t("chat.discoverEmpty")}</strong>
                      </li>
                    )}
                    {discoverHits.map((hit) => (
                      <li key={hit.id}>
                        <button
                          type="button"
                          className="convo-row convo-row-rich"
                          data-testid={`chat-discover-hit-${hit.uid}`}
                          disabled={busy || hit.id === selfUserId}
                          onClick={() =>
                            friendIds.has(hit.id)
                              ? void openOrStartDm(hit.id)
                              : void requestFriend(hit.id)
                          }
                        >
                          <span className="im-avatar" aria-hidden>
                            {(hit.nickname || hit.uid || "?").trim().charAt(0).toUpperCase()}
                          </span>
                          <span className="convo-row-main">
                            <strong>{hit.nickname || hit.uid}</strong>
                            <span className="muted convo-row-preview">UID {hit.uid}</span>
                          </span>
                          <span>
                            {t(
                              hit.id === selfUserId
                                ? "nav.me"
                                : friendIds.has(hit.id)
                                  ? "comms.openChat"
                                  : "comms.sendRequest",
                            )}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {sheet === "compose" && (
                <>
                  <div className="compose-modes" data-testid="chat-compose-kind">
                    {(["dm", "group", "channel"] as const).map((mode) => (
                      <button key={mode} type="button" aria-pressed={kind === mode}
                        data-testid={"chat-compose-kind-" + mode}
                        onClick={() => {
                          if (kind === mode) return;
                          setKind(mode);
                          setTitle("");
                          setGroupPick([]);
                          setComposeFilter("");
                          setNote(null);
                        }}>
                        <Icon name={mode === "dm" ? "chat" : mode === "group" ? "people" : "channel"} />
                        {kindLabel(mode)}
                      </button>
                    ))}
                  </div>
                  {kind === "dm" ? (
                    <>
                      <label className="im-search" style={{ marginTop: "0.2rem" }}>
                        <IconSearch className="im-search-icon" />
                        <input
                          value={composeFilter}
                          onChange={(e) => setComposeFilter(e.target.value)}
                          placeholder={t("chat.composeSearch")}
                          data-testid="chat-compose-filter"
                          autoFocus
                        />
                      </label>
                      <div className="chat-compose-secondary">
                        <button
                          type="button"
                          className="btn ghost"
                          data-testid="chat-compose-search-switch"
                          onClick={() => {
                            setDiscoverHits([]);
                            setSearched(false);
                            setDiscoverQ(composeFilter.trim());
                            setSheet("discover");
                          }}
                        >
                          {t("chat.discoverFriends")}
                        </button>
                      </div>
                      <ul className="list" data-testid="chat-compose-contacts">
                        {directory.length === 0 && (
                          <li className="comms-empty" data-testid="chat-compose-empty">
                            <strong>{t("chat.composeEmpty")}</strong>
                            <p className="muted">{t("chat.composeEmptyHint")}</p>
                          </li>
                        )}
                        {directory.length > 0 && !matches.length && (
                          <li className="comms-empty">{t("chat.noMatch")}</li>
                        )}
                        {matches.map((c) => (
                          <li key={c.userId}>
                            <button
                              type="button"
                              className="convo-row convo-row-rich"
                              data-testid={`chat-compose-contact-${c.uid || c.userId}`}
                              disabled={busy}
                              onClick={() =>
                                friendIds.has(c.userId)
                                  ? void openOrStartDm(c.userId)
                                  : void requestFriend(c.userId)
                              }
                            >
                              <span className="im-avatar" aria-hidden>
                                {(c.nickname || c.uid || "?").trim().charAt(0).toUpperCase()}
                              </span>
                              <span className="convo-row-main">
                                <strong>{c.nickname || c.uid || c.userId.slice(0, 10)}</strong>
                                {c.uid ? (
                                  <span className="muted convo-row-preview">UID {c.uid}</span>
                                ) : null}
                              </span>
                              <span>
                                {t(friendIds.has(c.userId) ? "comms.openChat" : "comms.sendRequest")}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <div className="chat-compose-group">
                      {kind === "channel" && <ChannelJoin joined={openChannel} />}
                      <div className="field">
                        <label htmlFor="new-chat-title">{t(kind === "channel" ? "channel.name" : "chat.title")}</label>
                        <input id="new-chat-title" data-testid="chat-compose-title" value={title} maxLength={80}
                          onChange={(e) => setTitle(e.target.value)} />
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <p className="muted" style={{ marginTop: 0 }}>
                          {t(kind === "channel" ? "channel.intro" : "channel.groupIntro")}
                        </p>
                        <label htmlFor="chat-member-filter">{t("channel.pick")} · {groupPick.length}</label>
                        {directory.length > 4 && <input id="chat-member-filter" type="search"
                          value={composeFilter} onChange={(e) => setComposeFilter(e.target.value)}
                          placeholder={t("chat.composeSearch")} />}
                        <ul className="list chat-compose-members" data-testid="chat-compose-members">
                          {eligible.length === 0 && (
                            <li className="muted">{t("chat.discoverEmpty")}</li>
                          )}
                          {eligible.map((c) => {
                            const checked = groupPick.includes(c.userId);
                            const label = c.nickname || c.uid || c.userId.slice(0, 10);
                            return (
                              <li key={c.userId}>
                                <label className="check-row chat-compose-member-row">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    data-testid={`chat-compose-member-${c.uid || c.userId}`}
                                    onChange={() =>
                                      setGroupPick((prev) =>
                                        checked
                                          ? prev.filter((id) => id !== c.userId)
                                          : [...prev, c.userId],
                                      )
                                    }
                                  />
                                  <span className="im-avatar" aria-hidden>
                                    {label.trim().charAt(0).toUpperCase()}
                                  </span>
                                  <span className="convo-row-main">
                                    <strong>{label}</strong>
                                    {c.uid ? (
                                      <span className="muted convo-row-preview">UID {c.uid}</span>
                                    ) : null}
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                      <div className="chat-compose-sticky-actions">
                        <button
                          type="button"
                          className="btn"
                          disabled={busy || (kind === "channel" ? !title.trim() : groupPick.length === 0)}
                          data-testid="chat-compose-create"
                          onClick={() => void createConversation(groupPick, kind)}
                        >
                          {kind === "channel" ? t("channel.create") : groupPick.length > 0
                            ? t("chat.createWithCount", { count: groupPick.length })
                            : t("chat.create")}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </SheetPortal>
      )}
    </div>
  );
}
