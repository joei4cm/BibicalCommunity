#!/bin/bash
# Run on the exported device app, after Xcode's final signing step.
set -euo pipefail
app="${1:?Pass the path to a signed .app}"
codesign --verify --strict "$app"
bundle=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
configured=$(plutil -extract LogosHomeAPNSEnvironment raw "$app/Info.plist")
signed=$(codesign -d --entitlements - "$app" | plutil -extract aps-environment raw -)
if [[ "$signed" != "${2:-$signed}" || "$bundle" != app.logoshome.shell || "$signed" != "$configured" ||
      ! "$signed" =~ ^(production|development)$ ]]; then
  echo "Check bundle identifier, signing profile and CALL_APNS_ENV" >&2
  exit 1
fi
plutil -extract UIBackgroundModes json -o - "$app/Info.plist" | python3 -c 'import json,sys; sys.exit(0 if {"audio","voip"}.issubset(json.load(sys.stdin)) else 1)'
echo "APNs environment matches the signature ($signed)"
