/**
 * Capacitor / packaged Android shell: check GitHub Releases for a newer APK.
 * Web/PWA keeps using service-worker updates (`pwa-update.ts`).
 */

function resolveGithubRepo(): string {
  try {
    const fromEnv = String(import.meta.env.VITE_GITHUB_REPO ?? "").trim();
    if (fromEnv) return fromEnv;
  } catch {
    /* non-vite */
  }
  return "joei4cm/BibicalCommunity";
}

export const releasePage = "https://github.com/" + resolveGithubRepo() + "/releases";
const CHECK_KEY = "lh.apkUpdate.lastCheck";
const DISMISS_KEY = "lh.apkUpdate.dismissedTag";
/** Minimum interval between automatic checks (ms). */
const AUTO_CHECK_MS = 12 * 60 * 60 * 1000;

export type GithubReleaseAsset = {
  name: string;
  browser_download_url: string;
  size: number;
  content_type?: string;
};

export type GithubRelease = {
  tag_name: string;
  name?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  body?: string | null;
  html_url?: string;
  published_at?: string | null;
  assets: GithubReleaseAsset[];
};

export type ApkUpdateInfo = {
  tag: string;
  version: string;
  releaseUrl: string;
  apkUrl: string;
  apkName: string;
  currentVersion: string;
};

export function isCapacitorAndroid(): boolean {
  try {
    const w = window as Window & { Capacitor?: { getPlatform?: () => string } };
    return w.Capacitor?.getPlatform?.() === "android";
  } catch {
    return false;
  }
}

/** True for Capacitor / Electron packaged shells (not browser PWA). */
export function isPackagedNativeShell(): boolean {
  try {
    const w = window as Window & {
      Capacitor?: { getPlatform?: () => string };
      electronAPI?: unknown;
    };
    const platform = w.Capacitor?.getPlatform?.();
    const proto = window.location.protocol;
    return (
      proto === "capacitor:" ||
      proto === "ionic:" ||
      proto === "file:" ||
      platform === "android" ||
      platform === "ios" ||
      Boolean(w.electronAPI)
    );
  } catch {
    return false;
  }
}

export function parseSemverParts(v: string): [number, number, number] {
  const clean = v.trim().replace(/^v/i, "").split("+")[0]!.split("-")[0]!;
  const parts = clean.split(".").map((n) => {
    const x = Number.parseInt(n, 10);
    return Number.isFinite(x) ? x : 0;
  });
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

/** Remote is newer than local (ignores build metadata / prerelease suffix). */
export function isRemoteNewer(remoteTagOrVersion: string, localVersion: string): boolean {
  const a = parseSemverParts(remoteTagOrVersion);
  const b = parseSemverParts(localVersion);
  for (let i = 0; i < 3; i++) {
    if (a[i]! > b[i]!) return true;
    if (a[i]! < b[i]!) return false;
  }
  return false;
}

export const installers = [
  ["Android", "APK", "android.apk"],
  ["Windows", "x64 · EXE", "win-x64-setup.exe"],
  ["macOS", "Apple Silicon · DMG", "mac-arm64.dmg"],
  ["Linux", "x64 · DEB", "linux-amd64.deb"],
] as const;

export function pickInstaller(
  assets: GithubReleaseAsset[],
  tag: string,
  suffix: (typeof installers)[number][2],
  page = releasePage,
): GithubReleaseAsset | null {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) return null;
  const name = `LogosHome-${tag.slice(1)}-${suffix}`;
  return (
    assets.find(
      (asset) =>
        asset?.name === name &&
        Number.isSafeInteger(asset.size) &&
        asset.size > 0 &&
        asset.browser_download_url === `${page}/download/${tag}/${name}`,
    ) ?? null
  );
}

export function pickAndroidApkAsset(assets: GithubReleaseAsset[], tag: string, page = releasePage) {
  return pickInstaller(assets, tag, "android.apk", page);
}

export function testFlightInvite(url: unknown) {
  return typeof url === "string" &&
    /^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]{8}$/.test(url)
    ? url
    : null;
}

export type InstalledApk = { code: number; signer: string; version: string };
export type Installer = {
  platform: string;
  format: string;
  file: GithubReleaseAsset;
  tag: string;
  identity?: InstalledApk;
};

