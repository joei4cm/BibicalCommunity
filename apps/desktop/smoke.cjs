const { _electron } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");

async function smoke() {
  const profile = mkdtempSync(path.join(tmpdir(), "logoshome-smoke-"));
  const executablePath = process.argv[2] && path.resolve(process.argv[2]);
  let application;
  try {
    application = await _electron.launch({
      executablePath,
      args: [
        "--user-data-dir=" + profile,
        ...(process.env.HEADLESS_ELECTRON ? ["--ozone-platform=headless", "--disable-gpu"] : []),
        ...(executablePath ? [] : [__dirname]),
      ],
      timeout: 30000,
    });
    const page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.getByTestId("landing-page").waitFor();
    assert.equal(
      await page.evaluate(() => window.isSecureContext && !!crypto.subtle && !window.require),
      true,
    );
    const pack = await page.evaluate(async () => {
      const r = await fetch("/corpus/cuvs-v1.pack");
      return [...new Uint8Array(await r.arrayBuffer()).slice(0, 2)];
    });
    assert.deepEqual(pack, [31, 139]);
    const remote = [];
    await page.route(/^https?:/, (route) => {
      remote.push(route.request().url());
      return route.abort();
    });
    await page.getByTestId("landing-cta").click();
    const lastVerse = page.locator('.verse-inline[data-verse="51"]');
    await lastVerse.waitFor({ state: "attached" });
    await page.reload();
    await lastVerse.waitFor({ state: "attached" });
    // Read the embedded Chinese resources with all HTTP(S) requests denied.
    const id = (name) => page.getByTestId(name);
    await page.locator('.verse-inline[data-verse="3"]').click();
    await id("reader-dock-study").click();
    await id("parallel-text").click();
    assert.match(await id("parallel-reading").innerText(), /万物都是借着祂造的/);
    await id("parallel-find").click();
    await id("parallel-input").fill("吞灭");
    await id("parallel-hit-ccb-43-2").locator("summary").click();
    assert.match(await id("parallel-hit-ccb-43-2").innerText(), /明白/);
    await id("parallel-find").click();
    await id("lens-note").click();
    assert.match(await id("lens-note-0").innerText(), /万物/);
    await id("lens-words").click();
    await id("lens-open-g1109").click();
    assert.match(await id("ubs-g1109").innerText(), /形成/);
    await page.reload();
    await id("reader-quick-search").click();
    const query = id("reader-search-input");
    await query.fill("恩典");
    await id("aq-result-term-390731").click();
    assert.match(await id("aq-body-term-390731").innerText(), /施恩/);
    await id("lookup-back").click();
    await query.fill("H430");
    await id("ubs-result-h396").click();
    assert.match(await id("ubs-h396").textContent(), /天地的创造者/);
    await id("lookup-close").click();
    await page.locator('a[href="/app/login"]').click();
    await page.getByTestId("login-page").waitFor();
    await page.reload();
    await page.getByTestId("login-page").waitFor();
    assert.deepEqual(remote, []);
    assert.deepEqual(errors, []);
    console.log("Electron opened offline scripture and reloaded the reader and login routes.");
  } finally {
    await application?.close();
    rmSync(profile, { recursive: true, force: true });
  }
}
smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
