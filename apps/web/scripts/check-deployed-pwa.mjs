import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const url = new URL(process.argv[2]);
assert.equal(url.protocol, "https:");
assert.match(url.hostname, /^logoshome-web(?:-[a-z0-9]+)?\.pages\.dev$/);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage(devices["iPhone 13"]);
  page.setDefaultTimeout(30000);
  await page.goto(url.href);
  await page.getByTestId("landing-page").waitFor();
  const manifest = await page.locator('link[rel="manifest"]').evaluate((link) => link.href);
  const app = await (await page.request.get(manifest)).json();
  assert.equal(app.start_url, "/app/");
  assert.equal(app.display, "standalone");
  const icon = await page.locator('link[rel="apple-touch-icon"]').evaluate((link) => link.href);
  for (const src of [icon, ...app.icons.map((i) => new URL(i.src, manifest).href)]) {
    const image = await page.request.get(src);
    assert.ok(image.ok() && image.headers()["content-type"].startsWith("image/"));
  }
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active);
  await page.goto(new URL(app.start_url, url).href);
  await page.locator('.verse-inline[data-verse="51"]').waitFor({ state: "attached" });
  await page.context().setOffline(true);
  await page.goto(new URL(app.start_url, url).href);
  await page.locator('.verse-inline[data-verse="51"]').waitFor({ state: "attached" });
  await page.goto(new URL("/app/chat", url).href);
  await page.getByTestId("login-page").waitFor();
  console.log("Standalone reader, offline restart, protected route, manifest and icons verified.");
} finally {
  await browser.close();
}
