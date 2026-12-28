import { test } from "node:test";
import assert from "node:assert/strict";
import { CallLink, recoveryVideo, iceRecovery } from "@logoshome/shared";

test("a half-open socket is replaced, stale events are ignored, and closing cancels retries", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const sockets: Fake[] = [];
  class Fake {
    static OPEN = 1;
    readyState = 1;
    sent: string[] = [];
    onmessage?: (event: { data: string }) => void;
    constructor(public url: string) {
      sockets.push(this);
    }
    send(s: string) {
      this.sent.push(s);
    }
    close() {
      this.readyState = 3;
    }
    received(type: string) {
      this.onmessage?.({ data: JSON.stringify({ type }) });
    }
  }
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = Fake as unknown as typeof WebSocket;
  t.after(() => {
    globalThis.WebSocket = previous;
  });
  const notes: string[] = [];
  const link = new CallLink("wss://local.test/ws?token=example", (msg) => notes.push(msg));
  link.send({ type: "ring" });
  sockets[0]!.received("pong");
  assert.equal(link.ready, false);
  t.mock.timers.tick(6000);
  link.probe(); // returning online bypasses backoff without spawning duplicate sockets
  link.probe();
  assert.equal(sockets.length, 2);
  sockets.shift();
  assert.equal(sockets[0]!.url, "wss://local.test/ws?token=example");
  sockets[0]!.received("joined");
  assert.equal(link.ready, true);
  assert.deepEqual(sockets[0]!.sent, ['{"type":"ring"}']);
  notes.length = 0;
  link.probe();
  t.mock.timers.tick(5500);
  link.send({ type: "ice" });
  t.mock.timers.tick(350);
  assert.match(sockets[1]!.url, /&resume=1$/);
  sockets[0]!.received("joined");
  sockets[1]!.received("joined");
  assert.deepEqual(sockets[1]!.sent, ['{"type":"ice"}']);
  assert.deepEqual(notes, ["signal-reconnecting", "signal-restored"]);
  link.close();
  t.mock.timers.tick(40000);
  assert.equal(sockets.length, 2);
});

test("a transient dip cancels ICE recovery and prolonged failure retries are bounded", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  const recovery = iceRecovery(async () => {
    attempts++;
  });
  recovery.schedule("disconnected");
  t.mock.timers.tick(900);
  recovery.schedule("connected");
  t.mock.timers.tick(3000);
  assert.equal(attempts, 0);
  recovery.schedule("failed");
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(5100);
    await Promise.resolve();
  }
  assert.equal(attempts, 4);
});

test("temporary video limits restore the previous settings without enabling a disabled track", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const params = { encodings: [{ active: false, maxBitrate: 850000, scaleResolutionDownBy: 1 }] };
  const sender = { getParameters: () => params, setParameters: async () => {} };
  const quality = recoveryVideo(() => sender);
  quality.negotiated();
  t.mock.timers.tick(450);
  assert.equal(params.encodings[0]!.maxBitrate, 250000);
  t.mock.timers.tick(8000);
  assert.deepEqual(params.encodings[0], {
    active: false,
    maxBitrate: 850000,
    scaleResolutionDownBy: 1,
  });
});

test("a stalled initial ICE exchange restarts once, but never after connect or hangup", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  const recovery = iceRecovery(async () => {
    attempts++;
  });
  recovery.watchInitial();
  t.mock.timers.tick(5900);
  recovery.stop();
  t.mock.timers.tick(7000);
  assert.equal(attempts, 0);
  recovery.watchInitial();
  t.mock.timers.tick(6000);
  t.mock.timers.tick(200);
  assert.equal(attempts, 1);
  recovery.stop();
  await Promise.resolve();
  t.mock.timers.tick(20000);
  assert.equal(attempts, 1);
});
