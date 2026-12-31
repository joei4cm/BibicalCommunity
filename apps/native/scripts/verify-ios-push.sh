#!/bin/bash
# Run on the exported device app, after Xcode's final signing step.
set -euo pipefail
app="${1:?Pass the path to a signed .app}"
codesign --verify --strict "$app"
bundle=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
configured=$(plutil -extract LogosHomeAPNSEnvironment raw "$app/Info.plist")
entitlements=$(codesign -d --entitlements - "$app" | plutil -convert xml1 -o - -)
signed=$(plutil -extract aps-environment raw - <<<"$entitlements")
team=$(python3 -c 'import plistlib,sys; print(plistlib.loads(sys.stdin.buffer.read()).get("com.apple.developer.team-identifier",""))' <<<"$entitlements")
application=$(plutil -extract application-identifier raw - <<<"$entitlements")
if [[ ! "$team" =~ ^[A-Z0-9]{10}$ || "$application" != "$team.$bundle" ||
      ( -n "${CALL_APNS_TEAM:-}" && "$team" != "$CALL_APNS_TEAM" ) ]]; then
  echo "Check signed application identifier, Apple team and APNs provider team" >&2
  exit 1
fi
if [[ "$signed" != "${2:-$signed}" || "$bundle" != app.logoshome.shell || "$signed" != "$configured" ||
      ! "$signed" =~ ^(production|development)$ ]]; then
  echo "Check bundle identifier, signing profile and CALL_APNS_ENV" >&2
  exit 1
fi
plutil -extract UIBackgroundModes json -o - "$app/Info.plist" | python3 -c 'import json,sys; sys.exit(0 if {"audio","voip"}.issubset(json.load(sys.stdin)) else 1)'
echo "APNs environment matches the signature ($signed)"
