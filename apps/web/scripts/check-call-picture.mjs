import assert from "node:assert/strict";
import { id } from "./local-chat-pair.mjs";

export async function checkCallPicture(page, shot) {
  const remote = id(page, "call-remote");
  const size = id(page, "call-size");
  const pip = id(page, "call-pip");
  await pip.waitFor();
  await page.evaluate(() => {
    window.beforePip = [".call-remote", ".call-remote-audio", ".call-local"].map(
      (selector) => document.querySelector(selector).srcObject,
    );
  });
  await size.tap();
  await page.locator('[data-floating="true"]').waitFor();
  const box = await remote.boundingBox();
  assert.ok(box.x > 120 && box.width >= 100 && box.y >= 110);
  await shot(page, "floating");
  const touch = await page.context().newCDPSession(page);
  for (const [type, x, y] of [
    ["touchStart", box.x + 20, box.y + 20],
    ["touchMove", 130, 300],
    ["touchMove", 12, 765],
    ["touchEnd", 0, 0],
  ])
    await touch.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  await page.waitForFunction(() => {
    const box = document.querySelector(".call-remote").getBoundingClientRect();
    return box.x <= 16 && box.y > 360 && box.bottom <= innerHeight - 80;
  });
  await id(page, "chat-composer").fill("通话中的草稿");
  await id(page, "call-mute").tap();
  await shot(page, "dragged");
  await page.setViewportSize({ width: 390, height: 208 });
  await page.waitForFunction(() => {
    const box = document.querySelector(".call-remote").getBoundingClientRect();
    return box.top >= 56 && box.height >= 44 && box.bottom <= innerHeight - 80;
  });
  await page.setViewportSize({ width: 700, height: 320 });
  await page.waitForFunction(
    () => document.querySelector(".call-remote").getBoundingClientRect().bottom <= innerHeight - 80,
  );
  await remote.tap();
  await page.setViewportSize({ width: 360, height: 820 });
  await pip.waitFor();
  assert.equal(await id(page, "call-mute").getAttribute("aria-pressed"), "true");
  await id(page, "call-mute").tap();
  await pip.tap();
  await page.locator(".call-compact").waitFor();
  const active = await page.evaluate(
    () => document.pictureInPictureElement === document.querySelector(".call-remote"),
  );
  if (active) {
    await page.evaluate(() => document.exitPictureInPicture());
    await page.locator('[data-floating="true"]').waitFor();
  } else await page.locator(".call-pip-hint").waitFor();
  console.log(
    "System PiP on remote video",
    active ? "entered and exited" : "unavailable, fallback shown",
  );
  await size.tap();
  await page.evaluate(() => {
    Object.defineProperty(document, "pictureInPictureEnabled", { configurable: true, value: true });
    document.querySelector(".call-remote").requestPictureInPicture = () =>
      Promise.reject(new DOMException("blocked", "NotAllowedError"));
  });
  await pip.tap();
  await page.locator(".call-pip-hint").waitFor();
  await shot(page, "fallback");
  assert.equal(await id(page, "chat-composer").inputValue(), "通话中的草稿");
  await size.tap();
  assert.ok(
    await page.evaluate(() =>
      [".call-remote", ".call-remote-audio", ".call-local"].every(
        (selector, i) =>
          document.querySelector(selector).srcObject === window.beforePip[i] &&
          window.beforePip[i].getTracks().every((t) => t.readyState === "live"),
      ),
    ),
  );
  console.log("Touch drag, viewport resize, mute, draft, denied PiP and track identity passed");
}

// With the Capacitor fixture, verify that Android PiP cannot expose chat and
// that WebKit can fall back to its video-only presentation API.
export async function checkNativePicture(page) {
  const android = await page.evaluate(() => window.Capacitor.getPlatform() === "android");
  if (!android) {
    await page.evaluate(() => {
      Object.defineProperty(document, "pictureInPictureEnabled", {
        value: false,
        configurable: true,
      });
      const v = document.querySelector(".call-remote");
      v.webkitSupportsPresentationMode = () => true;
      v.webkitSetPresentationMode = (mode) => {
        v.webkitPresentationMode = mode;
        v.dispatchEvent(new Event("webkitpresentationmodechanged"));
      };
    });
  }
  await id(page, "call-pip").tap();
  if (android) {
    await page.waitForFunction(() => window.shell.pip);
    assert.ok(await id(page, "call-remote").isVisible());
    for (const name of ["call-self", "call-mute", "chat-composer"])
      assert.ok(await id(page, name).isHidden());
    await page.evaluate(() => window.dispatchEvent(new Event("callpipclosed")));
  } else {
    await page.locator(".call-compact").waitFor();
    assert.equal(
      await id(page, "call-remote").evaluate((v) => v.webkitPresentationMode),
      "picture-in-picture",
    );
    await id(page, "call-size").tap();
    assert.equal(await id(page, "call-remote").evaluate((v) => v.webkitPresentationMode), "inline");
  }
  await id(page, "call-mute").waitFor();
}
