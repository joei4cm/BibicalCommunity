import { useRef, useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { installSpeech, speechLanguage, transcribeVoice } from "../lib/local-speech";

export function VoiceText({ src, disabled }: { src: string; disabled?: boolean }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const cancel = () => {
      current.current?.abort();
      current.current = null;
      setStatus("");
      setText("");
    };
    window.addEventListener("lh:call-start", cancel);
    return () => {
      current.current?.abort();
      window.removeEventListener("lh:call-start", cancel);
    };
  }, [src]);
  async function run() {
    if (text) {
      setText("");
      return;
    }
    if (current.current || disabled) return;
    const controller = new AbortController();
    current.current = controller;
    const lang = speechLanguage(i18n.language);
    setStatus("transcribing");
    try {
      if (status === "speechInstall" && !(await installSpeech(lang)))
        throw new Error("speechUnavailable");
      const result = await transcribeVoice(src, lang, controller.signal);
      if (controller.signal.aborted) return;
      setText(result);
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
        disabled={disabled || status === "transcribing"}
        onClick={() => void run()}
      >
        {t(
          text
            ? "chat.transcriptHide"
            : status === "transcribing"
              ? "chat.transcribing"
              : status === "speechInstall"
                ? "chat.speechInstall"
                : "chat.transcribe",
        )}
      </button>
      {text && (
        <p dir="auto" role="status">
          {text}
        </p>
      )}
      {status && status !== "transcribing" && status !== "speechInstall" && (
        <p role="status">{t("chat." + status)}</p>
      )}
    </div>
  );
}
