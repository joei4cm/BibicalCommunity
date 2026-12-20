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
      for (let y = 470; y < 630; y += 2)
        for (let x = 220; x < 320; x += 4) {
          if (at(x, y) && at(x, y - 12) && at(x, y) !== at(x, y - 12)) return { x, y };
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
        [0, -12],
        [0, 0],
      ],
    ],
    ["cancel", []],
    ["second finger", []],
    [
      "chapter swipe",
      [
        [0, -12],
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
  await touch("touchMove", { x, y: y - 12 });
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
  await page.mouse.move(x, y - 12, { steps: 4 });
  await page.mouse.up();
  assert.ok((await selected()).length >= 2);
  assert.deepEqual(failures, []);
  console.log("Reader scroll, cancellation, swipe, tap, range and keyboard passed");
} finally {
  await browser.close();
  server.httpServer.close();
}
