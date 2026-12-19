// Production Workbox bundle, ephemeral loopback origin, no provider credentials.
// Chromium delivers the push to the worker after the app window closes.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { chromium } from "playwright";

const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path === "/probe") {
    res.setHeader("content-type", "text/html");
    return res.end("<title>Call probe</title>");
  }
  try {
    const file = await readFile(
      new URL("../dist/" + (path === "/" ? "index.html" : path.slice(1)), import.meta.url),
    );
    if (path.endsWith(".js")) res.setHeader("content-type", "application/javascript");
    res.end(file);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const context = await browser.newContext({ permissions: ["notifications"] });
  const monitor = await context.newPage();
  const session = await context.newCDPSession(monitor);
  let registrationId;
  session.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
    for (const reg of registrations)
      if (reg.scopeURL === origin + "/") registrationId = reg.registrationId;
  });
  await session.send("ServiceWorker.enable");
  const p = await context.newPage();
  await p.goto(origin + "/probe");
  await p.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  assert.ok(registrationId);
  await p.close();
  const worker = context.serviceWorkers()[0];
  const push = (expires) =>
    session.send("ServiceWorker.deliverPushMessage", {
      origin,
      registrationId,
      data: JSON.stringify({ kind: "incoming-call", conversationId: "room", expires }),
    });
  const alerts = () =>
    worker.evaluate(async () =>
      (await self.registration.getNotifications()).map((n) => [n.tag, n.title, n.data.conversationId]),
    );
  await push(Date.now() - 1000);
  await monitor.waitForTimeout(300);
  assert.deepEqual(await alerts(), []);
  await push(Date.now() + 25000);
  for (let i = 0; i < 30 && !(await alerts()).length; i++) await monitor.waitForTimeout(100);
  assert.deepEqual(await alerts(), [["lh-call-room", "LogosHome", "room"]]);
  await push(Date.now() + 25000);
  await monitor.waitForTimeout(300);
  assert.equal((await alerts()).length, 1);
  console.log(
    "PWA window closed: expired push ignored, incoming call notification displayed, duplicates collapsed.",
  );
} finally {
  await browser.close();
  server.close();
}
