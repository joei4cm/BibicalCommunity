import {
  encodeChatPayload,
  type VoiceThread,
  type StageDelivery,
  type ChatPayload,
} from "@logoshome/shared";
export { VoiceDrafts, voiceTarget } from "@logoshome/shared";
import type { RecordedVoice } from "../components/VoiceRecorder";
import { getToken, getApiBase, api } from "./api";
import { callAudio } from "./call-output";
import { nativePlatform } from "./call-alerts";
import { tryEncryptProductChatMessage } from "./product-signal-chat";

type Grant = { session: string; key: string; userId: string };
export type UploadJob = {
  id: string;
  room: string;
  url: string;
  proof: string;
  session: string;
  body: string;
};
let permit: { value: Grant; token: string; base: string } | undefined;
const endpoint = "/v1/chat/outbox";

export async function warmOutbox() {
  const token = getToken(),
    base = getApiBase();
  if (!nativePlatform() || !base.startsWith("https://") || !token) return;
  if (permit?.token === token && permit.base === base) return;
  const value = await api<Grant>(endpoint + "/grant", { method: "POST" });
  if (token === getToken() && base === getApiBase()) permit = { value, token, base };
}

export async function cancelUpload(id?: string) {
  if (!id) permit = undefined;
  if (!nativePlatform()) return;
  const { plugin } = await callAudio();
  await plugin.cancelUpload({ id });
}

function base64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
}
const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

export function stageOffline(thread: VoiceThread): StageDelivery<RecordedVoice> | undefined {
  const auth = permit;
  if (!auth || auth.token !== getToken() || auth.base !== getApiBase() || !nativePlatform()) return;
  return sealUpload(thread, auth.value, auth.base, async (job) => {
    const { plugin } = await callAudio();
    if (permit !== auth || auth.token !== getToken() || auth.base !== getApiBase())
      throw Error("send_cancelled");
    await plugin.enqueueUpload(job);
  });
}

export function sealUpload(
  thread: VoiceThread,
  grant: Grant,
  base: string,
  enqueue: (job: UploadJob) => Promise<void>,
): StageDelivery<RecordedVoice> {
  return async ({ delivery, clip, text, id }, checkpoint) => {
    const target = delivery.target;
    const peers = [...new Set(thread.peerUserIds)];
    if (
      !target ||
      !delivery.queuedAt ||
      delivery.pending ||
      thread.disappearingTtlSec ||
      !["dm", "group"].includes(thread.kind) ||
      !peers.length ||
      grant.userId !== localStorage.getItem("lh.userId")
    )
      return;
    let payload: ChatPayload;
    let media: string | undefined;
    if (clip) {
      const { encryptMediaBlob } = await import("./media-crypto");
      const { ciphertext, contentKey } = await encryptMediaBlob(await clip.file.arrayBuffer());
      media = base64(ciphertext);
      payload = {
        v: 1,
        kind: "media",
        mediaKey: "media/" + grant.userId + "/" + id,
        name: clip.file.name,
        mime: clip.file.type,
        voice: clip.voice,
        enc: contentKey,
      };
    } else if (text) payload = { v: 1, kind: "text", text };
    else return;
    const plaintext = encodeChatPayload({ ...payload, replyTo: target.replyId });
    const envelopes: Record<string, { ratchetHeader: string; ciphertext: string }> = {};
    // No network key lookup and no degraded encryption for unattended work.
    for (const peer of peers) {
      const enc = await tryEncryptProductChatMessage(thread.id, plaintext, peer, undefined, true);
      if (!enc) return;
      envelopes[peer] = { ratchetHeader: enc.ratchetHeader, ciphertext: enc.ciphertext };
    }
    const wire =
      thread.kind === "dm"
        ? envelopes[peers[0]!]!
        : {
            ratchetHeader: "group-fanout:v1",
            ciphertext: JSON.stringify({ v: 1, from: grant.userId, envelopes }),
          };
    delivery.pending = {
      ...wire,
      requestId: id,
      plaintext,
      mode: thread.kind === "dm" ? "product" : "group-fanout",
      media,
    };
    await checkpoint();
    const body = JSON.stringify({
      ...wire,
      conversationId: thread.id,
      audience: target.audience,
      requestId: id,
      deadline: delivery.queuedAt + 86400000,
      media,
    });
    const utf8 = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      utf8.encode(grant.key),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const proof = hex(await crypto.subtle.sign("HMAC", key, utf8.encode(body)));
    const room = hex(await crypto.subtle.digest("SHA-256", utf8.encode(target.membership)));
    await enqueue({ id, room, url: base + endpoint, body, session: grant.session, proof });
    delivery.scheduled = true;
    await checkpoint();
  };
}
