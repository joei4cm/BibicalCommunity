import { VoiceText } from "./VoiceText";
import { nextVoiceRate, voiceFraction, type VoiceSlot } from "@logoshome/shared";
import { useState, useRef, useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { VoiceNote } from "../lib/voice-message";
import { formatCallDuration } from "../lib/call-duration";

// Keep a single speed across voice notes for this listening session.
let playbackRate = 1;
function subscribe(listener: () => void) {
  window.addEventListener("lh:voice-speed", listener);
  return () => window.removeEventListener("lh:voice-speed", listener);
}

export function Waveform({ bars, progress = 1 }: { bars: number[]; progress?: number }) {
  return (
    <span className="voice-wave" aria-hidden>
      {bars.map((v, i) => (
        <i
          key={i}
          style={{ height: Math.max(12, v) + "%", opacity: i < progress * bars.length ? 1 : 0.35 }}
        />
      ))}
    </span>
  );
}
export function VoicePlayer({
  src,
  voice,
  slot,
  disabled,
}: {
  src: string;
  voice: VoiceNote;
  slot?: VoiceSlot;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const speed = useSyncExternalStore(subscribe, () => playbackRate);
  const drag = useRef<{ pointer: number; resume: boolean } | null>(null);
  const [seeking, setSeeking] = useState(false);
  useEffect(() => {
    if (ref.current) ref.current.playbackRate = speed;
  }, [speed]);
  const [failed, setFailed] = useState(false);
  const length = voice.durationMs / 1000;
  const queue = slot?.queue;
  const id = slot?.id;
  function pause() {
    if (id) queue?.pause(id);
    if (drag.current) drag.current.resume = false;
    ref.current?.pause();
  }
  function play(continued = false) {
    const el = ref.current;
    if (!el || disabled || (continued && document.hidden)) return;
    window.dispatchEvent(new Event("lh:voice-start"));
    if (id) queue?.start(id);
    if (el.error) el.load();
    if (continued || el.ended) el.currentTime = 0;
    el.playbackRate = playbackRate;
    setFailed(false);
    void el.play().catch((err) => {
      if (err.name !== "AbortError") {
        if (id) queue?.pause(id);
        setFailed(true);
      }
    });
  }
  useEffect(() => {
    const el = ref.current!;
    if (disabled) pause();
    const unregister = id && !disabled ? queue?.register(id, () => play(true)) : undefined;
    const hide = () => {
      if (document.hidden) pause();
    };
    window.addEventListener("lh:call-start", pause);
    window.addEventListener("lh:voice-start", pause);
    document.addEventListener("visibilitychange", hide);
    return () => {
      unregister?.();
      el.pause();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("lh:call-start", pause);
      window.removeEventListener("lh:voice-start", pause);
    };
  }, [queue, id, disabled]);
  function point(e: React.PointerEvent<HTMLInputElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return voiceFraction(e.clientX - rect.left, rect.width) * length;
  }
  function finishSeek(e: React.PointerEvent<HTMLInputElement>, cancelled = false) {
    const motion = drag.current;
    if (!motion || motion.pointer !== e.pointerId) return;
    drag.current = null;
    const el = ref.current!;
    if (!cancelled) el.currentTime = point(e);
    setPosition(el.currentTime);
    setSeeking(false);
    if (motion.resume) play();
  }
  return (
    <div
      className="voice-player"
      data-testid="voice-player"
      data-seeking={seeking || undefined}
      data-playing={playing || undefined}
    >
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          if (!drag.current && !e.currentTarget.ended) setPosition(e.currentTarget.currentTime);
        }}
        onEnded={() => {
          setPlaying(false);
          setPosition(0);
          if (!disabled && slot && !drag.current) slot.queue.finish(slot.id, slot.next);
        }}
        onError={() => setFailed(true)}
      />
      <button
        className="voice-play"
        data-testid="voice-play"
        type="button"
        aria-label={t(playing ? "chat.voicePause" : "chat.voicePlay")}
        disabled={disabled}
        onClick={() => (ref.current?.paused ? play() : pause())}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <path d={playing ? "M6 4h4v16H6zM14 4h4v16h-4z" : "M6 3v18l15-9z"} />
        </svg>
      </button>
      <div className="voice-track">
        {voice.waveform.length > 0 && (
          <Waveform bars={voice.waveform} progress={position / length} />
        )}
        <input
          type="range"
          min={0}
          max={length}
          step={0.05}
          aria-label={t("chat.voiceSeek")}
          aria-valuetext={
            formatCallDuration(position) + " / " + formatCallDuration(Math.ceil(length))
          }
          disabled={disabled}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            const el = ref.current!;
            drag.current = { pointer: e.pointerId, resume: !el.paused };
            el.pause();
            e.currentTarget.setPointerCapture(e.pointerId);
            setPosition(point(e));
            setSeeking(true);
          }}
          onPointerMove={(e) => {
            if (drag.current?.pointer === e.pointerId) setPosition(point(e));
          }}
          onPointerUp={(e) => finishSeek(e)}
          onPointerCancel={(e) => finishSeek(e, true)}
          onLostPointerCapture={(e) => finishSeek(e, true)}
          value={Math.min(position, length)}
          onChange={(e) => {
            if (drag.current) return;
            const value = e.target.valueAsNumber;
            ref.current!.currentTime = value;
            setPosition(value);
          }}
        />
        <time>
          {playing || seeking || position > 0 ? formatCallDuration(position) + " / " : ""}
          {formatCallDuration(Math.ceil(length))}
        </time>
      </div>
      <button
        type="button"
        className="voice-speed"
        data-testid="voice-speed"
        aria-label={t("chat.voiceSpeed") + " " + speed + "×"}
        onClick={() => {
          playbackRate = nextVoiceRate(speed);
          window.dispatchEvent(new Event("lh:voice-speed"));
        }}
      >
        {speed}×
      </button>
      {failed && <span role="alert">{t("chat.voiceError")}</span>}
      {slot && !failed && <VoiceText key={src} src={src} disabled={disabled} />}
    </div>
  );
}
