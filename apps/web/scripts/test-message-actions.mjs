import { chromium } from "playwright";
import assert from "node:assert/strict";
import { pair, id, url } from "./local-chat-pair.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors = [];
const chat = url + "/app/chat";
const tap = (p, key) => id(p, key).tap();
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
  const bubble = (p, text) => p.locator(".chat-bubble").filter({ hasText: text }).first();
  const menu = async (p, text) => bubble(p, text).locator(".im-action-trigger").tap();
  const day = "周六早晨七点，我们一起读诗篇 23 篇。";
  const next = "周日早晨八点，我们一起读诗篇 23 篇。";
  const verse = "耶和华是我的牧者，我必不致缺乏。";
  const group = await create(a, "group", "溪水旁 · 周末共读");
  await open(a, "dm", "小溪");
  await send(a, day);
  await send(a, verse);
  await bubble(b, verse).waitFor();
  await menu(b, day);
  assert.equal(await id(b, "message-edit").count(), 0);
  await b.locator(".im-emoji-bar button").filter({ hasText: "🙏" }).tap();
  await bubble(a, day).locator(".im-reactions").waitFor();
  await id(a, "chat-composer").fill("这个草稿不应被覆盖");
  await menu(a, day);
  await shot(a, "actions");
  await tap(a, "message-edit");
  await id(a, "edit-text").fill(next);
  await shot(a, "edit");
  await tap(a, "message-confirm");
  await bubble(b, next).waitFor();
  assert.equal(await id(a, "chat-composer").inputValue(), "这个草稿不应被覆盖");
  await bubble(a, next).locator(".im-reactions button").tap();
  await bubble(b, next).locator(".im-reactions").getByText("🙏 2").waitFor();
  await shot(b, "reaction");
  await bubble(b, next).locator(".im-reactions button").tap();
  await bubble(a, next).locator(".im-reactions").getByText("🙏 1").waitFor();
  await id(a, "chat-composer").fill("");
  await id(a, "chat-attach-input").setInputFiles({
    name: "本周共读.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Psalm 23"),
  });
  await b.locator("a.chat-media-file").waitFor();
  await menu(a, verse);
  await tap(a, "message-select");
  await bubble(a, next).tap();
  await a.locator("a.chat-media-file").tap();
  assert.equal(await a.locator("[data-picked=true]").count(), 3);
  await shot(a, "selected");
  await tap(a, "batch-forward");
  await tap(a, "target-" + group);
  await shot(a, "forward");
  let n = 0,
    wire;
  await a.route("**/v1/chat/conversations/" + group + "/messages", async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    n++;
    if (n === 2) {
      wire = r.request().postDataJSON();
      const res = await r.fetch();
      assert.equal(res.status(), 201);
      return r.abort();
    }
    if (n === 3) assert.deepEqual(r.request().postDataJSON(), wire);
    return r.continue();
  });
  await tap(a, "message-confirm");
  await a.locator(".im-task [role=alert]").waitFor();
  await shot(a, "retry");
  await tap(a, "message-confirm");
  await id(a, "message-confirm").waitFor({ state: "hidden" });
  await open(b, "group", "溪水旁");
  await bubble(b, next).waitFor();
  await bubble(b, verse).waitFor();
  const file = b.locator("a.chat-media-file");
  await file.waitFor();
  assert.equal(await file.evaluate(async (el) => (await fetch(el.href)).text()), "Psalm 23");
  assert.match(await b.locator(".chat-bubble").first().innerText(), /周日早晨/);
  assert.equal(n, 4);
  assert.equal(await b.locator(".chat-bubble").count(), 3);
  await shot(b, "forwarded");
  await menu(a, verse);
  await tap(a, "message-select");
  await bubble(a, next).tap();
  await tap(a, "batch-recall");
  await shot(a, "confirm");
  await tap(a, "message-confirm");
  await id(b, "message-recalled").nth(1).waitFor();
  assert.equal(await bubble(b, next).count(), 0);
  await shot(b, "recalled");
  await open(b, "dm", "清晨");
  await bubble(b, next).waitFor();
  assert.equal(await bubble(b, day).count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS encrypted edit, draft, reactions, ordered selection, attachment copy, recall and reload",
  );
} catch (e) {
  for (const ctx of browser.contexts())
    for (const p of ctx.pages()) {
      console.log(p.url(), (await p.locator("body").innerText()).slice(-270));
    }
  throw e;
} finally {
  await browser.close();
}
