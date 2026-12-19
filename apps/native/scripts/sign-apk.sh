#!/usr/bin/env bash
# CI: sign the non-debuggable variant. No key files in the artifact tree.
set -euo pipefail
umask 077
src=android/app/build/outputs/apk/release/app-release-unsigned.apk
tools=$(find "$ANDROID_HOME/build-tools" -name apksigner -printf '%h\n' | sort -V | tail -1)
test -x "$tools/apksigner"
version=$(node -p 'require("./package.json").version')
mkdir -p release
dest="release/LogosHome-$version-android.apk"
tmp=$(mktemp -d)
trap 'rm -f "$tmp/key.p12" "$tmp/aligned.apk" "$tmp/resources"; rmdir "$tmp"' EXIT

if [[ -n "${ANDROID_KEYSTORE_BASE64:-}${ANDROID_KEY_ALIAS:-}${ANDROID_STORE_PASSWORD:-}${ANDROID_KEY_PASSWORD:-}" ]]; then
  : "${ANDROID_KEYSTORE_BASE64:?}" "${ANDROID_KEY_ALIAS:?}" "${ANDROID_STORE_PASSWORD:?}"
  export ANDROID_KEY_PASSWORD="${ANDROID_KEY_PASSWORD:-$ANDROID_STORE_PASSWORD}"
  printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$tmp/key.p12"
  echo "Using configured Android signing key"
else
  if [[ ${REQUIRE_RELEASE_KEY:-false} == true ]]; then
    echo "::error::A persistent Android signing key is required for an upgradable release."
    exit 1
  fi
  echo "::warning::Temporary Android signing key. Clean installations only. Back up local data before switching versions."
  export ANDROID_STORE_PASSWORD
  ANDROID_STORE_PASSWORD=$(openssl rand -hex 24)
  export ANDROID_KEY_PASSWORD="$ANDROID_STORE_PASSWORD" ANDROID_KEY_ALIAS=logoshome
  keytool -genkeypair -keystore "$tmp/key.p12" -alias "$ANDROID_KEY_ALIAS" \
    -storepass:env ANDROID_STORE_PASSWORD -keypass:env ANDROID_KEY_PASSWORD \
    -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=LogosHome CI"
fi

"$tools/zipalign" -f -P 16 4 "$src" "$tmp/aligned.apk"
"$tools/apksigner" sign --ks "$tmp/key.p12" --ks-key-alias "$ANDROID_KEY_ALIAS" \
  --ks-pass env:ANDROID_STORE_PASSWORD --key-pass env:ANDROID_KEY_PASSWORD \
  --out "$dest" "$tmp/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs "$dest"
if [[ ${REQUIRE_CALL_PUSH:-false} == true ]]; then
  "$tools/aapt" dump resources "$dest" > "$tmp/resources"
  if ! grep -q 'string/google_app_id' "$tmp/resources"; then
    echo "::error::Firebase resources are missing from the signed APK"
    exit 1
  fi
fi
unzip -tq "$dest" assets/public/index.html assets/public/corpus/cuvs-v1.pack
metadata=$("$tools/aapt" dump badging "$dest")
grep -F "package: name='app.logoshome.shell'" <<< "$metadata"
grep -F "versionName='$version'" <<< "$metadata"
if grep -q 'application-debuggable' <<< "$metadata"; then exit 1; fi
