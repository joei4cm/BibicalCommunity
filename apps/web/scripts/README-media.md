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

## Browser ICE recovery and Capacitor boundaries

With Vite and the development Worker running, configure a dedicated test coturn with both UDP and TCP listeners. Set `TURN_URIS` to an array containing its UDP URL only to exercise the server's TCP fallback. A browser governed by a proxy-only WebRTC policy also needs a working HTTP CONNECT proxy with access to that TURN endpoint. If the proxy listens locally, set `TURN_TEST_PROXY_PORT` to its port. This option is restricted to loopback and used only by the Playwright process. Leave it unset on a network with direct TURN access.

```sh
TEST_RELAY=1 TEST_RECONNECT=1 TEST_ONE_SIDED=1 TEST_BRIDGE=1 node apps/web/scripts/test-mobile-media.mjs
```

The check inspects each selected local ICE candidate. With a proxy it requires a TCP or TLS relay. It cuts the answerer's signaling connection during audio and both connections during video. After a new ICE username fragment is negotiated on each endpoint, inbound audio bytes and decoded video frames must increase again. For an initial outage drill, make the isolated test relay unavailable for the first three seconds of the audio call, then bring it back. The initial answer watchdog should retry without another incoming ring.

`TEST_BRIDGE=1` runs Capacitor's JS plugin dispatch with simulated Android and iOS callbacks. It exercises push registration, token rotation, delivery after listener suspension, expired and dismissed notifications, delayed output switching, rejection, external devices, and teardown. The push HTTP endpoint is mocked in this mode. Validate the production provider and physical audio paths separately on signed devices.

With `TEST_ONE_SIDED=1` and `TEST_RECONNECT=1`, only the answerer receives a simulated ICE disconnect first. Both endpoints must negotiate fresh ICE credentials on the original sockets and return to the active call timer before testing socket loss. Deploy the Worker with support for the `ice-restart` request before rolling out clients. Only the caller originates a new offer.

Run `VOICE_ONLY=1 node apps/web/scripts/test-mobile-media.mjs` with local Vite and Wrangler to test microphone denial, recording, gesture reversal, locking, preview, upload retry, waveform scrubbing, adjacent playback at shared speed and interruption. This uses Chromium's synthetic microphone, two disposable accounts, and no TURN server.

The voice pass also leaves an active recording, reopens its draft, and drops the first successful message response **after** the local Worker commits it. A retry must reuse the same request ID, recipient envelope and encrypted upload, return the same message ID, and leave exactly two distinct notes in the receiver's timeline for the playback check.

The same run reloads an encrypted take, checks IndexedDB, previews it, queues voice/text/voice while the browser is offline and verifies delivery and cleanup. It also tests the audio track sent to a **mock** on-device speech engine and the missing-language path. Real recognition requires an installed language model on a supported browser, Android 13+ or iOS device. Verify speech accuracy and denied permission on hardware before release. The separate Expo app has no transcription bridge.

Completed takes and offline sends are local to one account, server and membership. Web and Capacitor use AES-GCM with a non-exportable IndexedDB key. Expo keeps encrypted records in SQLite and the key in SecureStore. These records are outside text-draft backup. A normal draft never sends automatically. Explicit offline sends drain in order per conversation when the client is connected. A failed item blocks that conversation until retried or cancelled. A changed audience, membership or expiry setting blocks replay. Do not clear application storage while a send is pending.

The Capacitor apps pre-seal DM and group posts using cached product sessions and a session-specific grant acquired online. In production the Worker requires HANDLE_PEPPER. The OS only receives an exact-body proof, session identifier, ciphertext and routing metadata. Android JobScheduler and iOS background URLSession can upload without a live WebView. Background proof lifetime is 24 hours. The server checks session revocation, expiry, membership, audience, mute and friendship. Returning to chat retries the saved envelope with the same request ID. Channels, disappearing messages and conversations missing a cached session or grant wait for client-side checks. Expo retains its existing foreground queue. OS policies can defer uploads, especially after force quit.

The browser pass simulates the OS sender while the original browser is offline. It verifies rejected changes to the signed body, duplicate receipts and playback on the peer. A 125-second WAV exercises real decoding, segmentation, cancellation and resumption with a mock recognizer. Before release, test both devices offline after establishing the chat, queue two clips and a text, lock the phone, reconnect Wi-Fi and verify order on the peer before reopening. Repeat after logout, confirm no delivery, and verify a held or muted call stays muted during interruption and Bluetooth removal.

The TURN pass also waits for a quality indicator based on real WebRTC statistics. Unit tests exercise high latency, packet loss, jitter and recovery without requiring an impaired connection.

For the encoder recovery check, use a local TURN TCP test proxy that delays
downstream packets by 310 ms while the file `$MEDIA_SHOTS/slow` exists. Set
`TEST_ADAPTIVE=1`, `TEST_RELAY=1`, `TURN_TEST_PROXY_PORT` and a fresh
`MEDIA_SHOTS` directory. The script creates and removes the marker and reads
both senders' WebRTC parameters before and after recovery. Use an isolated
proxy restricted to the test TURN endpoint.