// Release automation derives this marker from the verified signed APK.
// A missing marker is fine for historical downloads but never for an update.
function androidIdentity(release: GithubRelease): InstalledApk | undefined {
  const match = /^<!-- logoshome-android:([1-9]\d{0,9}):([a-f0-9]{64}) -->$/m.exec(
    release.body ?? "",
  );
  if (!match || Number(match[1]) > 2100000000) return;
  return { code: Number(match[1]), signer: match[2]!, version: release.tag_name.slice(1) };
}

export function selectInstallers(releases: GithubRelease[], page = releasePage): Installer[] {
  const stable = releases.filter(
    (r) =>
      r &&
      !r.draft &&
      !r.prerelease &&
      /^v\d+\.\d+\.\d+$/.test(r.tag_name) &&
      Array.isArray(r.assets),
  );
  stable.sort((a, b) =>
    isRemoteNewer(a.tag_name, b.tag_name) ? -1 : isRemoteNewer(b.tag_name, a.tag_name) ? 1 : 0,
  );
  return installers.flatMap(([platform, format, suffix]) => {
    for (const release of stable) {
      const tag = release.tag_name;
      const file = pickInstaller(release.assets, tag, suffix, page);
      if (file)
        return [
          {
            platform,
            format,
            tag,
            file,
            identity: platform === "Android" ? androidIdentity(release) : undefined,
          },
        ];
    }
    return [];
  });
}

async function catalog(url: string, page: string, timeout: number) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout?.(timeout),
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error("release_http_" + res.status);
  const list: GithubRelease[] = await res.json();
  if (!Array.isArray(list)) throw new Error("release_invalid");
  return selectInstallers(list, page);
}

export async function fetchInstallers(repo = resolveGithubRepo(), allowSnapshot = false) {
  const page = "https://github.com/" + repo + "/releases";
  const url = "https://api.github.com/repos/" + repo + "/releases?per_page=30";
  try {
    return await catalog(url, page, allowSnapshot ? 3500 : 8000);
  } catch (error) {
    // Only the website may display the last known good downloads. An old
    // snapshot must not make a manual check report "up to date".
    if (!allowSnapshot) throw error;
    return catalog("/installers.json", page, 3500);
  }
}

export function apkUpdate(apk: Installer, current: InstalledApk, page = releasePage) {
  const remote = apk.identity;
  if (!remote || !current.signer || current.signer !== remote.signer)
    return "incompatible" as const;
  if (!isRemoteNewer(apk.tag, current.version)) return null;
  if (!Number.isSafeInteger(current.code) || current.code < 1 || remote.code <= current.code)
    return "incompatible" as const;
  return {
    tag: apk.tag,
    version: remote.version,
    releaseUrl: page + "/tag/" + apk.tag,
    apkUrl: apk.file.browser_download_url,
    apkName: apk.file.name,
    currentVersion: current.version,
  };
}

let identity: { installed(): Promise<InstalledApk> } | undefined;
export async function checkApkUpdateFromGithub() {
  const apk = (await fetchInstallers()).find((item) => item.platform === "Android");
  if (!apk) return "no-apk" as const;
  const { registerPlugin } = await import("@capacitor/core");
  identity ??= registerPlugin<{ installed(): Promise<InstalledApk> }>("AppIdentity");
  return apkUpdate(apk, await identity.installed());
}

export function shouldAutoCheckApkUpdate(now = Date.now()): boolean {
  if (!isCapacitorAndroid()) return false;
  try {
    const raw = localStorage.getItem(CHECK_KEY);
    const last = raw ? Number(raw) : 0;
    if (!Number.isFinite(last) || last <= 0) return true;
    return now < last || now - last >= AUTO_CHECK_MS;
  } catch {
    return true;
  }
}

export function markApkUpdateChecked(now = Date.now()): void {
  try {
    localStorage.setItem(CHECK_KEY, String(now));
  } catch {
    /* ignore */
  }
}

export function isApkUpdateDismissed(tag: string): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === tag;
  } catch {
    return false;
  }
}

export function dismissApkUpdate(tag: string): void {
  try {
    localStorage.setItem(DISMISS_KEY, tag);
  } catch {
    /* ignore */
  }
}
