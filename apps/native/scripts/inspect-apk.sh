#!/usr/bin/env bash
# Shared checks for both sides of the offline signing transfer.
set -euo pipefail
trap 'echo "::error::APK inspection failed at $stage (line $LINENO, exit $?)"' ERR
stage="read version"
version=$(node -p 'require("./package.json").version')
apk=${1:?APK path}
tools="$ANDROID_HOME/build-tools/35.0.0"
stage="16 KiB alignment"
"$tools/zipalign" -c -P 16 4 "$apk"
stage="bundled offline assets"
unzip -tq "$apk" assets/public/index.html assets/public/corpus/cuvs-v1.pack assets/public/study/openbible-v1.pack
for pack in ../web/public/study/aquifer-*.pack; do
  unzip -p "$apk" "assets/public/study/${pack##*/}" | cmp - "$pack"
done
stage="package name and version"
meta=$("$tools/aapt" dump badging "$apk")
grep -F "package: name='app.logoshome.shell'" <<<"$meta"
grep -F "versionName='$version'" <<<"$meta"
stage="non-debuggable release"
if grep -q 'application-debuggable' <<<"$meta"; then
  echo "::error::Debuggable APK"
  exit 1
fi
stage="version code"
code=$(sed -n "s/^package: .*versionCode='\\([0-9]*\\)'.*/\\1/p" <<<"$meta")
[[ "$code" =~ ^[1-9][0-9]*$ ]]
if [[ -n ${NATIVE_BUILD_NUMBER:-} ]]; then
  [[ "$code" == "$NATIVE_BUILD_NUMBER" ]] || { echo "Unexpected versionCode" >&2; exit 1; }
fi
stage="Firebase resources"
push=$(bash scripts/verify-android-push.sh "$tools/aapt" "$apk")
if [[ -n ${GITHUB_OUTPUT:-} ]]; then
  printf 'code=%s\npush=%s\n' "$code" "$push" >> "$GITHUB_OUTPUT"
fi
