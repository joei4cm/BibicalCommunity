import type { VoiceSlot } from "@logoshome/shared";
import { VoicePlayer } from "./VoicePlayer";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiUrl, getToken } from "../lib/api";
import type { ChatPayload } from "../lib/chat-payload";
import { IconPaperclip } from "./icons";

// Keep the decrypted blob local to the bubble. Reaching a new page shouldn't
// download every file in the thread, or interrupt a download already in flight.
export function ChatAttachment({
  conversationId,
  payload,
  slot,
  disabled,
  onResize,
}: {
  conversationId: string;
  slot?: VoiceSlot;
  disabled?: boolean;
  payload: Extract<ChatPayload, { kind: "media" }>;
  onResize: () => void;
}) {
  const { t } = useTranslation();
  const holder = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { mediaKey, mime, name, enc } = payload;
  const key = enc?.k;
  const iv = enc?.iv;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let blobUrl = "";
    setFailed(false);
    setUrl("");
    async function load() {
      try {
        const q = "?conversationId=" + encodeURIComponent(conversationId);
        const res = await fetch(apiUrl("/v1/media/" + encodeURIComponent(mediaKey) + q), {
          headers: { Authorization: "Bearer " + getToken() },
          signal,
        });
        if (!res.ok) throw new Error("media_download_failed");
        let bytes = await res.arrayBuffer();
        if (key !== undefined && iv !== undefined) {
          const { decryptMediaBlob } = await import("../lib/media-crypto");
          bytes = await decryptMediaBlob(bytes, { v: 1, k: key, iv });
        }
        if (signal.aborted) return;
        blobUrl = URL.createObjectURL(
          new Blob([bytes], { type: mime || "application/octet-stream" }),
        );
        setUrl(blobUrl);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (signal.aborted || !entries.some((entry) => entry.isIntersecting)) return;
              observer?.disconnect();
              void load();
            },
            { rootMargin: "400px" },
          );
    if (observer) observer.observe(holder.current!);
    else void load();
    return () => {
      controller.abort();
      observer?.disconnect();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [conversationId, mediaKey, mime, key, iv, attempt]);

  return (
    <div ref={holder}>
      {failed ? (
        <button className="btn ghost" type="button" onClick={() => setAttempt((n) => n + 1)}>
          {payload.voice ? t("chat.voice") : name} · {t("chat.retryAttachment")}
        </button>
      ) : !url ? (
        <span className="muted">
          {payload.voice ? t("chat.voice") : name} · {t("common.loading")}
        </span>
      ) : mime.startsWith("image/") ? (
        <img className="chat-media-image" src={url} alt={name} onLoad={onResize} />
      ) : mime.startsWith("video/") ? (
        <video className="chat-media-video" controls src={url} onLoadedMetadata={onResize} />
      ) : payload.voice ? (
        <VoicePlayer key={url} src={url} voice={payload.voice} slot={slot} disabled={disabled} />
      ) : mime.startsWith("audio/") ? (
        <audio className="chat-media-audio" controls src={url} onLoadedMetadata={onResize} />
      ) : (
        <a className="chat-media-file" href={url} download={name}>
          <IconPaperclip className="ui-icon-inline" /> {name}
        </a>
      )}
    </div>
  );
}
