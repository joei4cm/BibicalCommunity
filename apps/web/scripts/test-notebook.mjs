import { zipSync,strToU8 } from "fflate";
import { chromium } from "playwright";
import { id, url } from "./local-chat-pair.mjs";
import assert from "node:assert/strict";

// One disposable account against local D1. The clock belongs only to this page.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const p = await browser.newPage({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  timezoneId: "UTC",
  serviceWorkers: "block",
});
const tap = (n) => id(p, n).tap();
const shot = async (name) => {
  if (process.env.READING_SHOTS)
    await p.screenshot({ path: process.env.READING_SHOTS + "/" + name + ".png" });
};
const errors = [];
try {
  p.setDefaultTimeout(15000);
  await p.route("https://**", (r) => r.abort());
  assert.equal((await (await p.request.get(url + "/health")).json()).env, "development");
  const reg = await p.request.post(url + "/v1/auth/register", {
    data: {
      handle: "audit" + crypto.randomUUID().slice(0, 7),
      password: crypto.randomUUID(),
      nickname: "清溪",
      locale: "zh-CN",
    },
  });
  assert.equal(reg.status(), 200);
  const user = await reg.json();
  await p.addInitScript((user) => {
    for (const k of ["token", "uid", "deviceId", "userId"])
      localStorage.setItem("lh." + k, user[k]);
  }, user);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(url + "/app/bible/cuvs/john/1");
  const open = async (n) => {
    await p.locator('[data-verse="' + n + '"]').tap();
    await tap("reader-dock-note");
  };
  const modal = id(p, "reader-note-compose"),
    field = id(p, "note-body");
  const first = "光照在黑暗里，我也愿意成为家人的光。";
  await open(1);
  await field.fill(first);
  for (const key of ["note-close", "note-save"]) {
    const box = await id(p, key).boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44);
  }
  await field.focus();
  await p.keyboard.press("Shift+Tab");
  assert.ok(await modal.locator("blockquote").evaluate((el) => el === document.activeElement));
  await p.keyboard.press("Tab");
  await shot("verse");
  for (const key of ["Tab", "Tab", "Shift+Tab", "Tab"]) {
    await p.keyboard.press(key);
    assert.ok(await modal.evaluate((m) => m.contains(document.activeElement)));
  }
  await p.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  assert.equal(await p.evaluate(() => document.activeElement.dataset.testid), "reader-dock-note");
  await tap("reader-clear-selection");
  await p.locator('[data-verse="3"]').tap();
  await tap("reader-dock-study");
  await tap("reader-study-tab-library");
  await id(p,"epub-file").setInputFiles({
    name:"研读.epub",mimeType:"application/epub+zip",
    buffer:Buffer.from(zipSync({
      "META-INF/container.xml":strToU8('<container><rootfile full-path="b.opf"/></container>'),
      "b.opf":strToU8('<package><title>研读</title><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><itemref idref="a"/></package>'),
      "a.xhtml":strToU8("<html><body><h1>创造之初</h1></body></html>"),
    })),
  });
  await tap("epub-open");
  await tap("epub-mark");
  await id(p,"epub-note").fill("从这里看见创造之美");
  await id(p,"epub-reader").getByText("已存本机").waitFor();
  await tap("epub-close");
  await tap("clip-verse");
  await tap("study-write");
  assert.equal(await field.inputValue(), "");
  await field.fill("万物是藉着他造的。");
  await p.locator(".epub-sources summary").tap();
  await tap("epub-append");
  assert.match(await field.inputValue(),/^万物是藉着他造的。[\s\S]*创造之美[\s\S]*《研读》/);
  await shot("citation");
  let unblock, ready;
  const wait = new Promise((r) => (unblock = r)),
    sent = new Promise((r) => (ready = r));
  await p.route("**/v1/annotations", async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    const res = await r.fetch();
    ready({ body: r.request().postDataJSON(), status: res.status() });
    await wait;
    await r.fulfill({ response: res });
  });
  await tap("note-save");
  const { body, status } = await sent;
  assert.equal(status, 201);
  assert.doesNotMatch(JSON.stringify(body),/创造之美|创造之初|研读/);
  assert.deepEqual(body.ref, { book: "John", chapter: 1, verseStart: 3, verseEnd: 3 });
  const newer = "万物是藉着他造的。今天从身边的小事开始感恩。";
  await field.fill(newer);
  unblock();
  await modal.locator('[role="status"]').filter({ hasText: "新改动" }).waitFor();
  assert.equal(await field.inputValue(), newer);
  await shot("updated");
  await p.unroute("**/v1/annotations");
  await p.goBack();
  await modal.waitFor({ state: "detached" });
  const library = id(p, "reader-study-tab-library");
  assert.equal(await library.getAttribute("aria-pressed"), "true");
  await id(p,"epub-open").waitFor();
  await tap("clips-open");
  await shot("clips");
  await tap("clips-write");
  await modal.waitFor();
  const appended = await field.inputValue();
  assert.ok(appended.startsWith(newer + "\n\n│ "));
  assert.match(appended, /— 约翰福音 1:3/);
  await p.keyboard.press("Escape");
  await modal.waitFor({state:"detached"});
  await tap("clips-open");
  await tap("clips-write");
  await modal.waitFor();
  assert.equal(await field.inputValue(), appended);
  await tap("note-close");
  await modal.waitFor({state:"detached"});
  assert.equal(await library.getAttribute("aria-pressed"), "true");
  await tap("study-close");
  await tap("reader-clear-selection");
  await open(1);
  assert.equal(await field.inputValue(), first);
  assert.equal(await id(p,"epub-append").count(),0);
  await tap("note-close");
  await modal.waitFor({ state: "detached" });
  console.log("Passage isolation, delayed acknowledgement, keyboard focus, Back and Escape passed");

  await p.clock.setFixedTime(new Date("2026-12-20T23:59:00Z"));
  await p.goto(url + "/app/plans");
  await id(p, "daily-toggle").waitFor();
  await id(p, "plans-loading").waitFor({state: "detached"});
  await tap("daily-toggle");
  await p.locator(".daily-response summary").tap();
  const daily = p.locator(".daily-response textarea");
  const midnight = "睡前的默想，明早接着写。";
  await daily.fill(midnight);
  await p.waitForFunction(() =>
    Object.keys(localStorage).some((k) => k.includes(".journal.daily.")),
  );
  await p.clock.setFixedTime(new Date("2026-12-21T00:02:00Z"));
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal(await daily.inputValue(), midnight);
  await p.reload();
  await id(p, "daily-toggle").waitFor();
  await id(p, "plans-loading").waitFor({state: "detached"});
  await tap("daily-toggle");
  await p.locator(".daily-response summary").tap();
  await p.locator(".daily-response textarea:enabled").waitFor();
  assert.equal(await daily.inputValue(), "");
  await tap("daily-toggle");
  const shelf = id(p, "draft-shelf");
  await shelf.locator("summary").tap();
  await tap("resume-daily");
  assert.equal(await field.inputValue(), midnight);
  await shot("yesterday");
  await tap("note-close");
  await id(p, "draft-editor").waitFor({ state: "detached" });
  console.log("Midnight preserves the open editor and yesterday's draft after restart");

  const current = (step) =>
    p.locator('[data-testid="plans-timeline-' + step + '"][aria-current=step]').waitFor();
  await tap("guide-prayer");
  await tap("guide-start");
  await current("pause");
  await tap("plans-start-reading");
  await p.locator("[data-reading]").first().waitFor();
  await tap("reader-done-return-plans");
  await current("reflect");
  await p.locator(".plans-today .reading-journal summary").tap();
  const plan = "第一天的默想，希望明天重读。";
  await p.locator(".plans-today .reading-journal textarea").fill(plan);
  await tap("plans-next-step");
  await current("pray");
  await tap("plans-next-step");
  await current("act");
  await id(p, "plans-save-finish").waitFor();
  await id(p, "plans-advance-day").scrollIntoViewIfNeeded();
  await shot("choice");
  await tap("plans-advance-day");
  await current("pause");
  await p.reload();
  await current("pause");
  await shelf.locator("summary").tap();
  await id(p, "resume-plan").waitFor();
  assert.equal(await id(p, "resume-verse").count(), 2);
  await shot("shelf");
  await tap("resume-plan");
  assert.equal(await field.inputValue(), plan);
  await id(p, "draft-editor").locator("blockquote").waitFor();
  await shot("history");
  await tap("note-close");
  await p.locator(".reading-schedule summary").first().tap();
  await tap("schedule-draft");
  assert.equal(await field.inputValue(), plan);
  const post = p.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/v1/annotations"),
  );
  await tap("note-save");
  const recorded = (await post).postDataJSON();
  assert.deepEqual(recorded.ref, { book: "Matt", chapter: 6, verseStart: 5, verseEnd: 13 });
  await id(p, "draft-editor").getByText("已保存到经文笔记").waitFor();
  await tap("note-close");
  await current("pause");
  assert.equal(await id(p, "resume-plan").count(), 0);
  assert.equal(await p.locator(".plans-today progress").getAttribute("value"), "1");
  assert.deepEqual(errors, []);
  console.log("Saved past plan day on original passage without changing today's progress");
  const openStudy = async page => {
    await page.goto(url + "/app/bible/cuvs/john/1");
    await page.locator('[data-verse="3"]').tap();
    await id(page,"reader-dock-study").tap();
    await id(page,"reader-study-tab-library").tap();
    await id(page,"library-transfer").tap();
  };
  const password = "试验-换机-epub-手记-12";
  await openStudy(p);
  assert.equal(await id(p,"clips-open").innerText(), "整理 1");
  const localTray = async page => page.evaluate(async () => {
    const {localBooks} = await import("/src/lib/epub-library.ts");
    return localBooks(localStorage.getItem("lh.userId")).get("clips","tray");
  });
  const previousTray=await localTray(p);
  assert.ok(previousTray.iv && previousTray.ciphertext && !JSON.stringify(previousTray).includes("万物"));
  await tap("study-pull");
  await p.getByText(/新增 .*篇本机副本/).waitFor();
  await id(p,"library-password").fill(password);
  await id(p,"library-confirm").fill(password);
  await tap("library-run");
  const [archive] = await Promise.all([p.waitForEvent("download"),tap("library-download")]);
  const fresh = await browser.newPage({hasTouch:true,viewport:{width:1080,height:810}});
  fresh.setDefaultTimeout(15000);
  await fresh.addInitScript(user=>{
    for(const key of ["token","uid","userId","deviceId"])localStorage.setItem("lh."+key,user[key]);
  },user);
  await openStudy(fresh);
  assert.equal(await id(fresh,"clips-open").count(),0);
  await id(fresh,"study-next").tap();
  await id(fresh,"clip-verse").tap();
  await id(fresh,"library-switch").tap();
  await id(fresh,"library-file").setInputFiles(await archive.path());
  await id(fresh,"library-password").fill(password);
  await id(fresh,"library-run").tap();
  await id(fresh,"library-inventory").filter({hasText:"1 份 EPUB 原件"}).waitFor();
  assert.equal(await id(fresh,"epub-open").count(),0);
  assert.match(await id(fresh,"library-clips").innerText(), /新增 1 · 重复 0/);
  await id(fresh,"library-restore").tap();
  await id(fresh,"clips-open").filter({hasText:"整理 2"}).tap();
  const firstClip=id(fresh,"clips-panel").locator(".clip-row b").first();
  assert.match(await firstClip.innerText(), /1:4/);
  assert.notEqual((await localTray(fresh)).ciphertext,previousTray.ciphertext);
  await id(fresh,"clips-search").fill("万物");
  assert.match(await firstClip.innerText(), /1:3/);
  assert.equal(await id(fresh,"clips-panel").locator("blockquote").count(),1);
  await id(fresh,"clips-close").tap();
  await id(fresh,"study-notes").locator("summary").tap();
  const filter=id(fresh,"study-filter");
  for(const value of [newer,plan,midnight]){
    await filter.fill(value);
    await id(fresh,"study-entry").filter({hasText:value}).first().waitFor();
  }
  await id(fresh,"study-resume").first().tap();
  await fresh.getByText(/已放入草稿/).waitFor();
  await fresh.reload();
  await fresh.locator('[data-verse="3"]').tap();
  await id(fresh,"reader-dock-study").tap();
  await id(fresh,"clips-open").filter({hasText:"整理 2"}).waitFor();
  await id(fresh,"reader-study-tab-library").tap();
  await id(fresh,"study-notes").locator("summary").tap();
  await filter.fill(plan);
  await id(fresh,"study-entry").filter({hasText:plan}).first().waitFor();
  await fresh.goto(url+"/app/plans");
  await id(fresh,"draft-shelf").locator("summary").tap();
  await id(fresh,"resume-daily").tap();
  assert.equal(await id(fresh,"note-body").inputValue(),midnight);
  await fresh.close();
  console.log("Phone to fresh desktop restored EPUB, saved notes, daily reflection and verse drafts");
  const wiped = await p.evaluate(async () => {
    const { localBooks } = await import("/src/lib/epub-library.ts");
    const { wipeLocalClientState } = await import("/src/lib/local-wipe.ts");
    const owner = localBooks(localStorage.getItem("lh.userId"));
    const [book] = await owner.list();
    const rows = await owner.dump(book.id);
    const guest = localBooks("guest");
    await guest.insert(book.id, rows);
    await wipeLocalClientState();
    let rejected = false;
    try { await owner.insert(book.id, rows); } catch { rejected = true; }
    return [(await owner.list()).length,(await owner.marks(book.id)).length,
      (await guest.list()).length, rejected, localStorage.getItem("lh.token"), await owner.get("clips","tray")];
  });
  assert.deepEqual(wiped, [0,0,1,true,null,undefined]);
  console.log("Wipe removed library, preserved guest books and blocked stale readers");
} catch (error) {
  if (process.env.GITHUB_ACTIONS) {
    const line = error.stack?.match(/test-notebook\.mjs:(\d+):/)?.[1] ?? 1;
    console.error(`::error file=apps/web/scripts/test-notebook.mjs,line=${line}::Notebook ${error.name} at line ${line}`);
  }
  throw error;
} finally {
  await browser.close();
}
