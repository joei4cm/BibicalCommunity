// Run after a production build. Default: cold PWA with Chromium offline.
// PACKAGED_DIST: serve a native bundle like a local WebView, deny all remote traffic.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { strToU8, zipSync } from "fflate";
import { preview } from "vite";

const packaged = process.env.PACKAGED_DIST;
const server = await preview({
  configFile: false,
  build: { outDir: packaged || fileURLToPath(new URL("../dist", import.meta.url)) },
  preview: { host: "127.0.0.1" },
});
const origin = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });
  const failures = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) && !url.startsWith(origin + "v1/")) return route.continue();
    failures.push(url);
    return route.abort();
  });
  if (!packaged) {
    // Only install the service worker. No chapter, study or reflection views yet.
    const install = await context.newPage();
    await install.goto(origin + "icon.svg");
    await install.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js");
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error("SW install timeout")), 45000)),
      ]);
    });
    await install.close();
    await context.setOffline(true);
  } else {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "onLine", { value: false });
      // Exercise the fallback used by WebViews without native gzip streams.
      window.DecompressionStream = undefined;
    });
  }

  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => failures.push(e.message));
  const id = (name) => page.getByTestId(name);
  const tap = (name) => id(name).tap();
  const verse = (n) => page.locator('.verse-inline[data-verse="' + n + '"]');
  if (!packaged) {
    await page.goto(origin + "app/");
    await verse(51).waitFor({ state: "attached" });
    await page.goto(origin + "app/chat");
    await id("login-page").waitFor();
  }
  await page.goto(origin);
  await tap("landing-cta");
  await verse(51).waitFor({ state: "attached" });
  const texture = page.locator(".bible-reader > .reader-paper-layer");
  assert.equal(await texture.count(), 0);
  await tap("reader-dock-expand");
  await tap("reader-layout-btn");
  await tap("reader-pattern-olive");
  await tap("reader-weight-light");
  await tap("reader-layout-done");
  await texture.waitFor({ state: "attached" });
  assert.equal(await texture.evaluate((el) => getComputedStyle(el).pointerEvents), "none");
  await verse(3).tap();
  await tap("reader-dock-study");
  await page.locator(".bible-study-body").first().waitFor();
  assert.match(await id("reader-study-commentary").innerText(), /1:1–5/);
  assert.match(await id("study-intro").innerText(), /本章导读/);
  assert.match(await id("reader-study-commentary").innerText(), /中文机器翻译/);
  assert.match(await id("study-art-invite").innerText(), /起初的光/);
  assert.match(await id("aq-body-188905").innerText(), /道就是神/);
  await tap("parallel-text");
  assert.match(await id("parallel-reading").innerText(),/万物都是借着祂造的[\s\S]*存在/);
  await tap("parallel-find");
  await id("parallel-input").fill("１：３");
  await id("parallel-hit-ccb-43-1").locator("summary").tap();
  assert.match(await id("parallel-hit-ccb-43-1").innerText(),/存在/);
  await tap("parallel-filter-1");
  await id("parallel-hit-188905").waitFor();
  await tap("parallel-filter-0");
  await id("parallel-input").fill("吞灭");
  await id("parallel-hit-ccb-43-2").locator("summary").tap();
  await tap("parallel-go-ccb-43-2");
  await id("parallel-reading").filter({hasText:"吞灭"}).waitFor();
  await tap("study-prev");
  await tap("study-prev");
  await id("parallel-reading").filter({hasText:"万物"}).waitFor();
  await tap("parallel-text");
  // Import and edit a personal EPUB without leaving the offline reader.
  await tap("reader-study-tab-library");
  const sample = zipSync({
    "META-INF/container.xml": strToU8('<container><rootfile full-path="b.opf"/></container>'),
    "b.opf": strToU8('<package><title>同行</title><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><itemref idref="a"/></package>'),
    "a.xhtml": strToU8('<html><body><h1>起初</h1><p>参约翰福音 1:3</p><p>万物</p><img src="https://example.org/external.jpg"/></body></html>'),
  });
  await id("epub-file").setInputFiles({
    name: "同行.epub", mimeType: "application/epub+zip", buffer: Buffer.from(sample),
  });
  await id("epub-open").waitFor();
  await id("epub-query").fill("万物");
  await tap("epub-search");
  await tap("epub-result");
  assert.equal(await id("epub-line-2").getAttribute("aria-pressed"),"true");
  await tap("epub-split");
  assert.match(await id("epub-bible").innerText(),/万物/);
  await tap("epub-verse-4");
  await id("epub-link").filter({hasText:"1:4"}).waitFor();
  await tap("epub-verse-3");
  await id("epub-link").filter({hasText:"1:3"}).waitFor();
  await tap("epub-mark");
  await id("epub-note").fill("起初的应许");
  await page.getByRole("button",{name:"松绿",exact:true}).tap();
  await id("epub-reader").getByText("已存本机").waitFor();
  await tap("epub-done");
  await tap("epub-close");
  await id("epub-query").fill("应许");
  await tap("epub-search");
  await tap("epub-mark-hit");
  await id("epub-line-2").locator('[data-ink="green"]').waitFor();
  await tap("epub-close");
  await tap("epub-clear");
  await tap("reader-study-tab-commentary");
  await tap("epub-hit");
  assert.equal(await id("epub-line-1").getAttribute("aria-pressed"), "true");
  await tap("epub-link");
  await id("epub-link").filter({ hasText: "关联本段" }).waitFor();
  await tap("epub-line-2");
  await id("epub-reader").locator('[aria-pressed=true]').filter({ hasText: "万物" }).waitFor();
  await tap("epub-link");
  await id("epub-link").filter({ hasText: "解除关联" }).waitFor();
  await tap("epub-close");
  await id("epub-hit").filter({ hasText: "手动关联" }).waitFor();
  await tap("reader-study-tab-library");
  await tap("epub-open");
  assert.equal(await id("epub-line-2").getAttribute("aria-pressed"), "true");
  await tap("epub-toc");
  await page.getByRole("searchbox", {name:"查找目录标题"}).fill("起初");
  await page.locator(".epub-title").tap();
  await id("epub-reader").locator('[aria-pressed=true]').filter({ hasText: "起初" }).waitFor();
  await tap("epub-close");
  const passphrase = "同读与同行-2026-私密书库";
  await tap("library-transfer");
  await id("library-password").fill(passphrase);
  await id("library-confirm").fill(passphrase);
  await tap("library-run");
  const [download] = await Promise.all([page.waitForEvent("download"), tap("library-download")]);
  const bytes = await readFile(await download.path());
  assert.equal(bytes.subarray(0,8).toString(), "GLBOOK02");
  assert.ok(!bytes.includes(Buffer.from("起初的应许")));
  await tap("library-transfer");
  await tap("epub-remove");
  await tap("epub-confirm");
  await id("epub-open").waitFor({ state: "detached" });
  await tap("library-transfer");
  await id("library-file").setInputFiles({
    name: download.suggestedFilename(), mimeType: "application/octet-stream", buffer: bytes,
  });
  await id("library-password").fill("a-wrong-password");
  await tap("library-run");
  await id("library-feedback").filter({hasText:/密码错误/}).waitFor();
  await id("library-password").fill(passphrase);
  await tap("library-run");
  await id("library-restore").waitFor();
  assert.equal(await id("epub-open").count(), 0);
  await tap("library-restore");
  await id("library-feedback").filter({hasText:/已恢复 1 本书、1 处/}).waitFor();
  const [original] = await Promise.all([page.waitForEvent("download"),tap("epub-original")]);
  assert.deepEqual(await readFile(await original.path()),Buffer.from(sample));
  await id("epub-query").fill("应许");
  await tap("epub-search");
  await tap("epub-mark-hit");
  await id("epub-line-2").locator('[data-ink="green"]').waitFor();
  await tap("epub-close");
  await tap("epub-clear");
  await tap("epub-remove");
  await tap("epub-confirm");
  await id("epub-open").waitFor({ state: "detached" });
  await tap("reader-study-tab-commentary");
  await tap("lens-note");
  assert.match(await id("lens-note-0").innerText(), /万物/);
  await tap("clip-lens-note-0");
  await tap("clip-verse");
  await tap("lens-question");
  assert.equal(await id("lens-question-0").getAttribute("open"), null);
  await id("lens-question-0").locator("summary").tap();
  assert.match(await id("lens-question-0").innerText(), /万物/);
  await tap("lens-context");
  await tap("lens-term-233143");
  await id("aq-body-term-233143").waitFor();
  await tap("clip-article-term-233143");
  await tap("clips-open");
  assert.equal(await id("clips-write").count(),0);
  const clips = id("clips-panel");
  assert.equal(await clips.locator("blockquote").count(),3);
  await tap("clips-first-1");
  assert.match(await clips.locator(".clip-row b").first().innerText(), /约翰福音 1:3/);
  await tap("clips-remove-0");
  await clips.locator("summary").tap();
  assert.match(await clips.locator("details p").innerText(), /UWTranslationNotes/);
  await tap("clips-close");
  await id("aq-body-term-233143").waitFor();
  await tap("lookup-back");
  await tap("reader-study-tab-commentary");
  await tap("lens-words");
  await tap("lens-open-g1109");
  assert.match(await id("ubs-g1109").innerText(), /本节[\s\S]*形成/);
  await tap("lookup-back");
  await tap("reader-study-tab-commentary");
  await tap("aq-intro");
  assert.match(await id("aq-body-340915").innerText(), /激发信心/);
  await tap("related-creed-2");
  assert.match(await id("classic-creed-2").innerText(), /和子句/);
  await tap("lookup-back");
  await tap("reader-study-tab-commentary");
  await tap("clue-Creation");
  await tap("compare-group");
  await tap("context-John.1.3");
  await page.locator(".tray-neighbor").filter({hasText:"生命"}).waitFor();
  await tap("remove-Col.1.16");
  const tray = id("compare-dialog");
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="compare-dialog"]')?.textContent.includes("创造天地"),
  );
  assert.match(await tray.innerText(), /万物/);
  await tap("up-John.1.3");
  assert.match(await tray.locator(".tray-card").first().innerText(), /约翰福音/);
  await tap("compare-close");
  await tap("reader-study-tab-commentary");
  await tap("study-art-invite");
  await page.waitForFunction(() =>
    document.querySelector(".art-hero img")?.naturalWidth > 0 &&
    document.querySelector('[data-testid="art-ref-preview-0"]')?.textContent?.includes("光"),
  );
  await tap("art-all");
  assert.equal(await id("art-index").locator("button").count(), 12);
  await tap("art-boat");
  await tap("art-zoom");
  await id("art-close").waitFor();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await id("art-close").waitFor({ state: "hidden" });
  assert.equal(await id("art-detail").locator("h3").innerText(), "井旁的对话");
  await tap("art-all");
  assert.ok(await id("art-well").evaluate((el) => el === document.activeElement));
  await tap("art-well");
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="art-ref-preview-2"]')?.textContent?.includes("水罐"),
  );
  const pages = page.locator(".study-pages");
  const offset = await pages.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(offset > 0);
  await tap("reader-study-tab-dict");
  await tap("reader-study-tab-art");
  assert.equal(await pages.evaluate((el) => el.scrollTop), offset);
  await tap("reader-study-tab-commentary");
  const outline = id("study-outline").locator("summary");
  assert.match(await outline.innerText(), /1:1-18/);
  await outline.tap();
  await tap("study-section-19");
  assert.match(await id("reader-study-panel").locator("h2").innerText(), /1:19/);
  await tap("reader-study-tab-art");
  await id("art-index").waitFor();
  await tap("reader-study-tab-commentary");
  await outline.tap();
  await tap("study-section-1");
  await tap("study-next");
  await tap("study-next");
  await tap("study-context");
  assert.equal(await page.locator(".study-lines p").count(), 5);
  await tap("context-4");
  assert.match(await id("reader-study-panel").locator("h2").innerText(), /1:4/);
  await tap("context-3");
  await tap("study-context");
  await tap("reader-study-tab-library");
  for (const site of ["study-weread", "study-endao"]) {
    assert.equal(await id(site).getAttribute("href"), null);
  }
  await tap("study-topic-contentment");
  assert.equal(await id("study-volume").getAttribute("href"), null);
  assert.match(await id("study-volume").innerText(), /稀世珍宝/);
  await id("study-compare").locator("summary").tap();
  await page.waitForFunction(() => document.querySelector('[data-testid="study-guide-preview-0"]')?.textContent?.includes("知足"));
  await id("study-import").fill("https://wd.bible/verse/jhn.3.99.cunps");
  assert.equal(await id("study-import-go").count(),0);
  await id("study-import").fill("https://wd.bible/verse/jhn.3.16.cunps?source=ignore");
  assert.match(await id("study-import-go").innerText(), /3:16/);
  await tap("reader-study-tab-dict");
  await id("reader-study-dict-input").fill("爱心");
  await tap("reader-dictionary-result-G26");
  await id("reader-study-dict-focus").waitFor();
  await id("study-word-0").waitFor();
  await tap("clip-strong-G26");
  await tap("clips-open");
  assert.match(await clips.innerText(), /Strong’s · G26 · ἀγάπη/);
  await id("clips-status").filter({hasText:"已加密保存到本机"}).waitFor();
  await tap("clips-backup");
  assert.equal(await page.getByLabel("备份范围").inputValue(),"clips");
  await id("library-password").fill(passphrase);
  await id("library-confirm").fill(passphrase);
  await tap("library-run");
  const [onlyClips]=await Promise.all([page.waitForEvent("download"),tap("library-download")]);
  const clipBytes=await readFile(await onlyClips.path());
  assert.equal(clipBytes.subarray(0,8).toString(),"GLBOOK03");
  assert.ok(!clipBytes.includes(Buffer.from("UWTranslationNotes")));
  await tap("library-switch");
  await id("library-file").setInputFiles({name:onlyClips.suggestedFilename(),mimeType:"application/octet-stream",buffer:clipBytes});
  await id("library-password").fill(passphrase);
  await tap("library-run");
  await id("library-clips").filter({hasText:/新增 0 · 重复 3/}).waitFor();
  assert.match(await id("library-inventory").innerText(),/仅恢复摘录，在这台设备上重新加密/);
  await tap("library-restore");
  await id("library-feedback").filter({hasText:/已合并摘录/}).waitFor();
  await tap("reader-study-tab-library");
  assert.equal(await id("study-topic-contentment").getAttribute("aria-pressed"), "true");
  await tap("reader-study-tab-dict");
  assert.match(await id("reader-study-dict-focus").innerText(), /G26/);
  await tap("reader-study-tab-crossrefs");
  await id("study-credit").waitFor();
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="reader-study-xref-preview-0"]')?.textContent?.includes("起初"),
  );
  await tap("reader-study-xref-0");
  await page.waitForURL(/\/app\/read\/gen\/1\?verse=1/);
  await tap("reader-quick-search");
  await tap("compare-open");
  assert.equal(await tray.locator(".tray-card").count(), 2);
  await tap("remove-Gen.1.1");
  await tap("compare-close");
  const lookup = id("reader-search-input");
  await lookup.fill("");
  await tap("classic-week");
  await tap("classic-day-1");
  await id("classic-father-9").waitFor();
  await tap("classic-result-wsc-1");
  await id("classic-wsc-1").waitFor();
  await tap("lookup-back");
  await tap("classic-book-hc");
  assert.match(await id("classic-hc-1").innerText(), /我身心都属于/);
  await tap("classic-next");
  await id("classic-hc-2").waitFor();
  await id("classic-index").selectOption("129");
  await id("classic-hc-129").waitFor();
  await tap("lookup-back");
  await lookup.fill("小要理 1");
  await tap("classic-result-wsc-1");
  await id("classic-ref-preview-0").filter({hasText:"荣耀"}).waitFor();
  await tap("lookup-back");
  await lookup.fill("恩典");
  await tap("aq-result-term-390731");
  assert.match(await id("aq-body-term-390731").innerText(), /施恩/);
  await tap("lookup-back");
  await lookup.fill("H430");
  await tap("ubs-result-h396");
  assert.match(await id("ubs-h396").textContent(), /天地的创造者/);
  await tap("lookup-back");
  await lookup.fill("λογος");
  await tap("ubs-result-g3076");
  assert.match(await id("ubs-g3076").textContent(), /约翰福音/);
  await tap("lookup-back");
  await lookup.fill("加利利");
  await tap("aq-result-340949");
  assert.match(await id("aq-body-340949").innerText(), /巴勒斯坦北部/);
  await tap("lookup-back");
  await tap("aq-result-700383");
  assert.match(await id("aq-body-700383").innerText(), /耶稣对打鱼的知识/);
  await tap("lookup-back");
  await lookup.fill("提比哩亚海");
  await tap("best-path");
  assert.match(await id("path-background").innerText(), /提比哩亚海/);
  await tap("lookup-back");
  await lookup.fill("约3:16–17；罗5:8");
  await id("pair-ref-1").waitFor();
  assert.match(await id("paired-refs").innerText(), /经文 × 2[\s\S]*罗马书/);
  await id("paired-refs").getByTestId("compare-group").tap();
  assert.equal(await tray.locator(".tray-card").count(), 3);
  await tap("remove-Rom.5.8");
  await tap("remove-John.3.16-17");
  await tap("compare-close");
  await lookup.fill("稀世珍宝");
  await tap("path-contentment");
  assert.equal(await id("path-book").getAttribute("href"), null);
  await tap("lookup-back");
  await lookup.fill("加利利");
  await tap("best-path");
  await page.locator(".lookup-detail").getByTestId("reader-study-easton-Galilee").tap();
  assert.match(await id("reader-study-easton-focus").innerText(), /Circuit/);
  await tap("lookup-back");
  await tap("lookup-back");
  await id("book-filter").locator("summary").tap();
  await tap("in-John");
  assert.ok((await id("results-texts").locator("li").count()) > 0);
  assert.ok((await id("results-texts").locator("li").allInnerTexts()).every(s=>s.includes("约翰福音")));
  await lookup.fill("约 3:16-17");
  await tap("pin-John.3.16-17");
  await tap("compare-open");
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="compare-dialog"]')?.textContent.includes("神爱世人"),
  );
  assert.match(await tray.innerText(), /定世人的罪/);
  await tap("compare-close");
  await lookup.fill("https://wd.bible/bible/verse/1jn.4.19.cunps");
  await id("reader-jump").filter({ hasText: "4:19" }).waitFor();
  await id("reader-search-input").fill("太初有道");
  await id("reader-search-panel").locator("li button").first().tap();
  await page.waitForURL(/\/app\/read\/john\/1\?verse=1/);
  await tap("reader-bottom-next-chapter");
  await page.waitForURL(/\/app\/read\/john\/2$/);
  await page.reload();
  await verse(25).waitFor({ state: "attached" });
  await texture.waitFor({ state: "attached" });
  const saved = await texture.evaluate((el) => {
    const style = getComputedStyle(el);
    return { url: style.backgroundImage.slice(5, -2), opacity: Number(style.opacity) };
  });
  assert.ok(saved.opacity > 0 && saved.opacity < 0.08);
  assert.match(saved.url, /olive.*\.png/);
  await page.evaluate(async (url) => {
    const tile = new Image();
    tile.src = url;
    await tile.decode();
  }, saved.url);
  await page.locator('a[href="/app/read/daily"]').tap();
  await tap("daily-finish");
  await page.reload();
  assert.match(await id("daily-toggle").innerText(), /完成/);
  assert.equal(await id("journal-save").count(), 0);
  await page.goto(origin + "app/chat");
  await tap("login-local");
  await page.waitForURL(/\/app\/read\/john\/2$/);
  assert.equal(await id("reader-top-bookmark").count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem("lh.reader.place")), null);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  // Remember the reading line, not the old pixel scroll distance. Psalm 119
  // makes even a small font change displace the reader by dozens of verses.
  const current = (n) =>
    id("reader-current-verse")
      .filter({ hasText: new RegExp("^:" + n + "$") })
      .waitFor();
  const top = async (n) =>
    verse(n).evaluate((node) => {
      const bar = document.querySelector(".bible-reader-topbar");
      return node.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
    });
  await page.goto(origin + "app/read/ps/119");
  await verse(90).evaluate((node) => node.scrollIntoView({ block: "start" }));
  const readingLine = await top(90);
  const checkPosition = async () => {
    await current(90);
    await page.waitForFunction((line) => {
      const node = document.querySelector('[data-verse="90"]');
      const bar = document.querySelector(".bible-reader-topbar");
      return (
        node &&
        bar &&
        Math.abs(node.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - line) < 3
      );
    }, readingLine);
    assert.equal(await page.locator(".verse-selected").count(), 0);
  };
  await checkPosition();
  await tap("reader-dock-expand");
  await tap("reader-dock-study");
  assert.match(await id("reader-study-panel").locator("h2").innerText(), /119:90/);
  await tap("study-close");
  if (!(await id("reader-layout-btn").isVisible())) await tap("reader-dock-expand");
  await tap("reader-layout-btn");
  await tap("reader-size-28");
  await tap("reader-layout-done");
  await checkPosition();
  await page.setViewportSize({ width: 812, height: 375 });
  await checkPosition();
  await page.setViewportSize({ width: 375, height: 812 });
  await checkPosition();
  await page.locator('a[href="/app/read/daily"]').tap();
  await id("daily-toggle").waitFor();
  await page.locator('a[href="/app/read"]').tap();
  await checkPosition();
  await page.reload();
  await checkPosition();
  const guestPosition = await page.evaluate(() => localStorage.getItem("lh.localReading.position"));
  assert.equal(JSON.parse(guestPosition).verse, 90);

  // Signed-in cold start from an existing device snapshot. No server is running.
  await page.evaluate(async () => {
    localStorage.setItem("lh.token", "offline-test");
    localStorage.setItem("lh.userId", "reader");
    const conversation = {
      id: "cached",
      kind: "group",
      title: "离线小组",
      createdAt: Date.now(),
      membership: { id: "member", role: "member", archived: false },
    };
    localStorage.setItem(
      "lh.chat.conversations.v1",
      JSON.stringify({ owner: "reader", list: [conversation] }),
    );
    localStorage.setItem("lh.msg.cached-text", "上次的消息");
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("lh-messages", 1);
      req.onupgradeneeded = () =>
        req.result.createObjectStore("threads", { keyPath: "conversationId" });
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const tx = req.result.transaction("threads", "readwrite");
        tx.objectStore("threads").put({
          conversationId: conversation.id,
          updatedAt: Date.now(),
          peerUserId: null,
          messages: [
            {
              id: "cached-text",
              createdAt: Date.now(),
              senderUserId: "reader",
              contentType: "text",
              expiresAt: null,
            },
          ],
        });
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
  await page.goto(origin + "app/bible/cuvs/ps/119");
  await verse(176).waitFor({ state: "attached" });
  assert.ok((await top(1)) > 0, "account must not resume a guest's position");
  await page.goto(origin + "app/bible/web/ps/119?verse=105");
  await tap("reader-offline-fallback");
  await page.waitForURL(/app\/bible\/cuvs\/ps\/119\?verse=105/);
  await verse(176).waitFor({ state: "attached" });
  await current(105);
  await page.goto(origin + "app/bible");
  await current(105);
  assert.ok(Math.abs(await top(105)) < 130);
  assert.equal(
    await page.evaluate(() => localStorage.getItem("lh.localReading.position")),
    guestPosition,
  );
  await page.goto(origin + "app/bible/cuvs/ps/119?from=plans&verse=42");
  await current(42);
  await page.goto(origin + "app/plans");
  await id("daily-toggle").waitFor();
  assert.doesNotMatch(await id("daily-toggle").innerText(), /完成/);
  await page.goto(origin + "app/chat");
  await page.getByText("离线小组", { exact: true }).first().tap();
  await id("chat-messages").getByText("上次的消息").waitFor();
  await page.waitForTimeout(3000); // Pass both the first badge and message poll.
  assert.deepEqual(failures, []);
  console.log(
    "Cold offline reading, study, dictionary, search, reflection, resume and cached chat passed",
  );
} finally {
  await browser.close();
  server.httpServer.close();
}
