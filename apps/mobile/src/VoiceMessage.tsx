import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View, StyleSheet } from "react-native";
import { Audio } from "expo-av";
import * as files from "expo-file-system";
import { decryptMediaBlob, encryptMediaBlob } from "@logoshome/crypto";
import {
  encodeChatPayload,
  formatCallDuration,
  MAX_RECORD_MS,
  MIN_RECORD_MS,
  t,
  type LocaleCode,
  type ChatPayload,
} from "@logoshome/shared";
import { api, getApiBase, getToken } from "./api";
import { hasWebCrypto, bytesToB64, b64ToBytes } from "./crypto-polyfill";

type Clip = { uri: string; durationMs: number };
type Attachment = Extract<ChatPayload, { kind: "media" }>;
function remove(uri: string | null) {
  if (uri) void files.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

async function upload(clip: Clip, locale: LocaleCode) {
  const base64 = await files.readAsStringAsync(clip.uri, { encoding: files.EncodingType.Base64 });
  const raw = b64ToBytes(base64);
  const { ciphertext, contentKey } = await encryptMediaBlob(raw.buffer as ArrayBuffer);
  const { key, putUrl } = await api<{ key: string; putUrl: string }>("/v1/media/upload-url", {
    method: "POST",
  });
  const res = await fetch(getApiBase() + putUrl, {
    method: "PUT",
    body: ciphertext,
    headers: { Authorization: "Bearer " + getToken(), "Content-Type": "application/octet-stream" },
  });
  if (!res.ok) throw new Error("media_upload_failed");
  return encodeChatPayload({
    v: 1,
    kind: "media",
    name: t(locale, "chat.voice") + ".m4a",
    mime: "audio/mp4",
    voice: { durationMs: clip.durationMs, waveform: [] },
    enc: contentKey,
    mediaKey: key,
  });
}

let playing: Audio.Sound | null = null;
export function PlayVoice({
  locale,
  media,
  conversationId,
  clip,
  disabled,
}: {
  locale: LocaleCode;
  media?: Attachment;
  conversationId: string;
  clip?: Clip;
  disabled: boolean;
}) {
  const sound = useRef<Audio.Sound | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const attempt = useRef(0);
  useEffect(() => {
    return () => {
      attempt.current++;
      if (sound.current) void sound.current.unloadAsync().catch(() => {});
      if (playing === sound.current) playing = null;
      sound.current = null;
    };
  }, [disabled, conversationId, clip?.uri, media?.mediaKey]);
  useEffect(() => {
    if (disabled) setState("idle");
  }, [disabled]);
  async function toggle() {
    if (state === "playing") {
      await sound.current?.pauseAsync().catch(() => setState("error"));
      return;
    }
    const id = ++attempt.current;
    setState("loading");
    let temporary: string | null = null;
    try {
      if (!sound.current) {
        let uri = clip?.uri;
        if (media?.enc && files.cacheDirectory) {
          const res = await fetch(
            getApiBase() +
              "/v1/media/" +
              encodeURIComponent(media.mediaKey) +
              "?conversationId=" +
              encodeURIComponent(conversationId),
            { headers: { Authorization: "Bearer " + getToken() } },
          );
          if (!res.ok) throw new Error("download_failed");
          const bytes = new Uint8Array(await decryptMediaBlob(await res.arrayBuffer(), media.enc));
          if (attempt.current !== id) return;
          const ext = media.mime.includes("mp4") ? "m4a" : media.mime.includes("ogg") ? "ogg" : "webm";
          temporary = files.cacheDirectory + "voice-" + Date.now() + "-" + id + "." + ext;
          await files.writeAsStringAsync(temporary, bytesToB64(bytes), {
            encoding: files.EncodingType.Base64,
          });
          uri = temporary;
        }
        if (!uri || attempt.current !== id) throw new Error("missing_audio");
        const result = await Audio.Sound.createAsync({ uri });
        if (attempt.current !== id) {
          await result.sound.unloadAsync();
          return;
        }
        sound.current = result.sound;
        const path = temporary;
        temporary = null;
        result.sound.setOnPlaybackStatusUpdate((status) => {
          if (!status.isLoaded) {
            remove(path);
            return;
          }
          if (sound.current !== result.sound) return;
          if (status.didJustFinish) void result.sound.setPositionAsync(0);
          setState(status.isPlaying ? "playing" : "idle");
        });
        // Unload always removes the private playback file, including navigation away.
        cleanup.current = () => {
          remove(path);
        };
      }
      if (playing && playing !== sound.current) await playing.pauseAsync().catch(() => {});
      if (attempt.current !== id) return;
      playing = sound.current;
      await playing.playAsync();
    } catch {
      if (attempt.current === id) setState("error");
    } finally {
      remove(temporary);
    }
  }
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), [disabled, clip?.uri, media?.mediaKey]);
  return (
    <Pressable
      disabled={disabled || state === "loading"}
      onPress={() => void toggle()}
      style={styles.action}
    >
      <Text style={styles.text}>
        {state === "error"
          ? t(locale, "chat.voiceError")
          : state === "loading"
            ? t(locale, "common.loading")
            : t(locale, state === "playing" ? "chat.voicePause" : "chat.voicePlay")}{" "}
        · {formatCallDuration(Math.ceil((clip?.durationMs ?? media?.voice?.durationMs ?? 0) / 1000))}
      </Text>
    </Pressable>
  );
}

