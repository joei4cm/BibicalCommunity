// Exercise the real guest reader and the browser history stack (no account needed).
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { url, id } from "./local-chat-pair.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
  });
  await page.route("https://**", (r) => r.abort());
  page.setDefaultTimeout(9000);
  const tap = (key) => id(page, key).tap();
  const dialog = id(page, "reader-passage-picker");
  const shot = async (name) => {
    if (process.env.READING_SHOTS)
      await page.screenshot({ path: process.env.READING_SHOTS + "/" + name + ".png" });
  };
  await page.goto(url + "/app/read/john/1");
  await tap("reader-passage-title");
  await dialog.waitFor();
  await shot("picker");
  const books = id(page, "reader-picker-books");
  assert.equal(await books.locator("button").count(), 66);
  assert.equal(await id(page, "reader-picker-book-John").textContent(), "约");
  for (const key of [
    "picker-step-book",
    "picker-step-chapter",
    "picker-step-verse",
    "picker-close",
  ]) {
    const rect = await id(page, key).boundingBox();
    assert.ok(rect.width >= 44 && rect.height >= 44, key);
  }
  for (const key of ["Tab", "Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(() => document.activeElement.dataset.testid),
    "reader-passage-title",
  );
  await tap("reader-passage-title");
  await dialog.waitFor();
  await page.goBack();
  await dialog.waitFor({ state: "detached" });
  assert.ok(page.url().endsWith("/app/read/john/1"));
  await tap("reader-passage-title");
  await tap("picker-mode");
  assert.equal(await id(page, "reader-picker-book-John").textContent(), "约翰福音");
  await id(page, "reader-picker-testament").locator("button").first().tap();
  await shot("full");
  await tap("reader-picker-book-Ps");
  await shot("chapters");
  await tap("reader-picker-chapter-119");
  assert.equal(await id(page, "reader-picker-verses").locator("button").count(), 176);
  await shot("verses");
  await tap("reader-picker-verse-90");
  await page.waitForURL(/\/ps\/119\?verse=90$/);
  await id(page, "reader-current-verse").filter({ hasText: ":90" }).waitFor();
  await page.setViewportSize({ width: 320, height: 640 });
  await tap("reader-passage-title");
  await tap("picker-step-chapter");
  await tap("reader-picker-chapter-23");
  assert.equal(await id(page, "reader-picker-verses").locator("button").count(), 6);
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot("small");
  await tap("reader-whole-chapter");
  await page.waitForURL(/\/ps\/23\?verse=1$/);
  console.log("Book labels, picker focus and Back, chapter and verse jumps passed");
} finally {
  await browser.close();
}
