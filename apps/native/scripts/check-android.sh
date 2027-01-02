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
# sys.boot_completed can precede launcher focus and user storage unlock.
# Keep this disposable AVD awake while the APK is copied and dex-optimized.
adb shell svc power stayon true
adb shell settings put system screen_off_timeout 600000
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$scale" 0
done

wake_avd() {
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell wm dismiss-keyguard
}
wake_avd
component=app.logoshome.shell/.MainActivity
fixture="$RUNNER_TEMP/upgrade/baseline.apk"
check_storage() {
  local result
  result=$(timeout 100s adb shell am instrument -w -e phase "$1" app.logoshome.upgrade/.UpgradeTest)
  echo "$result"
  if ! grep -Fq "upgrade=$2" <<< "$result"; then
    echo "::error::Storage $1 failed: $(tr -d '\r' <<< "$result" | head -c 1000 | tr '\n' ' ')"
    adb logcat -b crash -d -t 30 || true
    exit 1
  fi
  echo "::notice::Android 15 storage $1 passed ($2)"
}
# Only the PR's disposable, offline Android 15 emulator has this test fixture.
# Exercise the signed service via system events without a test receiver in the APK.
await_direct() {
  local pattern=$1 report=""
  for i in {1..40}; do
    report=$(timeout 6 adb shell dumpsys activity service app.logoshome.shell/.DirectService 2>/dev/null | grep 'direct=' || true)
    if grep -Eq "$pattern" <<<"$report"; then
      echo "$report"
      return
    fi
    sleep 1
  done
  echo "::error::Expected $pattern in direct listener state, observed $report"
  exit 1
}

