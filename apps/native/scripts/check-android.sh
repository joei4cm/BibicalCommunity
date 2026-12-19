#!/usr/bin/env bash
# GitHub-hosted Linux runner with KVM and the Android SDK.
set -euo pipefail
api="system-images;android-35;google_apis;x86_64"
sudo chmod 666 /dev/kvm
sdkmanager --install "emulator" "$api" >/dev/null
echo no | avdmanager create avd -n test -k "$api" --force
"$ANDROID_HOME/emulator/emulator" -avd test -no-snapshot -no-window -noaudio \
  -no-boot-anim -gpu swiftshader_indirect -camera-back none > "$RUNNER_TEMP/emulator.log" 2>&1 &
emulator=$!
trap 'kill "$emulator" || true' EXIT
for i in {1..120}; do
  if adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1; then break; fi
  if ! kill -0 "$emulator" || [[ $i == 120 ]]; then
    tail -25 "$RUNNER_TEMP/emulator.log"
    echo "::error::Emulator did not boot"
    exit 1
  fi
  sleep 2
done
adb shell input keyevent 82
adb install -r release/*.apk
adb shell am start -W -n app.logoshome.shell/.MainActivity
for i in {1..15}; do
  sleep 2
  adb shell pidof app.logoshome.shell
  if adb shell uiautomator dump /sdcard/window.xml >/dev/null &&
    adb shell cat /sdcard/window.xml | grep 'android.webkit.WebView' >/dev/null; then
    echo "Installed and launched the signed release APK with a visible WebView."
    exit 0
  fi
done
echo "::error::No Android WebView after startup"
exit 1
