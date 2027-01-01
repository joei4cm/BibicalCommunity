import {
  installBridge,
  suspendListener,
  deliverAlert,
  verifyRoutes,
  verifyRegistration,
} from "./check-call-bridge.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { id, pair } from "./local-chat-pair.mjs";

// Run against isolated local Vite + Wrangler with TURN_URIS pointing at a local coturn.
const proxyPort = Number(process.env.TURN_TEST_PROXY_PORT);
if (process.env.TURN_TEST_PROXY_PORT)
  assert.ok(Number.isInteger(proxyPort) && proxyPort > 0 && proxyPort <= 65535);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: [
    ...(proxyPort ? ["--proxy-server=http://127.0.0.1:" + proxyPort] : []),
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    ...(process.env.AUDIO_SAMPLE
      ? ["--use-file-for-fake-audio-capture=" + process.env.AUDIO_SAMPLE]
      : []),
  ],
});
const errors = [];
let a, b;
const testBridge = process.env.TEST_BRIDGE === "1";
let firstDevice = true;
const init = async (p) => {
  if (testBridge) {
    await installBridge(p, firstDevice ? "android" : "ios");
    firstDevice = false;
  }
  await p.addInitScript((relay) => {
    window.peers = [];
    window.callSockets = [];
    window.WebSocket = class extends WebSocket {
      constructor(url, protocols) {
        const u = new URL(url);
        if (u.searchParams.has("listen") && window.shell?.suspended) throw new Error("offline");
        super(url, protocols);
        if (u.searchParams.has("listen") && window.shell) {
          window.shell.listeners.push(this);
          window.shell.room = u.searchParams.get("conversationId");
        }
        if (u.pathname.endsWith("/ws") && !u.searchParams.has("listen"))
          window.callSockets.push(this);
      }
    };
    window.inputs = [];
    window.takes = [];
    window.MediaRecorder = class extends MediaRecorder {
      constructor(...args) {
        super(...args);
        const take = { type: args[1]?.mimeType, size: 0, stopped: false };
        window.takes.push(take);
        this.addEventListener("dataavailable", (e) => {
          take.size += e.data.size;
        });
        this.addEventListener("stop", () => {
          take.stopped = true;
        });
      }
    };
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
        this.addEventListener("icecandidateerror", (e) =>
          this.iceErrors.push([e.url, e.errorText]),
        );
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
    if (r.status() >= 400)
      console.log("HTTP", r.status(), new URL(r.url()).pathname.split("/").at(-1));
  });
};
const shot = async (p, name) => {
  if (process.env.MEDIA_SHOTS)
    await p.screenshot({ path: process.env.MEDIA_SHOTS + "/" + name + ".png" });
};
async function connect(video) {
  if (testBridge) {
    if (video) [a, b] = [b, a];
    await suspendListener(b);
    await a.evaluate(() => (window.shell.resets = 0));
  }
  await id(a, video ? "chat-call-video" : "chat-call").click();
  if (testBridge) {
    await a.waitForFunction(() => window.callSockets.at(-1)?.readyState === 1);
    await deliverAlert(b);
  }
  await id(b, "call-accept").waitFor({ timeout: 8500 });
  await shot(b, video ? "incoming-video" : "incoming-audio");
  await id(b, "call-accept").click();
  for (const p of [a, b]) await p.evaluate(() => (window.previous = undefined));
  await received(video);
  await id(a, "call-quality").waitFor({ timeout: 12000 });
  await shot(a, video ? "connected-video" : "connected-audio");
  if (video && process.env.TEST_ADAPTIVE && process.env.MEDIA_SHOTS) {
    const fs = await import("node:fs");
    const slow = process.env.MEDIA_SHOTS + "/slow";
    const verifyCaps = async (poor) => {
      await a.waitForFunction(
        (poor) => {
          const senders = window.peers.at(-1).getSenders();
          const cap = (kind) =>
            senders.find((s) => s.track?.kind === kind).getParameters().encodings[0].maxBitrate;
          return poor
            ? cap("audio") === 20000 && cap("video") === 220000
            : cap("audio") == null && cap("video") == null;
        },
        poor,
        { timeout: 45000 },
      );
      console.log(
        "sender caps",
        await a.evaluate(() =>
          window.peers
            .at(-1)
            .getSenders()
            .map((s) => s.getParameters().encodings[0]),
        ),
      );
    };
    fs.writeFileSync(slow, "slow", { flag: "wx" });
    try {
      await verifyCaps(true);
      await shot(a, "weak-adapted");
    } finally {
      fs.unlinkSync(slow);
    }
    await verifyCaps(false);
  }
  if (testBridge) {
    await b.waitForFunction(() => window.shell.removed === 1);
    await Promise.all([a, b].map((p) => verifyRoutes(p, video)));
    console.log("Capacitor mock push, delayed audio route, failure and headset passed");
    if (video) {
      const { checkNativePicture } = await import("./check-call-picture.mjs");
      await Promise.all([a, b].map(checkNativePicture));
      console.log("Android privacy cover and iOS video presentation bridge simulations passed");
    }
  }
  if (process.env.TEST_RECONNECT) {
    const endpoints = [a, b];
    if (process.env.TEST_ONE_SIDED) {
      // Only the answerer reports ICE trouble. Both real signal sockets stay open.
      for (const p of endpoints)
        await p.evaluate(() => {
          window.signal = window.callSockets.at(-1);
          window.initialIce = window.peers
            .at(-1)
            .localDescription.sdp.match(/^a=ice-ufrag:(.*)$/m)[1];
        });
      await b.evaluate(() => {
        const pc = window.peers.at(-1);
        Object.defineProperty(pc, "iceConnectionState", {
          configurable: true,
          value: "disconnected",
        });
        pc.dispatchEvent(new Event("iceconnectionstatechange"));
        delete pc.iceConnectionState;
      });
      for (const p of endpoints) {
        await p.waitForFunction(
          () => {
            const pc = window.peers.at(-1);
            return (
              pc.connectionState === "connected" &&
              pc.signalingState === "stable" &&
              pc.localDescription.sdp.match(/^a=ice-ufrag:(.*)$/m)[1] !== window.initialIce
            );
          },
          undefined,
          { timeout: 10000 },
        );
        await id(p, "call-timer").waitFor({ timeout: 6000 });
        assert.ok(await p.evaluate(() => window.signal === window.callSockets.at(-1)));
      }
      console.log("Answerer-only ICE recovery kept signaling alive");
    }
    for (const p of endpoints) {
      await p.evaluate(() => {
        window.oldDescription = window.peers.at(-1).localDescription.sdp;
        window.oldSocket = window.callSockets.at(-1);
      });
    }
    await id(a, "call-size").tap();
    await a.locator(".call-compact").waitFor();
    await Promise.all(
      (video ? endpoints : [b]).map((p) => p.evaluate(() => window.oldSocket.close())),
    );
    for (const p of endpoints) {
      await p.waitForFunction(() => {
        const pc = window.peers.at(-1);
        const ufrag = (sdp) => /^a=ice-ufrag:(.*)$/m.exec(sdp)?.[1];
        return (
          pc.connectionState === "connected" &&
          pc.signalingState === "stable" &&
          ufrag(window.oldDescription) !== ufrag(pc.localDescription.sdp)
        );
      });
      await p.evaluate(async () => {
        const stats = [...(await window.peers.at(-1).getStats()).values()];
        window.previous = Object.fromEntries(
          stats
            .filter((s) => s.type === "inbound-rtp")
            .map((s) => [s.id, s.kind === "video" ? s.framesDecoded : s.bytesReceived]),
        );
      });
    }
    await id(a, "call-size").tap();
    await received(video);
    console.log("ICE restart and media recovery passed");
  }
}
async function received(video) {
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
              (kind === "video" ? s.framesDecoded : s.bytesReceived) >
                (window.previous?.[s.id] ?? 0),
          ),
        );
      },
      video,
      { timeout: 10000 },
    );
    await p.waitForFunction(
      (video) => {
        const audio = document.querySelector(".call-remote-audio");
        const display = document.querySelector(".call-remote");
        return (
          audio &&
          !audio.paused &&
          !audio.muted &&
          audio.currentTime > 0.45 &&
          (!video ||
            (display &&
              !display.paused &&
              display.videoWidth > 0 &&
              display.currentTime > 0.45 &&
              getComputedStyle(display).opacity === "1"))
        );
      },
      video,
      { timeout: 6500 },
    );
    if (video)
      await p.locator(".call-remote").evaluate(
        (el) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("No remote frame presented")), 4000);
            el.requestVideoFrameCallback(() => {
              clearTimeout(timer);
              resolve(true);
            });
          }),
      );
  }
  if (process.env.TEST_ENERGY) {
    for (const page of [a, b]) {
      await page.waitForFunction(async () => {
        const report = await window.peers.at(-1).getStats();
        const audio = [...report.values()].filter(s => s.kind === "audio");
        const tx = audio.find(s => s.type === "outbound-rtp");
        const rx = audio.find(s => s.type === "inbound-rtp");
        const src = report.get(tx.mediaSourceId);
        if (!src || !rx) return false;
        const values = [tx.packetsSent, rx.packetsReceived, src.totalAudioEnergy, rx.totalAudioEnergy];
        const key = [tx.id,rx.id,src.id].join("/");
        const old = window.energy;
        if (!old || old.key !== key) {
          window.energy = {key,values};
          return false;
        }
        if (!values.every((v,i) => v > old.values[i])) return false;
        window.energy = null;
        return true;
      }, undefined, {polling:300,timeout:9000});
    }
    console.log("Both peers increased audio RTP and microphone/remote energy on stable tracks");
  }
  if (process.env.TEST_RELAY === "1") {
    for (const p of [a, b]) {
      const candidate = await p.evaluate(async () => {
        const stats = await window.peers.at(-1).getStats();
        const pair = [...stats.values()].find(
          (s) => s.type === "transport" && s.selectedCandidatePairId,
        );
        const local = stats.get(stats.get(pair.selectedCandidatePairId).localCandidateId);
        return [local.candidateType, local.relayProtocol];
      });
      assert.equal(candidate[0], "relay");
      if (proxyPort) assert.ok(["tcp", "tls"].includes(candidate[1]));
      console.log("selected transport", ...candidate);
    }
  }
  console.log("both endpoints receiving", video ? "audio and video" : "audio");
}
async function hangup() {
  await id(a, "call-hangup").click();
  if (testBridge) for (const p of [a, b]) await p.waitForFunction(() => window.shell.resets === 1);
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
  if (testBridge) {
    await Promise.all([a, b].map(verifyRegistration));
    console.log("Android and iOS simulated registration and token rotation passed");
  }
  if (process.env.RTC_TEST_MODULE) {
    await (await import("./check-rtc-media.mjs")).checkMedia(a, b);
  } else if (process.env.PICTURE_ONLY) {
    await connect(true);
    await (await import("./check-call-picture.mjs")).checkCallPicture(a, shot);
    await hangup();
  } else if (process.env.UI_ONLY || process.env.VOICE_ONLY) {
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
    await a.waitForTimeout(750);
    await id(a, "voice-pause").tap();
    await a.locator(".voice-recorder.paused").waitFor();
    const pausedAt = await a.locator(".voice-live time").innerText();
    assert.equal(await a.evaluate(() => window.inputs.at(-1).enabled), false);
    await a.waitForTimeout(1120);
    assert.equal(await a.locator(".voice-live time").innerText(), pausedAt);
    await shot(a, "paused");
    await id(a, "voice-pause").tap();
    await a.locator(".voice-recorder.recording").waitFor();
    assert.equal(await a.evaluate(() => window.inputs.at(-1).enabled), true);
    await a.waitForTimeout(800);
    await shot(a, "recording");
    const beforePreview = [];
    const watchUpload = (req) => {
      if (req.url().endsWith("/v1/media/upload-url")) beforePreview.push(req.url());
    };
    a.on("request", watchUpload);
    await id(a, "voice-stop").tap();
    await id(a, "voice-send").waitFor();
    // Reproduce the compatibility click delivered after the stop pointerup.
    await id(a, "voice-send").dispatchEvent("click", { detail: 1 });
    await a.locator(".voice-recorder.preview [data-testid=voice-play]").click();
    await a.waitForFunction(
      () => document.querySelector(".voice-player audio")?.currentTime > 0.12,
    );
    assert.equal(beforePreview.length, 0);
    a.off("request", watchUpload);
    await shot(a, "voice-review");
    await id(a, "chat-back-list").tap();
    await a.locator(".convo-row-preview").filter({ hasText: "草稿 · 语音消息" }).waitFor();
    await shot(a, "voice-draft");
    await a.locator(".convo-row").first().tap();
    await id(a, "voice-send").waitFor();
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
      await b
        .locator(".voice-player audio")
        .evaluate((el) => Math.abs(el.currentTime - 0.5) < 0.12),
    );
    const track = await b.locator(".voice-track input").boundingBox();
    const scrub = await b.context().newCDPSession(b);
    for (const [type, fraction] of [
      ["touchStart", 0.08],
      ["touchMove", 0.6],
      ["touchMove", 0.85],
      ["touchEnd", 0],
    ]) {
      await scrub.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd" ? [] : [{ x: track.x + fraction * track.width, y: track.y + 10 }],
      });
    }
    await scrub.detach();
    assert.equal(await id(b, "reply-draft").count(), 0);
    assert.ok(await b.locator(".voice-player audio").evaluate((el) => el.currentTime > 0.85));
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
    await a.locator(".voice-recorder[data-cancel=true]").waitFor();
    await shot(a, "voice-cancel");
    await touch("touchMove", -12);
    await a.locator(".voice-recorder[data-cancel=true]").waitFor({ state: "hidden" });
    await touch("touchMove", -112);
    await a.locator(".voice-recorder[data-cancel=true]").waitFor();
    await touch("touchEnd");
    await id(a, "voice-start").waitFor();
    await touch("touchStart");
    await a.locator(".voice-recorder.recording").waitFor();
    await touch("touchMove", -75, -110);
    await a.locator(".voice-recorder[data-locked=true]").waitFor();
    await touch("touchEnd");
    // Wait for a complete second on the recorder clock and actual encoded
    // bytes. An input stream can be live before the encoder emits audio.
    async function recorded() {
      await a.waitForFunction(
        () =>
          window.takes.at(-1)?.size > 0 &&
          document.querySelector(".voice-live time")?.textContent !== "0:00",
      );
    }
    await recorded();
    await a.locator(".voice-recorder.recording").waitFor();
    await a.locator(".voice-recorder[data-locked=true]").waitFor();
    await shot(a, "voice-locked");
    // After a flick Chromium can omit the compatibility click on the back
    // button. Reproduce that even on browsers that normally deliver it.
    await id(a, "chat-back-list").evaluate((button) => {
      button.addEventListener("click", (event) => event.stopPropagation(), { once: true });
    });
    // Leaving a live take must stop the mic and save the late recorder event.
    await id(a, "chat-back-list").tap();
    await id(a, "chat-back-list").waitFor({ state: "hidden" });
    await a.waitForFunction(() => window.takes.at(-1)?.stopped);
    await a.locator(".convo-row-preview .draft-label").waitFor();
    assert.ok(await a.evaluate(() => window.inputs.every((t) => t.readyState === "ended")));
    await a.locator(".convo-row").first().tap();
    await session.detach();
    let uploads = 0;
    const attempts = [];
    const receipts = [];
    a.on("request", (req) => {
      if (req.method() === "PUT" && req.url().includes("/v1/media/put/")) uploads++;
    });
    await a.route("**/v1/chat/conversations/*/messages", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      attempts.push(route.request().postDataJSON());
      const response = await route.fetch();
      receipts.push((await response.json()).id);
      if (attempts.length === 1) return route.abort();
      return route.fulfill({ response });
    });
    await id(a, "voice-send").tap();
    await a.locator(".voice-alert").filter({ hasText: "发送未确认" }).waitFor();
    await shot(a, "voice-retry");
    await id(a, "chat-back-list").tap();
    await a.locator(".convo-row").first().tap();
    await id(a, "voice-send").tap();
    await id(a, "voice-start").waitFor();
    assert.equal(uploads, 1);
    assert.equal(attempts.length, 2);
    assert.ok(attempts[0].requestId && receipts[0]);
    assert.deepEqual(attempts[0], attempts[1]);
    assert.equal(receipts[0], receipts[1]);
    await id(b, "voice-player").nth(1).waitFor();
    assert.equal(await id(b, "voice-player").count(), 2);
    await a.unroute("**/v1/chat/conversations/*/messages");
    console.log(
      "voice drafts survive navigation, one upload and receipt after a lost acknowledgement",
    );
    // Continuous playback intentionally pauses for a hidden document.
    await b.bringToFront();
    await b.locator(".voice-track input").first().fill("0");
    await id(b, "voice-play").first().tap();
    await b.waitForFunction(
      () => document.querySelectorAll(".voice-player audio")[1].currentTime > 0.04,
    );
    const audios = b.locator(".voice-player audio");
    assert.equal(await audios.first().evaluate((el) => el.ended), true);
    assert.equal(await audios.nth(1).evaluate((el) => el.playbackRate), 1.5);
    await shot(b, "voice-continuous");
    await b.waitForFunction(() => document.querySelectorAll(".voice-player audio")[1].ended);
    await id(b, "voice-speed").last().tap();
    assert.equal(await audios.first().evaluate((el) => el.playbackRate), 2);
    await id(b, "voice-speed").first().tap();
    assert.equal(await audios.nth(1).evaluate((el) => el.playbackRate), 1);
    await id(b, "voice-play").first().tap();
    await b.waitForFunction(() => !document.querySelector(".voice-player audio").paused);
    await b.evaluate(() => window.dispatchEvent(new Event("lh:call-start")));
    await b.waitForFunction(() =>
      Array.from(document.querySelectorAll(".voice-player audio")).every((el) => el.paused),
    );
    // Decode an actual received clip and feed a synthetic OS recognizer.
    // Forbid a cloud fallback, default mic capture or automatic transcription.
    await b.evaluate(() => {
      window.SpeechRecognitionPhrase = class {
        constructor(text, boost) {
          this.text = text;
          this.boost = boost;
        }
      };
      window.SpeechRecognition = class {
        phrases = [];
        processLocally = false;
        static async available(options) {
          return options.processLocally ? "available" : "unavailable";
        }
        start(track) {
          if (!this.processLocally || track?.kind !== "audio" || window.inputs.includes(track))
            throw Error("wrong input");
          if (!this.phrases.some((p) => p.text === "加利利" && p.boost === 2))
            throw Error("missing Mandarin hints");
          window.recognitionTrack = track;
        }
        stop() {
          this.onresult({
            results: [{ 0: { transcript: "请 翻 开 创 世 纪 第 一 章" }, isFinal: true }],
          });
          this.onend();
        }
        abort() {}
      };
    });
    await id(b, "voice-text").first().tap();
    await b.getByText("请翻开创世记第一章").waitFor();
    await id(b, "voice-original").first().tap();
    await b.getByText("请翻开创世纪第一章").waitFor();
    await id(b, "voice-original").first().tap();
    await b.getByText("请翻开创世记第一章").waitFor();
    assert.equal(await b.evaluate(() => window.recognitionTrack.readyState), "ended");
    await id(b, "voice-text").first().tap();
    await b.evaluate(() => {
      window.SpeechRecognition.available = async () => "unavailable";
    });
    await id(b, "voice-text").first().tap();
    await b.locator(".voice-text p").filter({ hasText: "离线识别" }).waitFor();
    console.log("local speech track, cleanup and unavailable-language fallback passed");

    await a.bringToFront();
    const records = () =>
      a.evaluate(async () => {
        const db = await new Promise((resolve) => {
          const req = indexedDB.open("lh-secure");
          req.onsuccess = () => resolve(req.result);
        });
        const rows = await new Promise((resolve) => {
          const req = db
            .transaction("kv")
            .objectStore("kv")
            .getAll(IDBKeyRange.bound("voice.v1:", "voice.v1:\uffff"));
          req.onsuccess = () => resolve(req.result);
        });
        db.close();
        return rows.map(
          (row) =>
            Object.keys(row).sort().join(",") === "data,revision" &&
            row.data instanceof ArrayBuffer &&
            row.data.byteLength > 100 &&
            !new TextDecoder().decode(row.data).includes("waveform"),
        );
      });
    async function verifyRecords(count) {
      // The UI can repaint before the IndexedDB transaction commits. Wait for
      // the durable result even when screenshot capture is disabled in CI.
      let values = await records();
      for (let i = 0; i < 60 && values.length !== count; i++) {
        await a.waitForTimeout(100);
        values = await records();
      }
      assert.deepEqual(values, Array(count).fill(true));
    }
    async function take() {
      await id(a, "voice-start").tap();
      await a.locator(".voice-recorder.recording").waitFor();
      await recorded();
      await id(a, "voice-stop").tap();
      await id(a, "voice-send").waitFor();
    }
    await take();
    await id(a, "chat-back-list").tap();
    await a.locator(".draft-label").first().waitFor();
    await verifyRecords(1);
    await a.reload();
    await a.locator(".convo-row-preview .draft-label").first().waitFor();
    await a.locator(".convo-row").first().tap();
    await id(a, "voice-send").waitFor();
    await a.locator(".voice-recorder [data-testid=voice-play]").tap();
    await a.waitForFunction(
      () => document.querySelector(".voice-recorder audio")?.currentTime > 0.05,
    );
    assert.equal(await id(b, "voice-player").count(), 2);
    await a.context().setOffline(true);
    await a.waitForFunction(() => !navigator.onLine);
    await id(a, "voice-send").tap();
    await id(a, "voice-queue").waitFor();
    await id(a, "chat-composer").fill("排队的平安问候");
    await a.locator(".im-send").tap();
    await id(a, "voice-queue")
      .getByText(/排队的平安问候/)
      .waitFor();
    await take();
    await id(a, "voice-send").tap();
    await id(a, "voice-queue").locator(":scope > div").nth(2).waitFor();
    await shot(a, "voice-queued");
    await verifyRecords(3);
    assert.equal(await id(b, "voice-player").count(), 2);
    await a.context().setOffline(false);
    await id(b, "voice-player").nth(3).waitFor({ timeout: 30000 });
    await b.getByText("排队的平安问候", { exact: true }).first().waitFor();
    await id(a, "voice-queue").waitFor({ state: "hidden" });
    await verifyRecords(0);
    assert.equal(await id(b, "voice-player").count(), 4);
    console.log("encrypted recording reload, playback and mixed offline sends passed");
    if (process.env.VOICE_ONLY) {
      await (await import("./check-outbox.mjs")).checkOutbox(a, b);
      await (await import("./check-long-voice.mjs")).checkLongVoice(b);
    }
    console.log("continuous playback, shared speed and call interruption passed");
    console.log("mic denial, hold to cancel and slide to lock passed");
    console.log("record, preview, failed upload, retry, playback, speed, discard passed");
  } else {
    await connect(false);
    await shot(a, "voice-call");
    await hangup();
    await connect(true);
    await hangup();
  }
  if (process.env.UI_ONLY && !process.env.VOICE_ONLY && !process.env.RTC_TEST_MODULE) {
    await id(a, "chat-call").tap();
    await id(b, "call-accept").waitFor({ timeout: 10000 });
    await shot(b, "incoming-audio");
    await id(b, "call-hangup").tap();
    await id(a, "call-overlay").waitFor({ state: "hidden", timeout: 4500 });
    await a.waitForFunction(() => window.inputs.every((t) => t.readyState === "ended"));
    for (const page of [a, b]) {
      await page
        .locator('[data-testid="chat-call-record"][data-call-event="declined"]')
        .first()
        .waitFor();
      assert.equal(await id(page, "chat-call-record").count(), 1);
    }
    await id(a, "call-redial").tap();
    await id(b, "call-accept").waitFor();
    await id(b, "call-hangup").tap();
    await id(a, "call-overlay").waitFor({ state: "hidden" });
    await id(a, "chat-call-record").nth(1).waitFor();
    assert.equal(await a.locator('[data-call-event="declined"]').count(), 2);
    console.log("Decline and redial create distinct, deduplicated records");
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
      await id(p, "call-self").tap();
      assert.equal(await id(p, "call-self").getAttribute("data-left"), "true");
      const previewBox = await id(p, "call-self").boundingBox();
      const touch = await p.context().newCDPSession(p);
      for (const [type, x, y] of [
        ["touchStart", previewBox.x + 20, previewBox.y + 20],
        ["touchMove", 140, 360],
        ["touchMove", 246, 124],
        ["touchEnd", 0, 0],
      ])
        await touch.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: type === "touchEnd" ? [] : [{ x, y }],
        });
      await touch.detach();
      assert.equal(await id(p, "call-self").getAttribute("data-left"), "false");
      assert.equal(await id(p, "call-self").getAttribute("data-top"), "true");
      await p.evaluate(
        () => (window.beforeMinimize = document.querySelector(".call-local").srcObject),
      );
      await id(p, "call-size").tap();
      await p.locator(".call-compact").waitFor();
      assert.ok(await id(p, "call-size").isVisible());
      assert.ok((await id(p, "chat-back-list").boundingBox()).y >= 55);
      assert.equal(await id(p, "call-camera").getAttribute("aria-pressed"), "true");
      await id(p, "chat-composer").fill("通话中继续聊天");
      await id(p, "call-mute").tap();
      await shot(p, "minimized");
      await id(p, "call-size").tap();
      await p.locator(".call-overlay:not(.call-compact)").waitFor();
      assert.ok(
        await p.evaluate(
          () =>
            window.beforeMinimize === document.querySelector(".call-local").srcObject &&
            window.beforeMinimize.getVideoTracks()[0]?.readyState === "live",
        ),
      );
      assert.equal(await id(p, "call-mute").getAttribute("aria-pressed"), "true");
      await id(p, "call-mute").tap();
      await p.setViewportSize({ width: 740, height: 320 });
      await shot(p, "landscape");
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
    await a.setViewportSize({ width: 390, height: 820 });
    await b.setViewportSize({ width: 360, height: 820 });
    await id(a, "call-size").tap();
    await id(a, "call-camera").tap();
    await a.waitForFunction(() =>
      window.inputs.filter((t) => t.kind === "video").every((t) => t.readyState === "ended"),
    );
    await hangup();
    assert.equal(await id(a, "chat-composer").inputValue(), "通话中继续聊天");
    await id(a, "chat-call").tap();
    await id(b, "call-accept").tap();
    await id(a, "call-size").tap();
    await a.locator(".call-compact").waitFor();
    assert.equal(await id(a, "call-camera").count(), 0);
    await id(a, "call-mute").tap();
    await id(a, "call-size").tap();
    assert.equal(await id(a, "call-mute").getAttribute("aria-pressed"), "true");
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
  }
  assert.deepEqual(errors, []);
} catch (e) {
  if (process.env.GITHUB_ACTIONS) {
    // Include the failing assertion location in the check itself. Avoid
    // printing message bodies, credentials, request dumps or full URLs.
    const line = e.stack?.match(/test-mobile-media\.mjs:(\d+):/)?.[1] ?? 1;
    const summary = String(e.message).split("\n")[0].split("http")[0].slice(0, 110);
    const take = await a
      ?.evaluate(() => ({
        take: window.takes?.at(-1),
        view: document.querySelector(".voice-recorder")?.className,
        rows: document.querySelectorAll(".convo-row").length,
        drafts: document.querySelectorAll(".draft-label").length,
      }))
      .catch(() => undefined);
    console.error(
      `::error file=apps/web/scripts/test-mobile-media.mjs,line=${line}::${e.name} at line ${line} — ${summary} ${JSON.stringify(take)}`,
    );
  }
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
