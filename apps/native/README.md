# LogosHome native shells (Android / iOS)

Capacitor wrapper around `apps/web/dist`. Bundle id: `app.logoshome.shell`.

Follow the [shared build instructions](../../docs/apps-ci.md), then run on the corresponding host.

```bash
cd apps/native
npm ci
npm test
npm run build:android
npm run build:ios
```

For IDE development use `npm run sync:android` or `npm run sync:ios` before opening the project. Each command creates a missing platform and reapplies icons, version, permissions and the call audio plugin after syncing. Keep changes in the scripts and bridges because CI starts from a clean checkout.

## iOS device / TestFlight (personal Apple Developer)

The Release asset `LogosHome-*-ios-simulator.zip` cannot be installed on a physical iPhone.
For overseas **individual** Developer Program → TestFlight / App Store, follow
[`docs/ios-personal-developer.md`](../../docs/ios-personal-developer.md).

Short path on a Mac:

```bash
VITE_PACKAGED=1 pnpm --filter @logoshome/web build
cd apps/native && npm ci && npm run sync:ios && npx cap open ios
```

Then Archive → Upload to App Store Connect (signing with your personal team).

## Android in-app updates (GitHub Releases)

The Capacitor Android shell checks
`https://api.github.com/repos/joei4cm/BibicalCommunity/releases/latest` for a newer
`LogosHome-*-android*.apk` than the embedded `__APP_VERSION__`.

- Auto banner on launch (at most every 12 hours); dismiss remembers the tag
- **我 → 系统 → 检查更新** forces a check
- Override repo with `VITE_GITHUB_REPO=owner/name` at web build time

Installing the downloaded APK still requires the user to allow “install unknown apps” for the browser/file manager on their device.

See [mobile call setup and device tests](../../docs/mobile-calls.md) for Android FCM, iOS signing and audio routing.

### Safe upgrade checks

For a PR, the Android 15 job builds the same shell twice, first with a lower
version code, then with the candidate code. Both use one disposable signing
key. The emulator grants notifications to the first install, replaces the APK
without an uninstall, verifies the new code and retained permission, then
checks for a visible WebView with Wi-Fi and cellular disabled. This checks
Android replacement semantics only. The fixture is never a release asset.
Test an actual installed version and production certificate separately.

Keep the old installation until you have verified the new one. A different
signing certificate can block replacement. Never uninstall to bypass that
warning. Clients with **Me → System → Draft backup and restore** can save a
passphrase-protected file or copy its encrypted contents. Sign in with the
same account on the same service, verify the backup and confirm the import.
Check the restored drafts before erasing any data. Save keys separately.
This feature covers unsent chat text and unfinished journal drafts. It
excludes private keys, history, unconfirmed sends and saved notes.
An older build without the backup control cannot export drafts this way.

The independent Expo client keeps its own drafts locally. Test cold restart,
lost acknowledgements, switching accounts and full storage before release.
Run the browser transfer regression against a disposable development D1 with
`node apps/web/scripts/test-draft-backup.mjs` and Chromium available.
