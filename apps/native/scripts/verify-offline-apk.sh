#!/usr/bin/env bash
# Run from apps/native. No key material is needed to verify a published build.
set -euo pipefail
stage="read version"
trap 'echo "::error::Offline APK verification failed at $stage (line $LINENO, exit $?)"' ERR
version=$(node -p 'require("./package.json").version')
apk="${1:-release/LogosHome-$version-android.apk}"
# Match the offline signing toolchain even on runners with preview SDKs.
tools="$ANDROID_HOME/build-tools/35.0.0"
stage="signature verification"
cert=$("$tools/apksigner" verify --print-certs "$apk")
stage="pinned certificate fingerprint"
signer=$(sed -n 's/^Signer #[0-9]* certificate SHA-256 digest: //p' <<<"$cert")
[[ "$signer" =~ ^[0-9a-f]{64}$ && "$signer" == "$(cat android-release.sha256)" ]]
stage="package inspection"
bash scripts/inspect-apk.sh "$apk"
printf 'signer=%s\n' "$signer" >> "$GITHUB_OUTPUT"
