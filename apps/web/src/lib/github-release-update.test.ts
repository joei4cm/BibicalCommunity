import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isRemoteNewer,
  parseSemverParts,
  pickAndroidApkAsset,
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
