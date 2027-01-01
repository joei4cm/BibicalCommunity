#!/usr/bin/env bash
# Only run by a manually requested main-branch TestFlight build on a disposable Mac.
set -euo pipefail
umask 077
mode=${1:---verify-only}
[[ "$mode" == --upload || "$mode" == --verify-only ]] || exit 2
: "${IOS_CERTIFICATE_BASE64:?}" "${IOS_CERTIFICATE_PASSWORD:?}" "${IOS_PROFILE_BASE64:?}"
if [[ "$mode" == --upload ]]; then
  : "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}" "${ASC_PRIVATE_KEY:?}"
  [[ "$ASC_KEY_ID" =~ ^[A-Z0-9]{10}$ && "$ASC_ISSUER_ID" =~ ^[A-Fa-f0-9-]{36}$ ]]
fi
dir=$(mktemp -d)
keychain="$dir/signing.keychain-db"
profile=""
original=$(security default-keychain -d user | tr -d '"')
original="${original#"${original%%[![:space:]]*}"}"
cleanup() {
  security list-keychains -d user -s "$original" || true
  security delete-keychain "$keychain" 2>/dev/null || true
  if [[ -n "$profile" ]]; then rm -f "$profile"; fi
  rm -rf "$dir"
}
trap cleanup EXIT
printf '%s' "$IOS_PROFILE_BASE64" | base64 -D > "$dir/profile.mobileprovision"
security cms -D -i "$dir/profile.mobileprovision" > "$dir/profile.plist"
password=$(openssl rand -hex 32)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
printf '%s' "$IOS_CERTIFICATE_BASE64" | base64 -D > "$dir/sign.p12"
security import "$dir/sign.p12" -k "$keychain" -P "$IOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" "$original"
uuid=$(security find-identity -v -p codesigning "$keychain" | python3 scripts/ios-profile.py "$dir")
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profiles"
test ! -e "$profiles/$uuid.mobileprovision"
profile="$profiles/$uuid.mobileprovision"
cp "$dir/profile.mobileprovision" "$profile"

if [[ "$mode" == --upload ]]; then
  mkdir "$dir/private_keys"
  printf '%s' "$ASC_PRIVATE_KEY" > "$dir/private_keys/AuthKey_$ASC_KEY_ID.p8"
fi
unset IOS_CERTIFICATE_BASE64 IOS_CERTIFICATE_PASSWORD IOS_PROFILE_BASE64 ASC_PRIVATE_KEY
xcodebuild -workspace ios/App/App.xcworkspace -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$dir/App.xcarchive" archive
xcodebuild -exportArchive -archivePath "$dir/App.xcarchive" \
  -exportPath "$dir/ipa" -exportOptionsPlist "$dir/export.plist"
files=("$dir"/ipa/*.ipa)
[[ ${#files[@]} == 1 && -f "${files[0]}" ]]
unzip -q "${files[0]}" -d "$dir/unpacked"
bash scripts/verify-ios-push.sh "$dir/unpacked/Payload/App.app" production
if [[ "$mode" == --verify-only ]]; then
  echo "Verified exported device IPA and production APNs. No upload requested."
  exit 0
fi
cd "$dir"
xcrun altool --upload-app --type ios --file "${files[0]}" --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
