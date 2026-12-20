import { useState } from "react";
import { useTranslation } from "react-i18next";
import { categories, useOfflineReader } from "../lib/use-offline-reader";
import { isPackagedNativeShell } from "../lib/github-release-update";
import { Icon } from "./icons";
import "../styles/offline-library.css";

const icons = { bible: "book", study: "bookmark", devotion: "leaf", app: "globe" } as const;
function size(bytes: number) {
  return bytes < 1e6 ? Math.ceil(bytes / 1000) + " KB" : (bytes / 1e6).toFixed(1) + " MB";
}

export function OfflineLibrary({ library }: { library: ReturnType<typeof useOfflineReader> }) {
  const { t } = useTranslation();
  const { groups, state, online, repair } = library;
  if (!state || !groups) return null;
  const total = categories.reduce((sum, key) => sum + groups[key].bytes, 0);
  const missing = categories.reduce((sum, key) => sum + groups[key].missing, 0);

  return (
    <div className="offline-library" data-testid="offline-library">
      <div className="offline-heading">
        <strong>{t("library.title")}</strong>
        <span>{missing ? t("library.missing", { size: size(missing) }) : size(total)}</span>
      </div>
      <div className="offline-meter" aria-hidden="true">
        {categories.map((key) => (
          <i
            key={key}
            style={{ width: ((groups[key].bytes - groups[key].missing) * 100) / total + "%" }}
          />
        ))}
      </div>
      <ul>
        {categories.map((key) => (
          <li key={key} data-testid={"library-" + key}>
            <Icon name={icons[key]} />
            <span>{t("library." + key)}</span>
            {groups[key].missing ? (
              <strong>{t("library.missing", { size: size(groups[key].missing) })}</strong>
            ) : (
              <span>{size(groups[key].bytes)}</span>
            )}
          </li>
        ))}
      </ul>
      {missing > 0 && (
        <>
          <div className="offline-help" role="status">
            {t(
              !online ? "library.connect" : state === "failed" ? "library.failed" : "library.help",
            )}
          </div>
          <button
            type="button"
            data-testid="offline-repair"
            className="offline-action"
            disabled={!online || state === "repairing"}
            onClick={repair}
          >
            <Icon name="download" />
            {state === "repairing"
              ? t("landing.offline.repairing")
              : t("library.repair", { size: size(missing) })}
          </button>
        </>
      )}
    </div>
  );
}

export function ReaderLibrary() {
  const library = useOfflineReader(!isPackagedNativeShell());
  return <OfflineLibrary library={library} />;
}

// A failed lazy import is cached for this document. Let the user repair the
// missing entry before starting a fresh document at the same passage.
export function ReaderRecovery() {
  const { t } = useTranslation();
  const library = useOfflineReader(!isPackagedNativeShell());
  const [attempted, setAttempted] = useState(false);
  const restored = attempted && library.state === "ready";
  const repair = () => {
    setAttempted(true);
    library.repair();
  };
  return (
    <main className="reader-recovery" data-testid="reader-recovery">
      <Icon name={restored ? "ready" : "book"} />
      <h1 aria-live="polite">{t(restored ? "landing.offline.ready" : "library.unavailable")}</h1>
      <OfflineLibrary library={{ ...library, repair }} />
      <button
        type="button"
        className="offline-action"
        disabled={library.state === "repairing"}
        onClick={() => window.location.reload()}
      >
        {t(restored ? "plans.continueReading" : "reader.retry")}
      </button>
      <a href="/">{t("landing.home")}</a>
    </main>
  );
}
