import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "playwright";
import { preview } from "vite";

// Block the actual server as well as the browser. A service worker can still
// issue network requests in some Chromium versions with setOffline(true).
let mode = "initial";
const requests = [];
const server = await preview({
  configFile: false,
  build: { outDir: fileURLToPath(new URL("../dist", import.meta.url)) },
  preview: { host: "127.0.0.1" },
  plugins: [
    {
      name: "simulate-partial-storage",
      configurePreviewServer(vite) {
        vite.middlewares.use((req, res, next) => {
          const path = new URL(req.url, "http://localhost").pathname;
          if (mode !== "initial") requests.push(path);
          if (mode === "blocked") {
            res.writeHead(503);
            return res.end();
          }
          if (mode === "wrong-build" && path === "/study/strongs.json") {
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end('{"wrong":"revision"}');
          }
          next();
        });
      },
    },
  ],
});
const origin = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const context = await browser.newContext({ ...devices["Pixel 5"], deviceScaleFactor: 1 });
  context.setDefaultTimeout(12000);
  await context.route("https://**", (route) => route.abort());
  const page = await context.newPage();
  const id = (name) => page.getByTestId(name);
  await page.goto(origin);
  await id("offline-ready").waitFor();
  const removed = await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys()).find((k) => k.includes("precache")));
    const files = (await cache.keys()).filter((r) =>
      /LocalReader-.*\.js|study\/strongs\.json/.test(r.url),
    );
    for (const file of files) await cache.delete(file);
    // Decoys with the same URL in another cache cannot count as ready.
    const other = await caches.open("user-content");
    for (const file of files) await other.put(file, new Response("untouched"));
    localStorage.setItem(
      "lh.localReading.place",
      JSON.stringify({ bookSlug: "john", chapter: 1, tid: "cuvs" }),
    );
    localStorage.setItem("sample-note", "keep");
    return files.map((r) => new URL(r.url).pathname);
  });
  assert.equal(removed.length, 2);
  mode = "blocked";
  await context.setOffline(true);
  await id("offline-missing").waitFor();
  await id("install-open").tap();
  assert.ok(await id("offline-repair").isDisabled());
  await page.keyboard.press("Escape");
  await page.goto(origin + "app/");
  await id("reader-recovery").waitFor();
  await id("offline-repair").waitFor();
  assert.ok(await id("offline-repair").isDisabled());

  mode = "wrong-build";
  requests.length = 0;
  await context.setOffline(false);
  await id("offline-repair").tap();
  await id("library-app").locator("span:last-child").waitFor();
  assert.equal(await id("library-study").locator("strong").count(), 1);
  assert.deepEqual(requests.filter((p) => removed.includes(p)).sort(), removed.sort());
  mode = "repair";
  requests.length = 0;
  await id("offline-repair").tap();
  await id("offline-repair").waitFor({ state: "detached" });
  assert.deepEqual(
    requests.filter((p) => p !== "/sw.js"),
    ["/study/strongs.json"],
  );
  assert.equal(
    await page.evaluate(async () => {
      const cache = await caches.open("user-content");
      const values = await cache.matchAll();
      return (
        values.length === 2 &&
        (await Promise.all(values.map((r) => r.text()))).every((t) => t === "untouched") &&
        localStorage.getItem("sample-note") === "keep" &&
        !!localStorage.getItem("lh.localReading.place")
      );
    }),
    true,
  );

  mode = "blocked";
  await context.setOffline(true);
  await page.locator(".reader-recovery > button").tap();
  await page.locator('.verse-inline[data-verse="51"]').waitFor({ state: "attached" });
  assert.ok(
    await page.evaluate(
      async () => Object.keys(await (await fetch("/study/strongs.json")).json()).length > 100,
    ),
  );
  await id("reader-dock-expand").tap();
  await id("reader-layout-btn").tap();
  await id("offline-library").waitFor();
  assert.equal(await id("offline-repair").count(), 0);
  console.log(
    "Partial eviction detected, wrong revision rejected, missing files repaired, offline reader restored.",
  );
} finally {
  await browser.close();
  server.httpServer.close();
}
