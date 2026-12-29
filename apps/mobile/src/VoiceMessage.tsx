import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Pressable, Text, View, StyleSheet } from "react-native";
import { Audio } from "expo-av";
import * as files from "expo-file-system";
import { decryptMediaBlob, encryptMediaBlob } from "@logoshome/crypto";
import {
  voiceDrag,
  voicePeaks,
  voiceFraction,
  nextVoiceRate,
  type VoiceSlot,
  type VoiceDelivery,
  type VoiceDisk,
  VoiceDrafts,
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

export type Clip = { uri: string; data?: string; durationMs: number; waveform: number[] };
type Attachment = Extract<ChatPayload, { kind: "media" }>;
function remove(uri: string | null) {
  if (uri) void files.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

export function createVoiceDrafts(disk?: VoiceDisk<Clip>) {
  return new VoiceDrafts<Clip>((clip) => remove(clip.uri), disk);
}

export async function uploadVoice(clip: Clip, locale: LocaleCode, session: string, server: string) {
  const base64 =
    clip.data ?? (await files.readAsStringAsync(clip.uri, { encoding: files.EncodingType.Base64 }));
  const raw = b64ToBytes(base64);
  const { ciphertext, contentKey } = await encryptMediaBlob(raw.buffer as ArrayBuffer);
  if (session !== getToken() || server !== getApiBase()) throw new Error("send_cancelled");
  const { key, putUrl } = await api<{ key: string; putUrl: string }>("/v1/media/upload-url", {
    method: "POST",
  });
  if (session !== getToken() || server !== getApiBase()) throw new Error("send_cancelled");
  const res = await fetch(server + putUrl, {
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
    voice: { durationMs: clip.durationMs, waveform: clip.waveform },
    enc: contentKey,
    mediaKey: key,
  });
}

let playing: Audio.Sound | null = null;
let focus = 0;
let speed = 1;
const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
function changeSpeed() {
  speed = nextVoiceRate(speed);
  listeners.forEach((cb) => cb());
}

export function PlayVoice({
  locale,
  media,
  slot,
  conversationId,
  clip,
  disabled,
}: {
  locale: LocaleCode;
  media?: Attachment;
  slot?: VoiceSlot;
  conversationId: string;
  clip?: Clip;
  disabled: boolean;
}) {
  const sound = useRef<Audio.Sound | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const attempt = useRef(0);
  const rate = useSyncExternalStore(subscribe, () => speed);
  const duration = clip?.durationMs ?? media?.voice?.durationMs ?? 0;
  const waveform = clip?.waveform ?? media?.voice?.waveform ?? [];
  const [position, setPosition] = useState(0);
  const offset = useRef(0);
  const dragging = useRef(false);
  const resume = useRef<number | null>(null);
  const sliderWidth = useRef(1);
  const latest = useRef(slot);
  latest.current = slot;
  const startNext = useRef(() => {});
  startNext.current = () => {
    if (!disabled && AppState.currentState === "active") void toggle(true);
  };
  useEffect(() => {
    if (!disabled && slot) return slot.queue.register(slot.id, () => startNext.current());
  }, [disabled, slot?.queue, slot?.id]);
  useEffect(() => {
    if (sound.current) void sound.current.setRateAsync(rate, true).catch(() => setState("error"));
  }, [rate]);
  function seek(ms: number) {
    const at = Math.round(Math.max(0, Math.min(duration, ms)));
    offset.current = at;
    setPosition(at);
    if (sound.current) void sound.current.setPositionAsync(at).catch(() => setState("error"));
  }
  function endDrag(at: number) {
    if (!dragging.current) return;
    dragging.current = false;
    if (resume.current === focus && playing && playing === sound.current) {
      void playing
        .setStatusAsync({ positionMillis: Math.round(at), shouldPlay: true })
        .catch(() => setState("error"));
    } else seek(at);
    resume.current = null;
  }
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      resume.current = null;
      attempt.current++;
      void sound.current?.pauseAsync().catch(() => {});
      setState("idle");
      if (slot) slot.queue.pause(slot.id);
    });
    return () => subscription.remove();
  }, [slot?.id, slot?.queue]);

  useEffect(() => {
    return () => {
      resume.current = null;
      attempt.current++;
      if (sound.current) void sound.current.unloadAsync().catch(() => {});
      if (playing === sound.current) playing = null;
      sound.current = null;
    };
  }, [disabled, conversationId, clip?.uri, media?.mediaKey]);
  useEffect(() => {
    if (disabled) {
      setState("idle");
      seek(0);
    }
  }, [disabled]);
  async function toggle(continued = false) {
    if (disabled) return;
    if (!continued && state === "playing") {
      if (slot) slot.queue.pause(slot.id);
      await sound.current?.pauseAsync().catch(() => setState("error"));
      return;
    }
    const id = ++attempt.current;
    const ticket = ++focus;
    const startAt = continued || offset.current >= duration ? 0 : offset.current;
    if (slot) slot.queue.start(slot.id);
    setState("loading");
    let temporary: string | null = null;
    try {
      if (!sound.current) {
        let uri = clip?.uri;
        if (clip?.data && files.cacheDirectory) {
          temporary = files.cacheDirectory + "voice-preview-" + Date.now() + "-" + ticket + ".m4a";
          await files.writeAsStringAsync(temporary, clip.data, {
            encoding: files.EncodingType.Base64,
          });
          uri = temporary;
        }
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
          const ext = media.mime.includes("mp4")
            ? "m4a"
            : media.mime.includes("ogg")
              ? "ogg"
              : "webm";
          temporary = files.cacheDirectory + "voice-" + Date.now() + "-" + id + "." + ext;
          await files.writeAsStringAsync(temporary, bytesToB64(bytes), {
            encoding: files.EncodingType.Base64,
          });
          uri = temporary;
        }
        if (!uri || attempt.current !== id) throw new Error("missing_audio");
        const result = await Audio.Sound.createAsync(
          { uri },
          { progressUpdateIntervalMillis: 100 },
        );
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
          if (!dragging.current) {
            offset.current = status.didJustFinish ? 0 : status.positionMillis;
            setPosition(offset.current);
          }
          setState(status.isPlaying ? "playing" : "idle");
          if (status.didJustFinish && playing === result.sound) {
            playing = null;
            const current = latest.current;
            if (!dragging.current && current) current.queue.finish(current.id, current.next);
          }
        });
        // Unload always removes the private playback file, including navigation away.
        cleanup.current = () => {
          remove(path);
        };
      }
      if (ticket !== focus || attempt.current !== id) {
        setState("idle");
        return;
      }
      if (playing && playing !== sound.current) await playing.pauseAsync().catch(() => {});
      if (attempt.current !== id || ticket !== focus) {
        setState("idle");
        return;
      }
      playing = sound.current;
      await playing.setStatusAsync({
        shouldPlay: true,
        rate: speed,
        shouldCorrectPitch: true,
        positionMillis: startAt,
      });
    } catch {
      if (attempt.current === id) setState("error");
    } finally {
      remove(temporary);
    }
  }
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), [disabled, clip?.uri, media?.mediaKey]);
  const bars = waveform.length ? waveform : Array<number>(30).fill(18);
  const label = t(locale, state === "playing" ? "chat.voicePause" : "chat.voicePlay");
  return (
    <View style={{ maxWidth: "100%" }}>
      <View style={styles.player}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          testID="voice-play"
          disabled={disabled || state === "loading"}
          onPress={() => void toggle()}
          style={styles.play}
        >
          <Text style={{ color: "white", fontSize: 16 }}>
            {state === "loading" ? "…" : state === "playing" ? "Ⅱ" : "▶"}
          </Text>
        </Pressable>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t(locale, "chat.voiceSeek")}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          accessibilityValue={{ min: 0, max: duration, now: Math.min(duration, position) }}
          onAccessibilityAction={(e) => {
            if (!disabled)
              seek(position + (e.nativeEvent.actionName === "increment" ? 5000 : -5000));
          }}
          style={styles.track}
          testID="voice-seek"
          onLayout={(e) => {
            sliderWidth.current = e.nativeEvent.layout.width;
          }}
          onStartShouldSetResponder={() => !disabled}
          onResponderGrant={(e) => {
            dragging.current = true;
            if (state === "playing" && sound.current && playing === sound.current) {
              resume.current = focus;
              void sound.current.pauseAsync().catch(() => setState("error"));
            }
            setPosition(
              Math.round(voiceFraction(e.nativeEvent.locationX, sliderWidth.current) * duration),
            );
          }}
          onResponderMove={(e) =>
            setPosition(
              Math.round(voiceFraction(e.nativeEvent.locationX, sliderWidth.current) * duration),
            )
          }
          onResponderRelease={(e) => {
            endDrag(voiceFraction(e.nativeEvent.locationX, sliderWidth.current) * duration);
          }}
          onResponderTerminate={() => {
            endDrag(offset.current);
          }}
        >
          <View pointerEvents="none" style={styles.waveform}>
            {bars.map((v, i) => (
              <View
                key={i}
                style={{
                  flex: 1,
                  borderRadius: 2,
                  height: Math.max(3, v * 0.23),
                  backgroundColor: "#106954",
                  opacity: i * duration < position * bars.length ? 1 : 0.32,
                }}
              />
            ))}
          </View>
          <Text pointerEvents="none" style={styles.timer}>
            {position > 0 ? formatCallDuration(position / 1000) + " / " : ""}
            {formatCallDuration(Math.ceil(duration / 1000))}
          </Text>
        </View>
        <Pressable
          style={styles.rate}
          onPress={changeSpeed}
          accessibilityRole="button"
          testID="voice-speed"
          accessibilityLabel={t(locale, "chat.voiceSpeed") + " " + rate + "×"}
        >
          <Text style={styles.text}>{rate}×</Text>
        </Pressable>
      </View>
      {state === "error" && <Text accessibilityRole="alert">{t(locale, "chat.voiceError")}</Text>}
    </View>
  );
}

