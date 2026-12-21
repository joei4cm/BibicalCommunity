#!/usr/bin/env bash
# Run from apps/native. No key material is needed to verify a published build.
set -euo pipefail
version=$(node -p 'require("./package.json").version')
apk="release/LogosHome-$version-android.apk"
tools=$(find "$ANDROID_HOME/build-tools" -name apksigner -printf '%h\n' | sort -V | tail -1)
cert=$("$tools/apksigner" verify --print-certs "$apk")
signer=$(sed -n 's/^Signer #[0-9]* certificate SHA-256 digest: //p' <<<"$cert")
[[ "$signer" =~ ^[0-9a-f]{64}$ && "$signer" == "$(cat android-release.sha256)" ]]
"$tools/zipalign" -c -P 16 4 "$apk"
unzip -tq "$apk" assets/public/index.html assets/public/corpus/cuvs-v1.pack assets/public/study/openbible-v1.pack
meta=$("$tools/aapt" dump badging "$apk")
grep -F "package: name='app.logoshome.shell'" <<<"$meta"
grep -F "versionName='$version'" <<<"$meta"
if grep -q 'application-debuggable' <<<"$meta"; then exit 1; fi
code=$(sed -n "s/^package: .*versionCode='\\([0-9]*\\)'.*/\\1/p" <<<"$meta")
[[ "$code" =~ ^[1-9][0-9]*$ ]]
push=false
if "$tools/aapt" dump resources "$apk" | grep -F 'string/google_app_id' >/dev/null; then
  push=true
elif [[ ${REQUIRE_CALL_PUSH:-false} == true ]]; then
  echo "::error::Firebase is required by repository policy"
  exit 1
fi
printf 'signer=%s\ncode=%s\npush=%s\n' "$signer" "$code" "$push" >> "$GITHUB_OUTPUT"
