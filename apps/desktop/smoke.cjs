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
    await page.getByTestId("landing-cta").click();
    await page.getByTestId("login-page").waitFor();
    await page.reload();
    await page.getByTestId("login-page").waitFor();
    assert.deepEqual(errors, []);
    console.log("Electron loaded the UI, local scripture and a reloaded /app/login route.");
  } finally {
    await application?.close();
    rmSync(profile, { recursive: true, force: true });
  }
}
smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
