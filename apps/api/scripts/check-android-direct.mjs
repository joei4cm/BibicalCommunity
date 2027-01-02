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
function connect(path, key, scheme = "Call") {
  const ws = new WebSocket(origin.replace("http", "ws") + path, {
    headers: key ? { Authorization: scheme + " " + key } : {},
  });
  const frames = [];
  ws.addEventListener("error", () => frames.push({ type: "error" }));
  ws.addEventListener("message", (m) => frames.push(JSON.parse(m.data)));
  ws.read = async (type) => {
    for (let i = 0; i < 220; i++) {
      const index = frames.findIndex((f) => (f.type ?? f.kind) === type);
      if (index >= 0) return frames.splice(index, 1)[0];
      if (frames.find((f) => f.type === "error")) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw Error(
      "timeout waiting for " + type + " received " + frames.map((f) => f.type ?? f.kind).join(","),
    );
  };
  ws.pending = frames;
  ws.emitFrame = (type, other = {}) => ws.send(JSON.stringify({ type, ...other }));
  return ws;
}
const key = randomBytes(32).toString("hex");
const path = "/v1/calls/direct/ws";
const open = () => connect(path, key, "Direct");
const register = () =>
  api("calls/direct", { destination: sha(key), callKeyHash: sha(secret), messages: true }, b);
assert.equal((await status()).android, false);
await register();
await assert.rejects(
  api("calls/direct", { destination: sha(key), messages: true }, a),
  /409 .*direct_in_use/,
);
console.log("Another session cannot take over a direct credential");
assert.equal((await status()).directCalls, true);
const unauthorized = connect(path, secret, "Direct");
await unauthorized.read("error");
const msg = () =>
  api(
    "chat/conversations/" + room + "/messages",
    { ratchetHeader: "test", ciphertext: "not a preview" },
    a,
  );
let feed = open();
assert.equal((await feed.read("ready")).probe, true);
feed.send("probe");
assert.deepEqual(await feed.read("alive"), { kind: "alive" });
feed.send("probe");
await feed.read("busy");
console.log("Authenticated health probe passed, bursts limited");
function post(u, users) {
  const envelope = { ratchetHeader: "test", ciphertext: "test" };
  return {
    requestId: crypto.randomUUID(),
    ratchetHeader: "group-fanout:v1",
    ciphertext: JSON.stringify({
      v: 1,
      from: u.userId,
      envelopes: Object.fromEntries(users.map((p) => [p.userId, envelope])),
    }),
  };
}

for (const kind of ["group", "channel"]) {
  const { id } = await api("chat/conversations", { kind, title: "test", memberIds: [b.userId] }, a);
  const item = post(a, [b]);
  const send = () => api("chat/conversations/" + id + "/messages", item, a);
  const receipt = await send();
  assert.deepEqual(await feed.read("message"), { kind: "message", at: receipt.createdAt });
  assert.equal((await send()).id, receipt.id);
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.deepEqual(feed.pending, []);
  console.log(kind + " delivered once with duplicate submission");
}
const first = await msg();
assert.deepEqual(await feed.read("message"), { kind: "message", at: first.createdAt });
feed.close();
const second = await msg();
await register();
feed = open();
await feed.read("ready");
assert.deepEqual(await feed.read("message"), { kind: "message", at: second.createdAt });
console.log("Direct-only delivery and unread replay contain no message, author or room");
const caller = connect(signalingPath + "?token=" + a.token + "&conversationId=" + room);
await caller.read("joined");
caller.emitFrame("ring", { video: true });
const ring = await feed.read("incoming-call");
assert.equal(ring.conversationId, room);
assert.equal(ring.video, "true");
await register();
assert.equal((await status()).directDeadline, +ring.expires);
feed.close();
feed = open();
await feed.read("ready");
assert.deepEqual(await feed.read("incoming-call"), ring);
const native = connect(
  "/v1/calls/native/ws?conversationId=" + room + "&expires=" + ring.expires,
  secret,
);
await native.read("joined");
native.emitFrame("accept-native");
await native.read("native-accepted");
native.emitFrame("answer", { sdp: "test-answer" });
await caller.read("answer");
assert.equal((await feed.read("call-ended")).expires, ring.expires);
caller.emitFrame("hangup");
await native.read("hangup");
native.close();
caller.close();
feed.close();
feed = open();
await feed.read("ready");
assert.equal((await feed.read("call-ended")).expires, ring.expires);
await feed.read("message");
assert.deepEqual(feed.pending, []);
console.log("Direct ring, reconnect, native answer, dismissal and hangup passed");
await api("me", { privacy: { notifyMessages: false, notifyCalls: false } }, b, "PATCH");
await msg();
feed.close();
feed = open();
await feed.read("ready");

await api("calls/direct", undefined, b, "DELETE");
await feed.read("revoked");
assert.deepEqual(feed.pending, []);
feed.close();
assert.equal((await status()).directCalls, false);
await open().read("error");
console.log("Direct credential revoked and live socket received revocation");

const replacement = randomBytes(32).toString("hex");
await api("calls/direct", { destination: sha(replacement), messages: true }, b);
const retire = (secret) =>
  fetch(origin + path, { method: "DELETE", headers: { Authorization: "Direct " + secret } });
assert.equal((await retire(key)).status, 204);
const fresh = connect(path, replacement, "Direct");
await fresh.read("ready");
assert.equal((await retire(replacement)).status, 204);
await fresh.read("revoked");
fresh.close();
await connect(path, replacement, "Direct").read("error");
console.log(
  "Notification stop is scoped to the current credential, stale stops cannot revoke a replacement",
);
