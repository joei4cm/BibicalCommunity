#!/usr/bin/env bash
# Run the uploaded APK on a fresh GitHub-hosted Linux runner with KVM.
set -Eeuo pipefail
trap 'echo "::error::Android install check failed at line $LINENO (exit $?)"' ERR
api="system-images;android-35;google_apis;x86_64"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
export ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$ANDROID_AVD_HOME"
sudo chown "$(id -u)" /dev/kvm
sdkmanager --install "emulator" "$api" >/dev/null
echo no | avdmanager create avd -n test -k "$api" --device pixel --force
cat >> "$ANDROID_AVD_HOME/test.avd/config.ini" <<'CONFIG'
hw.cpu.ncore=2
hw.ramSize=2048
disk.dataPartition.size=2G
CONFIG

log="$RUNNER_TEMP/emulator.log"
adb start-server
start_emulator() {
  "$ANDROID_HOME/emulator/emulator" -avd test -port 5554 -no-snapshot -no-window \
    -no-audio -no-boot-anim -gpu "$1" -camera-back none -camera-front none > "$log" 2>&1 &
  emulator=$!
}
trap 'kill "$emulator" 2>/dev/null || true' EXIT
export ANDROID_SERIAL=emulator-5554
for renderer in swiftshader off; do
  start_emulator "$renderer"
  for i in {1..100}; do
    if adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1; then break 2; fi
    if ! kill -0 "$emulator" || [[ $i == 100 ]]; then
      tail -25 "$log"
      error=$(grep -Ei 'fatal|error|panic|not found|unsupported|invalid' "$log" | tail -4 || tail -4 "$log")
      echo "::warning::Emulator $renderer failed: $(echo "$error" | tr '\n' ' ' | cut -c1-600)"
      kill "$emulator" 2>/dev/null || true
      wait "$emulator" || true
      if [[ $renderer == off ]]; then exit 1; fi
      break
    fi
    sleep 2
  done
done
adb shell input keyevent 82
adb install --no-streaming -r release/*.apk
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
