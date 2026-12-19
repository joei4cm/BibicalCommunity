import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  fetchLatestGithubRelease,
  isPackagedNativeShell,
  releasePage,
  type GithubRelease,
} from "../lib/github-release-update";
import { Icon } from "./icons";

const platforms = [
  ["Android", "APK", /-android(-debug)?\.apk$/],
  ["Windows", "x64 · EXE", /-win-x64(-setup)?\.exe$/],
  ["macOS", "Apple Silicon · DMG", /-mac-arm64\.dmg$/],
  ["Linux", "x64 · DEB", /-linux-amd64\.deb$/],
] as const;

export function InstallLinks() {
  const { t } = useTranslation();
  const [release, setRelease] = useState<GithubRelease>();
  const [loading, setLoading] = useState(false);
  if (isPackagedNativeShell()) return null;

  async function load() {
    if (loading || release) return;
    setLoading(true);
    try {
      const data = await fetchLatestGithubRelease();
      if (Array.isArray(data.assets)) setRelease(data);
    } catch {
      // The public releases page also works when the API is rate-limited.
    } finally {
      setLoading(false);
    }
  }
  return (
    <details
      className="install-links"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>
        {t("landing.install")} <Icon name="down" />
      </summary>
      <p>{t("landing.installIOS")}</p>
      {loading && <span role="status">{t("common.loading")}</span>}
      {release && (
        <div>
          {platforms.map(([platform, format, pattern]) => {
            const file = release.assets.find(
              (asset) =>
                pattern.test(asset.name) &&
                asset.size > 0 &&
                asset.browser_download_url.startsWith(releasePage + "/download/"),
            );
            if (!file) return null;
            return (
              <a key={platform} href={file.browser_download_url} rel="noreferrer" target="_blank">
                <strong>{platform}</strong>
                <small>{format}</small>
                <Icon name="arrow" />
              </a>
            );
          })}
        </div>
      )}
      <p>{t("landing.installNotes")}</p>
      <a href={releasePage + "/latest"} target="_blank" rel="noreferrer">
        {t("me.apkReleaseNotes")} {release?.tag_name} ↗
      </a>
    </details>
  );
}
