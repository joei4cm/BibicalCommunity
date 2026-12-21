import { chromium } from "playwright";
import assert from "node:assert/strict";
import { pair, id, url } from "./local-chat-pair.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors = [];
const chat = url + "/app/chat";
const tap = (p, key) => id(p, key).tap();
const api = async (p, path, method = "GET", data) => {
  const token = await p.evaluate(() => localStorage.getItem("lh.token"));
  return p.request.fetch(url + "/v1/" + path, {
    headers: { Authorization: "Bearer " + token },
    method,
    data,
  });
};
const shot = async (p, name) => {
  if (process.env.READING_SHOTS)
    await p.screenshot({ path: process.env.READING_SHOTS + "/" + name + ".png" });
};
async function send(p, text) {
  await id(p, "chat-composer").fill(text);
  const request = p.waitForResponse(
    (r) => r.url().endsWith("/messages") && r.request().method() === "POST",
  );
  await p.locator(".im-send").tap();
  const response = await request;
  assert.ok(response.ok(), "Send returned " + response.status());
  return response.request().postDataJSON();
}
async function open(p, key, name) {
  await p.goto(chat);
  await tap(p, "chat-tab-" + key);
  await p.locator(".convo-row").filter({ hasText: name }).first().tap();
}
async function create(p, key, name) {
  await tap(p, "chat-back-list");
  await tap(p, "chat-compose-open");
  await tap(p, "chat-compose-kind-" + key);
  await id(p, "chat-compose-title").fill(name);
  await p.locator(".chat-compose-members input").first().check();
  const visible = await p
    .locator(".chat-compose-member-row")
    .first()
    .evaluate((row) => {
      const r = row.querySelector("strong").getBoundingClientRect();
      return r.width > 0 && r.right <= row.getBoundingClientRect().right;
    });
  assert.ok(visible, "Selected member name must fit inside row");
  await shot(p, key + "-compose");
  const request = p.waitForResponse(
    (r) => r.url().endsWith("/chat/conversations") && r.request().method() === "POST",
  );
  await tap(p, "chat-compose-create");
  const res = await request;
  assert.equal(res.status(), 201);
  await id(p, "chat-composer").waitFor();
  return (await res.json()).id;
}
try {
  const { a, b, user } = await pair(browser, errors, {
    width: 390,
    options: { isMobile: true, hasTouch: true },
  });
  await send(a, "周日一起读诗篇吗？");
  await b.locator(".im-thread").getByText("周日一起读诗篇吗？").waitFor();
  await create(a, "group", "周日读经小组");
  await send(a, "欢迎参加这周的共读。");
  await open(b, "group", "周日读经小组");
  await b.locator(".im-thread").getByText("欢迎参加这周的共读。").waitFor();
  await send(b, "我来带领祷告。");
  await a.locator(".im-thread").getByText("我来带领祷告。").waitFor();
  console.log("DM and group members exchanged encrypted messages");
  const code = await create(a, "channel", "晨光每日一读");
  const topic = "chat/channels/" + code;
  const thread = "chat/conversations/" + code;
  const first = "今天从诗篇 23:1 开始。留一点时间，安静思想这段经文。";
  const post = await send(a, first);
  assert.equal(post.ratchetHeader, "group-fanout:v1");
  assert.ok(!post.ciphertext.includes(first));
  await open(b, "channel", "晨光每日一读");
  await id(b, "channel-reading").waitFor();
  await b.locator(".im-thread").getByText(first).waitFor();
  assert.equal(await id(b, "chat-composer").count(), 0);
  assert.equal(await id(b, "chat-call").count(), 0);
  await b.locator(".im-action-trigger").first().tap();
  for (const key of ["message-reply", "message-edit", "message-recall"])
    assert.equal(await id(b, key).count(), 0);
  await id(b, "message-forward").waitFor();
  await b.keyboard.press("Escape");
  assert.equal((await api(b, thread + "/messages", "POST", post)).status(), 403);
  assert.equal((await api(b, "chat/calls", "POST", { conversationId: code })).status(), 403);
  assert.equal((await api(b, thread, "PATCH", { disappearingTtlSec: 60 })).status(), 403);
  console.log("Subscriber reads posts. Replies, publishing, calls and TTL edits are blocked");

  const more = async (key) => {
    await a.locator(".im-more summary").tap();
    await tap(a, key);
  };
  const close = async () => tap(a, "board-close");
  await more("channel-notice");
  await id(a, "notice-input").fill("每周五 19:00 共读 · 本周请预读约翰福音第一章。");
  await tap(a, "notice-publish");
  await id(a, "notice-body").waitFor();
  await close();
  await id(b, "notice-banner").waitFor();
  await a.locator(".im-action-trigger").first().tap();
  await tap(a, "message-pin");
  await id(b, "pin-banner").waitFor();
  await more("channel-invite");
  await tap(a, "invite-create");
  const link = await id(a, "board-link").inputValue();
  assert.match(link, /\/app\/chat#channel=[0-9a-f]{48}$/);
  await shot(a, "link");
  await close();
  const { p: c } = await user("远山", 360);
  await c.goto(chat);
  assert.equal((await api(c, topic + "/subscribe", "POST")).status(), 403);
  assert.equal((await api(c, thread + "/messages")).status(), 403);
  const invitation = "chat/channels/invitation";
  const token = link.split("#channel=")[1];
  assert.equal((await api(c, invitation, "POST", { token })).status(), 404);
  const uid = await c.evaluate(() => localStorage.getItem("lh.userId"));
  const req = await (await api(a, "friends/request", "POST", { userId: uid })).json();
  assert.ok((await api(c, "friends/requests/" + req.id + "/accept", "POST")).ok());
  assert.equal((await api(c, topic + "/subscribe", "POST")).status(), 403);
  await tap(c, "chat-tab-channel");
  await tap(c, "chat-compose-open");
  await tap(c, "channel-join");
  await id(c, "channel-code").fill(link);
  await tap(c, "channel-preview");
  await id(c, "channel-subscribe").waitFor();
  await shot(c, "join");
  await more("channel-invite");
  await tap(a, "invite-revoke");
  await id(a, "board-link").waitFor({ state: "detached" });
  await tap(c, "channel-subscribe");
  await c.locator(".channel-join [role=alert]").waitFor();
  await shot(c, "stale");
  await tap(a, "invite-create");
  const active = await id(a, "board-link").inputValue();
  assert.notEqual(active, link);
  await close();
  await c.goto(active);
  await id(c, "channel-card").waitFor();
  await shot(c, "preview");
  await tap(c, "channel-subscribe");
  await id(c, "channel-reading").waitFor();
  const upload = c.waitForResponse((r) => r.url().endsWith("/v1/keys/bundle") && r.ok());
  await tap(c, "chat-upload-keys-confirm");
  await upload;
  await id(c, "notice-banner").waitFor();
  assert.equal(await id(c, "pin-banner").count(), 0);
  assert.equal(new URL(c.url()).hash, "");
  await tap(c, "notice-banner");
  await id(c, "notice-body").waitFor();
  await shot(c, "notice");
  await tap(c, "board-close");
  assert.equal((await (await api(c, thread + "/messages")).json()).messages.length, 0);
  assert.ok((await api(c, topic + "/subscribe", "POST")).ok());
  const second = "明早七点，我们一起读约翰福音第一章。";
  await send(a, second);
  for (const reader of [b, c]) {
    await reader.locator(".im-thread").getByText(second).waitFor();
    const list = (await (await api(reader, "chat/conversations")).json()).conversations;
    const item = list.find((x) => x.id === code);
    assert.equal(item.subscriberCount, 2);
    assert.deepEqual(item.peerUserIds, [item.createdBy]);
    const { messages } = await (await api(reader, thread + "/messages")).json();
    const self = await reader.evaluate(() => localStorage.getItem("lh.userId"));
    assert.deepEqual(Object.keys(JSON.parse(messages.at(-1).ciphertext).envelopes), [self]);
  }
  for (const p of [a, b]) await p.locator(".im-thread-title").getByText("2 人订阅").waitFor();
  await a.locator(".im-action-trigger").last().tap();
  await tap(a, "message-pin");
  await id(c, "pin-banner").filter({ hasText: second }).waitFor();
  await shot(c, "newpin");
  await shot(b, "subscriber");
  await shot(a, "publisher");
  await a.locator(".im-more summary").tap();
  await tap(a, "channel-team");
  const row = id(a, "team-" + (await b.evaluate(() => localStorage.getItem("lh.userId"))));
  const boxes = row.getByRole("checkbox");
  await boxes.first().tap();
  await boxes.nth(1).waitFor();
  assert.equal(await id(b, "chat-composer").count(), 0);
  await boxes.nth(1).tap();
  await id(b, "chat-composer").waitFor();
  await shot(a, "team");
  const news = "小组分享将在周五晚上七点开始。";
  await send(b, news);
  for (const reader of [a, c]) await reader.locator(".im-thread").getByText(news).waitFor();
  await shot(b, "broadcast");
  await id(b, "chat-attach-input").setInputFiles({
    name: "聚会安排.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Friday 19:00"),
  });
  await c.locator("a.chat-media-file").waitFor();
  await boxes.nth(1).tap();
  await id(b, "channel-reading").waitFor();
  await a.keyboard.press("Escape");
  // Reopen with no decrypted object URL after revoking both privileges.
  await a.locator(".im-more summary").tap();
  await tap(a, "channel-team");
  await boxes.first().tap();
  await boxes.nth(1).waitFor({ state: "detached" });
  await a.keyboard.press("Escape");
  await open(c, "channel", "晨光每日一读");
  const attachment = c.locator("a.chat-media-file");
  await attachment.waitFor();
  assert.equal(
    await attachment.evaluate(async (el) => (await fetch(el.href)).text()),
    "Friday 19:00",
  );
  console.log("Admin publishing, encrypted delivery to a non-friend and revocation passed");
  await more("channel-team");
  await tap(id(a, "team-" + uid), "channel-remove");
  await shot(a, "remove");
  await tap(a, "channel-remove-confirm");
  await id(a, "team-" + uid).waitFor({ state: "detached" });
  await a.keyboard.press("Escape");
  await id(c, "im-thread").waitFor({ state: "detached" });
  await c.goto(active);
  await c.locator(".channel-form [role=alert]").waitFor();
  assert.equal((await api(c, thread + "/messages")).status(), 403);
  await more("channel-invite");
  await tap(a, "invite-create");
  await a.waitForFunction(
    (old) => document.querySelector('[data-testid="board-link"]')?.value !== old,
    active,
  );
  const changed = await id(a, "board-link").inputValue();
  await close();
  await c.goto(changed);
  await tap(c, "channel-subscribe");
  await id(c, "channel-reading").waitFor();
  await id(c, "notice-banner").waitFor();
  assert.equal(await c.locator(".chat-bubble").count(), 0);
  console.log("Revoked preview, rotation, removal, rejoin and announcement visibility passed");
  await c.locator(".im-more summary").tap();
  await tap(c, "channel-leave");
  await id(c, "chat-list-empty").waitFor();
  assert.equal((await api(c, thread + "/messages")).status(), 403);
  await a.locator(".im-thread-title").getByText("1 人订阅").waitFor();
  await tap(a, "chat-back-list");
  await tap(a, "chat-tab-all");
  await shot(a, "conversation-types");
  await tap(a, "chat-compose-open");
  await tap(a, "chat-compose-kind-channel");
  assert.equal(await id(a, "chat-compose-create").isDisabled(), true);
  await id(a, "chat-compose-title").fill("等待订阅");
  await tap(a, "chat-compose-create");
  await id(a, "channel-refresh").waitFor();
  assert.equal(await id(a, "chat-composer").count(), 0);
  await tap(a, "channel-invite");
  await tap(a, "invite-create");
  assert.match(await id(a, "board-link").inputValue(), /#channel=[0-9a-f]{48}$/);
  assert.deepEqual(errors, []);
  console.log("Friend join, private audience, future posts and unsubscribe passed");
} catch (e) {
  for (const ctx of browser.contexts())
    for (const p of ctx.pages()) {
      console.log(p.url(), (await p.locator("body").innerText()).slice(-270));
    }
  throw e;
} finally {
  await browser.close();
}
