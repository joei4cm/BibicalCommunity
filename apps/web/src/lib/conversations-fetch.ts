import { api, getToken } from "./api";
import { readCachedConversations, writeCachedConversations } from "./chat-local";

type ConversationsResponse = { conversations: unknown[] };

let inflight: Promise<unknown[]> | null = null;
let fetchedAt = 0;
let session: string | null = null;
let revision = 0;
const FRESH_MS = 8_000;

/**
 * Shared conversations GET for CallProvider + ChatPanel.
 * Dedupes concurrent callers and skips a network round-trip when a fresh
 * snapshot was just written to the local cache.
 */
export async function fetchConversationsList(opts?: { force?: boolean }): Promise<unknown[]> {
  const token = getToken();
  if (!token) return [];
  if (session !== token) {
    session = token;
    inflight = null;
    fetchedAt = 0;
  }
  if (!opts?.force && inflight) return inflight;
  if (!opts?.force && fetchedAt > 0 && Date.now() - fetchedAt < FRESH_MS) {
    return readCachedConversations<unknown>();
  }

  const snapshot = ++revision;
  inflight = (async () => {
    try {
      const res = await api<ConversationsResponse>("/v1/chat/conversations");
      if (token !== getToken()) return [];
      if (snapshot !== revision) return inflight ?? readCachedConversations();
      const list = Array.isArray(res.conversations) ? res.conversations : [];
      writeCachedConversations(list);
      fetchedAt = Date.now();
      window.dispatchEvent(new CustomEvent("lh:conversations", {detail:list}));
      return list;
    } finally {
      if (snapshot === revision) inflight = null;
    }
  })();
  return inflight;
}
