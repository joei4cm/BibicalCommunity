# Galilee native shells (Android / iOS)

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

The website and Capacitor shell look through the 30 most recent GitHub releases
for each platform independently. Desktop-only releases cannot hide the APK.
The deployed website has a static fallback if GitHub rate-limits the visitor.
The shell requires live data and compares the installed certificate, version
name and Android version code with the signed release metadata. Missing or
mismatched metadata never results in an upgrade prompt.

- Automatic checks run on launch, reconnect and resume, at most every 12 hours after success.
- **我 → 系统 → 检查更新** forces a check.
- Override the repository with `VITE_GITHUB_REPO=owner/name` at web build time.

### Publishing a signed Android build

Use the original release keystore if one exists. The temporary v0.1.25
certificate cannot be recovered from the APK. Keep encrypted backups of the
keystore offline and keep recovery credentials separate. Never commit them.
For a new signing lineage use Android Studio or JDK keytool outside the repository.

Set the Actions secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`,
`ANDROID_STORE_PASSWORD` and, if different, `ANDROID_KEY_PASSWORD`.
Set the **variable** `ANDROID_CERT_SHA256` to the 64 hex digits of the intended
signing certificate without colons. Confirm it against an installed release
using `apksigner verify --print-certs` or obtain the public fingerprint with
`keytool -exportcert -alias ALIAS -keystore PATH | sha256sum`.
A signing mismatch fails the job. PR validation uses only a disposable key.

For APK-only publication, run Package on main with `publish_android=true` and
`release_tag=vX.Y.Z` matching the synchronized packages. Use a new tag and a
higher version code than the previous release. This mode discloses missing
Firebase support unless push is required, in which case publication fails.
Android 8+ builds without Firebase support user-enabled direct alerts.
Set `REQUIRE_CALL_PUSH=true` only to mandate the optional provider. Preserve the generated HTML comment
in the release notes. It carries the verified public certificate fingerprint
and Android version code used by the update check. Redeploy Pages after a
release to refresh the rate-limit fallback. Verify the public download with
`node apps/web/scripts/check-android-download.mjs https://logoshome-web.pages.dev/`.

Installing the downloaded APK still requires the user to allow “install unknown apps” for the browser/file manager on their device.

See [mobile call setup and device tests](../../docs/mobile-calls.md) for Android FCM, iOS signing and audio routing.

### Safe upgrade checks

For a PR, the Android 15 job builds the same shell twice, first with a lower
version code, then with the candidate code. Both use one disposable signing
key. Separate test instrumentation seeds a reading position, two encrypted
drafts and a non-exportable IndexedDB key in the first WebView. The emulator
grants notifications, disables connectivity, replaces the APK without an
uninstall and verifies the new code, retained permission, reading position
and successful decryption of both drafts. The test APK is never signed with
the release key or distributed on GitHub Releases.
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

### Galilee artwork

The website and launcher icons share the four paths in `apps/web/src/components/galilee.json`.
After `npm ci` in `apps/native`, run `node scripts/generate-app-icons.mjs` from the repository root
to refresh the checked-in PWA, desktop and Expo assets. Capacitor sync generates the Android and iOS
sizes, splash screens and display names. Keep the existing app IDs, URL schemes and
`LogosHome-<version>-...` download filenames for installed clients.
