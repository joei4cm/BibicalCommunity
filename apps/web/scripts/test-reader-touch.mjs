// Use real Chromium touch input so a browser-initiated pointercancel is exercised.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({
  configFile: false,
  build: {
    outDir: process.env.PACKAGED_DIST || fileURLToPath(new URL("../dist", import.meta.url)),
  },
  preview: { host: "127.0.0.1" },
});
const origin = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 824 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(8000);
  // A full-screen texture must never receive a touch meant for the text.
  await page.addInitScript(() => {
    localStorage.setItem("lh.readerPattern", JSON.stringify({ id: "water", weight: "medium" }));
  });
  const client = await page.context().newCDPSession(page);
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  await page.route("https://**", (route) => route.abort());
  const selected = () =>
    page.locator(".verse-selected").evaluateAll((rows) => rows.map((x) => Number(x.dataset.verse)));
  const verse = (n) => page.locator('[data-verse="' + n + '"]');
  const touch = (type, ...touchPoints) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints });
  async function open() {
    await page.goto(origin + "app/read/john/1");
    await verse(3).waitFor();
    await page.locator(".bible-reader > .reader-paper-layer").waitFor();
    await page.evaluate(async () =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      ),
    );
    await page.evaluate(() => {
      window.seenSelection = false;
      new MutationObserver(() => {
        if (document.querySelector(".verse-selected,[data-testid=reader-selection-bar]"))
          window.seenSelection = true;
      }).observe(document.querySelector(".bible-reader"), {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class"],
      });
    });
  }
  // Find a boundary where the first 12px already move into another verse.
  async function boundary() {
    return page.evaluate(() => {
      const at = (x, y) => document.elementFromPoint(x, y)?.closest("[data-verse]")?.dataset.verse;
      // Adjacent lines can have more than 12px of leading with fallback fonts.
      // Use actual inline fragments and cross a same-line verse boundary instead.
      for (const verse of document.querySelectorAll(".verse-inline")) {
        for (const rect of verse.getClientRects()) {
          const x = Math.ceil(rect.left) + 5;
          const y = Math.round(rect.top + rect.height / 2);
          if (x < 155 || y < 260 || y > innerHeight - 220) continue;
          if (at(x, y) && at(x - 12, y) && at(x, y) !== at(x - 12, y)) return { x, y };
        }
      }
      throw Error("No verse boundary");
    });
  }
  for (const [name, steps] of [
    [
      "vertical scroll",
      [
        [0, -12],
        [0, -27],
        [0, -65],
        [0, -145],
      ],
    ],
    [
      "short diagonal",
      [
        [-7, -12],
        [-14, -17],
      ],
    ],
    [
      "move and return",
      [
        [-12, 0],
        [0, 0],
      ],
    ],
    ["cancel", []],
    ["second finger", []],
    [
      "chapter swipe",
      [
        [-12, 0],
        [-42, -14],
        [-86, -14],
        [-137, -12],
      ],
    ],
  ]) {
    await open();
    const { x, y } = await boundary();
    await touch("touchStart", { x, y });
    if (name === "second finger") {
      await touch("touchStart", { x, y, id: 0 }, { x: x - 70, y, id: 1 });
    }
    for (const [dx, dy] of steps) await touch("touchMove", { x: x + dx, y: y + dy });
    await touch(name === "cancel" ? "touchCancel" : "touchEnd");
    await page.waitForTimeout(160);
    if (await page.evaluate(() => window.seenSelection))
      failures.push(name + " activated selection");
    if (name === "vertical scroll")
      assert.ok(await page.locator(".app-main").evaluate((el) => el.scrollTop > 5));
    if (name === "chapter swipe") await page.waitForURL(/\/john\/2/);
    else assert.match(page.url(), /\/john\/1$/);
  }
  await open();
  await verse(1).tap();
  assert.deepEqual(await selected(), [1]);
  await verse(3).tap();
  assert.deepEqual(await selected(), [1, 2, 3]);
  const clear = page.getByTestId("reader-clear-selection");
  const bar = await page.getByTestId("reader-selection-bar").boundingBox();
  assert.ok(bar.height < 60, "offline toolbar should occupy a single row");
  const { x, y } = await boundary();
  await touch("touchStart", { x, y });
  await touch("touchMove", { x: x - 12, y });
  await touch("touchMove", { x, y });
  await touch("touchEnd");
  assert.deepEqual(await selected(), [1, 2, 3]);
  await clear.tap();
  await verse(2).press("Enter");
  assert.deepEqual(await selected(), [2]);
  await verse(2).press("Space");
  assert.deepEqual(await selected(), []);
  // Physical mouse drags still select across verse boundaries.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 12, y, { steps: 4 });
  await page.mouse.up();
  assert.ok((await selected()).length >= 2);
  // A swipe on a painting changes the illustration without jumping chapters or opening zoom.
  await open();
  await verse(3).tap();
  const id = (key) => page.getByTestId(key);
  await id("reader-dock-study").tap();
  const flick = async (dx, dy) => {
    const box = await page.locator(".study-lines").boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await touch("touchStart", { x, y });
    for (const step of [0.2, 0.6, 1]) {
      await touch("touchMove", { x: x + dx * step, y: y + dy * step });
      await page.waitForTimeout(32);
    }
    await touch("touchEnd");
  };
  const heading = page.locator("#study-heading");
  await flick(-38, 2);
  assert.match(await heading.innerText(), /1:3$/);
  await flick(-20, 50);
  assert.match(await heading.innerText(), /1:3$/);
  // Start from rest: Chromium can consume the first tap after a vertical
  // fling, even if another synthetic touch already stopped it.
  await open();
  await verse(3).tap();
  await id("reader-dock-study").tap();
  await id("clip-verse").tap();
  assert.equal(await id("clip-verse").getAttribute("aria-pressed"), "true");
  await flick(-100, 3);
  await heading.filter({ hasText: "1:4" }).waitFor();
  await page.waitForTimeout(500);
  await id("clip-verse").tap();
  await id("clips-open").tap();
  await page.keyboard.press("ArrowLeft");
  assert.match(await heading.innerText(), /1:4$/);
  assert.equal(await id("clips-panel").locator("blockquote").count(), 2);
  await page.keyboard.press("Escape");
  await id("clips-panel").waitFor({ state: "detached" });
  await flick(100, 2);
  await heading.filter({ hasText: "1:3" }).waitFor();
  await page.waitForTimeout(500);
  await id("reader-study-tab-dict").tap();
  const query = id("reader-study-dict-input");
  await query.fill("万物");
  await query.press("ArrowLeft");
  assert.match(await heading.innerText(), /1:3$/);
  await id("study-next").press("ArrowRight");
  assert.match(await heading.innerText(), /1:4$/);
  assert.equal(await query.inputValue(), "万物");
  await id("study-prev").press("ArrowLeft");
  assert.match(await heading.innerText(), /1:3$/);
  await id("reader-study-tab-commentary").tap();
  await id("study-art-invite").tap();
  const hero = await id("art-zoom").boundingBox();
  const swipe = async (dx, dy) => {
    const point = (step) => ({
      x: hero.x + hero.width / 2 + step * dx,
      y: hero.y + hero.height / 2 + step * dy,
    });
    await touch("touchStart", point(0));
    for (const step of [0.15, 0.4, 0.7, 1]) await touch("touchMove", point(step));
    await touch("touchEnd");
    await page.waitForTimeout(160);
    assert.equal(await id("art-close").isVisible(), false);
    assert.match(page.url(), /\/john\/1$/);
  };
  await swipe(-100, 5);
  const scene = id("art-detail").locator("h3");
  assert.equal(await scene.innerText(), "旷野的日粮");
  const middle = { x: hero.x + hero.width / 2, y: hero.y + hero.height / 2, id: 0 };
  const second = { ...middle, x: middle.x + 60, id: 1 };
  await touch("touchStart", middle);
  await touch("touchStart", middle, second);
  await touch("touchMove", { ...middle, x: middle.x - 100 }, { ...second, x: second.x - 100 });
  await touch("touchEnd");
  assert.equal(await scene.innerText(), "旷野的日粮");
  assert.equal(await id("art-close").isVisible(), false);
  // The first tap during inertial scrolling only stops the fling in Chromium.
  await page.locator(".study-pages").evaluate((el) => {
    el.addEventListener(
      "scrollend",
      () => {
        window.studyScrolled = true;
      },
      { once: true },
    );
  });
  await swipe(-10, -90);
  await page.waitForFunction(() => window.studyScrolled);
  assert.ok(await page.locator(".study-pages").evaluate((el) => el.scrollTop > 0));
  assert.equal(await scene.innerText(), "旷野的日粮");
  await id("art-ref-0").tap();
  await page.waitForURL(/\/exod\/16\?verse=4/);
  assert.deepEqual(failures, []);
  console.log("Reader scroll, cancellation, swipe, tap, range and keyboard passed");
} catch (error) {
  if (process.env.GITHUB_ACTIONS) console.error("::error::" + error.message.replaceAll("\n", " "));
  throw error;
} finally {
  await browser.close();
  server.httpServer.close();
}
