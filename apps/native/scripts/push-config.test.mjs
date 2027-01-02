import { test } from "node:test";
import assert from "node:assert/strict";
import { configureAPNs, validateFirebase, callService } from "./push-config.mjs";
import { iosPermissions } from "./media-permissions.mjs";

test("Firebase must contain the Android client, key and matching sender", () => {
  const fixture = JSON.stringify({
    project_info: { project_number: "123456", project_id: "demo" },
    client: [
      {
        client_info: {
          android_client_info: { package_name: "app.logoshome.shell" },
          mobilesdk_app_id: "1:123456:android:abcd",
        },
        api_key: [{ current_key: "demo" }],
      },
    ],
  });
  validateFirebase(fixture);
  for (const bad of [
    "{",
    "{}",
    fixture.replace("shell", "mobile"),
    fixture.replace(":123456:", ":123:"),
    fixture.replace("current_key", "wrong"),
  ])
    assert.throws(() => validateFirebase(bad), /Firebase/);
});

test("one non-exported FCM handler replaces the Capacitor default", () => {
  const result = callService(
    "<manifest xmlns:android='android'><application></application></manifest>",
  );
  assert.equal(callService(result), result);
  assert.match(result, /OutboxJob"[\s\S]+android.permission.BIND_JOB_SERVICE/);
  assert.match(result, /CallMessagingService" android:exported="false"/);
  assert.match(result, /pushnotifications.MessagingService" tools:node="remove"/);
  assert.equal(result.match(/MESSAGING_EVENT/g).length, 1);
  const direct = callService(result, false);
  assert.doesNotMatch(direct, /firebase|pushnotifications|CallMessagingService/);
  assert.match(direct, /DirectService" android:exported="false"/);
  assert.match(direct, /PROPERTY_SPECIAL_USE_FGS_SUBTYPE/);
  assert.match(direct, /DirectRecovery" android:exported="false"/);
  assert.equal(direct.match(/action.BOOT_COMPLETED/g).length, 1);
  assert.match(direct, /action.MY_PACKAGE_REPLACED/);
  assert.doesNotMatch(direct, /LOCKED_BOOT_COMPLETED|directBootAware/);
  assert.equal(callService(direct, false), direct);
  assert.equal(callService(direct, true).match(/MESSAGING_EVENT/g).length, 1);
});

test("APNs builds can switch environments and opt out without losing other capabilities", () => {
  const original = {
    project: "INFOPLIST_FILE = App/Info.plist;",
    info: iosPermissions(
      "<plist><dict><key>UIBackgroundModes</key><array><string>fetch</string></array></dict></plist>",
    ),
    entitlements: "<plist><dict><key>other</key><true/></dict></plist>",
  };
  assert.throws(() => configureAPNs(original, "prod"), /CALL_APNS_ENV/);
  const debug = configureAPNs(original, "development");
  assert.deepEqual(configureAPNs(debug, "development"), debug);
  const release = configureAPNs(debug, "production");
  assert.match(release.info, /fetch.*audio/);
  for (const xml of [release.info, release.entitlements]) {
    assert.match(xml, /production/);
    assert.doesNotMatch(xml, /development/);
  }
  const disabled = configureAPNs(release);
  assert.equal(disabled.entitlements, original.entitlements);
  assert.equal(disabled.info, original.info);
});
