import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { channelInvitePath, channelInviteToken, type ChannelPreview } from "@logoshome/shared";
import { api } from "../lib/api";
import { MessageDialog } from "./MessageDialog";
import { Icon } from "./icons";

export function ChannelJoin({
  initial = "",
  close,
  joined,
}: {
  initial?: string;
  close?: () => void;
  joined: (id: string) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [value, setValue] = useState(initial);
  const [preview, setPreview] = useState<ChannelPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const token = channelInviteToken(value);
  const lookup = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        setError("channel.invalid");
        return;
      }
      setBusy(true);
      setError("");
      try {
        const data = await api<ChannelPreview>(channelInvitePath, {
          method: "POST",
          body: JSON.stringify({ token }),
          signal,
        });
        if (!signal?.aborted) setPreview(data);
      } catch (e) {
        if (!signal?.aborted)
          setError(
            e instanceof Error && e.message === "invite_invalid"
              ? "channel.invalid"
              : "channel.failed",
          );
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [token],
  );
  useEffect(() => {
    if (!initial || initial !== value) return;
    const controller = new AbortController();
    void lookup(controller.signal);
    return () => controller.abort();
  }, [initial, value, lookup]);
  async function subscribe() {
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      const id =
        preview.id ??
        (
          await api<{ id: string }>(channelInvitePath, {
            method: "POST",
            body: JSON.stringify({ token, apply: true }),
          })
        ).id;
      await joined(id);
    } catch (e) {
      if (e instanceof Error && e.message === "invite_invalid") {
        setPreview(undefined);
        setError("channel.invalid");
      } else setError("channel.failed");
    } finally {
      setBusy(false);
    }
  }
  const form = (
    <form
      className="channel-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void (preview ? subscribe() : lookup());
      }}
    >
      {!preview ? (
        <>
          <p>{t("channel.hint")}</p>
          <input
            autoFocus={!initial}
            data-testid="channel-code"
            disabled={busy}
            autoCapitalize="none"
            spellCheck={false}
            autoCorrect="off"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError("");
            }}
            placeholder={t("channel.code")}
            aria-label={t("channel.code")}
          />
        </>
      ) : (
        <div className="gb-preview" data-testid="channel-card">
          <div className="gb-mark">
            <Icon name="channel" />
          </div>
          <h3>{preview.title}</h3>
          <small>
            {t("channel.private")} · {t("channel.subscribers", { count: preview.subscriberCount })}
          </small>
          <p>{t(preview.id ? "channel.subscribed" : "channel.hint")}</p>
          <small>
            {t("board.expires")} {new Date(preview.expiresAt).toLocaleString(i18n.language)}
          </small>
        </div>
      )}
      {error && <p role="alert">{t(error)}</p>}
      <button
        className="btn im-apply"
        disabled={busy || !value.trim()}
        data-testid={preview ? "channel-subscribe" : "channel-preview"}
      >
        {t(
          busy
            ? "common.loading"
            : preview
              ? preview.id
                ? "channel.open"
                : "channel.subscribe"
              : "channel.preview",
        )}
      </button>
      {preview && !close && (
        <button
          type="button"
          disabled={busy}
          className="btn ghost"
          onClick={() => {
            setPreview(undefined);
            setValue("");
            setError("");
          }}
        >
          {t("msg.cancel")}
        </button>
      )}
    </form>
  );
  return close ? (
    <MessageDialog title={t("channel.join")} busy={busy} close={close}>
      {form}
    </MessageDialog>
  ) : (
    <details className="channel-join">
      <summary data-testid="channel-join">{t("channel.join")}</summary>
      {form}
    </details>
  );
}
