import { refineReferences } from "../lib/mandarin";
import type { SpeechProgress } from "../lib/speech-segments";
import { useRef, useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { installSpeech, speechLanguage, transcribeVoice } from "../lib/local-speech";

export function VoiceText({ src, disabled }: { src: string; disabled?: boolean }) {
  const { t, i18n } = useTranslation();
  const [progress, setProgress] = useState<SpeechProgress>();
  const text = progress?.words.filter(Boolean).join("\n") ?? "";

  const [original, setOriginal] = useState(false);
  const refined = speechLanguage(i18n.language) === "zh-CN" ? refineReferences(text) : text;
  const [status, setStatus] = useState("");
  const running = status === "transcribing";
  const complete = progress && progress.done === progress.total;
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const cancel = () => {
      current.current?.abort();
      current.current = null;
      setStatus("");
      setOriginal(false);
      setProgress(undefined);
    };
    window.addEventListener("lh:call-start", cancel);
    return () => {
      current.current?.abort();
      window.removeEventListener("lh:call-start", cancel);
    };
  }, [src]);
  async function run() {
    if (current.current) {
      current.current.abort();
      current.current = null;
      setStatus("");
      return;
    }
    if (text && complete) {
      setOriginal(false);
      setProgress(undefined);
      return;
    }
    if (disabled) return;
    const controller = new AbortController();
    current.current = controller;
    const lang = speechLanguage(i18n.language);
    setStatus("transcribing");
    try {
      if (status === "speechInstall" && !(await installSpeech(lang)))
        throw new Error("speechUnavailable");
      const result = await transcribeVoice(
        src,
        lang,
        controller.signal,
        (value) => {
          if (!controller.signal.aborted) setProgress(value);
        },
        complete ? [] : progress?.words,
      );
      if (controller.signal.aborted) return;

      setStatus(result ? "" : "speechEmpty");
    } catch (e) {
      if (controller.signal.aborted) return;
      const code = e instanceof Error ? e.message : "";
      setStatus(
        ["speechInstall", "speechLong", "speechEmpty"].includes(code) ? code : "speechUnavailable",
      );
    } finally {
      if (current.current === controller) current.current = null;
    }
  }
  return (
    <div className="voice-text">
      <button
        type="button"
        data-testid="voice-text"
        aria-expanded={!!text}
        disabled={disabled && !running}
        onClick={() => void run()}
      >
        {t(
          running
            ? "chat.speechStop"
            : text && complete
              ? "chat.transcriptHide"
              : progress?.done && !complete
                ? "chat.speechContinue"
                : status === "speechInstall"
                  ? "chat.speechInstall"
                  : "chat.transcribe",
        )}
      </button>
      {running && (
        <span role="status">
          {" "}
          {t("chat.transcribing")}{" "}
          {progress ? Math.min(progress.done + 1, progress.total) + "/" + progress.total : ""}
        </span>
      )}
      {text && (
        <p dir="auto" role="status" style={{ whiteSpace: "pre-wrap" }}>
          {original ? text : refined}
        </p>
      )}
      {refined !== text && (
        <button type="button" data-testid="voice-original" onClick={() => setOriginal(!original)}>
          {t(original ? "chat.speechCorrected" : "chat.speechOriginal")}
        </button>
      )}
      {status && status !== "transcribing" && status !== "speechInstall" && (
        <p role="status">{t("chat." + status)}</p>
      )}
    </div>
  );
}
