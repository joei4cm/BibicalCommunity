import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  fetchInstallers,
  isPackagedNativeShell,
  testFlightInvite,
  releasePage,
  type Installer,
} from "../lib/github-release-update";
import { useOfflineReader } from "../lib/use-offline-reader";
import { OfflineLibrary } from "./OfflineLibrary";
import { Icon } from "./icons";

// The browser may offer installation before the user opens the download panel.
// Keep a single, one-use event across navigation between landing and settings.
type InstallPrompt = Event & { prompt(): Promise<unknown> };
let pending: InstallPrompt | null = null;
const listeners = new Set<() => void>();
function setPrompt(prompt: InstallPrompt | null) {
  pending = prompt;
  listeners.forEach((notify) => notify());
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
if (typeof window !== "undefined" && !isPackagedNativeShell()) {
  window.addEventListener("beforeinstallprompt", (event) => {
    if (typeof (event as InstallPrompt).prompt !== "function") return;
    event.preventDefault();
    setPrompt(event as InstallPrompt);
  });
  window.addEventListener("appinstalled", () => setPrompt(null));
}

const invite = testFlightInvite(import.meta.env.VITE_TESTFLIGHT_URL);

export function InstallLinks() {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [showPackages, setShowPackages] = useState(false);
  const [files, setFiles] = useState<Installer[]>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const prompt = useSyncExternalStore(subscribe, () => pending);
  const packaged = isPackagedNativeShell();
  const library = useOfflineReader(!packaged);
  const { state, online } = library;
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgent);
  const installed =
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone);
  const apk = files?.find(({ platform }) => platform === "Android");
  const packages = (files ?? []).filter(({ platform }) => !android || platform !== "Android");
  const [attempt, setAttempt] = useState(0);
  const shouldLoad = open && online && (!ios || showPackages);
  useEffect(() => {
    if (!shouldLoad || files) return;
    let active = true;
    setLoading(true);
    setFailed(false);
    void fetchInstallers(undefined, true)
      .then((value) => {
        if (active) setFiles(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shouldLoad, files, attempt]);

  if (packaged) return null;

  function download({ platform, format, file, tag }: Installer) {
    return (
      <a
        key={platform}
        className="install-file"
        data-testid={"installer-" + platform}
        href={file.browser_download_url}
        rel="noreferrer"
        target="_blank"
      >
        <strong>
          {platform} <span>{tag}</span>
        </strong>
        <small>
          {format} · {Math.ceil(file.size / 1e6)} MB
        </small>
        <Icon name="download" />
      </a>
    );
  }

  return (
    <div className="install-links">
      <button
        className="install-open"
        type="button"
        aria-haspopup="dialog"
        data-testid="install-open"
        onClick={() => {
          library.refresh();
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <Icon name="download" />
        {t("landing.install")}
      </button>
      {state && (
        <span role="status" data-testid={"offline-" + state} className="install-status">
          {state === "ready" && <Icon name="ready" />}
          {t("landing.offline." + state)}
        </span>
      )}
      <dialog
        className="install-dialog"
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-labelledby="install-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <section>
          <header>
            <h2 id="install-title">{t("landing.install")}</h2>
            <button
              aria-label={t("landing.close")}
              type="button"
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" />
            </button>
          </header>
          {online && android && (
            <div className="android-offer">
              {apk ? (
                <>
                  <a
                    className="btn"
                    data-testid="installer-Android"
                    href={apk.file.browser_download_url}
                    rel="noreferrer"
                  >
                    <Icon name="download" />
                    {t("me.apkDownload")}
                  </a>
                  <small>
                    Android · {apk.tag} · {Math.ceil(apk.file.size / 1e6)} MB
                  </small>
                  <p>{t(apk.identity ? "landing.installNotes" : "landing.freshOnly")}</p>
                </>
              ) : files ? (
                <p data-testid="install-no-apk">{t("me.apkUnavailable")}</p>
              ) : (
                loading && <p role="status">{t("common.loading")}</p>
              )}
            </div>
          )}
          <div className="install-guide">
            <img src="/icons/icon-192.png" alt="" width="48" height="48" />
            <div>
              <strong>
                {t("app.name")} · {installed ? t("landing.installed") : t("landing.webApp")}
              </strong>
              {state && <p role="status">{t("landing.offline." + state)}</p>}
            </div>
            {!installed && (
              <>
                {prompt && (
                  <button
                    type="button"
                    className="btn"
                    data-testid="install-web"
                    onClick={() => {
                      setPrompt(null);
                      void prompt.prompt().catch(() => {
                        /* Manual instructions stay visible. */
                      });
                    }}
                  >
                    {t("landing.installWeb")}
                  </button>
                )}
                {!android && <p>{t("landing.installIOS")}</p>}
                {!ios && <p>{t("landing.installAndroid")}</p>}
              </>
            )}
          </div>
          <OfflineLibrary library={library} />
          {invite && !android && (
            <a className="install-file" href={invite} rel="noreferrer" target="_blank">
              <strong>iPhone · iPad</strong>
              <small>TestFlight</small>
              <Icon name="arrow" />
            </a>
          )}
          {online && (ios || android) && (
            <button
              type="button"
              className="install-more"
              aria-expanded={showPackages}
              data-testid="install-more"
              onClick={() => setShowPackages(!showPackages)}
            >
              {t(ios ? "library.devices" : "library.desktop")}
              <Icon name={showPackages ? "up" : "down"} />
            </button>
          )}
          {shouldLoad && !android && loading && <p role="status">{t("common.loading")}</p>}
          {failed && shouldLoad && (
            <p role="status">
              {t("landing.downloadFailed")}{" "}
              <button
                type="button"
                className="install-retry"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {t("reader.retry")}
              </button>
            </p>
          )}
          {!online && <p>{t("library.offline")}</p>}
          {online && files && ((!ios && !android) || showPackages) && (
            <>
              {!android && <h3>{t("landing.packages")}</h3>}
              {packages.map(download)}
              {!android && apk && (
                <p>{t(apk.identity ? "landing.installNotes" : "landing.freshOnly")}</p>
              )}
              {packages.some(({ platform }) => platform !== "Android") && (
                <p>{t("landing.desktopNotes")}</p>
              )}
            </>
          )}
          {online && (
            <a
              className="install-release"
              href={android && apk ? releasePage + "/tag/" + apk.tag : releasePage}
              target="_blank"
              rel="noreferrer"
            >
              {t("me.apkReleaseNotes")} <Icon name="arrow" />
            </a>
          )}
        </section>
      </dialog>
    </div>
  );
}
