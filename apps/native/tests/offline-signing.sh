#!/usr/bin/env bash
# Run from apps/native with a Firebase-enabled unsigned build. Keep fixture
# credentials, pin and APK in a disposable copy, outside the release tree.
set -euo pipefail
umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/native"
cp -R scripts package.json android-release.sha256 "$tmp/native/"
ln -s "$PWD/../web" "$tmp/web"
ln -s "$PWD/android" "$tmp/native/android"
cd "$tmp/native"
unset GITHUB_OUTPUT GITHUB_STEP_SUMMARY
bash scripts/offline-signing.sh prepare "$tmp/input"
apk=$(echo "$tmp"/input/*.apk)
hash=$(sha256sum "$apk" | cut -d' ' -f1)
key="$tmp/temporary.p12"
export password
password=$(openssl rand -hex 24)
keytool -genkeypair -alias ci -keystore "$key" -storepass:env password \
  -keyalg RSA -keysize 2048 -validity 2 -dname "CN=Offline signing test"

sign() {
  bash scripts/offline-signing.sh sign "$apk" "$1" "$2" "$key" ci <<<"$password"
}
reject() {
  if sign "$1" "$2" > "$tmp/result" 2>&1; then echo "::error::Expected $3"; exit 1; fi
  grep -F "$3" "$tmp/result"
  test -z "$(find release -name '*.apk' -print)"
}
reject "$(printf '%064d' 0)" "$NATIVE_BUILD_NUMBER" "digest mismatch"
reject "$hash" "$((NATIVE_BUILD_NUMBER + 1))" "Unexpected versionCode"
reject "$hash" "$NATIVE_BUILD_NUMBER" "does not match the release pin"
keytool -exportcert -alias ci -keystore "$key" -storepass:env password |
  sha256sum | cut -d' ' -f1 > android-release.sha256
sign "$hash" "$NATIVE_BUILD_NUMBER"
test -s release/LogosHome-*-android.apk
echo "::notice::Offline Android signing verified with a disposable key and Firebase fixture"
