import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRelease } from "./check-release.mjs";

const config = (options) => checkRelease({ GITHUB_REF: "refs/heads/main", ...options }, "0.1.27");
const sign = {
  VERIFY_IOS: "true",
  HAS_IOS_CERTIFICATE_BASE64: "true",
  HAS_IOS_CERTIFICATE_PASSWORD: "true",
  HAS_IOS_PROFILE_BASE64: "true",
};
test("mobile credentials are optional for CI and desktop-only builds", () => {
  assert.deepEqual(config({}).errors, []);
  assert.deepEqual(config({ DESKTOP_ONLY: "true", RELEASE_TAG: "v0.1.27" }).errors, []);
  assert.ok(config({ DESKTOP_ONLY: "true", RELEASE_TAG: "v0.1.26" }).errors.length);
});
test("Android release requires signing and an exact version", () => {
  const env = {
    FULL_RELEASE: "true",
    HAS_ANDROID_KEYSTORE_BASE64: "true",
    HAS_ANDROID_STORE_PASSWORD: "true",
    HAS_ANDROID_KEY_ALIAS: "true",
    HAS_ANDROID_CERT_SHA256: "true",
    HAS_FCM_ANDROID_CONFIG: "true",
  };
  assert.deepEqual(config(env).errors, []);
  assert.deepEqual(config({ ...env, HAS_FCM_ANDROID_CONFIG: "false" }).errors, []);
  assert.equal(config(env).tag, "v0.1.27");
  assert.match(
    config({ GITHUB_REF: "refs/tags/v0.1.27" }).errors.join(),
    /ANDROID_KEYSTORE_BASE64/,
  );
  assert.match(
    config({ ...env, HAS_FCM_ANDROID_CONFIG: "false", REQUIRE_CALL_PUSH: "true" }).errors.join(),
    /FCM_ANDROID_CONFIG/,
  );
  assert.ok(config({ ...env, RELEASE_TAG: "v0.1.27-hash" }).errors.length);
  assert.ok(config({ ...env, GITHUB_REF: "refs/tags/v0.1.26" }).errors.length);
});
test("iOS signing alone never needs upload credentials and cannot publish", () => {
  assert.deepEqual(config(sign).errors, []);
  assert.ok(config({ ...sign, GITHUB_REF: "refs/heads/other" }).errors.length);
  assert.ok(config({ ...sign, DESKTOP_ONLY: "true", RELEASE_TAG: "v0.1.27" }).errors.length);
  assert.match(
    config({ ...sign, VERIFY_IOS: "false", UPLOAD_IOS: "true" }).errors.join(),
    /ASC_PRIVATE_KEY/,
  );
  assert.match(config({ ...sign, UPLOAD_IOS: "true" }).errors.join(), /separately/);
});

test("standalone Android publishing checks the pinned key, branch, tag and push policy", () => {
  const env = {
    ANDROID_ONLY: "true",
    RELEASE_TAG: "v0.1.27",
    HAS_ANDROID_KEYSTORE_BASE64: "true",
    HAS_ANDROID_STORE_PASSWORD: "true",
    HAS_ANDROID_KEY_ALIAS: "true",
    HAS_ANDROID_CERT_SHA256: "true",
  };
  assert.deepEqual(config(env).errors, []);
  assert.match(config({ ...env, REQUIRE_CALL_PUSH: "true" }).errors.join(), /FCM_ANDROID_CONFIG/);
  for (const entry of [
    { HAS_ANDROID_CERT_SHA256: "false" },
    { HAS_ANDROID_KEYSTORE_BASE64: "false" },
    { GITHUB_REF: "refs/heads/topic" },
    { RELEASE_TAG: "v0.1.28" },
    { DESKTOP_ONLY: "true" },
    { FULL_RELEASE: "true" },
    { VERIFY_IOS: "true" },
  ])
    assert.ok(config({ ...env, ...entry }).errors.length);
});

test("signed Android device rehearsal requires main, persistent signing without publishing", () => {
  const preview = {
    GITHUB_EVENT_NAME: "workflow_dispatch",
    VERIFY_ANDROID: "true",
    HAS_ANDROID_KEYSTORE_BASE64: "true",
    HAS_ANDROID_STORE_PASSWORD: "true",
    HAS_ANDROID_KEY_ALIAS: "true",
    HAS_ANDROID_CERT_SHA256: "true",
    HAS_FCM_ANDROID_CONFIG: "true",
  };
  assert.deepEqual(config(preview).errors, []);
  assert.deepEqual(config({ ...preview, ...sign }).errors, []);
  for (const invalid of [
    { GITHUB_REF: "refs/heads/feature" },
    { GITHUB_EVENT_NAME: "pull_request" },
    { FULL_RELEASE: "true" },
    { HAS_FCM_ANDROID_CONFIG: "false", REQUIRE_CALL_PUSH: "true" },
    { HAS_ANDROID_CERT_SHA256: "false" },
    { ANDROID_ONLY: "true", RELEASE_TAG: "v0.1.27" },
  ])
    assert.ok(config({ ...preview, ...invalid }).errors.length);
});
