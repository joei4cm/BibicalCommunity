import { voiceDrag, type VoiceDelivery, type VoiceDrafts } from "@logoshome/shared";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  MAX_RECORD_MS,
  MIN_RECORD_MS,
  preferredAudioType,
  voicePeaks,
  type VoiceNote,
} from "../lib/voice-message";
import { formatCallDuration } from "../lib/call-duration";
import { VoicePlayer, Waveform } from "./VoicePlayer";
import { Icon, IconSend } from "./icons";

export type RecordedVoice = { file: File; voice: VoiceNote };
type Capture = {
  recorder: MediaRecorder;
  save: (clip?: RecordedVoice) => void;
  started: number;
  pausedAt?: number;
  samples: number[];
  timer?: number;
  context?: AudioContext;
  duration?: number;
};

function duration(c: Capture) {
  return Math.min(MAX_RECORD_MS, Math.round((c.pausedAt ?? performance.now()) - c.started));
}

function release(c: Capture) {
  window.clearInterval(c.timer);
  c.recorder.stream.getTracks().forEach((t) => t.stop());
  if (c.context && c.context.state !== "closed") void c.context.close().catch(() => {});
}

// Tap to record hands-free. Holding lets the thumb slide to discard or lock.
// Always review before sending, including after a phone interruption.
export function VoiceRecorder({
  disabled,
  store,
  membership,
  queue,
  send,
}: {
  disabled: boolean;
  store: VoiceDrafts<RecordedVoice>;
  membership: string;
  queue: () => Promise<void>;
  send: (file: File, voice: VoiceNote, delivery: VoiceDelivery) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const active = useRef<Capture | null>(null);
  const generation = useRef(0);
  const startedByPointer = useRef(false);
  const sendPress = useRef<HTMLButtonElement | null>(null);
  const gesture = useRef<{ id: number; x: number; y: number; start: number } | null>(null);
  const [capture, setState] = useState<"idle" | "asking" | "recording" | "paused" | "closing">(
    "idle",
  );
  const [armed, setArmed] = useState(false);
  const [locked, setLocked] = useState(false);
  const [held, setHeld] = useState(false);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [bars, setBars] = useState<number[]>([]);
  const row = useSyncExternalStore(store.subscribe, store.snapshot).get(membership);
  const draft = row?.clip;
  const state = draft
    ? row.sending
      ? "sending"
      : "preview"
    : capture === "idle" && row
      ? "closing"
      : capture;
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!draft) {
      setUrl("");
      return;
    }
    const src = URL.createObjectURL(draft.file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [draft]);

  const cancel = useCallback(() => {
    generation.current++;
    gesture.current = null;
    const c = active.current;
    active.current = null;
    if (c) {
      if (c.recorder.state !== "inactive") c.recorder.stop();
      release(c);
    }
  }, []);
  function discard() {
    cancel();
    store.discard(membership);
    setState("idle");
    setError("");
    setHeld(false);
    setArmed(false);
    setLocked(false);
  }
  const stop = useCallback(() => {
    const c = active.current;
    gesture.current = null;
    setHeld(false);
    setLocked(false);
    setArmed(false);
    if (!c) {
      generation.current++;
      setState((stage) => (stage === "asking" ? "idle" : stage));
      return;
    }
    if (c.duration !== undefined) return;
    c.duration = duration(c);
    setState("closing");
    if (c.recorder.state !== "inactive") c.recorder.stop();
    release(c);
  }, []);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop();
    };
    window.addEventListener("lh:call-start", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", hide);
    return () => {
      stop();
      window.removeEventListener("lh:call-start", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [stop]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(""), 5000);
    return () => clearTimeout(timer);
  }, [error]);

  async function begin() {
    if (disabled || state !== "idle" || active.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("chat.voiceUnsupported");
      return;
    }
    window.dispatchEvent(new Event("lh:voice-start"));
    const epoch = ++generation.current;
    setError("");
    setElapsed(0);
    setArmed(false);
    setLocked(false);
    setBars([]);
    setState("asking");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      if (epoch !== generation.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const mimeType = preferredAudioType();
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 48000,
      });
      const parts: Blob[] = [];
      const save = store.reserve(membership);
      if (!save) {
        stream.getTracks().forEach((track) => track.stop());
        setState("idle");
        return;
      }
      const c: Capture = { recorder, save, started: performance.now(), samples: [] };
      active.current = c;
      recorder.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data);
      };
      recorder.onstop = () => {
        if (active.current !== c) return;
        active.current = null;
        release(c);
        const durationMs = c.duration ?? duration(c);
        if (!parts.length || durationMs < MIN_RECORD_MS) {
          c.save();
          setError(durationMs < MIN_RECORD_MS ? "chat.voiceShort" : "chat.recordFailed");
          setState("idle");
          return;
        }
        const type = recorder.mimeType || parts[0]!.type;
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const file = new File(parts, t("chat.voice") + "." + ext, { type });
        c.save({ file, voice: { durationMs, waveform: voicePeaks(c.samples) } });
        setState("idle");
      };
      recorder.onerror = () => {
        if (active.current === c) {
          discard();
          setError("chat.recordFailed");
        }
      };
      stream.getAudioTracks()[0]?.addEventListener("ended", () => {
        if (active.current === c) stop();
      });
      // Flush while recording so a quick navigation does not depend entirely
      // on the final dataavailable event at microphone teardown. Slices are
      // parts of the same stream and are joined in order on stop.
      recorder.start(250);
      setState("recording");
      let analyser: AnalyserNode | undefined;
      try {
        c.context = new AudioContext();
        analyser = c.context.createAnalyser();
        analyser.fftSize = 512;
        c.context.createMediaStreamSource(stream).connect(analyser);
        void c.context.resume().catch(() => {});
      } catch {
        /* Recording still works on devices without Web Audio. */
      }
      const data = new Uint8Array(512);
      c.timer = window.setInterval(() => {
        if (c.pausedAt !== undefined) return;
        const ms = duration(c);
        if (ms >= MAX_RECORD_MS) {
          stop();
          return;
        }
        setElapsed(ms);
        if (analyser) {
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
          c.samples.push(Math.min(100, peak * 3));
          setBars(c.samples.slice(-32));
        }
      }, 100);
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      if (epoch !== generation.current) return;
      discard();
      setError(stream ? "chat.recordFailed" : "chat.micDenied");
    }
  }

  function togglePause() {
    const c = active.current;
    if (!c || c.recorder.state === "inactive") return;
    if (c.pausedAt === undefined) {
      c.recorder.pause();
      c.pausedAt = performance.now();
      setElapsed(duration(c));
      setState("paused");
    } else {
      c.recorder.resume();
      c.started += performance.now() - c.pausedAt;
      c.pausedAt = undefined;
      setState("recording");
    }
    for (const track of c.recorder.stream.getAudioTracks())
      track.enabled = c.pausedAt === undefined;
  }

  async function submit() {
    if (!draft || disabled || state !== "preview") return;
    window.dispatchEvent(new Event("lh:voice-start"));
    setError("");
    if (!navigator.onLine && !row?.delivery.pending) return queue();
    await store.submit(membership, (clip, delivery) => send(clip.file, clip.voice, delivery));
  }
  return (
    <div
      className={"voice-recorder " + state}
      data-testid="voice-recorder"
      data-cancel={armed || undefined}
      data-locked={locked || undefined}
    >
      {(error || row?.failed || row?.unsaved) && (
        <span className="voice-alert" role="alert">
          {t(
            row?.unsaved
              ? "chat.voiceStorage"
              : error || (row?.delivery.pending ? "chat.voiceUnconfirmed" : "chat.voiceRetry"),
          )}
        </span>
      )}
      {state !== "idle" && (
        <>
          <button
            className="voice-discard"
            type="button"
            data-testid="voice-discard"
            disabled={state === "sending"}
            aria-label={t("chat.recordCancel")}
            onClick={discard}
          >
            <Icon name="trash" />
          </button>
          {draft && url ? (
            <VoicePlayer disabled={disabled || state === "sending"} src={url} voice={draft.voice} />
          ) : (
            <div className="voice-live">
              <span className="voice-dot" />
              <time>{formatCallDuration(elapsed / 1000)}</time>
              {state === "paused" ? (
                <small role="status">{t("chat.recordPaused")}</small>
              ) : state === "asking" || state === "closing" ? (
                <span>{t("common.loading")}</span>
              ) : held ? (
                <small role="status">{t(armed ? "chat.releaseCancel" : "chat.slideCancel")}</small>
              ) : (
                <>
                  {locked && (
                    <small className="voice-locked" role="status">
                      <Icon name="lock" />
                      {t("chat.voiceLocked")}
                    </small>
                  )}
                  <Waveform bars={bars} />
                </>
              )}
            </div>
          )}
        </>
      )}
      {held && !armed && state === "recording" && (
        <span className="voice-lock" aria-hidden>
          <Icon name="up" />
          <Icon name="lock" />
        </span>
      )}
      {!held && (state === "recording" || state === "paused") && (
        <button
          type="button"
          className="voice-pause"
          data-testid="voice-pause"
          aria-label={t(state === "paused" ? "chat.resumeRecord" : "chat.pauseRecord")}
          onClick={togglePause}
        >
          <Icon name={state === "paused" ? "play" : "pause"} />
        </button>
      )}
      {draft ? (
        <button
          type="button"
          className="voice-main"
          key="send"
          data-testid="voice-send"
          onPointerDown={(e) => {
            sendPress.current = e.isPrimary && e.button === 0 ? e.currentTarget : null;
          }}
          onPointerCancel={() => {
            sendPress.current = null;
          }}
          onClick={(e) => {
            // The stop gesture may produce a delayed click after MediaRecorder
            // has finalized. Only a new press on this preview may send it.
            // Keyboard and assistive activations use click detail zero.
            const pressed = sendPress.current === e.currentTarget;
            sendPress.current = null;
            if (pressed || e.detail === 0) void submit();
          }}
          aria-label={t(row?.failed ? "comms.retry" : "chat.send")}
          disabled={disabled || state === "sending"}
        >
          {state === "sending" ? (
            "…"
          ) : row?.failed ? (
            <svg
              aria-hidden="true"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 4v6h6M3.4 10a9 9 0 1 1 1.8 8" />
            </svg>
          ) : (
            <IconSend />
          )}
        </button>
      ) : (
        <button
          type="button"
          className="voice-main"
          data-testid={state === "idle" ? "voice-start" : "voice-stop"}
          disabled={disabled || state === "closing"}
          aria-label={t(state === "idle" ? "chat.record" : "chat.recordStop")}
          title={t(state === "idle" ? "chat.record" : "chat.recordStop")}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            startedByPointer.current = state === "idle";
            if (state !== "idle") return;
            if (disabled) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            gesture.current = {
              id: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              start: performance.now(),
            };
            setHeld(true);
            void begin();
          }}
          onPointerMove={(e) => {
            const g = gesture.current;
            if (!g || g.id !== e.pointerId) return;
            const intent = voiceDrag(e.clientX - g.x, e.clientY - g.y);
            setArmed(intent === "cancel");
            if (intent === "lock") {
              setLocked(true);
              gesture.current = null;
              setHeld(false);
            }
          }}
          onLostPointerCapture={(e) => {
            if (gesture.current?.id === e.pointerId) discard();
          }}
          onPointerCancel={(e) => {
            if (gesture.current?.id === e.pointerId) discard();
          }}
          onPointerUp={(e) => {
            if (e.button !== 0 || !e.isPrimary) return;
            const g = gesture.current;
            gesture.current = null;
            setHeld(false);
            setArmed(false);
            if (g) {
              const intent = voiceDrag(e.clientX - g.x, e.clientY - g.y);
              if (intent === "cancel") {
                discard();
                setError("chat.voiceDiscarded");
                return;
              }
              if (intent === "lock") {
                setLocked(true);
                return;
              }
            }
            // Finish on pointerup. A preceding swipe or permission prompt can
            // suppress the synthetic click on mobile browsers.
            if (!startedByPointer.current || (g && performance.now() - g.start > 500)) stop();
          }}
          onClick={(e) => {
            if (e.detail !== 0) return;
            if (state === "idle") void begin();
            else if (state === "recording" || state === "paused") stop();
          }}
        >
          {state === "idle" ? (
            <Icon name="mic" />
          ) : armed ? (
            <Icon name="trash" />
          ) : (
            <span className="voice-stop" />
          )}
        </button>
      )}
    </div>
  );
}
