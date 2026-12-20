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
const title = "橄榄树读经小组";
const notice = "本周六 09:00 · 诗篇 23 篇\n请带一句你想和大家分享的经文。";
async function open(p) {
  await p.goto(chat);
  await tap(p, "chat-tab-group");
  await p.locator(".convo-row").filter({ hasText: title }).tap();
  await id(p, "chat-composer").waitFor();
}
async function send(a, b, text) {
  await id(a, "chat-composer").fill(text);
  await a.locator(".im-send").tap();
  await id(b, "im-thread").getByText(text, { exact: true }).waitFor();
}
async function pin(p) {
  await p.locator('[data-testid^="message-actions-"]').last().tap();
  await tap(p, "message-pin");
}
const options = { isMobile: true, hasTouch: true };
try {
  const { a, b } = await pair(browser, errors, { width: 390, options });
  const other = await b.evaluate(() => localStorage.getItem("lh.userId"));
  const group = await api(a, "chat/conversations", "POST", {
    kind: "group",
    title,
    memberIds: [other],
  });
  assert.equal(group.status(), 201);
  await open(a);
  await open(b);
  await tap(a, "group-open");
  await shot(a, "tools");
  await tap(a, "board-notice");
  await id(a, "notice-input").fill(notice);
  await shot(a, "editing");
  await tap(a, "notice-publish");
  await id(a, "notice-body").waitFor();
  await tap(a, "board-close");
  await id(b, "notice-banner").waitFor();
  await tap(b, "notice-banner");
  assert.equal(await id(b, "notice-body").textContent(), notice);
  assert.equal(await id(b, "notice-edit").count(), 0);
  await tap(b, "board-close");
  await send(a, b, "入群前的读经安排");
  await pin(a);
  await id(b, "pin-banner").waitFor();
  await tap(a, "group-open");
  await tap(a, "board-invite");
  await tap(a, "invite-create");
  const link = await id(a, "board-link").inputValue();
  assert.ok(link.startsWith(chat + "#join="));
  await shot(a, "link");
  await tap(a, "board-close");
  console.log("Announcement, encrypted pin, member restrictions and invite creation passed");
  const c = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width: 360, height: 800 },
    ...options,
  });
  c.on("dialog", (d) => (d.type() === "confirm" ? d.accept() : d.dismiss()));
  c.on("pageerror", (e) => errors.push(e.message));
  c.setDefaultTimeout(20000);
  await c.route("https://**", (r) => r.abort());
  await c.goto(link);
  await tap(c, "login-switch-mode");
  await id(c, "login-handle").fill("join" + crypto.randomUUID().slice(0, 8));
  await id(c, "login-password").fill(crypto.randomUUID());
  await id(c, "login-nickname").fill("远山");
  await tap(c, "login-submit");
  await id(c, "invite-apply").waitFor();
  assert.equal(await c.getByText(title, { exact: true }).count(), 1);
  await shot(c, "preview");
  await tap(c, "invite-apply");
  await id(c, "invite-refresh").waitFor();
  await shot(c, "pending");
  await tap(a, "requests-banner");
  await id(a, "request-approve").waitFor();
  await shot(a, "queue");
  await tap(a, "request-approve");
  await id(a, "request-approve").waitFor({ state: "detached" });
  await tap(a, "board-close");
  await tap(c, "invite-open");
  await id(c, "notice-banner").waitFor();
  assert.equal(await id(c, "pin-banner").count(), 0);
  assert.equal(await c.getByText("入群前的读经安排").count(), 0);
  assert.equal(new URL(c.url()).hash, "");
  await tap(c, "notice-banner");
  await shot(c, "announcement");
  await tap(c, "board-close");
  const ready = c.waitForResponse((r) => r.url().endsWith("/v1/keys/bundle") && r.ok());
  await tap(c, "chat-upload-keys-confirm");
  await ready;
  console.log("Logged out link, registration, live approval, history cutoff and notice passed");
  await send(a, c, "欢迎远山！我们从第一节开始。");
  await pin(a);
  await id(c, "pin-banner").filter({ hasText: "欢迎远山" }).waitFor();
  await shot(c, "pinned");
  await tap(c, "pin-banner");
  assert.equal(await id(c, "pin-clear").count(), 0);
  await tap(a, "pin-clear");
  await id(c, "pin-banner").waitFor({ state: "detached" });
  await tap(a, "group-open");
  await tap(a, "board-invite");
  await tap(a, "invite-revoke");
  await id(a, "board-link").waitFor({ state: "detached" });
  await c.goto(chat);
  await tap(c, "chat-tab-group");
  await tap(c, "group-join");
  await id(c, "invite-input").fill(link);
  await tap(c, "invite-preview");
  await c.locator(".gb-sheet [role=alert]").waitFor();
  await shot(c, "revoked");
  assert.deepEqual(errors, []);
  console.log("New pin, jump, unpin, manual link entry and revocation passed");
} finally {
  await browser.close();
}
