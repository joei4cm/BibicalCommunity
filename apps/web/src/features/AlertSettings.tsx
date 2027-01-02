import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, getApiBase, getToken } from "../lib/api";
import { deviceCallsStopped } from "../lib/auth-session";
import { capabilities, nativePlatform, openCallSettings } from "../lib/call-alerts";
import { loadNotifyPrefs } from "../lib/notify";
import { CallAlertSetup } from "./CallAlertSetup";

const path = "/v1/calls/direct";
const audio = async () => (await import("../lib/call-output")).callAudio();

export async function disableDirectMessages(keepCalls: boolean) {
  const { plugin } = await audio();
  if (!(await plugin.available()).directState) return;
  if (keepCalls) await plugin.directMessagesOff?.();
  else await plugin.stopDirect?.();
}

type Settings = {
  calls: boolean;
  messages: boolean;
  savedCalls?: boolean;
  savedMessages?: boolean;
};
type Device = Awaited<ReturnType<typeof capabilities>>;

function powerGuide(manufacturer = "") {
  if (/xiaomi|redmi|poco/i.test(manufacturer)) return "directXiaomi";
  if (/huawei|honor/i.test(manufacturer)) return "directHuawei";
  if (/oppo|oneplus|realme/i.test(manufacturer)) return "directOppo";
  if (/vivo|iqoo/i.test(manufacturer)) return "directVivo";
  return "directGeneric";
}

