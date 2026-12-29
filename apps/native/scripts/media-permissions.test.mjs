import { it } from "node:test";
import assert from "node:assert/strict";
import { androidPermissions, iosPermissions } from "./media-permissions.mjs";

it("updates generated Android manifests without duplicates or mandatory hardware", () => {
  const xml = androidPermissions(
    '<manifest><uses-permission android:name="android.permission.CAMERA" /></manifest>',
  );
  assert.equal(xml, androidPermissions(xml));
  assert.match(xml, /android\.speech\.RecognitionService/);
  for (const name of ["CAMERA", "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "POST_NOTIFICATIONS"])
    assert.equal(xml.split("android.permission." + name).length, 2);
  assert.equal(xml.split('android:required="false"').length, 3);
});
it("preserves prior iOS descriptions and patches the outer plist dictionary", () => {
  const xml = iosPermissions(
    "<plist><dict><key>NSCameraUsageDescription</key><string>Camera</string><key>Nested</key><dict></dict></dict></plist>",
  );
  assert.equal(xml, iosPermissions(xml));
  assert.match(xml, /NSSpeechRecognitionUsageDescription/);
  assert.equal(xml.split("NSCameraUsageDescription").length, 2);
  assert.match(xml, /<string>audio<\/string>/);
  assert.match(xml, /Camera<\/string>/);
  assert.ok(xml.indexOf("NSMicrophoneUsageDescription") > xml.indexOf("</dict>"));
});
