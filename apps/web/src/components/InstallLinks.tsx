import { useRef, useState, useSyncExternalStore } from "react";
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
  const [release, setRelease] = useState<GithubRelease>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const prompt = useSyncExternalStore(subscribe, () => pending);
  const packaged = isPackagedNativeShell();
  const state = useOfflineReader(!packaged);
  if (packaged) return null;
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
  const apk = files.some(({ platform }) => platform === "Android");

  async function load() {
    if (loading || release) return;
    setLoading(true);
    setFailed(false);
    try {
      setRelease(await fetchLatestGithubRelease());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="install-links">
      <button
        className="install-open"
        type="button"
        aria-haspopup="dialog"
        data-testid="install-open"
        onClick={() => {
          dialog.current?.showModal();
          void load();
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
          {invite && !android && (
            <a className="install-file" href={invite} rel="noreferrer" target="_blank">
              <strong>iPhone · iPad</strong>
              <small>TestFlight</small>
              <Icon name="arrow" />
            </a>
          )}
          {loading && <p role="status">{t("common.loading")}</p>}
          {failed && (
            <p role="status">
              {t("landing.downloadFailed")}{" "}
              <button type="button" className="install-retry" onClick={() => void load()}>
                {t("reader.retry")}
              </button>
            </p>
          )}
          {release && (
            <>
              <h3>
                {t("landing.packages")} <small>{release.tag_name}</small>
              </h3>
              {android && !apk && <p data-testid="install-no-apk">{t("me.apkUnavailable")}</p>}
              {files.map(({ platform, format, file }) => (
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
              ))}
              {apk && <p>{t("landing.installNotes")}</p>}
              {files.some(({ platform }) => platform !== "Android") && (
                <p>{t("landing.desktopNotes")}</p>
              )}
            </>
          )}
          <a
            className="install-release"
            href={releasePage + "/latest"}
            target="_blank"
            rel="noreferrer"
          >
            {t("me.apkReleaseNotes")} <Icon name="arrow" />
          </a>
        </section>
      </dialog>
    </div>
  );
}
