import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  fetchLatestGithubRelease,
  isPackagedNativeShell,
  installers,
  pickInstaller,
  testFlightInvite,
  releasePage,
  type GithubRelease,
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
  const [release, setRelease] = useState<GithubRelease>();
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
  const files = release
    ? installers.flatMap(([platform, format, suffix]) => {
        const file = pickInstaller(release.assets, release.tag_name, suffix);
        return file ? [{ platform, format, file }] : [];
      })
    : [];
  const apk = files.find(({ platform }) => platform === "Android");
  const packages = files.filter(({ platform }) => !android || platform !== "Android");
  const [attempt, setAttempt] = useState(0);
  const shouldLoad = open && online && (!ios || showPackages);
  useEffect(() => {
    if (!shouldLoad || release) return;
    let active = true;
    setLoading(true);
    setFailed(false);
    void fetchLatestGithubRelease()
      .then((value) => {
        if (active) setRelease(value);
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
  }, [shouldLoad, release, attempt]);

  if (packaged) return null;

  function download({ platform, format, file }: (typeof files)[number]) {
    return (
      <a
        key={platform}
        className="install-file"
        href={file.browser_download_url}
        rel="noreferrer"
        target="_blank"
      >
        <strong>{platform}</strong>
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
          {online && android && release && (
            <>
              <h3>
                Android <small>{release.tag_name}</small>
              </h3>
              {apk ? (
                <>
                  {download(apk)}
                  <p>{t("landing.installNotes")}</p>
                </>
              ) : (
                <p data-testid="install-no-apk">{t("me.apkUnavailable")}</p>
              )}
            </>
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
          {shouldLoad && loading && <p role="status">{t("common.loading")}</p>}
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
          {online && release && ((!ios && !android) || showPackages) && (
            <>
              {!android && (
                <h3>
                  {t("landing.packages")} <small>{release.tag_name}</small>
                </h3>
              )}
              {packages.map(download)}
              {!android && apk && <p>{t("landing.installNotes")}</p>}
              {packages.some(({ platform }) => platform !== "Android") && (
                <p>{t("landing.desktopNotes")}</p>
              )}
            </>
          )}
          {online && (
            <a
              className="install-release"
              href={releasePage + "/latest"}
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
