import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { Icon } from "./icons";

export function ChannelJoin({ joined }: { joined: (id: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const [preview, setPreview] = useState<{ title: string; subscriberCount: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function submit() {
    const id = code.trim();
    setError(false);
    setBusy(true);
    try {
      if (!/^convo_[A-Z0-9]{26}$/.test(id)) throw new Error("invalid_code");
      if (preview) {
        await api("/v1/chat/channels/" + id + "/subscribe", { method: "POST" });
        await joined(id);
      } else {
        setPreview(await api("/v1/chat/channels/" + id));
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="channel-join">
      <summary data-testid="channel-join">{t("channel.join")}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          data-testid="channel-code"
          disabled={busy}
          autoCapitalize="none"
          autoCorrect="off"
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setPreview(undefined);
            setError(false);
          }}
          placeholder={t("channel.code")}
          aria-label={t("channel.code")}
        />
        {preview && (
          <strong>
            {preview.title} · {t("channel.subscribers", { count: preview.subscriberCount })}
          </strong>
        )}
        {error && <span role="alert">{t("channel.invalid")}</span>}
        <button
          className="btn"
          disabled={busy || !code.trim()}
          data-testid={preview ? "channel-subscribe" : "channel-preview"}
        >
          {t(preview ? "channel.subscribe" : "channel.preview")}
        </button>
      </form>
    </details>
  );
}

export function ChannelInvite({ id }: { id: string }) {
  const { t } = useTranslation();
  const [result, setResult] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setResult("reader.copied");
    } catch {
      setResult("chat.copyFailed");
    }
  }
  return (
    <div className="channel-invite">
      <small>{t("channel.hint")}</small>
      <input
        readOnly
        aria-label={t("channel.code")}
        value={id}
        onFocus={(e) => e.target.select()}
      />
      <button
        type="button"
        className="btn ghost"
        data-testid="channel-copy"
        onClick={() => void copy()}
      >
        <Icon name="copy" /> {t("channel.copy")}
      </button>
      {result && <span role="status">{t(result)}</span>}
    </div>
  );
}
