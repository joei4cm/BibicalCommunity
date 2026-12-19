import { formatCallDuration, type ChatPayload, parseChatPayload } from "./chat-payload";
import i18n from "../i18n";

export function chatPreview(raw: string | undefined) {
  const payload = parseChatPayload(raw);
  if (!payload) return "";
  if (payload.kind === "call") return callRecordLabel(payload);
  if (payload.kind === "text") return payload.text;
  if (payload.voice) {
    const duration = formatCallDuration(Math.ceil(payload.voice.durationMs / 1000));
    return i18n.t("chat.voice") + " · " + duration;
  }
  return payload.text?.trim() || payload.name;
}

export function callRecordLabel(payload: Extract<ChatPayload, { kind: "call" }>) {
  const type = i18n.t(payload.video ? "chat.callVideo" : "chat.callAudio");
  const duration = formatCallDuration(payload.durationSec);
  if (payload.event === "ended") {
    return duration
      ? i18n.t("chat.callRecordEnded", { type, duration })
      : i18n.t("chat.callRecordEndedShort", { type });
  }
  if (payload.event === "missed") return i18n.t("chat.callRecordMissed", { type });
  if (payload.event === "declined") return i18n.t("chat.callRecordDeclined", { type });
  return i18n.t("chat.callRecordCanceled", { type });
}

// Keep identity consistent as the list changes order, including in the thread header.
export function avatarTone(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash) % 6;
}
