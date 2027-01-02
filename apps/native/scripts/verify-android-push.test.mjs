import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("verify Firebase resources and call components after signing, without printing private data", () => {
  const dir = mkdtempSync(join(tmpdir(), "call-manifest-"));
  try {
    const aapt = join(dir, "aapt");
    writeFileSync(
      aapt,
      '#!/bin/sh\nif [ "$2" = resources ]; then echo "$DATA"; else echo "$MANIFEST"; fi\n',
      { mode: 0o700 },
    );
    const data =
      "string/google_app_id string/google_api_key hidden-value string/gcm_defaultSenderId string/project_id";
    const manifest =
      ".DirectRecovery android.permission.RECEIVE_BOOT_COMPLETED android.intent.action.BOOT_COMPLETED android.intent.action.MY_PACKAGE_REPLACED .DirectService android.permission.FOREGROUND_SERVICE_SPECIAL_USE .CallMessagingService .NativeCallService .IncomingCallActivity com.google.firebase.MESSAGING_EVENT android.permission.USE_FULL_SCREEN_INTENT android.permission.RECORD_AUDIO android.permission.FOREGROUND_SERVICE_MICROPHONE";
    function check(DATA, MANIFEST, required = true) {
      const result = spawnSync(
        "bash",
        [fileURLToPath(new URL("verify-android-push.sh", import.meta.url)), aapt, "demo.apk"],
        {
          env: { PATH: process.env.PATH, DATA, MANIFEST, REQUIRE_CALL_PUSH: String(required) },
          encoding: "utf8",
        },
      );
      assert.doesNotMatch(result.stdout + result.stderr, /hidden-value/);
      return result.status === 0 ? result.stdout.trim() : "failed";
    }
    assert.equal(check(data, manifest), "true");
    assert.equal(check("", manifest.replace(".DirectRecovery", ""), false), "failed");
    assert.equal(check("", manifest), "failed");
    assert.equal(check("", manifest.replace(".CallMessagingService", ""), false), "false");
    assert.equal(check("", manifest.replace(".DirectService", ""), false), "failed");
    assert.equal(check(data.replace("string/project_id", ""), manifest), "failed");
    assert.equal(check(data, manifest.replace(".CallMessagingService", "")), "failed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
