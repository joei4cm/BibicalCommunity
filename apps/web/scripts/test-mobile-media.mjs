import { chromium } from "playwright";
import assert from "node:assert/strict";
import { id, pair } from "./local-chat-pair.mjs";

// Run against isolated local Vite + Wrangler with TURN_URIS pointing at a local coturn.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    ...(process.env.AUDIO_SAMPLE
      ? ["--use-file-for-fake-audio-capture=" + process.env.AUDIO_SAMPLE]
      : []),
  ],
});
const errors = [];
let a, b;
const init = async (p) => {
  await p.addInitScript((relay) => {
    window.peers = [];
    window.inputs = [];
    // Exercise successful output switching and a disconnected destination.
    const list = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
    navigator.mediaDevices.enumerateDevices = async () => [
      ...(await list()),
      { kind: "audiooutput", deviceId: "test-receiver", label: "Earpiece" },
      { kind: "audiooutput", deviceId: "test-speaker", label: "Speaker" },
    ];
    HTMLMediaElement.prototype.setSinkId = async function (id) {
      if (window.routeFailure) throw new DOMException("removed", "NotFoundError");
      window.testOutput = id;
    };
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        super({ ...config, ...(relay ? { iceTransportPolicy: "relay" } : {}) });
        window.peers.push(this);
        this.iceErrors = [];
        this.addEventListener("icecandidateerror", (e) => this.iceErrors.push([e.url, e.errorText]));
      }
    };
    const open = navigator.mediaDevices?.getUserMedia.bind(navigator.mediaDevices);
    if (open)
      navigator.mediaDevices.getUserMedia = async (opts) => {
        const stream = await open(opts);
        window.inputs.push(...stream.getTracks());
        return stream;
      };
  }, process.env.TEST_RELAY === "1");
  p.on("response", (r) => {
    if (r.status() >= 400) console.log("HTTP", r.status(), new URL(r.url()).pathname.split("/").at(-1));
  });
};
const shot = async (p, name) => {
  if (process.env.MEDIA_SHOTS)
    await p.screenshot({ path: process.env.MEDIA_SHOTS + "/" + name + ".png" });
};
async function connect(video) {
  await id(a, video ? "chat-call-video" : "chat-call").click();
  await id(b, "call-accept").waitFor({ timeout: 8500 });
  await shot(b, "incoming");
  await id(b, "call-accept").click();
  for (const p of [a, b]) {
    await id(p, "call-timer").waitFor({ timeout: 12000 });
    await p.waitForFunction(
      async (v) => {
        const stats = [...(await window.peers.at(-1).getStats()).values()];
        return ["audio", ...(v ? ["video"] : [])].every((kind) =>
          stats.some(
            (s) =>
              s.type === "inbound-rtp" &&
              s.kind === kind &&
              s.bytesReceived > 0 &&
              (kind !== "video" || s.framesDecoded > 0),
          ),
        );
      },
      video,
      { timeout: 10000 },
    );
  }
  console.log("both endpoints receiving", video ? "audio and video" : "audio");
}
async function hangup() {
  await id(a, "call-hangup").click();
  for (const p of [a, b]) {
    await id(p, "call-overlay").waitFor({ state: "hidden", timeout: 4000 });
    await p.waitForFunction(() => window.inputs.every((t) => t.readyState === "ended"));
  }
}
try {
  ({ a, b } = await pair(browser, errors, {
    width: 360,
    options: { isMobile: true, hasTouch: true },
    init,
  }));
  await a.waitForTimeout(1200);
  if (process.env.RTC_TEST_MODULE) {
    await (await import("./check-rtc-media.mjs")).checkMedia(a, b);
  } else if (process.env.UI_ONLY) {
    // Deny one request and verify the user can record again without reloading.
    await a.evaluate(() => {
      const original = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = async () => {
        navigator.mediaDevices.getUserMedia = original;
        throw new DOMException("Not allowed", "NotAllowedError");
      };
    });
    await id(a, "voice-start").tap();
    await a.locator(".voice-alert").waitFor();
    await id(a, "voice-start").tap();
    await a.locator(".voice-recorder.recording").waitFor();
    await a.waitForTimeout(1550);
    await shot(a, "recording");
    await id(a, "voice-stop").tap();
    await id(a, "voice-send").waitFor();
    await id(a, "voice-play").click();
    await a.waitForFunction(() => document.querySelector(".voice-player audio")?.currentTime > 0.12);
    await shot(a, "voice-review");
    await a.route("**/v1/media/put/**", (r) => r.abort(), { times: 1 });
    await id(a, "voice-send").tap();
    await a.locator(".voice-alert").waitFor();
    await id(a, "voice-send").tap();
    await id(b, "voice-player").waitFor();
    await id(b, "voice-play").tap();
    await b.waitForFunction(() => document.querySelector(".voice-player audio")?.currentTime > 0.1);
    await b.locator(".voice-speed").tap();
    assert.equal(await b.locator(".voice-player audio").evaluate((el) => el.playbackRate), 1.5);
    await shot(b, "voice-received");
    await id(b, "voice-play").tap();
    assert.equal(await b.locator(".voice-player audio").evaluate((el) => el.paused), true);
    await b.locator(".voice-track input").fill("0.5");
    assert.ok(
      await b.locator(".voice-player audio").evaluate((el) => Math.abs(el.currentTime - 0.5) < 0.12),
    );
    await id(a, "voice-start").tap();
    await a.locator(".voice-recorder.recording").waitFor();
    await id(a, "voice-discard").tap();
    await id(a, "voice-start").waitFor();
    assert.ok(await a.evaluate(() => window.inputs.every((t) => t.readyState === "ended")));
    const rect = await id(a, "voice-start").boundingBox();
    const session = await a.context().newCDPSession(a);
    async function touch(type, dx = 0, dy = 0) {
      await session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: rect.x + 21 + dx, y: rect.y + 21 + dy }],
      });
    }
    await touch("touchStart");
    await a.locator(".voice-recorder.recording").waitFor();
    await touch("touchMove", -112);
    await touch("touchEnd");
    await id(a, "voice-start").waitFor();
    await touch("touchStart");
    await a.locator(".voice-recorder.recording").waitFor();
    await touch("touchMove", 0, -80);
    await touch("touchEnd");
    await a.waitForTimeout(750);
    await a.locator(".voice-recorder.recording").waitFor();
    await id(a, "voice-stop").tap();
    await id(a, "voice-send").waitFor();
    await id(a, "voice-discard").tap();
    await session.detach();
    console.log("mic denial, hold to cancel and slide to lock passed");
    console.log("record, preview, failed upload, retry, playback, speed, discard passed");
    await id(a, "chat-call").tap();
    await id(b, "call-accept").waitFor({ timeout: 10000 });
    await shot(b, "incoming-audio");
    await id(b, "call-hangup").tap();
    await id(a, "call-overlay").waitFor({ state: "hidden", timeout: 4500 });
    await a.waitForFunction(() => window.inputs.every((t) => t.readyState === "ended"));
    await id(a, "chat-call-video").tap();
    await id(b, "call-accept").waitFor();
    await b.locator(".call-status").filter({ hasText: "视频" }).waitFor();
    await shot(b, "incoming-video");
    await id(b, "call-accept").tap();
    for (const p of [a, b]) {
      await id(p, "call-camera").waitFor();
      await id(p, "call-output").tap();
      assert.equal(await p.evaluate(() => window.testOutput), "test-speaker");
      await p.evaluate(() => {
        window.routeFailure = true;
      });
      await id(p, "call-output").tap();
      await p.locator(".call-note[role=alert]").waitFor();
      assert.equal(await id(p, "call-output").getAttribute("aria-pressed"), "true");
      await p.evaluate(() => {
        window.routeFailure = false;
      });
      await id(p, "call-output").tap();
      assert.equal(await p.evaluate(() => window.testOutput), "test-receiver");
      await p.waitForFunction(() => document.querySelector(".call-local")?.videoWidth > 0);
      await id(p, "call-mute").tap();
      assert.ok(
        await p.evaluate(() =>
          window.inputs
            .filter((t) => t.kind === "audio" && t.readyState === "live")
            .every((t) => !t.enabled),
        ),
      );
      await id(p, "call-mute").tap();
      await id(p, "call-camera").tap();
      await p.waitForFunction(() =>
        window.inputs.filter((t) => t.kind === "video").every((t) => t.readyState === "ended"),
      );
      await id(p, "call-camera").tap();
      await p.waitForFunction(() =>
        window.inputs.some((t) => t.kind === "video" && t.readyState === "live"),
      );
      await p.waitForFunction(() => document.querySelector(".call-local")?.videoWidth > 0);
      await shot(p, "video-controls");
      assert.ok(
        await p.evaluate(() =>
          [...document.querySelectorAll(".call-actions button")].every(
            (btn) =>
              btn.getBoundingClientRect().bottom <= innerHeight &&
              btn.getBoundingClientRect().right <= innerWidth,
          ),
        ),
      );
    }
    await hangup();
    await id(a, "chat-call").tap();
    await id(b, "call-accept").waitFor();
    await hangup();
    await a.evaluate(() => {
      const original = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = async (opts) => {
        const stream = await original(opts);
        await new Promise((resolve) => setTimeout(resolve, 600));
        navigator.mediaDevices.getUserMedia = original;
        return stream;
      };
    });
    await id(a, "chat-call").tap();
    await id(a, "call-hangup").tap();
    await a.waitForTimeout(950);
    assert.equal(await id(a, "call-overlay").count(), 0);
    assert.ok(await a.evaluate(() => window.inputs.every((t) => t.readyState === "ended")));
    console.log("incoming, decline, video accept, mute, camera, hangup, capture release passed");
  } else {
    await connect(false);
    await shot(a, "voice-call");
    await hangup();
    await connect(true);
    await hangup();
  }
  assert.deepEqual(errors, []);
} catch (e) {
  for (const p of [a, b])
    if (p && !p.isClosed()) {
      await shot(p, p === a ? "failure-a" : "failure-b");
      console.log(
        await p.evaluate(() => ({
          state: document.querySelector(".call-overlay")?.innerText,
          pcs: window.peers.map((pc) => [
            pc.connectionState,
            pc.iceConnectionState,
            pc.signalingState,
            JSON.stringify(pc.iceErrors),
          ]),
          inputs: window.inputs.map((t) => [t.kind, t.readyState]),
        })),
      );
    }
  console.log(errors);
  throw e;
} finally {
  await browser.close();
}
// wrtc 0.10 may crash on automatic native source finalization during Node
// shutdown. All checks, session cleanup and browser.close must complete first.
if (process.env.RTC_TEST_MODULE) process.exit();
