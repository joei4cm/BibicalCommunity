#!/usr/bin/env bash
set -euo pipefail
tools=$1
platform="$ANDROID_HOME/platforms/android-35/android.jar"
work="$RUNNER_TEMP/upgrade-test"
mkdir -p "$work"
javac --release 11 -classpath "$platform" -d "$work" tests-upgrade/UpgradeTest.java
"$tools/d8" --lib "$platform" --min-api 28 --output "$work" "$work"/app/logoshome/upgrade/*.class
"$tools/aapt" package -f -M tests-upgrade/AndroidManifest.xml -I "$platform" -A tests-upgrade/assets -F "$work/test.apk"
(cd "$work" && zip -q test.apk classes.dex)
