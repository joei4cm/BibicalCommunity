import assert from "node:assert/strict";
import { chromium } from "playwright";
import { id, url, pair } from "./local-chat-pair.mjs";

// Local Vite + Wrangler only. No production accounts or third-party requests.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const options = { isMobile: true, hasTouch: true };
const errors = [];
async function shot(p, name) {
  if (process.env.READING_SHOTS)
    await p.screenshot({ path: process.env.READING_SHOTS + "/" + name + ".png" });
}
async function checkStorage(p, kind, text) {
  await p.waitForFunction(
    (kind) =>
      Object.keys(localStorage).some(
        (k) => k.startsWith("lh.drafts.v1.") && k.includes("." + kind + "."),
      ),
    kind,
  );
  assert.ok(!(await p.evaluate(() => JSON.stringify(localStorage))).includes(text));
}
async function register(resume) {
  const p = await browser.newPage({
    ...options,
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  p.setDefaultTimeout(15000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("https://**", (r) => r.abort());
  assert.equal((await (await p.request.get(url + "/health")).json()).env, "development");
  const tap = (n) => id(p, n).tap();
  await p.goto(url + "/app/read/daily");
  await tap("daily-finish");
  await p.goto(url + "/app/read/ps/119?verse=90");
  const verse = id(p, "reader-current-verse").filter({ hasText: ":90" });
  await verse.waitFor();
  await p.locator('.tab-bar a[href="/app/login"]').tap();
  await tap("login-switch-mode");
  assert.equal(await id(p, "register-resume").isChecked(), false);
  if (resume) {
    await tap("register-resume");
    await shot(p, "resume");
  }
  await id(p, "login-handle").fill("ux" + crypto.randomUUID().slice(0, 8));
  await id(p, "login-password").fill(crypto.randomUUID());
  await tap("login-submit");
  await p.waitForURL(url + "/app/bible/cuvs/" + (resume ? "ps/119" : "john/1"));
  if (resume) await verse.waitFor();
  await p.locator('.tab-bar a[href="/app/plans"]').tap();
  assert.equal((await id(p, "daily-toggle").innerText()).includes("已完成"), resume);
  console.log("Registration guest position and reflection opt-in =", resume);
  return p;
}
async function session(p) {
  return p.evaluate(() =>
    Object.fromEntries(
      ["lh.userId", "lh.token", "lh.uid", "lh.deviceId"].map((k) => [k, localStorage.getItem(k)]),
    ),
  );
}
async function journal(p, other) {
  const tap = (n) => id(p, n).tap();
  const text = "求你让我留意身边需要帮助的人。";
  const field = p.locator(".daily-response textarea");
  await tap("daily-toggle");
  await p.locator(".daily-response summary").tap();
  await field.fill("修改");
  await field.clear();
  await field.fill(text);
  await tap("journal-keep");
  await tap("daily-toggle");
  assert.equal(await field.inputValue(), text);
  await checkStorage(p, "journal", text);
  const owner = await session(p);
  // Use two real local sessions in the same storage, as on a shared device.
  await p.evaluate((other) => Object.assign(localStorage, other), other);
  await p.reload();
  await tap("daily-toggle");
  await p.locator(".daily-response summary").tap();
  await field.waitFor();
  await p.locator(".daily-response textarea:enabled").waitFor();
  assert.equal(await field.inputValue(), "");
  await p.evaluate((owner) => Object.assign(localStorage, owner), owner);
  await p.reload();
  await id(p, "daily-toggle").filter({ hasText: "有草稿" }).tap();
  await field.waitFor();
  assert.equal(await field.inputValue(), text);
  await id(p, "journal-keep").scrollIntoViewIfNeeded();
  await shot(p, "journal");
  await p.context().setOffline(true);
  await tap("daily-finish");
  await p.locator(".daily-response [role=alert]").waitFor();
  assert.equal(await field.inputValue(), text);
  await p.context().setOffline(false);
  await p.reload();
  await id(p, "daily-toggle").filter({ hasText: "有草稿" }).tap();
  await field.waitFor();
  const ids = [];
  await p.route("**/v1/annotations", async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    const response = await r.fetch();
    assert.ok(response.ok());
    ids.push((await response.json()).id);
    return ids.length === 1 ? r.abort("failed") : r.fulfill({ response });
  });
  await tap("daily-finish");
  await p.locator(".daily-response [role=alert]").waitFor();
  assert.equal(await field.inputValue(), text);
  assert.doesNotMatch(await id(p, "daily-toggle").innerText(), /已完成/);
  await id(p, "journal-keep").scrollIntoViewIfNeeded();
  await shot(p, "retry");
  await tap("daily-finish");
  await id(p, "daily-toggle").filter({ hasText: "已完成" }).waitFor();
  assert.ok(ids[0]);
  assert.deepEqual(ids, [ids[0], ids[0]]);
  await p.reload();
  await tap("daily-toggle");
  await p.locator(".daily-response summary").tap();
  assert.equal(await field.inputValue(), "");
  console.log(
    "Journal collapse, encrypted reload, lost acknowledgement and idempotent retry passed",
  );
}
async function chat() {
  const { a, b } = await pair(browser, errors, { width: 390, options });
  const message = "早安，平安！";
  const text = "我们今晚一起读诗篇 119 篇吧。";
  await id(b, "chat-composer").fill(message);
  await b.locator(".im-send").click();
  await a.locator(".im-thread").getByText(message, { exact: true }).waitFor();
  await a.locator(".im-action-trigger").first().click();
  await a.locator(".im-actions button").first().click();
  await id(a, "reply-draft").waitFor();
  const composer = id(a, "chat-composer");
  await composer.fill(text);
  await id(a, "chat-back-list").tap();
  await a.locator('.tab-bar a[href*="bible"]').tap();
  await a.locator('[data-verse="2"]').waitFor();
  await a.locator('.tab-bar a[href="/app/chat"]').tap();
  await id(a, "comms-tab-contacts").tap();
  await id(a, "comms-tab-chat").tap();
  await checkStorage(a, "chat", text);
  await a.reload();
  await a.locator(".convo-row").filter({ hasText: text }).first().click();
  await id(a, "reply-draft").waitFor();
  assert.equal(await composer.inputValue(), text);
  await shot(a, "reply");
  const messages = "**/v1/chat/conversations/*/messages";
  await a.route(messages, (r) =>
    r.request().method() === "POST" ? r.abort("failed") : r.continue(),
  );
  const failed = a.waitForEvent(
    "requestfailed",
    (r) => r.method() === "POST" && r.url().endsWith("/messages"),
  );
  await a.locator(".im-send").click();
  await failed;
  await a.waitForFunction(
    (text) => document.querySelector("[data-testid=chat-composer]")?.value === text,
    text,
  );
  await id(a, "reply-draft").waitFor();
  await a.unroute(messages);
  await a.locator(".im-send").click();
  await b.locator(".im-thread").getByText(text, { exact: true }).waitFor();
  await b.locator(".im-thread .im-quote").getByText(message).waitFor();
  await a.waitForFunction(
    () =>
      !Object.keys(localStorage).some((k) => k.includes(".chat.") && k.startsWith("lh.drafts.")),
  );
  assert.equal(await composer.inputValue(), "");
  console.log(
    "Encrypted chat reply, navigation, reload, failed send and successful delivery passed",
  );
}
try {
  const consented = await register(true);
  await journal(await register(false), await session(consented));
  await consented.close();
  await chat();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
