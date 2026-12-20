// Run with local Vite and Wrangler. Creates a disposable local user and private plan.
// LOCAL_WEB_PORT=5173 CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-reading-local.mjs
import { chromium } from "playwright";
import assert from "node:assert/strict";
const base = "http://localhost:" + (Number(process.env.LOCAL_WEB_PORT) || 5173);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const p = await b.newPage({
    viewport: { width: 390, height: 824 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
  });
  p.setDefaultTimeout(15000);
  const errors = [];
  p.on("pageerror", (error) => errors.push(error.message));
  await p.route("https://**", (r) => r.abort());
  const health = await p.request.get(base + "/health");
  assert.equal((await health.json()).env, "development");
  const registration = await p.request.post(base + "/v1/auth/register", {
    data: {
      handle: "read" + crypto.randomUUID().slice(0, 8),
      password: crypto.randomUUID(),
      nickname: "读者",
      locale: "zh-CN",
    },
  });
  assert.ok(registration.ok());
  const data = await registration.json();
  await p.addInitScript((data) => {
    for (const key of ["token", "uid", "deviceId", "userId"])
      localStorage.setItem("lh." + key, data[key]);
    localStorage.setItem("lh.locale", "zh-CN");
  }, data);
  const id = (name) => p.getByTestId(name);
  const tap = (name) => id(name).tap();
  const current = (step) =>
    p.locator('[data-testid="plans-timeline-' + step + '"][aria-current=step]').waitFor();
  const capture = async (name) => {
    if (process.env.READING_SHOTS) {
      await p.waitForTimeout(450);
      await p.screenshot({ path: process.env.READING_SHOTS + "/" + name + ".png" });
    }
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  const readerRequests = [];
  p.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/v1/bible/") || path.startsWith("/v1/me/vault/")) {
      readerRequests.push(request.method() + " " + path);
    }
  });
  const historyWrite = () => p.waitForResponse((res) =>
    res.request().method() === "PUT" && res.url().endsWith("/vault/reader_history"));
  const initialSync = historyWrite();
  await p.goto(base + "/app/bible/cuvs/john/1");
  const verse = (n) => p.locator('.verse-inline[data-verse="' + n + '"]');
  await verse(51).waitFor({ state: "attached" });
  await capture("reader");
  // The bundled edition must not start a server download or prefetch neighbors.
  assert.ok((await initialSync).ok());
  assert.ok(!readerRequests.some((path) => path.includes("/v1/bible/")));
  readerRequests.length = 0;
  await p.context().setOffline(true);
  for (let chapter = 2; chapter <= 4; chapter++) {
    await tap("reader-bottom-next-chapter");
    await p.waitForURL(base + "/app/bible/cuvs/john/" + chapter);
  }
  await verse(54).waitFor({ state: "attached" });
  assert.equal(await p.evaluate(() =>
    JSON.parse(localStorage.getItem("lh.reader.place." + localStorage.getItem("lh.userId"))).chapter,
  ), 4);
  await p.waitForTimeout(1700);
  assert.deepEqual(readerRequests, []);
  // Restore the network at the exact moment the last chapter changes.
  const resumed = historyWrite();
  await tap("reader-bottom-next-chapter");
  await p.waitForURL(base + "/app/bible/cuvs/john/5");
  await p.context().setOffline(false);
  assert.ok((await resumed).ok());
  assert.deepEqual(readerRequests, ["PUT /v1/me/vault/reader_place", "PUT /v1/me/vault/reader_history"]);
  const saved = await p.evaluate(async () => {
    const { api } = await import("/src/lib/api.ts");
    const { decryptJson } = await import("/src/lib/note-crypto.ts");
    async function read(kind) {
      const { blob } = await api("/v1/me/vault/" + kind);
      return decryptJson(blob.ciphertext, blob.iv, "vault:" + kind);
    }
    const place = await read("reader_place");
    const history = await read("reader_history");
    return [place.chapter, history.entries.map((entry) => entry.chapter)];
  });
  assert.deepEqual(saved, [5, [5, 4, 3, 2, 1]]);
  await p.goto(base + "/app/bible/cuvs/john/1");
  await verse(51).waitFor({ state: "attached" });
  await verse(3).tap();
  await tap("reader-dock-study");
  await p.locator(".bible-study-body").first().waitFor();
  await capture("study");
  await tap("study-next");
  assert.match(await id("reader-study-panel").locator("h2").innerText(), /1:4/);
  await tap("reader-study-tab-library");
  assert.equal(await id("study-weread").getAttribute("href"), "https://wd.bible/verse/jhn.1.4.cunps");
  assert.equal(await id("study-endao").getAttribute("href"), "https://ebook.endao.co/");
  await tap("study-topic-heart");
  assert.equal(await id("study-volume").getAttribute("href"), "https://ebook.endao.co/zh-CN/book/500");
  for (const site of ["study-weread", "study-endao", "study-volume"]) {
    assert.match(await id(site).getAttribute("rel"), /noreferrer/);
  }
  await capture("library");
  await tap("reader-study-tab-dict");
  await id("reader-study-dict-input").fill("G26");
  await tap("reader-dictionary-result-G26");
  await id("reader-study-dict-focus").waitFor();
  await capture("dictionary");
  await tap("reader-study-tab-crossrefs");
  await tap("reader-study-xref-0");
  await p.waitForURL(/\/gen\/1\?verse=1/);
  await verse(1).waitFor();
  await tap("reader-quick-search");
  await id("reader-search-input").fill("太初有道");
  const hit = id("reader-search-panel").locator("li button").first();
  await hit.waitFor();
  await capture("search");
  await hit.tap();
  await p.waitForURL(/\/john\/1\?verse=1/);
  await verse(51).waitFor({ state: "attached" });
  await p.goto(base + "/app/plans");
  await id("guide-prayer").waitFor();
  await capture("plans");
  await tap("daily-toggle");
  await capture("daily");
  await tap("daily-read");
  await p.locator("[data-reading]").first().waitFor();
  await tap("reader-done-return-plans");
  await id("daily-read").waitFor();
  await p.locator(".daily-response summary").tap();
  const note = "本地自动化测试";
  await p.locator(".daily-response textarea").fill(note);
  const posted = p.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/v1/annotations"));
  await tap("journal-save");
  assert.ok(!(await posted).postData().includes(note));
  await p.locator('.reading-journal [role="status"]').waitFor();
  await tap("daily-finish");
  await p.reload();
  await id("guide-prayer").waitFor();
  assert.match(await id("daily-toggle").innerText(), /已完成/);
  await tap("guide-prayer");
  await capture("guide");
  await tap("guide-start");
  let planId;
  for (let day = 1; day <= 3; day++) {
    await current("pause");
    if (day === 1) await capture("today");
    await tap("plans-start-reading");
    await p.locator("[data-reading]").first().waitFor();
    assert.equal(await p.locator("[data-reading]").count(), [9, 6, 9][day - 1]);
    if (day === 1) {
      planId = new URL(p.url()).searchParams.get("planId");
      assert.ok(planId);
      await capture("passage");
      assert.ok((await id("reader-done-return-plans").boundingBox()).y >= 0);
      await tap("reader-quick-search");
      await id("reader-search-input").fill("约 3:16");
      await tap("reader-jump");
      await p.waitForURL("**/john/3?**");
      assert.equal(new URL(p.url()).searchParams.get("planId"), planId);
    }
    await tap("reader-done-return-plans");
    await current("reflect");
    if (day === 1) {
      await p.reload();
      await current("reflect");
      await capture("reflect");
    }
    await tap("plans-next-step");
    await current("pray");
    await tap("plans-next-step");
    await current("act");
    await tap("plans-advance-day");
    if (day === 1) {
      await current("pause");
      await p.goto(base + "/app/plans?resume=1&day=1&planId=" + planId);
      await current("pause");
      await p.waitForURL(base + "/app/plans?planId=" + planId);
      const stale = await p.request.post(base + "/v1/plans/" + planId + "/devotion", {
        headers: { Authorization: "Bearer " + data.token },
        data: { expectedDay: 0, step: "pray" },
      });
      assert.equal(stale.status(), 409);
    }
  }
  await id("plans-panel-done").waitFor();
  await capture("finished");
  const tooFar = await p.request.post(base + "/v1/plans/" + planId + "/progress", {
    headers: { Authorization: "Bearer " + data.token },
    data: { expectedDay: 3, day: 4 },
  });
  assert.equal(tooFar.status(), 400);
  await p.locator(".reading-schedule summary").tap();
  await p.locator(".reading-schedule a").first().tap();
  await p.locator("[data-reading]").first().waitFor();
  await tap("reader-back-to-plans");
  await id("plans-panel-done").waitFor();
  await id("plans-done-" + planId).waitFor();
  assert.deepEqual(errors, []);
  console.log("Passed mobile reading, study, search, journal, plan progress and stale day checks.");
} finally {
  await b.close();
}
