#!/usr/bin/env bash
# Run from apps/native on a trusted checkout. Transfer only the unsigned APK.
set -euo pipefail
umask 077
tools="${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/35.0.0"
version=$(node -p 'require("./package.json").version')
name="LogosHome-$version-android"
fail() { echo "$1" >&2; exit 1; }
digest() { openssl dgst -sha256 -binary "$1" | od -An -v -tx1 | tr -d ' \n'; }

case "${1:-}" in
  prepare)
    # The runner has the Firebase client configuration, never the offline key.
    out=${2:?Specify an empty staging directory}
    mkdir -p "$out"
    apk="$out/$name-unsigned.apk"
    "$tools/zipalign" -P 16 4 android/app/build/outputs/apk/release/app-release-unsigned.apk "$apk"
    : "${NATIVE_BUILD_NUMBER:?}"
    GITHUB_OUTPUT= REQUIRE_CALL_PUSH=true bash scripts/inspect-apk.sh "$apk"
    hash=$(digest "$apk")
    echo "::notice::Offline signing input $name, build $NATIVE_BUILD_NUMBER, SHA-256 $hash"
    if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
      printf '### Android offline signing input\n\n%s · build %s · commit %s\n\nUnsigned APK SHA-256 `%s`\n' \
        "$name" "$NATIVE_BUILD_NUMBER" "$GITHUB_SHA" "$hash" >> "$GITHUB_STEP_SUMMARY"
    fi
    ;;
  sign)
    [[ $# == 6 ]] || fail "Usage: sign unsigned.apk SHA256 build-number keystore alias"
    [[ "$3" =~ ^[a-f0-9]{64}$ && "$4" =~ ^[1-9][0-9]*$ ]] || fail "Invalid SHA-256 or build number"
    export NATIVE_BUILD_NUMBER="$4" REQUIRE_CALL_PUSH=true
    dest="release/$name.apk"
    mkdir -p release
    [[ ! -e "$dest" && ! -L "$dest" ]] || fail "Move the existing signed output first"
    tmp=$(mktemp -d release/.offline.XXXXXXXX)
    trap 'rm -rf "$tmp"' EXIT
    cp "$2" "$tmp/input.apk"
    [[ $(digest "$tmp/input.apk") == "$3" ]] || fail "Unsigned APK digest mismatch"
    GITHUB_OUTPUT= bash scripts/inspect-apk.sh "$tmp/input.apk"
    if "$tools/apksigner" verify "$tmp/input.apk" &>/dev/null; then fail "Input already signed"; fi

    pin=$(cat android-release.sha256)
    [[ "$pin" =~ ^[0-9a-f]{64}$ ]] || fail "Invalid certificate pin"
    # Prompt only after verifying the transferred file. Never put passwords in argv.
    IFS= read -r -s -p "Keystore password: " store_password
    echo >&2
    export store_password
    keytool -exportcert -keystore "$5" -alias "$6" -storepass:env store_password > "$tmp/cert.der"
    [[ $(digest "$tmp/cert.der") == "$pin" ]] || fail "Keystore certificate does not match the release pin"
    "$tools/apksigner" sign --ks "$5" --ks-key-alias "$6" --ks-pass env:store_password \
      --out "$tmp/signed.apk" "$tmp/input.apk"
    unset store_password
    GITHUB_OUTPUT=/dev/null bash scripts/verify-offline-apk.sh "$tmp/signed.apk"
    ln "$tmp/signed.apk" "$dest"
    echo "Signed APK SHA-256 $(digest "$dest")  $dest"
    ;;
  *) fail "Use prepare or sign" ;;
esac
