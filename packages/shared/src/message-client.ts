import { encodeChatPayload, parseChatPayload, type ChatPayload } from "./chat-payload.js";
import type { MessageActivity } from "./message-actions.js";
type MediaKey = NonNullable<Extract<ChatPayload, { kind: "media" }>["enc"]>;
type Envelope = { ratchetHeader: string; ciphertext: string };
type Client = {
  api: <T>(path: string, options?: RequestInit) => Promise<T>;
  apiUrl: (path: string) => string;
  getToken: () => string | null;
  uuid: () => string;
  encryptChatMessage: (id: string, text: string, peer: string, self: string) => Promise<Envelope>;
  encryptGroupFanout: (opts: {
    conversationId: string;
    plaintext: string;
    fromUserId: string;
    peerUserIds: string[];
    expiresAt?: number;
  }) => Promise<Envelope>;
  media: () => Promise<{
    decryptMediaBlob: (bytes: ArrayBuffer, key: MediaKey) => Promise<ArrayBuffer>;
    encryptMediaBlob: (
      bytes: ArrayBuffer,
    ) => Promise<{ ciphertext: ArrayBuffer; contentKey: MediaKey }>;
  }>;
  remember: (
    m: { id: string; editedAt?: number; createdAt?: number; expiresAt?: number | null },
    plaintext: string,
    target: string,
  ) => void;
};
type Thread = {
  id: string;
  kind: string;
  peerUserIds?: string[];
  disappearingTtlSec: number | null;
};

export function messageClient({
  api,
  apiUrl,
  getToken,
  uuid,
  media,
  encryptChatMessage,
  encryptGroupFanout,
  remember,
}: Client) {
  const stream = (id: string) => "/v1/chat/conversations/" + id + "/messages";
  function changeMessage(id: string, message: string, body: object) {
    return api<{ editedAt?: number }>(stream(id) + "/" + message, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }
  async function seal(target: Thread, self: string, plaintext: string, expiresAt?: number) {
    const conversationId = target.id;
    const peerUserIds =
      (target.kind === "channel"
        ? (await api<{ peerUserIds?: string[] }>("/v1/chat/channels/" + conversationId)).peerUserIds
        : target.peerUserIds) ?? [];
    if (!peerUserIds.length) throw new Error("audience_changed");
    const { ratchetHeader, ciphertext } =
      target.kind === "dm"
        ? await encryptChatMessage(conversationId, plaintext, peerUserIds[0]!, self)
        : await encryptGroupFanout({
            conversationId,
            plaintext,
            fromUserId: self,
            peerUserIds,
            expiresAt,
          });
    return { ratchetHeader, ciphertext };
  }
  async function editText(
    source: Thread,
    self: string,
    m: MessageActivity & { id: string; expiresAt: number | null },
    raw: string,
    text: string,
  ) {
    const payload = parseChatPayload(raw);
    if (payload?.kind !== "text") throw new Error("message_changed");
    const plaintext = encodeChatPayload({ ...payload, text });
    const body = await seal(source, self, plaintext, m.expiresAt ?? undefined);
    const { editedAt } = await changeMessage(source.id, m.id, {
      ...body,
      action: "edit",
      editedAt: m.editedAt ?? 0,
    });
    remember({ id: m.id, editedAt, expiresAt: m.expiresAt }, plaintext, source.id);
    return plaintext;
  }

  // Never copy a media capability or its key into a different conversation.
  async function copyMedia(source: string, p: Extract<ChatPayload, { kind: "media" }>) {
    const headers = { Authorization: "Bearer " + getToken() };
    const res = await fetch(
      apiUrl(
        "/v1/media/" +
          encodeURIComponent(p.mediaKey) +
          "?conversationId=" +
          encodeURIComponent(source),
      ),
      { headers },
    );
    if (!res.ok) throw new Error("media_download_failed");
    const { decryptMediaBlob, encryptMediaBlob } = await media();
    const bytes = await res.arrayBuffer();
    const { ciphertext, contentKey } = await encryptMediaBlob(
      p.enc ? await decryptMediaBlob(bytes, p.enc) : bytes,
    );
    const minted = await api<{ key: string; putUrl: string }>("/v1/media/upload-url", {
      method: "POST",
    });
    const upload = await fetch(apiUrl(minted.putUrl), {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/octet-stream" },
      body: ciphertext,
    });
    if (!upload.ok) throw new Error("media_upload_failed");
    return { ...p, mediaKey: minted.key, enc: contentKey };
  }
  async function prepareForward(source: string, raw: string, target: Thread, self: string) {
    const p = parseChatPayload(raw);
    if (!p || p.kind === "call") throw new Error("message_changed");
    const item = p.kind === "media" ? await copyMedia(source, p) : p;
    const plaintext = encodeChatPayload(
      item.kind === "text"
        ? { v: 1, kind: "text", text: item.text }
        : {
            v: 1,
            kind: "media",
            mediaKey: item.mediaKey,
            enc: item.enc,
            name: item.name,
            mime: item.mime,
            text: item.text,
            voice: item.voice,
          },
    );
    const expiresAt = target.disappearingTtlSec
      ? Date.now() + target.disappearingTtlSec * 1000
      : undefined;
    const body = JSON.stringify({
      ...(await seal(target, self, plaintext, expiresAt)),
      requestId: uuid(),
      contentType: "msg",
      expiresAt,
    });
    // Reuse the exact envelope on an ambiguous network failure.
    return async () => {
      const sent = await api<{ id: string; expiresAt?: number; createdAt: number }>(
        stream(target.id),
        { method: "POST", body },
      );
      remember({ ...sent, expiresAt: sent.expiresAt ?? expiresAt }, plaintext, target.id);
    };
  }
  return { changeMessage, editText, prepareForward };
}
