#!/usr/bin/env bash
# Inspect the actual signed package, including manifest merging and resource shrinking.
# Return only a boolean on stdout. Never print resource values.
set -euo pipefail
aapt=${1:?aapt}
apk=${2:?signed APK}
resources=$("$aapt" dump resources "$apk")
manifest=$("$aapt" dump xmltree "$apk" AndroidManifest.xml)
for entry in .DirectRecovery android.permission.RECEIVE_BOOT_COMPLETED \
    android.intent.action.BOOT_COMPLETED android.intent.action.MY_PACKAGE_REPLACED \
    .DirectService .IncomingCallActivity .NativeCallService \
    android.permission.FOREGROUND_SERVICE_SPECIAL_USE android.permission.USE_FULL_SCREEN_INTENT \
    android.permission.RECORD_AUDIO android.permission.FOREGROUND_SERVICE_MICROPHONE; do
  if ! grep -qF "$entry" <<<"$manifest"; then
    echo "::error::Missing call component or permission $entry in signed APK" >&2
    exit 1
  fi
done
if ! grep -qF 'string/google_app_id' <<<"$resources"; then
  if [[ ${REQUIRE_CALL_PUSH:-false} == true ]]; then
    echo "::error::Firebase configuration missing from signed APK" >&2
    exit 1
  fi
  echo false
  exit 0
fi
for key in gcm_defaultSenderId google_api_key project_id; do
  if ! grep -qF "string/$key" <<<"$resources"; then
    echo "::error::Missing Firebase resource $key in signed APK" >&2
    exit 1
  fi
done
for entry in .CallMessagingService com.google.firebase.MESSAGING_EVENT; do
  if ! grep -qF "$entry" <<<"$manifest"; then
    echo "::error::Missing call component or permission $entry in signed APK" >&2
    exit 1
  fi
done
echo true
