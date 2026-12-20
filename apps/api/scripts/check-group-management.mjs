// Local-only API regression. The synthetic fanout exercises routing, not encryption.
// Browser tests exercise actual encrypted group messages.
import assert from "node:assert/strict";
const base = "http://127.0.0.1:" + (Number(process.env.LOCAL_API_PORT) || 8794);
assert.equal((await (await fetch(base + "/health")).json()).env, "development");
async function request(u, path, data, method = data ? "POST" : "GET") {
  return fetch(base + "/v1/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(u ? { Authorization: "Bearer " + u.token } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
}
async function ok(...args) {
  const response = await request(...args);
  const json = await response.json();
  assert.ok(response.ok, args[1] + " " + response.status + " " + json.error);
  return json;
}
async function account() {
  const u = await ok(null, "auth/register", {
    handle: "g" + crypto.randomUUID().slice(0, 8),
    nickname: "test",
    password: crypto.randomUUID(),
    locale: "zh-CN",
  });
  await ok(u, "me", { privacy: { allowMessageRequests: "everyone" } }, "PATCH");
  return u;
}
const [a, b, c] = await Promise.all([account(), account(), account()]);
for (const user of [b, c]) {
  const fr = await ok(a, "friends/request", { userId: user.userId });
  await ok(user, "friends/requests/" + fr.id + "/accept", {});
}
const { id } = await ok(a, "chat/conversations", {
  kind: "group",
  title: "test",
  memberIds: [b.userId],
});
const path = "chat/conversations/" + id;
const roster = async () =>
  (await ok(a, "chat/conversations")).conversations.find((row) => row.id === id).group;
let revision = (await roster()).revision;
const change = (u, action, target, extras = {}) =>
  request(u, path + "/members", { action, userId: target.userId, revision, ...extras });
async function apply(...args) {
  const res = await change(...args);
  assert.equal(res.status, 200, args[1]);
  revision = (await res.json()).revision;
}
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
assert.equal((await change(b, "promote", b)).status, 403);
assert.equal((await change(b, "remove", a)).status, 403);
assert.equal((await change(a, "leave", a)).status, 403);
assert.equal((await change(c, "add", c)).status, 403);
await apply(a, "promote", b);
await apply(a, "demote", b);
assert.equal((await change(b, "mute", c, { hours: 1 })).status, 403);
await apply(a, "promote", b);
assert.equal((await change(b, "add", c)).status, 403);
await apply(a, "add", c);
const original = post(c, [a, b]);
const receipt = await ok(c, path + "/messages", original);
await apply(b, "mute", c, { hours: 1 });
assert.equal((await ok(c, path + "/messages", original)).id, receipt.id);
assert.equal((await request(c, path + "/messages", post(c, [a, b]))).status, 403);
assert.equal(
  (await request(c, path + "/messages", { ...post(c, [a, b]), contentType: "control" })).status,
  403,
);
assert.equal((await change(b, "mute", a, { hours: 1 })).status, 403);
assert.equal((await change(b, "transfer", c)).status, 403);
assert.equal((await change(b, "promote", c)).status, 403);
await apply(b, "unmute", c);
assert.equal((await request(c, path + "/messages", post(c, [a, b]))).status, 201);
console.log("Group roles, mute and original receipt recovery passed");
const { key, putUrl } = await ok(a, "media/upload-url", {});
assert.ok((await request(a, putUrl.slice(4), "encrypted-test", "PUT")).ok);
const asset = "media/" + key + "?conversationId=" + id;
assert.ok((await request(c, asset)).ok);
const address = base.replace("http", "ws") + "/v1/chat-stream/" + id;
const connect = (ticket) => new WebSocket(address, ticket);
const event = (ws, type) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for " + type)), 5000);
    ws.addEventListener(
      type,
      (e) => {
        clearTimeout(timer);
        resolve(e);
      },
      { once: true },
    );
  });
const watch = async (user) => {
  const ws = connect((await ok(user, path + "/watch", {})).ticket);
  await event(ws, "open");
  return ws;
};
const removed = await watch(c);
const retained = await watch(b);
const unused = await ok(c, path + "/watch", {});
const revoked = event(removed, "message");
const notified = event(retained, "message");
await apply(b, "remove", c);
assert.equal((await revoked).data, "changed");
// Node may retain a closing socket while Miniflare completes the handshake.
for (let i = 0; i < 100 && removed.readyState === WebSocket.OPEN; i++)
  await new Promise((resolve) => setTimeout(resolve, 25));
assert.ok(removed.readyState >= WebSocket.CLOSING);
assert.equal((await notified).data, "changed");
assert.equal(retained.readyState, WebSocket.OPEN);
retained.close();
await event(connect(unused.ticket), "error");
for (const suffix of ["/messages", "/watch"]) {
  assert.equal((await request(c, path + suffix, suffix === "/watch" ? {} : undefined)).status, 403);
}
assert.equal((await request(c, asset)).status, 403);
assert.equal((await request(c, path + "/messages", original)).status, 403);
assert.equal((await request(b, path + "/messages", post(b, [a, c]))).status, 409);
await apply(a, "add", c);
assert.equal((await ok(c, path + "/messages")).messages.length, 0);
console.log("Removal, private media, stale audience, watch and rejoin history passed");
const race = await Promise.all([change(a, "transfer", b), change(a, "transfer", c)]);
assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
const next = await roster();
revision = next.revision;
assert.equal(next.members.filter((m) => m.role === "owner").length, 1);
assert.equal((await change(a, "remove", c)).status, 403);
assert.equal((await request(a, path, { disappearingTtlSec: 60 }, "PATCH")).status, 403);
await apply(a, "leave", a);
assert.equal((await request(a, path + "/messages")).status, 403);
console.log(
  "Single winner for simultaneous transfers, immediate loss of owner privileges and exit passed",
);
