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
