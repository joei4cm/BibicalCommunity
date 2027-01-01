import { request } from "node:http";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
// Node 24. Local-only Worker and disposable accounts. No provider push is sent.
const origin = "http://127.0.0.1:8793";
assert.equal((await (await fetch(origin + "/health")).json()).env, "development");
async function api(path, body, account, method = "POST") {
  const r = await fetch(origin + "/v1/" + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(account ? { authorization: "Bearer " + account.token } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(path + " status " + r.status + " " + (await r.text()).slice(0, 90));
  return r.json();
}
async function user() {
  const me = await api("auth/register", {
    handle: "ux" + crypto.randomUUID().slice(0, 8),
    password: crypto.randomUUID(),
    nickname: "test",
    locale: "zh-CN",
  });
  await api(
    "me",
    { privacy: { allowMessageRequests: "everyone", notifyCalls: true } },
    me,
    "PATCH",
  );
  return me;
}
const a = await user(),
  b = await user();
const { id } = await api("friends/request", { query: b.uid }, a);
await api("friends/requests/" + id + "/accept", {}, b);
const room = (await api("chat/conversations", { kind: "dm", memberIds: [b.userId] }, a)).id;
const { signalingPath } = await api("chat/calls", { conversationId: room }, a);
const secret = randomBytes(32).toString("hex");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const status = () => api("calls/push", undefined, b, "GET");
const alert = { kind: "ios", app: "shell", token: sha(secret + "p"), callKeyHash: sha(secret) };
assert.equal((await status()).registered, false);
await api("calls/push", alert, b);
assert.equal((await status()).systemCalls, null);
const voipToken = sha(secret + "v");
await api("calls/push", { ...alert, voipToken }, b, "PATCH");
await api("calls/push", { ...alert, voipPending: true }, b, "PATCH");
assert.equal((await status()).systemCalls, "ios", "cold start preserves PushKit until known");
await api("calls/push", alert, b, "PATCH");
assert.equal((await status()).systemCalls, null, "invalidation removes PushKit");
await api("calls/push", { ...alert, voipToken }, b, "PATCH");
const ready = await status();
assert.equal(ready.systemCalls, "ios");
assert.equal(ready.notifyCalls, true);
for (const value of [alert.token, voipToken, alert.callKeyHash])
  assert.equal(JSON.stringify(ready).includes(value), false);
assert.equal((await api("calls/push", undefined, a, "GET")).systemCalls, null);
await api("me", { privacy: { notifyCalls: false } }, b, "PATCH");
assert.equal((await status()).notifyCalls, false);
await api("me", { privacy: { notifyCalls: true } }, b, "PATCH");
function connect(path, key, ticket) {
  const ws = new WebSocket(origin.replace("http", "ws") + path, {
    headers: key
      ? { Authorization: "Call " + key, ...(ticket ? { "X-Call-Resume": ticket } : {}) }
      : {},
  });
  const frames = [];
  ws.addEventListener("error", () => frames.push({ type: "error" }));
  ws.addEventListener("message", (m) => frames.push(JSON.parse(m.data)));
  ws.read = async (type) => {
    for (let i = 0; i < 220; i++) {
      const index = frames.findIndex((f) => f.type === type);
      if (index >= 0) return frames.splice(index, 1)[0];
      if (frames.find((f) => f.type === "error")) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw Error("timeout waiting for " + type + " received " + frames.map((f) => f.type).join(","));
  };
  ws.emitFrame = (type, other = {}) => ws.send(JSON.stringify({ type, ...other }));
  return ws;
}
const caller = connect(signalingPath + "?token=" + a.token + "&conversationId=" + room);
const listener = connect(
  signalingPath + "?token=" + b.token + "&conversationId=" + room + "&listen=1",
);
await caller.read("joined");
await listener.read("joined");
caller.emitFrame("ring", { video: true });
const { expires } = await listener.read("ring");
caller.emitFrame("offer", { sdp: "test-offer" });
caller.emitFrame("ice", { candidate: { candidate: "test-ice" } });
const nativePath = (time) => "/v1/calls/native/ws?conversationId=" + room + "&expires=" + time;
const native = (time = expires) => connect(nativePath(time), secret);
// Assert the actual HTTP rejection, not a generic client-side socket failure.
function rejected(status, time = expires, key = secret, ticket) {
  return new Promise((resolve, reject) => {
    const req = request(
      origin + nativePath(time),
      {
        agent: false,
        headers: {
          Authorization: "Call " + key,
          ...(ticket ? { "X-Call-Resume": ticket } : {}),
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        },
      },
      (res) => {
        res.resume();
        if (res.statusCode === status) resolve();
        else reject(new Error("unexpected status " + res.statusCode));
      },
    );
    req.on("upgrade", (_, socket) => {
      socket.destroy();
      reject(new Error("unexpected upgrade"));
    });
    req.on("error", reject);
    req.end();
  });
}
await rejected(403, expires, "f".repeat(64));
await rejected(410, expires - 1);
console.log("Rejected incorrect key and mismatched expiry");
const first = native(),
  second = native();
assert.ok((await first.read("joined")).iceServers.length > 0);
await second.read("ring");
assert.equal((await first.read("ring")).expires, expires);
assert.equal((await first.read("offer")).sdp, "test-offer");
assert.equal((await first.read("ice")).candidate.candidate, "test-ice");
first.emitFrame("accept-native");
const { resumeToken } = await first.read("native-accepted");
assert.ok(typeof resumeToken === "string" && resumeToken.length >= 32, "Missing recovery ticket");
assert.equal((await listener.read("hangup")).reason, "answered-elsewhere");
assert.equal((await second.read("hangup")).reason, "answered-elsewhere");
first.emitFrame("answer", { sdp: "test-answer" });
assert.equal((await caller.read("answer")).sdp, "test-answer");
console.log(
  "Authenticated ring, TURN, offer, ICE, exclusive native answer, sibling dismissal passed",
);
await rejected(410, expires, secret, crypto.randomUUID());
await rejected(410, expires - 1, secret, resumeToken);
await rejected(403, expires, "e".repeat(64), resumeToken);
first.close();
await new Promise((resolve) => setTimeout(resolve, 150));
await rejected(410); // An invitation is never a resume credential.
const resume = () => connect(nativePath(expires), secret, resumeToken);
const restored = resume();
const joined = await restored.read("joined");
assert.ok(joined.resume && joined.iceServers.length);
while (!(await caller.read("peer-joined")).resume) {
  /* discard original listen joins */
}
caller.emitFrame("offer", { sdp: "ice-restart" });
assert.equal((await restored.read("offer")).sdp, "ice-restart");
restored.emitFrame("answer", { sdp: "resumed" });
assert.equal((await caller.read("answer")).sdp, "resumed");
// Wait out the ringing invitation to prove recovery is scoped to an established call.
await new Promise((resolve) => setTimeout(resolve, Math.max(0, expires - Date.now() + 300)));
await rejected(403);
const replacement = resume(); // Old transport is still half-open.
assert.equal((await replacement.read("joined")).resume, true);
restored.close();
replacement.emitFrame("ping");
await replacement.read("pong");
caller.emitFrame("hangup");
await replacement.read("hangup");
replacement.close();
await rejected(410, expires, secret, resumeToken);
console.log("Scoped resume, ICE restart, half-open replacement, hangup invalidation passed");
caller.close();
await rejected(403);
const next = connect(signalingPath + "?token=" + a.token + "&conversationId=" + room);
const other = connect(
  signalingPath + "?token=" + b.token + "&conversationId=" + room + "&listen=1",
);
await next.read("joined");
await other.read("joined");
next.emitFrame("ring");
const again = (await other.read("ring")).expires;
const decline = native(again);
await decline.read("ring");
decline.emitFrame("hangup");
assert.equal((await next.read("hangup")).reason, "declined");
decline.close();
next.emitFrame("ring");
const final = (await other.read("ring")).expires;
await api("calls/push", undefined, b, "DELETE");
await api("calls/push", { ...alert, voipToken }, b, "PATCH");
assert.equal((await status()).registered, false);
assert.equal((await status()).systemCalls, null);
await rejected(403, final);
next.close();
other.close();
console.log("Decline, hangup, replay and opt-out passed");