check_direct_recovery() {
  local pkg=app.logoshome.shell before after boot
  adb shell am start -W -n "$component" >/dev/null
  await_direct 'direct=(offline|waiting)'
  adb shell input keyevent KEYCODE_HOME
  sleep 2
  adb shell svc power stayon false
  adb shell dumpsys battery unplug
  adb shell input keyevent KEYCODE_SLEEP
  adb shell dumpsys deviceidle force-idle deep
  await_direct 'direct=sleeping socket=false sleeping=true'
  adb shell dumpsys deviceidle unforce
  adb shell dumpsys battery reset
  wake_avd
  await_direct 'sleeping=false'
  echo "::notice::Android 15 forced deep idle paused the listener and left no socket, wake restored network monitoring"

  # Only terminate our own application PID on the disposable userdebug image.
  # Unlike am force-stop this simulates process loss and preserves START_STICKY.
  before=$(adb shell pidof "$pkg" | tr -d '\r')
  [[ $before =~ ^[1-9][0-9]*$ ]]
  [[ "$ANDROID_SERIAL" == emulator-5554 ]]
  [[ $(adb shell getprop ro.boot.qemu | tr -d '\r') == 1 || $(adb shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]]
  adb shell su 0 kill -9 "$before"
  sleep 2
  await_direct 'direct=(offline|waiting)'
  after=$(adb shell pidof "$pkg" | tr -d '\r')
  [[ -n "$after" && "$after" != "$before" ]]
  echo "::notice::Android 15 sticky listener recovered after process loss without opening MainActivity"

  adb install --no-streaming -r release/*.apk
  await_direct 'direct=(offline|waiting)'
  echo "::notice::Android 15 package replacement restored the opted-in listener"

  boot=$(adb shell cat /proc/sys/kernel/random/boot_id | tr -d '\r')
  adb reboot
  sleep 5
  timeout 100 adb wait-for-device
  for i in {1..120}; do
    if adb shell getprop sys.boot_completed | grep -q 1; then break; fi
    sleep 1
  done
  [[ "$boot" != "$(adb shell cat /proc/sys/kernel/random/boot_id | tr -d '\r')" ]]
  wake_avd
  await_direct 'direct=(offline|waiting)'
  echo "::notice::Android 15 restarted the opted-in listener after reboot and unlock"
  adb shell svc wifi disable
  adb shell svc data disable
  adb shell svc power stayon true
  adb shell am force-stop "$pkg"
  sleep 4
  if adb shell pidof "$pkg" >/dev/null; then
    echo "::error::Listener restarted after explicit force-stop"
    exit 1
  fi
  echo "::notice::Android 15 respected user force-stop"
}

if [[ ${GITHUB_EVENT_NAME:-} == pull_request && $NATIVE_BUILD_NUMBER -gt 1 ]]; then
  test -s "$fixture"
fi
if [[ -f "$fixture" ]]; then
  adb install --no-streaming "$fixture"
  adb install --no-streaming "$RUNNER_TEMP/upgrade/test.apk"
  check_storage seed seeded
  # A clean install would lose this per-app permission on the fresh AVD.
  adb shell pm grant app.logoshome.shell android.permission.POST_NOTIFICATIONS
  adb shell am force-stop app.logoshome.shell
  adb shell svc wifi disable
  adb shell svc data disable
  # A separate cold start with the old APK proves the writes reached disk.
  # Do not reinstall or reseed if the source data was lost before the upgrade.
  check_storage baseline retained
  adb shell am force-stop app.logoshome.shell
fi
if [[ -n ${ANDROID_UPGRADE_FROM:-} ]]; then
  adb install --no-streaming "$ANDROID_UPGRADE_FROM"
  adb shell pm grant app.logoshome.shell android.permission.POST_NOTIFICATIONS
fi
adb install --no-streaming -r release/*.apk
if [[ -f "$fixture" || -n ${ANDROID_UPGRADE_FROM:-} ]]; then
  state=$(adb shell dumpsys package app.logoshome.shell)
  grep -F "versionCode=$NATIVE_BUILD_NUMBER " <<< "$state"
  grep -F "android.permission.POST_NOTIFICATIONS: granted=true" <<< "$state"
fi
if [[ -f "$fixture" ]]; then
  check_storage verify retained
  # PR-only instrumentation. No production signing key, FCM network or exported
  # test receiver. Exercise the installed APK with full-screen permission off.
  adb shell am force-stop app.logoshome.shell
  adb shell appops set app.logoshome.shell USE_FULL_SCREEN_INTENT deny
  adb shell pm grant app.logoshome.shell android.permission.RECORD_AUDIO
  check_storage handoff handed-off
  echo "::notice::Android 15 transferred a ringing foreground call to a private notification and dismissed it"
  check_direct_recovery
  adb shell appops set app.logoshome.shell USE_FULL_SCREEN_INTENT deny
  # Only this disposable emulator has a test PIN. Verify the device really
  # remains locked throughout answer, controls and hangup.
  pin=$((100000 + RANDOM))
  adb shell locksettings set-pin "$pin" >/dev/null
  adb shell settings put secure lock_screen_lock_after_timeout 0
  adb shell input keyevent KEYCODE_SLEEP
  check_storage calls calls-verified
  adb shell locksettings clear --old "$pin" >/dev/null
  echo "::notice::Android 15 direct foreground service, offline check, private lock-screen message, deduplication and stop verified"
  echo "::notice::Android 15 PIN keyguard remained locked through native answer and hangup"
  echo "::notice::Android 15 foreground WebView entered system picture-in-picture via the call plugin"
  adb shell appops set app.logoshome.shell USE_FULL_SCREEN_INTENT default
  echo "::notice::Android 15 screen-off notification, answer, native mute/unmute, hangup, cancellation and opt-out passed"
  echo "::notice::Android 15 offline upgrade preserved reading place, encrypted chat and journal drafts, draft key, and notification grant."
  adb shell am force-stop app.logoshome.shell
fi
wake_avd
adb shell am start -W -n "$component"
pid=$(adb shell pidof app.logoshome.shell | tr -d '\r')
test -n "$pid"
deadline=$((SECONDS + 120))
attempt=0
while (( SECONDS < deadline )); do
  sleep 2
  attempt=$((attempt + 1))
  if [[ "$(adb shell pidof app.logoshome.shell | tr -d '\r')" != "$pid" ]]; then
    echo "::error::Android app died or restarted during launch"
    adb logcat -b crash -d -t 30 || true
    exit 1
  fi
  focus=$(adb shell dumpsys window | grep -m1 'mCurrentFocus=' || true)
  if [[ -n "$focus" && "$focus" != *app.logoshome.shell* ]]; then
    echo "Waiting for app focus ($attempt) $focus"
    if (( attempt % 4 == 0 )); then
      wake_avd
      adb shell am start -W -n "$component"
    fi
    continue
  fi
  # UI Automator may report success even when idle detection failed. Never
  # accept a stale tree, another app's WebView or just a running process.
  dump="/sdcard/launch-$attempt.xml"
  if timeout 15s adb shell uiautomator dump "$dump" > /dev/null &&
    adb exec-out cat "$dump" > "$RUNNER_TEMP/window.xml" &&
    python3 - "$RUNNER_TEMP/window.xml" <<'PYTHON'
import sys
import xml.etree.ElementTree as ET
try:
    tree = ET.parse(sys.argv[1])
except ET.ParseError:
    sys.exit(1)
for view in tree.iter("node"):
    if view.get("package") == "app.logoshome.shell" and view.get("class") == "android.webkit.WebView":
        sys.exit(0)
sys.exit(1)
PYTHON
  then
    echo "Installed and launched the signed release APK with a visible WebView."
    exit 0
  fi
done
echo "::error::No Android WebView after startup. Last focus $focus"
adb shell dumpsys webviewupdate | head -12 || true
adb shell dumpsys activity top | grep -E 'MainActivity|WebView' | tail -12 || true
exit 1
