// Optional integration test with Node WebRTC and the app's actual session code.
// Set RTC_TEST_MODULE to a local @roamhq/wrtc installation. Use an isolated coturn.
import { tsImport } from "tsx/esm/api";
import assert from "node:assert/strict";
import { url } from "./local-chat-pair.mjs";
import { setTimeout as delay } from "node:timers/promises";

export async function checkMedia(a, b) {
  const { default: rtc } = await import(process.env.RTC_TEST_MODULE);
  const { startCallSession } = await tsImport("../src/lib/call-session.ts", import.meta.url);
  const { RTCAudioSource, RTCVideoSource, RTCAudioSink, RTCVideoSink } = rtc.nonstandard;
  globalThis.RTCPeerConnection = class extends rtc.RTCPeerConnection {
    constructor(config) {
      super({ ...config, iceTransportPolicy: "relay" });
    }
  };
  globalThis.MediaStream = rtc.MediaStream;
  const sockets = [];
  let offline = false;
  globalThis.WebSocket = class extends WebSocket {
    constructor(url) {
      if (offline) throw new Error("simulated radio outage");
      super(url);
      sockets.push(this);
    }
  };
  const configs = await Promise.all(
    [a, b].map((p) =>
      p.evaluate(async () => {
        const headers = {
          Authorization: "Bearer " + localStorage.getItem("lh.token"),
          "Content-Type": "application/json",
        };
        const { conversations } = await (await fetch("/v1/chat/conversations", { headers })).json();
        const conversationId = conversations.find((c) => c.kind === "dm").id;
        const { signalingPath } = await (
          await fetch("/v1/chat/calls", {
            headers,
            body: JSON.stringify({ conversationId }),
            method: "POST",
          })
        ).json();
        const { iceServers } = await (
          await fetch("/v1/calls/turn-credentials", { headers, body: "{}", method: "POST" })
        ).json();
        return {
          path:
            signalingPath +
            "?" +
            new URLSearchParams({ conversationId, token: localStorage.getItem("lh.token") }),
          iceServers,
        };
      }),
    ),
  );
  await Promise.all([a.close(), b.close()]);
  for (const video of [false, true]) {
    const sessions = [],
      sinks = [],
      timers = [],
      counts = [];
    let ended = false;
    let restored = 0;
    try {
      for (const [i, config] of configs.entries()) {
        const audio = new RTCAudioSource(),
          camera = new RTCVideoSource();
        const tracks = [audio.createTrack()];
        if (video) tracks.push(camera.createTrack());
        let n = 0;
        timers.push(
          setInterval(() => {
            const samples = Int16Array.from({ length: 480 }, (_, j) =>
              Math.round(8000 * Math.sin(((i + 1) * Math.PI * j) / 48)),
            );
            audio.onData({
              samples,
              sampleRate: 48000,
              bitsPerSample: 16,
              channelCount: 1,
              numberOfFrames: 480,
            });
            if (video && n++ % 4 === 0)
              camera.onFrame({
                width: 320,
                height: 240,
                data: new Uint8ClampedArray(320 * 240 * 1.5).fill(80 + i * 40),
              });
          }, 10),
        );
        const count = { audio: 0, video: 0 };
        counts.push(count);
        const received = new Set();
        sessions.push(
          await startCallSession({
            wsUrl: url.replace("http:", "ws:") + config.path,
            iceServers: config.iceServers,
            role: i ? "caller" : "callee",
            video,
            existingLocalStream: new rtc.MediaStream(tracks),
            onNote: (m) => {
              if (m === "signal-restored") restored++;
              if (m.startsWith("signal-")) console.log(i, m);
              if (m === "peer-hangup") ended = true;
              if (m === "signal-error") console.log(m);
            },
            onRemoteStream: (stream) => {
              for (const track of stream.getTracks()) {
                if (received.has(track.id)) continue;
                received.add(track.id);
                if (track.kind === "audio") {
                  const sink = new RTCAudioSink(track);
                  sinks.push(sink);
                  sink.ondata = (ev) => {
                    if (ev.samples.some((s) => Math.abs(s) > 100)) count.audio++;
                  };
                } else {
                  const sink = new RTCVideoSink(track);
                  sinks.push(sink);
                  sink.onframe = (ev) => {
                    if (ev.frame.width > 0) count.video++;
                  };
                }
              }
            },
          }),
        );
        if (!i) await delay(350);
      }
      for (let i = 0; i < 120 && !counts.every((c) => c.audio > 15 && (!video || c.video >= 5)); i++)
        await delay(100);
      console.log(
        "TURN",
        video ? "video" : "audio",
        counts,
        sessions.map((s) => s.pc.connectionState),
      );
      for (const c of counts) assert.ok(c.audio > 15 && (!video || c.video >= 5));
      // Lose the caller (audio) or both signaling sockets (video). Exercise
      // failed redials and require a fresh ICE generation and decoded media.
      const generation = () => sessions[1].pc.localDescription.sdp.match(/a=ice-ufrag:(.+)/)?.[1];
      const before = generation();
      assert.ok(before);
      offline = true;
      const lost = video ? 2 : 1;
      sockets.slice(-lost).forEach((ws) => ws.close());
      if (process.env.TEST_RELAY_OUTAGE) {
        await delay(1800);
        counts.forEach((c) => {
          c.audio = 0;
          c.video = 0;
        });
        await delay(2100);
        console.log("during relay outage", counts);
        for (const c of counts) assert.ok(c.audio < 5 && c.video === 0);
        await delay(1200);
      } else await delay(1450);
      offline = false;
      for (
        let i = 0;
        i < 90 &&
        (restored < lost ||
          generation() === before ||
          sessions.some(
            (s) => s.pc.signalingState !== "stable" || s.pc.connectionState !== "connected",
          ));
        i++
      )
        await delay(100);
      assert.equal(restored, lost);
      assert.notEqual(generation(), before);
      assert.ok(
        sessions.every((s) => s.pc.connectionState === "connected" && s.pc.signalingState === "stable"),
      );
      counts.forEach((c) => {
        c.audio = 0;
        c.video = 0;
      });
      const mediaAt = Date.now();
      for (let i = 0; i < 120 && !counts.every((c) => c.audio > 15 && (!video || c.video >= 5)); i++)
        await delay(100);
      console.log("after restart", Date.now() - mediaAt, counts);
      for (const c of counts) assert.ok(c.audio > 15 && (!video || c.video >= 5));
      assert.equal(ended, false);
      console.log("restored", restored, "new ICE generation, decoded both ways", counts);
      sessions[1].signalHangup();
      await delay(300);
      assert.ok(ended);
    } finally {
      timers.forEach(clearInterval);
      sinks.forEach((s) => s.stop());
      sessions.forEach((s) => {
        s.pc.ontrack = null;
        s.pc.onconnectionstatechange = null;
        s.pc.oniceconnectionstatechange = null;
        s.pc.onicecandidate = null;
        s.close();
      });
    }
    await delay(400);
    assert.ok(
      sessions.every(
        (s) =>
          s.pc.signalingState === "closed" &&
          s.localStream.getTracks().every((t) => t.readyState === "ended"),
      ),
    );
    console.log("closed both peer connections and released sources");
  }
}
