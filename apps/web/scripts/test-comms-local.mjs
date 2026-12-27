import { chromium } from "playwright";
import assert from "node:assert/strict";
import { url, id, pair } from "./local-chat-pair.mjs";
// Run against local Vite + Wrangler only. Creates two disposable local accounts.
// CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-comms-local.mjs
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors = [];
const signals = new Map();
async function shot(p, name) {
  if (process.env.READING_SHOTS)
    await p.screenshot({ path: process.env.READING_SHOTS + "/" + name + ".png" });
}
async function direct(p) {
  return p.evaluate(async () => {
    const response = await fetch("/v1/chat/conversations", {
      headers: { Authorization: "Bearer " + localStorage.getItem("lh.token") },
    });
    const { conversations } = await response.json();
    return conversations.find((c) => c.kind === "dm");
  });
}
try {
  const { a, b } = await pair(browser, errors, {
    init(p) {
      p.on("websocket", (ws) => {
        if (!ws.url().includes("/v1/chat-stream/")) return;
        ws.on("framereceived", (event) => {
          if (event.payload !== "changed") errors.push("Unexpected update frame");
          signals.set(p, (signals.get(p) ?? 0) + 1);
        });
      });
    },
  });
  await id(a, "chat-back-list").click();
  await id(b, "chat-composer").fill("早安，平安！");
  await id(b, "chat-composer").press("Enter");
  await id(b, "chat-receipt-sent").first().waitFor();
  await a.goto(url + "/app/chat");
  await id(a, "chat-convo-badge").waitFor();
  await a.locator(".convo-row").first().click();
  await a.getByText("早安，平安！", { exact: true }).first().waitFor();
  const box = id(a, "chat-composer");
  await box.fill("也愿你平安");
  await box.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.equal(await box.inputValue(), "也愿你平安");
  await box.press("Shift+Enter");
  await box.pressSequentially("Hi");
  await a.locator(".im-send").click();
  await b
    .getByText(/也愿你平安/)
    .first()
    .waitFor();

  await a.locator(".im-action-trigger").first().click();
  await a.locator(".im-actions button").first().click();
  await id(a, "reply-draft").waitFor();
  await box.fill("今晚一起读诗篇 23 篇，好吗？");
  await box.press("Enter");
  await b.locator(".im-thread .im-quote").getByText("早安，平安！").waitFor();
  await b.locator(".im-thread .im-quote").click();
  await b.locator(".im-more summary").click();
  await id(b, "pin-chat").click();
  await id(b, "chat-find").click();
  await b.locator(".im-find input").fill("诗篇");
  assert.equal(await b.locator(".im-find [role=status]").textContent(), "1/1");
  await b.locator(".im-find input").press("Escape");
  await id(b, "chat-composer").fill("好啊，七点见。🌿");
  await id(b, "chat-composer").press("Enter");
  await a.locator(".im-thread").getByText("好啊，七点见。🌿").waitFor();
  await b.context().grantPermissions(["clipboard-write", "clipboard-read"]);
  await b.locator(".chat-bubble").last().click({ button: "right" });
  await b.locator(".im-actions button").nth(1).click();
  await b.locator(".im-flash").waitFor();
  assert.equal(await b.evaluate(() => navigator.clipboard.readText()), "好啊，七点见。🌿");

  const friend = await a.evaluate(() => localStorage.getItem("lh.userId"));
  for (const title of ["周三读经小组", "晨祷伙伴"]) {
    assert.equal(
      await b.evaluate(
        async ({ title, friend }) =>
          (
            await fetch("/v1/chat/conversations", {
              method: "POST",
              headers: {
                Authorization: "Bearer " + localStorage.getItem("lh.token"),
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ kind: "group", title, memberIds: [friend] }),
            })
          ).ok,
        { title, friend },
      ),
      true,
    );
  }
  assert.ok(signals.get(a) && signals.get(b), "Each account should receive update frames");
  // Simulate an HTTP-only proxy for the remainder of the recipient session.
  let blocked = 0;
  await b.route("**/watch", (r) => {
    blocked++;
    return r.abort();
  });
  // Exercise real cursor pagination with a small page size.
  const pages = "**/messages?*";
  await b.route(pages, (r) => {
    const u = new URL(r.request().url());
    u.searchParams.set("limit", "2");
    return r.continue({ url: u.href });
  });
  await b.goto(url + "/app/chat");
  await b.locator(".convo-row").filter({ hasText: "清晨" }).click();
  await id(b, "quote-locate").click();
  await b.locator("button.im-quote").waitFor();
  await b.locator(".im-thread").getByText("早安，平安！", { exact: true }).first().waitFor();
  assert.equal(await b.locator(".chat-bubble").count(), 4);
  await b.unroute(pages);
  await b.locator(".im-action-trigger").nth(2).click();
  await b.locator(".im-actions button").first().click();
  await id(b, "chat-composer").fill("我把阅读笔记也带上");
  await shot(b, "desktop");
  assert.ok(
    await id(b, "chat-list-tabs").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    "Desktop should fit the draft tab without hiding archive",
  );
  await b.locator(".convo-row").filter({ hasText: "晨祷伙伴" }).click();
  await id(b, "reply-draft").waitFor({ state: "hidden" });
  assert.equal(await id(b, "chat-composer").inputValue(), "");
  await b.locator(".convo-row").first().click();
  await id(b, "reply-draft").waitFor();
  assert.equal(await id(b, "chat-composer").inputValue(), "我把阅读笔记也带上");

  await id(b, "chat-composer").fill("");
  await b.keyboard.press("Escape");
  await id(b, "reply-draft").waitFor({ state: "hidden" });
  // Fail the recipient's first attachment GET. Retry must serve the original bytes.
  await b.route("**/v1/media/**", (r) => r.abort(), { times: 1 });
  await id(a, "chat-attach-input").setInputFiles({
    name: "reading.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Psalm 23"),
  });
  await b.getByRole("button", { name: /重新下载/ }).click();
  const file = b.locator("a.chat-media-file");
  await file.waitFor();
  assert.equal(await file.evaluate(async (el) => (await fetch(el.href)).text()), "Psalm 23");

  assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await box.fill("我的草稿");
  await id(a, "chat-back-list").click();
  await a.locator(".convo-row-preview").filter({ hasText: "草稿 · 我的草稿" }).waitFor();
  assert.equal(await id(a, "chat-convo-badge").count(), 0);
  await id(a, "chat-tab-drafts").click();
  await id(a, "chat-search").fill("小溪 草稿");
  assert.equal(await a.locator(".convo-row").count(), 1);
  await shot(a, "drafts");
  await id(a, "chat-tab-all").click();
  await id(a, "chat-search").fill("不存在的昵称");
  await a.getByText("清空搜索").click();
  await id(a, "chat-search").fill("小溪");
  await a.locator(".convo-row").filter({ hasText: "小溪" }).click();
  assert.equal(await box.inputValue(), "我的草稿");
  await a.route("**/messages", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await box.press("Enter");
  await id(a, "chat-retry").waitFor();
  assert.match(await a.locator(".draft-pending").innerText(), /发送未确认/);
  assert.equal(await box.inputValue(), "我的草稿");
  await id(a, "chat-back-list").click();
  await a.locator(".convo-row").filter({ hasText: "发送未确认" }).click();
  await id(a, "chat-retry").waitFor();
  assert.equal(await box.inputValue(), "我的草稿");
  await a.unroute("**/messages");
  await box.press("Enter");
  await b.getByText("我的草稿", { exact: true }).first().waitFor();
  // A long message must scroll inside the thread, without moving the input off-screen.
  await box.fill(Array.from({ length: 45 }, (_, i) => "平安 " + i).join("\n"));
  await box.press("Enter");
  await a
    .getByText(/平安 44/)
    .first()
    .waitFor();
  const log = id(a, "chat-messages");
  await log.evaluate((el) => {
    el.scrollTop = 0;
  });
  await a.locator(".jump-latest").waitFor();
  await b
    .getByText(/平安 44/)
    .first()
    .waitFor();
  await id(b, "chat-composer").fill("新消息提示");
  await id(b, "chat-composer").press("Enter");
  await a.locator(".jump-latest b", { hasText: /^1$/ }).waitFor();
  assert.ok(await log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight > 96));
  await shot(a, "reading");
  await a.waitForTimeout(600);
  const pending = await direct(a);
  assert.equal(pending.unreadCount, 1, "Background polling must not acknowledge unseen messages");
  await id(a, "chat-back-list").click();
  await id(a, "chat-convo-badge").waitFor();
  await a.locator(".convo-row").filter({ hasText: "小溪" }).click();
  const ack = a.waitForResponse((r) => r.url().endsWith("/read") && r.ok());
  let dropped = 0;
  await a.route(
    "**/read",
    (r) => {
      dropped++;
      return r.abort();
    },
    { times: 1 },
  );
  await a.locator(".jump-latest").click();
  await a.locator(".jump-latest").waitFor({ state: "hidden" });
  assert.ok(await log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 5));
  const { lastReadAt } = await (await ack).json();
  assert.equal(dropped, 1);
  assert.equal((await direct(a)).unreadCount, 0);
  const stale = await a.evaluate(
    async ({ id, at }) => {
      const res = await fetch("/v1/chat/conversations/" + id + "/read", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + localStorage.getItem("lh.token"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ at }),
      });
      return res.json();
    },
    { id: pending.id, at: lastReadAt - 10000 },
  );
  assert.equal(stale.lastReadAt, lastReadAt, "A delayed receipt cannot rewind a newer device");
  await id(a, "chat-back-list").click();
  await id(a, "chat-search").fill("新消息提示");
  await a.locator(".convo-row").filter({ hasText: "小溪" }).waitFor();
  await id(a, "chat-search").fill("");
  // Opening a long unread page should land on the boundary, not the last line.
  const sent = b.waitForResponse(
    (r) => r.url().endsWith("/messages") && r.ok() && r.request().method() === "POST",
  );
  await id(b, "chat-composer").fill(
    "下周的读经安排\n" + Array.from({ length: 36 }, (_, n) => "第 " + (n + 1) + " 天").join("\n"),
  );
  await id(b, "chat-composer").press("Enter");
  await sent;
  await a.goto(url + "/app/chat");
  await a.locator(".convo-row").filter({ hasText: "小溪" }).click();
  await log.getByText(/下周的读经安排/).waitFor();
  await id(a, "chat-unread-line").waitFor();
  await a.waitForTimeout(650);
  const offset = await log.evaluate(
    (el) =>
      el.querySelector(".im-unread").getBoundingClientRect().top - el.getBoundingClientRect().top,
  );
  assert.ok(offset >= -1 && offset < 60, "Unread line should be in view, got " + offset);
  assert.equal((await direct(a)).unreadCount, 1);
  await shot(a, "unread");
  const quote = log.locator("button.im-quote").first();
  await quote.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const beforeJump = await log.evaluate((el) => el.scrollTop);
  await quote.click();
  await id(a, "quote-return").click();
  assert.ok(
    Math.abs((await log.evaluate((el) => el.scrollTop)) - beforeJump) < 3,
    "Returning from a quote must preserve the exact reading position",
  );
  await id(a, "chat-back-list").click();
  for (const tab of ["calendar", "inbox", "contacts"]) {
    await id(a, "comms-tab-" + tab).click();
    await id(a, "comms-" + tab).waitFor();
  }
  await a.getByPlaceholder("搜索昵称、UID 或小组").fill("小溪");
  await a.locator(".contacts-row-cta button").first().click();
  await id(a, "chat-composer").waitFor();
  assert.ok(blocked > 0, "Polling should still receive messages without a socket");
  assert.deepEqual(errors, []);
  console.log(
    "Passed: WebSocket updates, HTTP fallback, friendship, DM, unread, IME, quote, copy, pin, pagination, attachment retry, search, drafts, scroll and retry",
  );
} finally {
  await browser.close();
}
