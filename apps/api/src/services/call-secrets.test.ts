import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const build = (env: Record<string, string>, check = false) =>
  spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../../scripts/call-secrets.mjs", import.meta.url)),
      ...(check ? ["--check"] : []),
    ],
    {
      env,
      encoding: "utf8",
    },
  );

test("push secret sync does not emit malformed or partial configurations", () => {
  for (const env of [
    { CALL_APNS_KEY: "test-secret" },
    { CALL_FCM_SERVICE_ACCOUNT: "test-secret" },
  ]) {
    const result = build(env);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /test-secret/);
  }
});

test("provider sync includes only configured values and keeps multiline credentials intact", () => {
  const apple = {
    CALL_APNS_KEY: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString(),
    CALL_APNS_TEAM: "ABCD123456",
    CALL_APNS_KEY_ID: "1TEST12345",
  };
  const fcm = {
    CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
      client_email: "test@example.invalid",
      project_id: "local",
      private_key: generateKeyPairSync("rsa", { modulusLength: 2048 })
        .privateKey.export({ type: "pkcs8", format: "pem" })
        .toString(),
    }),
  };
  for (const env of [apple, fcm, { ...apple, ...fcm }]) {
    const result = build({ ...env, EXTRA: "redacted" });
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), env);
  }

  const config = (project_id: string) =>
    JSON.stringify({
      project_info: { project_id, project_number: "123" },
      client: [
        {
          client_info: {
            android_client_info: { package_name: "app.logoshome.shell" },
            mobilesdk_app_id: "1:123:android:abc",
          },
          api_key: [{ current_key: "fixture-secret" }],
        },
      ],
    });
  const valid = {
    ...apple,
    ...fcm,
    FCM_ANDROID_CONFIG: config("local"),
    CALL_APNS_ENV: "production",
  };
  const ok = build(valid, true);
  assert.equal(ok.status, 0);
  assert.doesNotMatch(ok.stdout, /warning|PRIVATE KEY|fixture-secret|example.invalid/);
  for (const invalid of [
    { ...valid, FCM_ANDROID_CONFIG: config("other") },
    { ...valid, CALL_APNS_KEY: JSON.parse(fcm.CALL_FCM_SERVICE_ACCOUNT).private_key },
    { ...valid, CALL_APNS_ENV: "bad" },
    {
      ...valid,
      CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
        ...JSON.parse(fcm.CALL_FCM_SERVICE_ACCOUNT),
        private_key: apple.CALL_APNS_KEY,
      }),
    },
  ]) {
    const rejected = build(invalid, true);
    assert.notEqual(rejected.status, 0);
    assert.doesNotMatch(
      rejected.stderr + rejected.stdout,
      /BEGIN PRIVATE KEY|fixture-secret|example.invalid/,
    );
  }
  assert.match(build({}, true).stdout, /not managed by Actions/);
});
