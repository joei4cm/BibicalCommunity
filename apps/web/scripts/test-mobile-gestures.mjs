// Run against local Vite and Wrangler only, using disposable accounts.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { pair, id } from "./local-chat-pair.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors = [];
try {
  const { a, b } = await pair(browser, errors, {
    width: 320,
    options: { isMobile: true, hasTouch: true },
  });
  const touch = await a.context().newCDPSession(a);
  const shot = async (name) => {
    if (process.env.MEDIA_SHOTS)
      await a.screenshot({ path: process.env.MEDIA_SHOTS + "/" + name + ".png" });
  };
  async function drag(element, dx, dy = 0, hold = false, flick = false) {
    const rect = await element.boundingBox();
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2;
    const send = (type, i) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: x + (dx * i) / 5, y: y + (dy * i) / 5 }],
      });
    await send("touchStart", 0);
    if (hold) await a.waitForTimeout(610);
    else
      for (let i = 1; i <= 5; i++) {
        if (!flick) await a.waitForTimeout(36);
        await send("touchMove", i);
      }
    if (!hold && !flick) await a.waitForTimeout(80);
    await send("touchEnd", 5);
    await a.waitForTimeout(235);
  }
  await id(a, "chat-back-list").tap();
  await id(b, "chat-composer").fill("周末一起读经吗？");
  const sent = b.waitForResponse((r) => r.url().endsWith("/messages") && r.status() === 201);
  await id(b, "chat-composer").press("Enter");
  await sent;
  await a.reload();
  await id(a, "chat-convo-badge").waitFor({ timeout: 20000 });
  await id(a, "chat-tab-unread").tap();
  const row = a.locator(".im-convo-list .convo-row").first();
  await row.waitFor();
  const tone = await row.locator(".im-avatar").getAttribute("data-tone");
  await drag(row, -98, 0, false, true);
  await a.locator(".row-open").waitFor();
  await shot("swipe-list");
  await id(a, "row-pin").tap();
  await row.locator("strong svg").waitFor();
  await a.waitForTimeout(225);
  await drag(row, 0, 0, true);
  await a.locator(".row-open").waitFor();
  await id(a, "row-archive").tap();
  await id(a, "chat-list-empty").waitFor();
  await id(a, "chat-tab-archived").tap();
  await row.waitFor();
  await drag(row, -105);
  await id(a, "row-archive").tap();
  await row.waitFor({ state: "hidden" });
  await id(a, "chat-tab-all").tap();
  await row.tap();
  await a.locator(".im-thread-bar .im-avatar").waitFor();
  assert.equal(await a.locator(".im-thread-bar .im-avatar").getAttribute("data-tone"), tone);
  const bubble = a.locator(".chat-bubble-text").first();
  await bubble.getByText("周末一起读经吗？").waitFor();
  await drag(bubble, 25, 50);
  assert.equal(await id(a, "reply-draft").count(), 0);
  await drag(bubble, 86);
  await id(a, "reply-draft").waitFor();
  await a.keyboard.press("Escape");
  await id(a, "reply-draft").waitFor({ state: "hidden" });
  await drag(bubble, 0, 0, true);
  await shot("actions");
  await a.locator(".im-actions").waitFor();
  await a.locator(".im-actions button").first().tap();
  await id(a, "reply-draft").waitFor();
  await a.setViewportSize({ width: 320, height: 430 });
  await id(a, "chat-composer").fill("明天见");
  const box = await id(a, "chat-composer").boundingBox();
  assert.ok(box.y + box.height <= 430);
  assert.ok(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot("small-thread");
  await a.setViewportSize({ width: 390, height: 820 });
  await id(a, "chat-back-list").tap();
  await row.getByText(/明天见/).waitFor();
  await shot("draft");
  await row.tap();
  await id(a, "reply-draft").waitFor();
  await a.locator(".im-send").tap();
  await b.locator(".im-thread button.im-quote").waitFor();
  await id(b, "chat-composer").fill("收到");
  await id(b, "chat-composer").press("Enter");
  await a.getByText("收到", { exact: true }).first().waitFor();
  await shot("thread");
  assert.deepEqual(errors, []);
  console.log("Passed unread, swipe, hold, pin, archive/restore, avatar, draft, reply and send");
} finally {
  await browser.close();
}