export function RecordVoice({
  locale,
  conversationId,
  send,
  disabled,
}: {
  locale: LocaleCode;
  conversationId: string;
  send: (raw: string) => Promise<boolean>;
  disabled: boolean;
}) {
  const recording = useRef<Audio.Recording | null>(null);
  const epoch = useRef(0);
  const [clip, setClip] = useState<Clip | null>(null);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(
    () => () => {
      if (clip) remove(clip.uri);
    },
    [clip],
  );
  useEffect(() => {
    function cancel() {
      epoch.current++;
      const rec = recording.current;
      recording.current = null;
      if (rec)
        void rec
          .stopAndUnloadAsync()
          .catch(() => {})
          .finally(() => {
            remove(rec.getURI());
            void Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
          });
    }
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        cancel();
        setLive(false);
        setBusy(false);
      }
    });
    return () => {
      listener.remove();
      cancel();
    };
  }, []);
  async function finish() {
    const rec = recording.current;
    if (!rec) return;
    recording.current = null;
    setBusy(true);
    setLive(false);
    const id = epoch.current;
    try {
      const status = await rec.stopAndUnloadAsync();
      const uri = rec.getURI();
      if (!uri || status.durationMillis < MIN_RECORD_MS || epoch.current !== id) {
        remove(uri);
        setError("chat.voiceShort");
        return;
      }
      setClip({ uri, durationMs: Math.min(status.durationMillis, MAX_RECORD_MS) });
    } catch {
      remove(rec.getURI());
      setError("chat.recordFailed");
    } finally {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
      setBusy(false);
    }
  }
  async function start() {
    const id = ++epoch.current;
    setError("");
    setBusy(true);
    setElapsed(0);
    try {
      if (!hasWebCrypto()) {
        setError("chat.voiceUnsupported");
        return;
      }
      if (!(await Audio.requestPermissionsAsync()).granted) {
        setError("chat.micDenied");
        return;
      }
      if (id !== epoch.current) return;
      await playing?.pauseAsync().catch(() => {});
      if (id !== epoch.current) return;
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      if (id !== epoch.current) {
        await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
        return;
      }
      const rec = new Audio.Recording();
      recording.current = rec;
      await rec.prepareToRecordAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      if (id !== epoch.current) {
        await rec.stopAndUnloadAsync();
        remove(rec.getURI());
        return;
      }
      rec.setOnRecordingStatusUpdate((status) => {
        if (!status.isRecording || recording.current !== rec) return;
        setElapsed(status.durationMillis);
        if (status.durationMillis >= MAX_RECORD_MS) void finish();
      });
      await rec.startAsync();
      if (id === epoch.current) setLive(true);
    } catch {
      const rec = recording.current;
      if (rec) {
        await rec.stopAndUnloadAsync().catch(() => {});
        remove(rec.getURI());
      }
      recording.current = null;
      setError("chat.recordFailed");
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!clip) return;
    setBusy(true);
    setError("");
    const id = epoch.current;
    try {
      const raw = await upload(clip, locale);
      if (id !== epoch.current) return;
      if (await send(raw)) setClip(null);
      else setError("chat.voiceRetry");
    } catch {
      setError("chat.voiceRetry");
    } finally {
      setBusy(false);
    }
  }
  return (
    <View>
      {error ? <Text>{t(locale, error)}</Text> : null}
      <View style={styles.row}>
        {clip ? (
          <>
            <PlayVoice clip={clip} locale={locale} conversationId={conversationId} disabled={busy} />
            <Pressable
              style={styles.action}
              disabled={busy}
              onPress={() => {
                setClip(null);
                setError("");
              }}
            >
              <Text>{t(locale, "chat.recordCancel")}</Text>
            </Pressable>
            <Pressable style={styles.action} disabled={busy || disabled} onPress={() => void submit()}>
              <Text style={styles.text}>{t(locale, "chat.send")}</Text>
            </Pressable>
          </>
        ) : (
          <Pressable
            style={styles.action}
            disabled={busy || disabled}
            onPress={() => void (live ? finish() : start())}
          >
            <Text style={styles.text}>
              {live
                ? t(locale, "chat.recordStop") + " · " + formatCallDuration(elapsed / 1000)
                : t(locale, "chat.voice")}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  action: {
    minHeight: 44,
    paddingHorizontal: 10,
    justifyContent: "center",
    backgroundColor: "#def2eb",
    borderRadius: 20,
  },
  text: { color: "#105950", fontWeight: "600" },
});
