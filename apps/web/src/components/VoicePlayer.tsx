import { useState, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { VoiceNote } from "../lib/voice-message";
import { formatCallDuration } from "../lib/call-duration";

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
export function VoicePlayer({ src, voice }: { src: string; voice: VoiceNote }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [failed, setFailed] = useState(false);
  const length = voice.durationMs / 1000;
  useEffect(() => {
    const el = ref.current!;
    const pause = () => el.pause();
    window.addEventListener("lh:call-start", pause);
    window.addEventListener("lh:voice-start", pause);
    return () => {
      pause();
      window.removeEventListener("lh:call-start", pause);
      window.removeEventListener("lh:voice-start", pause);
    };
  }, []);
  function toggle() {
    const el = ref.current!;
    if (!el.paused) {
      el.pause();
      return;
    }
    window.dispatchEvent(new Event("lh:voice-start"));
    el.playbackRate = speed;
    setFailed(false);
    void el.play().catch((err) => {
      if (err.name !== "AbortError") setFailed(true);
    });
  }
  return (
    <div className="voice-player" data-testid="voice-player">
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onEnded={() => {
          setPlaying(false);
          setPosition(0);
        }}
        onError={() => setFailed(true)}
      />
      <button
        className="voice-play"
        data-testid="voice-play"
        type="button"
        aria-label={t(playing ? "chat.voicePause" : "chat.voicePlay")}
        onClick={toggle}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <path d={playing ? "M6 4h4v16H6zM14 4h4v16h-4z" : "M6 3v18l15-9z"} />
        </svg>
      </button>
      <div className="voice-track">
        {voice.waveform.length > 0 && <Waveform bars={voice.waveform} progress={position / length} />}
        <input
          type="range"
          min={0}
          max={length}
          step={0.05}
          aria-label={t("chat.voiceSeek")}
          value={Math.min(position, length)}
          onChange={(e) => {
            const value = e.target.valueAsNumber;
            ref.current!.currentTime = value;
            setPosition(value);
          }}
        />
        <time>
          {playing || position > 0 ? formatCallDuration(position) + " / " : ""}
          {formatCallDuration(Math.ceil(length))}
        </time>
      </div>
      <button
        type="button"
        className="voice-speed"
        aria-label={t("chat.voiceSpeed") + " " + speed + "×"}
        onClick={() => {
          const next = speed === 2 ? 1 : speed + 0.5;
          ref.current!.playbackRate = next;
          setSpeed(next);
        }}
      >
        {speed}×
      </button>
      {failed && <span role="alert">{t("chat.voiceError")}</span>}
    </div>
  );
}
