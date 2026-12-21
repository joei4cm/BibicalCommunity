// Exercise the public Android entry point without GitHub login or API quota.
import { chromium, devices } from "playwright";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const site = new URL(process.argv[2]);
assert.ok(
  (site.protocol === "https:" &&
    /^(?:[a-f0-9]{8}\.)?logoshome-web(?:-[a-z0-9]+)?\.pages\.dev$/.test(site.hostname)) ||
    site.hostname === "127.0.0.1",
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: process.env.HTTPS_PROXY ? ["--proxy-server=" + process.env.HTTPS_PROXY] : [],
});
try {
  const page = await browser.newPage({ ...devices["Pixel 5"], serviceWorkers: "block" });
  // Deployment captures a public file index. A rate limit must not hide the APK.
  await page.route("https://api.github.com/**", (route) => route.fulfill({ status: 403 }));
  await page.goto(site.href, { waitUntil: "domcontentloaded" });
  await page.getByTestId("install-open").tap();
  const apk = page.getByTestId("installer-Android");
  await apk.waitFor();
  const href = await apk.getAttribute("href");
  const match =
    /^https:\/\/github\.com\/joei4cm\/BibicalCommunity\/releases\/download\/v(\d+\.\d+\.\d+)\/(LogosHome-\1-android\.apk)$/.exec(
      href,
    );
  assert.ok(match, "Unexpected Android installer");
  const file = match[2];
  const sums = await fetch(new URL("SHA256SUMS", href).href);
  assert.ok(sums.ok, "Missing public release checksums");
  const expected = (await sums.text()).split(/\r?\n/).find((line) => line.endsWith("  " + file));
  assert.ok(expected);
  if (process.env.READING_SHOTS)
    await page.screenshot({ path: process.env.READING_SHOTS + "/android.png" });
  const pending = page.waitForEvent("download", { timeout: 90000 });
  await apk.tap();
  const download = await pending;
  assert.equal(download.suggestedFilename(), file);
  const data = await readFile(await download.path());
  assert.equal(data.readUInt32LE(0), 0x04034b50);
  const digest = createHash("sha256").update(data).digest("hex");
  assert.equal(expected, digest + "  " + file);
  console.log("::notice::Verified public Android download and SHA256SUMS", file, data.length, digest);
} finally {
  await browser.close();
}
