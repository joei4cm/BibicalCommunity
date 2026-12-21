import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "playwright";
import { preview } from "vite";

const local = process.argv[2] === "--local";
const server = local
  ? await preview({
      configFile: false,
      build: { outDir: fileURLToPath(new URL("../dist", import.meta.url)) },
      preview: { host: "127.0.0.1" },
    })
  : null;
const url = new URL(server ? server.resolvedUrls.local[0] : process.argv[2]);
if (!local) {
  assert.equal(url.protocol, "https:");
  assert.match(url.hostname, /^(?:[a-f0-9]{8}\.)?logoshome-web(?:-[a-z0-9]+)?\.pages\.dev$/);
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const context = await browser.newContext(devices["iPhone 13"]);
  context.setDefaultTimeout(30000);
  const page = await context.newPage();
  let documents = 0;
  page.on("response", (r) => {
    if (r.request().isNavigationRequest()) documents++;
  });
  if (local) {
    // The local build must work without remote fonts or APIs.
    await context.route("https://**", (route) => route.abort());
  }
  await page.goto(url.href);
  await page.getByTestId("landing-page").waitFor();
  const manifest = await page.locator('link[rel="manifest"]').evaluate((link) => link.href);
  const app = await (await page.request.get(manifest)).json();
  assert.equal(app.name, "加利利");
  assert.equal(app.short_name, app.name);
  assert.equal(await page.getByTestId("landing-brand").innerText(), app.name);
  assert.ok((await page.title()).startsWith(app.name));
  assert.equal(
    await page.locator('meta[name="apple-mobile-web-app-title"]').getAttribute("content"),
    app.name,
  );
  assert.equal(app.start_url, "/app/");
  assert.equal(app.display, "standalone");
  const icon = await page.locator('link[rel="apple-touch-icon"]').evaluate((link) => link.href);
  for (const src of [icon, ...app.icons.map((i) => new URL(i.src, manifest).href)]) {
    const image = await page.request.get(src);
    assert.ok(image.ok() && image.headers()["content-type"].startsWith("image/"));
  }
  // A registered worker can still be downloading the corpus. Playwright must
  // poll the actual controller state, not a Promise or an installing worker.
  await page.waitForFunction(
    () => navigator.serviceWorker.controller?.state === "activated",
    null,
    {
      timeout: 90000,
    },
  );
  if (local) {
    assert.equal(documents, 1, "initial activation must not reload the user's page");
    await page.getByTestId("offline-ready").waitFor();
    await page.getByTestId("install-open").click();
    await page.locator(".install-dialog").waitFor();
    await page.keyboard.press("Escape");
  }
  await page.close();
  await context.setOffline(true);
  const offline = await context.newPage();
  const start = new URL(app.start_url, url).href;
  const response = await offline.goto(start);
  assert.ok(
    response?.fromServiceWorker(),
    "offline start must come from the installed service worker",
  );
  await offline.locator('.verse-inline[data-verse="51"]').waitFor({ state: "attached" });
  await offline.reload();
  await offline.locator('.verse-inline[data-verse="51"]').waitFor({ state: "attached" });
  await offline.goto(new URL("/app/chat", url).href);
  await offline.getByTestId("login-page").waitFor();
  console.log("Manifest, icons, offline cold start, reader reload and protected chat verified.");
} finally {
  await browser.close();
  server?.httpServer.close();
}
