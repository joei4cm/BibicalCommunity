import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { pair, url, id } from "./local-chat-pair.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors = [];
const options = { isMobile: true, hasTouch: true };
const password = crypto.randomUUID();
const chat = "周六一起读约翰福音吗？";
const note = "光照在黑暗里，黑暗却不接受光。";
const fresh = "周日见，记得带上手记。";
const shot = async (p, name) => {
  if (process.env.READING_SHOTS)
    await p.screenshot({ path: process.env.READING_SHOTS + "/" + name + ".png" });
};
const saved = (p, kind) =>
  p.waitForFunction(
    (kind) =>
      Object.keys(localStorage).some(
        (k) => k.startsWith("lh.drafts.") && k.includes("." + kind + "."),
      ),
    kind,
  );
async function panel(p) {
  await p.goto(url + "/app/me?section=system");
  await id(p, "backup-open").tap();
  await id(p, "backup-import").waitFor();
}
async function verify(p, phrase) {
  await id(p, "backup-password").fill(phrase);
  await id(p, "backup-action").tap();
}
try {
  const { a, b } = await pair(browser, errors, { width: 390, options });
  await id(a, "chat-composer").fill(chat);
  await saved(a, "chat");
  await a.goto(url + "/app/bible/cuvs/john/1");
  await a.locator('[data-verse="1"]').tap();
  await id(a, "reader-dock-note").tap();
  await id(a, "note-body").fill(note);
  await saved(a, "journal");
  await panel(a);
  await a.waitForFunction(
    () =>
      [...document.querySelectorAll(".backup-stats strong")].map((n) => n.textContent).join() ===
      "1,1",
  );
  await id(a, "backup-open").evaluate((e) => e.scrollIntoView({ block: "start" }));
  await shot(a, "backup");
  await id(a, "backup-confirm").fill(password);
  await verify(a, password);
  const download = a.waitForEvent("download");
  await id(a, "backup-save").tap();
  const data = await readFile(await (await download).path(), "utf8");
  for (const text of [chat, note, password, "convo_", "verse."]) assert.ok(!data.includes(text));
  console.log("Downloaded an encrypted chat and journal archive");
  await panel(b);
  await id(b, "backup-import").tap();
  await id(b, "backup-paste").fill(data);
  await verify(b, password);
  await id(b, "backup-error").waitFor();
  assert.equal(await id(b, "backup-preview").count(), 0);
  const other = await browser.newPage({
    ...options,
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  other.on("pageerror", (e) => errors.push(e.message));
  await other.route("https://**", (r) => r.abort());
  const auth = await a.evaluate(() =>
    Object.fromEntries(
      ["lh.token", "lh.userId", "lh.uid", "lh.deviceId"].map((k) => [k, localStorage.getItem(k)]),
    ),
  );
  await other.addInitScript((auth) => {
    for (const [k, v] of Object.entries(auth)) localStorage.setItem(k, v);
  }, auth);
  await other.goto(url + "/app/chat");
  await other.locator(".convo-row").first().tap();
  await id(other, "chat-composer").fill(fresh);
  await saved(other, "chat");
  await panel(other);
  await id(other, "backup-import").tap();
  await other.context().setOffline(true);
  await id(other, "backup-file").setInputFiles({
    name: "test.lh-drafts",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(data),
  });
  await verify(other, crypto.randomUUID());
  await id(other, "backup-error").waitFor();
  console.log("Rejected wrong account and wrong passphrase");
  await verify(other, password);
  await id(other, "backup-preview").waitFor();
  await id(other, "backup-open").evaluate((e) => e.scrollIntoView({ block: "start" }));
  await shot(other, "restore");
  await other.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith("lh.drafts.") && k.includes(".journal."))
        throw new DOMException("full", "QuotaExceededError");
      return original.call(this, k, v);
    };
    window.resumeWrites = () => {
      Storage.prototype.setItem = original;
    };
  });
  await id(other, "backup-action").tap();
  await id(other, "backup-error").waitFor();
  await other.evaluate(() => window.resumeWrites());
  await id(other, "backup-action").tap();
  await id(other, "backup-result").waitFor();
  assert.deepEqual((await id(other, "backup-result").innerText()).match(/\d+/g), ["1", "1"]);
  await other.context().setOffline(false);
  await other.goto(url + "/app/chat");
  await other.locator(".convo-row").first().tap();
  await id(other, "chat-alternative").waitFor();
  assert.equal(await id(other, "chat-alternative").count(), 1);
  assert.equal(await id(other, "chat-composer").inputValue(), fresh);
  await shot(other, "versions");
  await id(other, "chat-alternative").tap();
  assert.equal(await id(other, "chat-composer").inputValue(), chat);
  await other.goto(url + "/app/plans");
  await id(other, "draft-shelf").locator("summary").tap();
  await id(other, "resume-verse").first().tap();
  assert.equal(await id(other, "note-body").inputValue(), note);
  assert.deepEqual(errors, []);
  console.log(
    "Offline restore resumes after quota failure, preserves two versions and reopens the note",
  );
} finally {
  await browser.close();
}
