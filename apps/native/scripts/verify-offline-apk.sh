#!/usr/bin/env bash
# Run from apps/native. No key material is needed to verify a published build.
set -euo pipefail
stage="read version"
trap 'echo "::error::Offline APK verification failed at $stage (line $LINENO, exit $?)"' ERR
version=$(node -p 'require("./package.json").version')
apk="release/LogosHome-$version-android.apk"
# Match the offline signing toolchain even on runners with preview SDKs.
tools="$ANDROID_HOME/build-tools/35.0.0"
stage="signature verification"
cert=$("$tools/apksigner" verify --print-certs "$apk")
stage="pinned certificate fingerprint"
signer=$(sed -n 's/^Signer #[0-9]* certificate SHA-256 digest: //p' <<<"$cert")
[[ "$signer" =~ ^[0-9a-f]{64}$ && "$signer" == "$(cat android-release.sha256)" ]]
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
stage="Firebase resources"
push=false
resources=$("$tools/aapt" dump resources "$apk")
if grep -qF 'string/google_app_id' <<<"$resources"; then
  push=true
elif [[ ${REQUIRE_CALL_PUSH:-false} == true ]]; then
  echo "::error::Firebase is required by repository policy"
  exit 1
fi
printf 'signer=%s\ncode=%s\npush=%s\n' "$signer" "$code" "$push" >> "$GITHUB_OUTPUT"
