import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  checkCallSetup,
  inspectCallSetup,
  enableAlerts,
  nativePlatform,
  openCallSettings,
} from "../lib/call-alerts";

type Status =
  | Awaited<ReturnType<typeof checkCallSetup>>
  | "pushUnavailable"
  | "notifyEnabled"
  | "notifyUnsupported";

export function CallAlertSetup({ calls, savedCalls }: { calls: boolean; savedCalls?: boolean }) {
  const { t, i18n } = useTranslation();
  const [delivery, setDelivery] =
    useState<Awaited<ReturnType<typeof inspectCallSetup>>["delivery"]>(null);
  const [checking, setChecking] = useState(false);
  const native = nativePlatform();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  // Ignore status reads started before a newer permission or registration change.
  const revision = useRef(0);
  const refresh = useCallback(() => {
    if (document.hidden) return;
    setChecking(true);
    const id = ++revision.current;
    void inspectCallSetup().then(
      (value) => {
        if (id !== revision.current) return;
        setChecking(false);
        setStatus(value.status);
        setDelivery(value.delivery);
      },
      () => {
        if (id !== revision.current) return;
        setChecking(false);
        setDelivery(null);
        setStatus("pushUnavailable");
      },
    );
  }, []);
  useEffect(() => {
    setChecking(false);
    setStatus(null);
    setDelivery(null);
    if (!native || !calls) return;
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("lh:call-registration", refresh);
    return () => {
      revision.current++;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("lh:call-registration", refresh);
    };
  }, [native, calls, savedCalls, refresh]);

  async function enable() {
    revision.current++;
    setChecking(false);
    setBusy(true);
    setDelivery(null);
    try {
      const result = await enableAlerts(calls);
      revision.current++;
      if (result === "granted") setStatus(native ? "callSystemRegistered" : "notifyEnabled");
      else if (result === "denied") setStatus("notifyDenied");
      else if (result === "unavailable") setStatus("pushUnavailable");
      else if (result === "unsupported" || result === "default") setStatus("notifyUnsupported");
      else setStatus(result);
    } catch {
      setStatus("pushUnavailable");
    } finally {
      setChecking(false);
      setBusy(false);
    }
  }

  if (native && !calls) return null;
  const settings =
    status === "quietCallChannel" || (native === "android" && status === "lockScreenDisabled")
      ? "channel"
      : status === "fullScreenDisabled"
        ? "fullScreen"
        : status === "notifyDenied" || status === "callMicNeeded" || status === "lockScreenDisabled"
          ? "app"
          : null;
  return (
    <div className={native ? "call-alert-setup" : undefined} aria-busy={busy || checking}>
      {status && (
        <p role="status" data-testid="call-alert-status">
          {t(`me.${status}`)}
        </p>
      )}
      {native && (delivery || status === "callSystemRegistered") && (
        <section className="call-delivery" data-testid="call-delivery">
          <div>
            <strong>{t("me.callVerify")}</strong>
            {delivery && (
              <time dateTime={new Date(delivery.at).toISOString()}>
                {new Date(delivery.at).toLocaleString(i18n.language, {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            )}
          </div>
          {delivery && (
            <>
              <ol>
                {(["callDevice", "callSystem", "callAnswerStep", "callMediaStep"] as const).map(
                  (step, i) => (
                    <li key={step} data-done={delivery.stage > i}>
                      {delivery.stage > i && <span aria-hidden="true">✓ </span>}
                      {t("me." + step)}
                    </li>
                  ),
                )}
              </ol>
              <p role="status" className={delivery.stage >= 5 ? "call-flow" : undefined}>
                {delivery.stage >= 5 && <span aria-hidden="true">↕</span>}
                {t("me." + delivery.message)}
              </p>
            </>
          )}
          <small>
            {t(delivery && delivery.stage >= 5 ? "me.callHearHint" : "me.callVerifyHint")}
          </small>
        </section>
      )}
      <div className="toolbar">
        {native && (
          <button
            type="button"
            className="btn ghost"
            disabled={busy || checking}
            data-testid="call-refresh"
            onClick={refresh}
          >
            {t("me.callRefresh")}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          className="btn ghost"
          data-testid="me-enable-notifications"
          onClick={() => void enable()}
        >
          {t(
            status === "callSystemRegistered" || status === "callTokenExpired"
              ? "me.callRenew"
              : "me.enableNotifications",
          )}
        </button>
        {native && settings && (
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            data-testid="call-alert-settings"
            onClick={() =>
              void openCallSettings(settings).catch(() => setStatus("pushUnavailable"))
            }
          >
            {t(settings === "fullScreen" ? "me.callSettings" : "me.appSettings")}
          </button>
        )}
      </div>
    </div>
  );
}
