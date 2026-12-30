import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { checkCallSetup, enableAlerts, nativePlatform, openCallSettings } from "../lib/call-alerts";

type Status =
  | Awaited<ReturnType<typeof checkCallSetup>>
  | "pushUnavailable"
  | "notifyEnabled"
  | "notifyUnsupported";

export function CallAlertSetup({ calls, savedCalls }: { calls: boolean; savedCalls?: boolean }) {
  const { t } = useTranslation();
  const native = nativePlatform();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  // Ignore status reads started before a newer permission or registration change.
  const revision = useRef(0);
  useEffect(() => {
    setStatus(null);
    if (!native || !calls) return;
    const refresh = () => {
      if (document.hidden) return;
      const id = ++revision.current;
      void checkCallSetup().then(
        (value) => {
          if (id === revision.current) setStatus(value);
        },
        () => {
          if (id === revision.current) setStatus("pushUnavailable");
        },
      );
    };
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
  }, [native, calls, savedCalls]);

  async function enable() {
    revision.current++;
    setBusy(true);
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
    <div className={native ? "call-alert-setup" : undefined} aria-busy={busy}>
      {status && (
        <p role="status" data-testid="call-alert-status">
          {t(`me.${status}`)}
        </p>
      )}
      <div className="toolbar">
        <button
          type="button"
          disabled={busy}
          className="btn ghost"
          data-testid="me-enable-notifications"
          onClick={() => void enable()}
        >
          {t(status === "callSystemRegistered" ? "me.callRenew" : "me.enableNotifications")}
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
