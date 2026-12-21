import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isRemoteNewer,
  selectInstallers,
  apkUpdate,
  parseSemverParts,
  pickAndroidApkAsset,
  pickInstaller,
  testFlightInvite,
  releasePage,
} from "./github-release-update.ts";

test("parseSemverParts strips v and build metadata", () => {
  assert.deepEqual(parseSemverParts("v0.1.11"), [0, 1, 11]);
  assert.deepEqual(parseSemverParts("0.1.11+abc123"), [0, 1, 11]);
});

test("isRemoteNewer compares triples", () => {
  assert.equal(isRemoteNewer("v0.1.12", "0.1.11+dead"), true);
  assert.equal(isRemoteNewer("0.1.11", "0.1.11+dead"), false);
  assert.equal(isRemoteNewer("0.1.10", "0.1.11"), false);
  assert.equal(isRemoteNewer("1.0.0", "0.9.9"), true);
});

test("only the matching non-empty release APK is offered for installation", () => {
  const tag = "v0.1.26";
  const asset = (name: string) => ({
    name,
    browser_download_url: `${releasePage}/download/${tag}/${name}`,
    size: 100,
  });
  const apk = asset("LogosHome-0.1.26-android.apk");
  const invalid = [
    asset("LogosHome-0.1.26-android-debug.apk"),
    asset("LogosHome-0.1.25-android.apk"),
    asset("other.apk"),
    { ...apk, size: 0 },
    { ...apk, browser_download_url: "https://example.com/file.apk" },
    { ...apk, browser_download_url: apk.browser_download_url.replace(tag, "v0.1.25") },
  ];
  assert.equal(pickAndroidApkAsset(invalid, tag), null);
  assert.equal(pickAndroidApkAsset([...invalid, apk], tag), apk);
});

test("installer tiles reject files that do not belong to the displayed version", () => {
  const name = "LogosHome-0.1.26-win-x64-setup.exe";
  const exe = { name, size: 123, browser_download_url: releasePage + "/download/v0.1.26/" + name };
  assert.equal(pickInstaller([exe], "v0.1.26", "win-x64-setup.exe"), exe);
  assert.equal(pickInstaller([exe], "v0.1.27", "win-x64-setup.exe"), null);
  assert.equal(pickInstaller([exe], "v0.1.26", "mac-arm64.dmg"), null);
  assert.equal(
    pickInstaller(
      [{ ...exe, browser_download_url: exe.browser_download_url + ".zip" }],
      "v0.1.26",
      "win-x64-setup.exe",
    ),
    null,
  );
});

test("show only public Apple TestFlight invitations", () => {
  const invite = "https://testflight.apple.com/join/AbCd1234";
  assert.equal(testFlightInvite(invite), invite);
  for (const url of [
    undefined,
    "",
    invite + "?next=example",
    invite.replace(".com/", ".com.example/"),
    "ios-simulator.zip",
    "https://example.com/join/AbCd1234",
  ])
    assert.equal(testFlightInvite(url), null);
});

const signer = "a".repeat(64);
function build(version: string, suffix = "android.apk") {
  const name = "LogosHome-" + version + "-" + suffix;
  return {
    tag_name: "v" + version,
    body: "<!-- logoshome-android:250:" + signer + " -->",
    assets: [
      { name, size: 321, browser_download_url: releasePage + "/download/v" + version + "/" + name },
    ],
  };
}

test("desktop-only and Android-only releases do not mask each other", () => {
  const list = selectInstallers([
    build("0.1.26", "win-x64-setup.exe"),
    build("0.1.25"),
    { ...build("0.1.30"), draft: true },
    { ...build("0.1.29"), prerelease: true },
    build("0.1.27"),
    build("0.1.28", "android-debug.apk"),
    build("0.1.31-rc1"),
    build("0.1.9"),
  ]);
  assert.deepEqual(
    list.map((i) => [i.platform, i.tag]),
    [
      ["Android", "v0.1.27"],
      ["Windows", "v0.1.26"],
    ],
  );
});

test("only newer same-key APKs with a higher Android code are upgrade candidates", () => {
  const current = { version: "0.1.26", code: 249, signer };
  const [apk] = selectInstallers([build("0.1.27")]);
  assert.equal(apkUpdate(apk!, { ...current, version: "0.1.27" }), null);
  assert.equal(apkUpdate(apk!, { ...current, code: 250 }), "incompatible");
  assert.equal(apkUpdate(apk!, { ...current, code: 255 }), "incompatible");
  assert.equal(apkUpdate(apk!, { ...current, signer: "b".repeat(64) }), "incompatible");
  for (const body of [
    null,
    "",
    "<!-- logoshome-android:250:wrong -->",
    "<!-- logoshome-android:2147483648:" + signer + " -->",
  ]) {
    const [legacy] = selectInstallers([{ ...build("0.1.27"), body }]);
    assert.equal(apkUpdate(legacy!, current), "incompatible");
  }
  const result = apkUpdate(apk!, current);
  assert.ok(result && typeof result !== "string");
  assert.equal(result.apkUrl, build("0.1.27").assets[0]!.browser_download_url);
});