export function RecordVoice({
  locale,
  conversationId,
  send,
  store,
  membership,
  queue,
  disabled,
}: {
  locale: LocaleCode;
  conversationId: string;
  send: (raw: string, delivery: VoiceDelivery) => Promise<boolean>;
  membership: string;
  store: VoiceDrafts<Clip>;
  queue?: () => Promise<void>;
  disabled: boolean;
}) {
  const recording = useRef<Audio.Recording | null>(null);
  const epoch = useRef(0);
  const row = useSyncExternalStore(store.subscribe, store.snapshot).get(membership);
  const clip = row?.clip;
  const save = useRef<((clip?: Clip) => void) | undefined>(undefined);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [working, setBusy] = useState(false);
  const busy = working || !!row?.sending || (!!row && !clip && !live);
  const samples = useRef<number[]>([]);
  const gesture = useRef<{ x: number; y: number; at: number } | null>(null);
  const [intent, setIntent] = useState<"hold" | "cancel" | "lock" | null>(null);
  const stopping = useRef(false);
  const starting = useRef(false);
  const finishing = useRef(false);
  function resetGesture() {
    gesture.current = null;
    setIntent(null);
  }
  async function finish(discard = false) {
    resetGesture();
    if (starting.current) {
      epoch.current++;
      return;
    }
    const rec = recording.current;
    if (!rec || finishing.current) return;
    finishing.current = true;
    recording.current = null;
    setBusy(true);
    setLive(false);
    const complete = save.current;
    save.current = undefined;
    try {
      const status = await rec.stopAndUnloadAsync();
      const uri = rec.getURI();
      if (discard || !uri || status.durationMillis < MIN_RECORD_MS) {
        complete?.();
        remove(uri);
        if (!discard) setError("chat.voiceShort");
        return;
      }
      const data = store.persistent
        ? await files.readAsStringAsync(uri, { encoding: files.EncodingType.Base64 })
        : undefined;
      if (data) remove(uri);
      complete?.({
        data,
        uri: data ? "" : uri,
        durationMs: Math.min(status.durationMillis, MAX_RECORD_MS),
        waveform: voicePeaks(samples.current),
      });
    } catch {
      complete?.();
      remove(rec.getURI());
      if (!discard) setError("chat.recordFailed");
    } finally {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
      finishing.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "background") void finish();
    });
    return () => {
      listener.remove();
      void finish();
    };
  }, []);
  // Keep the unsent clip mounted behind the call modal, but yield the microphone.
  useEffect(() => {
    if (disabled && (starting.current || recording.current)) void finish();
  }, [disabled]);
  async function start() {
    if (starting.current || finishing.current || recording.current || busy || disabled) return;
    starting.current = true;
    const id = ++epoch.current;
    setError("");
    setBusy(true);
    setElapsed(0);
    samples.current = [];
    let mode = false;
    let rec: Audio.Recording | undefined;
    try {
      if (!hasWebCrypto()) {
        setError("chat.voiceUnsupported");
        return;
      }
      if (!(await Audio.requestPermissionsAsync()).granted) {
        if (id === epoch.current) setError("chat.micDenied");
        return;
      }
      if (id !== epoch.current) return;
      focus++;
      const previous = playing;
      playing = null;
      await previous?.pauseAsync().catch(() => {});
      if (id !== epoch.current) return;
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      mode = true;
      if (id !== epoch.current) return;
      rec = new Audio.Recording();
      await rec.prepareToRecordAsync({
        ...Audio.RecordingOptionsPresets.HIGH_QUALITY!,
        isMeteringEnabled: true,
      });
      if (id !== epoch.current) return;
      rec.setProgressUpdateInterval(100);
      rec.setOnRecordingStatusUpdate((status) => {
        if (!status.isRecording || recording.current !== rec) return;
        setElapsed(status.durationMillis);
        if (Number.isFinite(status.metering))
          samples.current.push(
            Math.round(Math.min(100, Math.max(0, ((status.metering! + 60) * 100) / 60))),
          );
        if (status.durationMillis >= MAX_RECORD_MS) void finish();
      });
      await rec.startAsync();
      if (id !== epoch.current) return;
      save.current = store.reserve(membership);
      if (!save.current) return;
      recording.current = rec;
      setLive(true);
    } catch {
      if (id === epoch.current) setError("chat.recordFailed");
    } finally {
      if (!recording.current) {
        resetGesture();
        if (rec) {
          await rec.stopAndUnloadAsync().catch(() => {});
          remove(rec.getURI());
        }
        if (mode) await Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
      }
      starting.current = false;
      setBusy(false);
    }
  }
  function submit() {
    if (busy || disabled || !clip) return;
    const session = getToken();
    const server = getApiBase();
    if (!session) return;
    setError("");
    if (queue && !row?.delivery.pending) {
      void queue();
      return;
    }
    void store.submit(membership, async (recording, delivery) => {
      const raw =
        delivery.pending?.plaintext ?? (await uploadVoice(recording, locale, session, server));
      if (session !== getToken() || server !== getApiBase()) return false;
      return send(raw, delivery);
    });
  }
  return (
    <View>
      {error || row?.failed || row?.unsaved ? (
        <Text accessibilityRole="alert">
          {t(
            locale,
            row?.unsaved
              ? "chat.voiceStorage"
              : error || (row?.delivery.pending ? "chat.voiceUnconfirmed" : "chat.voiceRetry"),
          )}
        </Text>
      ) : null}
      <View style={styles.row}>
        {clip ? (
          <>
            <PlayVoice
              clip={clip}
              locale={locale}
              conversationId={conversationId}
              disabled={busy || disabled}
            />
            <Pressable
              style={styles.action}
              disabled={busy}
              onPress={() => {
                store.discard(membership);
                setError("");
              }}
            >
              <Text>{t(locale, "chat.recordCancel")}</Text>
            </Pressable>
            <Pressable
              style={styles.action}
              disabled={busy || disabled}
              testID="voice-send"
              onPress={submit}
            >
              <Text style={styles.text}>
                {t(locale, row?.failed ? "comms.retry" : "chat.send")}
              </Text>
            </Pressable>
          </>
        ) : (
          <>
            <View
              accessible
              accessibilityRole="button"
              testID="voice-record"
              accessibilityLabel={t(locale, live ? "chat.recordStop" : "chat.record")}
              accessibilityState={{ disabled: disabled || busy }}
              onAccessibilityTap={() => {
                if (!busy && !disabled) void (live ? finish() : start());
              }}
              style={[styles.action, intent === "cancel" && { backgroundColor: "#fbe0dc" }]}
              onStartShouldSetResponder={() => !busy && !disabled}
              onResponderTerminationRequest={() => false}
              onResponderGrant={(e) => {
                stopping.current = live;
                if (live) return;
                gesture.current = {
                  x: e.nativeEvent.pageX,
                  y: e.nativeEvent.pageY,
                  at: Date.now(),
                };
                setIntent("hold");
                void start();
              }}
              onResponderMove={(e) => {
                const g = gesture.current;
                if (!g) return;
                const move = voiceDrag(e.nativeEvent.pageX - g.x, e.nativeEvent.pageY - g.y);
                setIntent(move);
                if (move === "lock") gesture.current = null;
              }}
              onResponderRelease={(e) => {
                const g = gesture.current;
                if (!g) {
                  if (stopping.current && live) void finish();
                  return;
                }
                const action = voiceDrag(e.nativeEvent.pageX - g.x, e.nativeEvent.pageY - g.y);
                resetGesture();
                if (action === "lock") setIntent("lock");
                else if (action === "cancel") void finish(true);
                else if (Date.now() - g.at > 500) void finish();
              }}
              onResponderTerminate={() => {
                if (gesture.current) void finish(true);
              }}
            >
              <Text style={styles.text}>
                {live
                  ? t(locale, "chat.recordStop") + " · " + formatCallDuration(elapsed / 1000)
                  : busy
                    ? t(locale, "common.loading")
                    : t(locale, "chat.voice")}
              </Text>
            </View>
            {intent && (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                {t(
                  locale,
                  intent === "lock"
                    ? "chat.voiceLocked"
                    : intent === "cancel"
                      ? "chat.releaseCancel"
                      : "chat.slideCancel",
                )}
              </Text>
            )}
            {live && (
              <Pressable style={styles.action} onPress={() => void finish(true)}>
                <Text>{t(locale, "chat.recordCancel")}</Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  player: { flexDirection: "row", alignItems: "center", gap: 6, width: 226, maxWidth: "100%" },
  play: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#0f6b5c",
    alignItems: "center",
    justifyContent: "center",
  },
  rate: { minWidth: 42, minHeight: 44, alignItems: "center", justifyContent: "center" },
  track: { flex: 1, minHeight: 44, justifyContent: "center" },
  waveform: { height: 24, alignItems: "center", flexDirection: "row", gap: 1 },
  timer: { fontVariant: ["tabular-nums"], fontSize: 11, color: "#184f43" },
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
