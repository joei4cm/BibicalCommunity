import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const build = (env: Record<string, string>) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../../scripts/call-secrets.mjs", import.meta.url))],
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
    CALL_APNS_KEY: "-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----",
    CALL_APNS_TEAM: "local",
    CALL_APNS_KEY_ID: "test",
  };
  const fcm = {
    CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
      client_email: "test@example.invalid",
      project_id: "local",
      private_key: apple.CALL_APNS_KEY,
    }),
  };
  for (const env of [apple, fcm, { ...apple, ...fcm }]) {
    const result = build({ ...env, EXTRA: "redacted" });
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), env);
  }
});