export function AlertSettings(props: Settings) {
  const android = nativePlatform() === "android";
  const { t } = useTranslation();
  const { calls, messages, savedCalls, savedMessages } = props;
  const [device, setDevice] = useState<Device>();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState("");
  const generation = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = device?.directState;
  const enabled = !!state && state !== "off";
  useEffect(() => {
    if (!android) return;
    let active = true;
    const read = () => {
      if (document.hidden) return;
      void capabilities()
        .then((info) => {
          if (active) setDevice(info);
        })
        .catch(() => {});
    };
    read();
    // Native snapshot only, never poll the server to keep a connection alive.
    const timer = enabled ? window.setInterval(read, 3000) : undefined;
    document.addEventListener("visibilitychange", read);
    window.addEventListener("focus", read);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener("focus", read);
    };
  }, [android, enabled, calls, messages]);

  useEffect(() => {
    generation.current++;
    setChecking(false);
    setResult("");
  }, [state, calls, messages]);

  async function check() {
    const id = ++generation.current;
    setChecking(true);
    setResult("");
    try {
      const { plugin } = await audio();
      const reply = await plugin.checkDirect?.();
      if (id === generation.current && reply)
        setResult(t("me.directProbe_" + reply.state, { ms: reply.millis }));
    } catch {
      if (id === generation.current) setResult(t("me.directProbe_unsupported"));
    } finally {
      if (id === generation.current) setChecking(false);
    }
  }

  async function setRestore(enabled: boolean) {
    const previous = device;
    setDevice((info) => info && { ...info, directRestore: enabled });
    setBusy(true);
    setError("");
    try {
      const { plugin } = await audio();
      await plugin.setDirectRestore?.({ enabled });
      const updated = await plugin.available();
      if (updated.directRestore !== enabled) throw Error();
      setDevice(updated);
    } catch {
      setDevice(previous);
      setError("directError");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(start: boolean) {
    generation.current++;
    setChecking(false);
    setResult("");
    const session = getToken();
    const base = getApiBase();
    const current = () => !!session && getToken() === session && base === getApiBase();
    const matches = () => {
      const prefs = loadNotifyPrefs();
      return current() && prefs.notifyCalls === calls && prefs.notifyMessages === messages;
    };
    setBusy(true);
    setError("");
    try {
      await deviceCallsStopped();
      const { plugin } = await audio();
      if (!current()) return;
      if (!start) {
        await plugin.stopDirect?.();
        if (current()) await api(path, { method: "DELETE" });
        return;
      }
      if (!matches() || !plugin.prepareDirect || !plugin.startDirect) throw Error();
      let { destination } = await plugin.prepareDirect({ base });
      if (!matches()) return;
      const key = calls
        ? (await plugin.prepareCalls?.({ base, prompt: true }))?.callKeyHash
        : undefined;
      if (calls && !key && !messages) {
        setError("callMicNeeded");
        return;
      }
      if (!matches()) return;
      const register = () =>
        api(path, {
          method: "POST",
          body: JSON.stringify({ destination, callKeyHash: key, messages }),
        });
      try {
        await register();
      } catch (error) {
        // A restored listener may still belong to a previous login. Rotate
        // locally without removing the other session's registration.
        if (!(error instanceof Error) || error.message !== "direct_in_use" || !matches())
          throw error;
        await plugin.stopDirect?.();
        if (!matches()) return;
        ({ destination } = await plugin.prepareDirect({ base }));
        if (!matches()) return;
        await register();
      }
      if (!matches()) return;
      await plugin.startDirect({ destination, calls: !!key, messages });
    } catch {
      if (current()) setError("directError");
    } finally {
      setDevice(await capabilities().catch(() => undefined));
      setBusy(false);
    }
  }
  const provider = <CallAlertSetup calls={calls} savedCalls={savedCalls} />;
  if (!android || !state || !device) return provider;
  const unsaved = (calls && savedCalls === false) || (messages && savedMessages === false);
  const changed = messages !== device.directMessages || calls !== device.directCalls;
  const issue =
    device.notifications === false || (enabled && calls && device.blocked)
      ? "notifyDenied"
      : enabled && calls && device.microphone === false
        ? device.directMessages && !device.directCalls
          ? "directMessagesOnly"
          : "callMicNeeded"
        : enabled && calls && device.lockScreenDisabled
          ? "lockScreenDisabled"
          : enabled && calls && device.quietChannel
            ? "quietCallChannel"
            : enabled && calls && device.fullScreen === false
              ? "fullScreenDisabled"
              : "";
  const target =
    issue === "fullScreenDisabled"
      ? "fullScreen"
      : issue === "quietCallChannel" || issue === "lockScreenDisabled"
        ? "channel"
        : "app";
  return (
    <>
      <section
        className="call-alert-setup direct-alerts"
        data-testid="direct-alerts"
        aria-busy={busy}
      >
        <header>
          <strong>{t("me.directTitle")}</strong>
          <span role="status" data-state={state}>
            {t("me.direct_" + state)}
          </span>
        </header>
        <p>{t("me.directHint")}</p>
        {unsaved && <p>{t("me.directSave")}</p>}
        {error && <p role="alert">{t("me." + error)}</p>}
        {issue && <p>{t("me." + issue)}</p>}
        {device.restricted && <p>{t("me.directRestricted")}</p>}
        {state === "sleeping" && <p>{t("me.directSleepHelp")}</p>}
        {enabled && device.directRestore !== undefined && (
          <label className="check-row direct-restore">
            <input
              type="checkbox"
              data-testid="direct-restore"
              checked={device.directRestore}
              disabled={busy}
              onChange={(event) => void setRestore(event.target.checked)}
            />
            {t("me.directRestore")}
          </label>
        )}
        {enabled && (
          <div className="direct-health">
            <button
              type="button"
              data-testid="direct-check"
              disabled={busy || checking || state === "sleeping"}
              onClick={() => void check()}
            >
              <svg
                width="17"
                height="17"
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <path d="M2 12h5l3-8 4 16 3-8h5" />
              </svg>
              {t(checking ? "me.directChecking" : "me.directCheck")}
            </button>
            <span data-testid="direct-result" role="status">
              {result}
            </span>
          </div>
        )}
        <div className="toolbar">
          {(calls || messages) && (!enabled || changed) && (
            <button
              className="btn"
              type="button"
              data-testid="direct-start"
              disabled={busy || unsaved}
              onClick={() => void toggle(true)}
            >
              {t(enabled ? "me.directApply" : "me.directEnable")}
            </button>
          )}
          {enabled && (
            <button
              className="btn ghost"
              type="button"
              data-testid="direct-stop"
              disabled={busy}
              onClick={() => void toggle(false)}
            >
              {t("me.directStop")}
            </button>
          )}
          <button
            className="btn ghost"
            type="button"
            onClick={() => void openCallSettings(target).catch(() => setError("directError"))}
          >
            {t(target === "fullScreen" ? "me.callSettings" : "me.appSettings")}
          </button>
        </div>
        <details>
          <summary>{t("me.directGuide")}</summary>
          {device.batteryExempt === undefined ? (
            <p>{t("me.directPower")}</p>
          ) : (
            <>
              {device.powerSave && <p>{t("me.directSaver")}</p>}
              <p>{t("me." + powerGuide(device.manufacturer))}</p>
              <p>{t(device.batteryExempt ? "me.directExempt" : "me.directOptimized")}</p>
              <p>{t("me.directForceStop")}</p>
              {!device.batteryExempt && (
                <button
                  className="btn ghost"
                  type="button"
                  data-testid="direct-power"
                  onClick={() =>
                    void openCallSettings("battery").catch(() => setError("directError"))
                  }
                >
                  {t("me.directBattery")}
                </button>
              )}
            </>
          )}
        </details>
      </section>
      {device.push && provider}
    </>
  );
}
