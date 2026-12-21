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
const create = async (kind, users) =>
  (
    await ok(a, "chat/conversations", {
      kind,
      title: "test",
      memberIds: users.map((u) => u.userId),
    })
  ).id;
const messages = (id) => "chat/conversations/" + id + "/messages";
const dm = messages(await create("dm", [b]));
const first = await ok(a, dm, { ratchetHeader: "v1", ciphertext: "old" });
const item = dm + "/" + first.id;
const edit = { action: "edit", ratchetHeader: "v2", ciphertext: "new", editedAt: 0 };
const recall = { action: "recall" };
const react = (emoji) => ({ action: "react", emoji });
const status = async (u, path, data, expected) =>
  assert.equal((await request(u, path, data, "PATCH")).status, expected, path);
await status(b, item, edit, 403);
await status(b, item, recall, 403);
await status(c, item, react("👍"), 403);
await status(b, item, react("spam"), 400);
await status(b, item, react("👍"), 200);
await status(b, item, react("🙏"), 200);
await status(a, item, react("🙏"), 200);
const edits = await Promise.all([1, 2].map(() => request(a, item, edit, "PATCH")));
assert.deepEqual(edits.map((e) => e.status).sort(), [200, 409]);
const page = await ok(b, dm + "?after=" + first.createdAt + "&sinceChange=0");
assert.equal(page.messages.length, 0);
assert.equal(page.updates[0].ciphertext, "new");
assert.deepEqual(page.updates[0].reactions, [{ emoji: "🙏", count: 2, mine: true }]);
await status(b, item, react(null), 200);
assert.deepEqual((await ok(b, dm)).messages[0].reactions, [{ emoji: "🙏", count: 1, mine: false }]);
await status(a, item, recall, 200);
const gone = (await ok(b, dm + "?sinceChange=" + page.messageRevision)).updates[0];
assert.ok(gone.recalledAt);
assert.equal(gone.ciphertext, "");
assert.deepEqual(gone.reactions, []);
await status(b, item, react("🙏"), 403);
const channel = await create("channel", [b, c]);
const root = "chat/channels/" + channel;
const team = root + "/team";
const stream = messages(channel);
assert.equal((await request(b, team)).status, 403);
const grant = async (role) => ({ userId: b.userId, role, revision: (await ok(a, team)).revision });
const admin = await grant("admin");
await status(b, team, admin, 403);
await status(a, team, admin, 200);
await status(a, team, { ...admin, role: "publisher" }, 409);
assert.equal((await request(b, stream, post(b, [a, c]))).status, 403);
await status(a, team, await grant("publisher"), 200);
assert.deepEqual((await ok(b, root)).peerUserIds.sort(), [a.userId, c.userId].sort());
assert.equal((await ok(c, root)).peerUserIds, undefined);
assert.equal((await request(b, stream, post(b, [a]))).ok, false);
assert.equal((await request(c, "keys/" + b.userId)).status, 403);
const published = await ok(b, stream, post(b, [a, c]));
const delivered = (await ok(c, stream)).messages[0];
assert.deepEqual(Object.keys(JSON.parse(delivered.ciphertext).envelopes), [c.userId]);
await status(c, stream + "/" + published.id, react("👏"), 200);
await status(a, team, await grant("subscriber"), 200);
assert.equal((await request(b, stream, post(b, [a, c]))).status, 403);
await status(b, stream + "/" + published.id, edit, 403);
assert.equal((await request(c, "keys/" + b.userId)).status, 200);
assert.equal((await request(b, "keys/" + c.userId)).status, 403);
await status(c, stream + "/" + published.id, recall, 403);
await status(a, team, { ...(await grant("admin")), userId: c.userId }, 200);
await status(c, stream + "/" + published.id, recall, 200);
const group = await create("group", [b]);
const board = "chat/conversations/" + group + "/board";
const pinned = await ok(a, messages(group), post(a, [b]));
const groupItem = messages(group) + "/" + pinned.id;
await ok(a, board, {
  action: "pin",
  messageId: pinned.id,
  revision: (await ok(a, board)).revision,
});
const groupRevision = async () =>
  (await ok(a, "chat/conversations")).conversations.find((t) => t.id === group).group.revision;
await ok(a, "chat/conversations/" + group + "/members", {
  action: "mute",
  userId: b.userId,
  hours: 1,
  revision: await groupRevision(),
});
await status(b, groupItem, react("🙏"), 403);
await ok(a, "chat/conversations/" + group + "/members", {
  action: "add",
  userId: c.userId,
  revision: await groupRevision(),
});
const { ciphertext, ratchetHeader } = post(a, [b, c]);
await status(a, groupItem, { ...edit, ciphertext, ratchetHeader }, 409);
await status(c, groupItem, react("🙏"), 403);
await status(a, groupItem, recall, 200);
assert.equal((await ok(b, board)).pin, null);
assert.deepEqual((await ok(c, messages(group) + "?sinceChange=0")).updates, []);
console.log("PASS concurrent edits, reaction privacy, recall, publishing and moderation");
