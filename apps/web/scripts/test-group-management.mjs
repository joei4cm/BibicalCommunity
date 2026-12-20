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
const member = (p, name) => id(p, "group-member").filter({ hasText: name });
async function manage(p, name, action, hours) {
  await member(p, name).locator(".gm-person").tap();
  if (action === "mute") await shot(p, "actions");
  await tap(p, "group-" + action);
  if (hours) await tap(p, "group-hours-" + hours);
  if (action === "mute" || action === "transfer") {
    await p.locator(".gm-confirm small").filter({ hasText: /U_/ }).waitFor();
    await shot(p, action);
  }
  await confirm(p);
}
async function confirm(p) {
  const response = p.waitForResponse(
    (r) => r.url().endsWith("/members") && r.request().method() === "POST",
  );
  await tap(p, "group-confirm");
  assert.equal((await response).status(), 200);
  await id(p, "group-confirm").waitFor({ state: "detached" });
}
async function open(p) {
  await p.goto(chat);
  await tap(p, "chat-tab-group");
  await p.locator(".convo-row").filter({ hasText: "橄榄树读经小组" }).tap();
  await id(p, "chat-composer").waitFor();
}
try {
  const { a, b, user } = await pair(browser, errors, {
    width: 390,
    options: { isMobile: true, hasTouch: true },
  });
  const { p: c } = await user("远山", 360);
  await c.goto(chat);
  const uid = (p) => p.evaluate(() => localStorage.getItem("lh.userId"));
  const fr = await (await api(a, "friends/request", "POST", { userId: await uid(c) })).json();
  assert.ok((await api(c, "friends/requests/" + fr.id + "/accept", "POST")).ok());
  const group = await api(a, "chat/conversations", "POST", {
    kind: "group",
    title: "橄榄树读经小组",
    memberIds: [await uid(b)],
  });
  assert.equal(group.status(), 201);
  await open(a);
  await open(b);
  await tap(a, "group-open");
  await tap(a, "group-add");
  await id(a, "group-friend").filter({ hasText: "远山" }).tap();
  await shot(a, "add");
  await confirm(a);
  await member(a, "远山").waitFor();
  await manage(a, "小溪", "promote");
  await member(a, "小溪").filter({ hasText: "管理员" }).waitFor();
  await shot(a, "team");
  await id(a, "group-search").fill("小溪");
  assert.equal(await id(a, "group-member").count(), 1);
  await id(a, "group-search").clear();
  await tap(a, "group-filter-team");
  assert.equal(await id(a, "group-member").count(), 2);
  await tap(a, "group-filter-all");
  // Esc in a confirmation must never close the conversation behind the dialog.
  await member(a, "小溪").locator(".gm-person").tap();
  await tap(a, "group-transfer");
  await id(a, "group-confirm").waitFor();
  await a.keyboard.press("Escape");
  await id(a, "group-search").waitFor();
  await a.keyboard.press("Escape");
  await id(a, "group-sheet").waitFor({state: "detached"});
  await id(a, "chat-composer").waitFor();
  await tap(a, "group-open");
  await open(c);
  const ready = c.waitForResponse((r) => r.url().endsWith("/v1/keys/bundle") && r.ok());
  await id(c, "chat-upload-keys-confirm").click();
  await ready;
  await tap(a, "group-close");
  const welcome = "欢迎远山，今晚一起读诗篇第 23 篇。";
  await id(a, "chat-composer").fill(welcome);
  await a.locator(".im-send").tap();
  for (const p of [b, c]) await id(p, "im-thread").getByText(welcome, { exact: true }).waitFor();
  await tap(a, "group-open");
  console.log("Both peers decrypted the group welcome after the roster changed");
  const draft = "今晚我们一起读诗篇。";
  await id(c, "chat-composer").fill(draft);
  await tap(b, "group-open");
  await member(b, "远山").waitFor();
  assert.ok(await member(b, "清晨").locator(".gm-person").isDisabled());
  await manage(b, "远山", "mute", 24);
  await id(c, "group-muted").waitFor();
  assert.equal(await id(c, "chat-composer").count(), 0);
  await shot(c, "restricted");
  await tap(b, "group-filter-restricted");
  assert.equal(await id(b, "group-member").count(), 1);
  await manage(b, "远山", "unmute");
  await id(c, "chat-composer").waitFor();
  assert.equal(await id(c, "chat-composer").inputValue(), draft);
  await shot(c, "draft");
  console.log(
    "Added friend, promoted admin, searched, filtered, muted and restored the draft live",
  );
  await tap(b, "group-filter-all");
  await tap(a, "group-close");
  const update = "我们七点开始。";
  await id(a, "chat-composer").fill(update);
  let intercept;
  const blocked = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Missing outgoing group message")), 15000);
    intercept = (route) => {
      clearTimeout(timeout);
      resolve(route);
    };
  });
  await a.route("**/v1/chat/conversations/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    intercept(route);
  });
  await a.locator(".im-send").tap();
  const route = await blocked;
  const rejected = a.waitForResponse((r) => r.request() === route.request());
  await manage(b, "远山", "remove");
  await route.continue();
  assert.equal((await rejected).status(), 409);
  await a.unroute("**/v1/chat/conversations/*/messages");
  await a.locator(".im-banner").filter({ hasText: /群/ }).waitFor();
  assert.equal(await id(a, "chat-composer").inputValue(), update);
  await shot(a, "review");
  await tap(b, "group-close");
  await a.locator(".im-send").tap();
  await id(b, "im-thread").getByText(update, { exact: true }).waitFor();
  await shot(b, "delivered");
  console.log("Old audience refused, draft retained, reviewed message delivered to new roster");
  await tap(a, "group-open");
  await id(c, "im-thread").waitFor({ state: "detached" });
  await member(a, "远山").waitFor({ state: "detached" });
  await manage(a, "小溪", "transfer");
  await id(a, "group-leave").waitFor();
  assert.equal(await id(a, "group-add").count(), 0);
  await tap(a, "group-leave");
  await shot(a, "leave");
  await confirm(a);
  await id(a, "im-thread").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("Removed member lost the open thread, transferred ownership and exited");
} finally {
  await browser.close();
}
