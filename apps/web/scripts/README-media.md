# Mobile media checks

Run against local Vite and a development Worker with an isolated D1, R2, and a working TURN service. The scripts confirm the development health response and create two local accounts per run. Configure the Worker with `TURN_URIS` and `TURN_SECRET` matching your test coturn instance. The default STUN-only setup cannot complete calls.

From the repository root, set `CHROMIUM_PATH` if using a system Chromium. `LOCAL_WEB_PORT` defaults to 5173. Set `MEDIA_SHOTS` to an existing directory to save screenshots. `AUDIO_SAMPLE` optionally points to a local WAV fixture. Browser capture uses synthetic devices.

```sh
# Mobile touch controls, actual recorded message upload, download and playback,
# error recovery, incoming call handling and device release
UI_ONLY=1 node apps/web/scripts/test-mobile-media.mjs

# Browser-to-browser audio and video. Requires WebRTC-capable Chromium.
TEST_RELAY=1 node apps/web/scripts/test-mobile-media.mjs

# Alternative transport test on hosts with restricted browser WebRTC.
# Install @roamhq/wrtc in a disposable test directory and use its absolute entry.
RTC_TEST_MODULE=/path/to/node_modules/@roamhq/wrtc/lib/index.js node apps/web/scripts/test-mobile-media.mjs

# Messaging regressions and generated mobile permission manifests
node apps/web/scripts/test-comms-local.mjs
node --test apps/native/scripts/media-permissions.test.mjs
```

The Node test uses the web session implementation, two authenticated signaling sockets and relay-only ICE. It requires decoded video frames and non-silent audio on both endpoints before hangup. The UI-only pass checks device capture and control state without asserting network connectivity.

Before releasing, test real iOS and Android hardware with the production relay across Wi-Fi and cellular, camera switching, Bluetooth routing, interruptions and lock-screen behavior. Expo needs a native build with react-native-webrtc and the app's WebCrypto support. Expo Go cannot provide the complete call stack.

The UI pass supplies two simulated output devices and checks switching, failure feedback and retry. The Node relay pass drops signaling on one or both sides, refuses initial redials, checks that ICE credentials change, then verifies bidirectional media. For a physical relay interruption set `TEST_RELAY_OUTAGE=1` and pause the isolated test relay for five seconds at each initial TURN audio/video log line. The extra assertions require the decoded media counters to stop during the outage.

Run `pnpm --filter @logoshome/web build` followed by `node apps/web/scripts/check-call-push.mjs` to test the built service worker with the app window closed. This uses local Chromium push injection, without contacting push providers. See [deployment and device checks](../../../docs/mobile-calls.md).
