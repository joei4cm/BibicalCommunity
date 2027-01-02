// Uses local Wrangler D1 only. Check the same account on touch and desktop layouts.
import { installBridge, verifyRegistration } from "./check-call-bridge.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";

const url = "http://localhost:" + (Number(process.env.LOCAL_WEB_PORT) || 5173);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const api = await browser.newContext();
  assert.equal((await (await api.request.get(url + "/health")).json()).env, "development");
  const reg = await api.request.post(url + "/v1/auth/register", {
    data: {
      handle: "nav" + crypto.randomUUID().slice(0, 8),
      password: crypto.randomUUID(),
      nickname: "小溪",
      locale: "zh-CN",
    },
  });
  assert.ok(reg.ok());
  const user = await reg.json();
  for (const [width, theme, language] of [
    [320, "night", "en"],
    [390, "day", "zh-CN"],
    [1100, "day", "ja"],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height: 760 },
      isMobile: width < 900,
      hasTouch: width < 900,
      serviceWorkers: "block",
    });
    p.setDefaultTimeout(15000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route("https://**", (r) => r.abort());
    await p.addInitScript(
      ({ user, theme, language }) => {
        for (const key of ["token", "uid", "deviceId", "userId"])
          localStorage.setItem("lh." + key, user[key]);
        localStorage.setItem("lh.theme", theme);
        localStorage.setItem("lh.locale", language);
      },
      { user, theme, language },
    );
    const id = (name) => p.getByTestId(name);
    if (width === 320) {
      let calls = 0;
      const path = "https://github.com/joei4cm/BibicalCommunity/releases/download/v1.0.0/";
      await p.route("https://api.github.com/**", (route) => {
        calls++;
        const assets = [
          "android-debug.apk",
          "android.apk",
          "win-x64-setup.exe",
          "win-x64-portable.exe",
          "ios-simulator.zip",
          "mac-arm64.dmg",
          "linux-amd64.deb",
        ].map((suffix) => ({
          name: "LogosHome-1.0.0-" + suffix,
          size: 100,
          browser_download_url: path + "LogosHome-1.0.0-" + suffix,
        }));
        return route.fulfill({ json: [{ tag_name: "v1.0.0", assets }] });
      });
      await p.goto(url);
      const install = p.locator(".install-links");
      await install.waitFor();
      assert.equal(calls, 0);
      await p.evaluate(() => {
        const event = Object.assign(new Event("beforeinstallprompt"), {
          async prompt() { document.body.dataset.prompted = "yes"; },
        });
        window.dispatchEvent(event);
      });
      await id("install-open").click();
      await id("install-web").click();
      assert.equal(await p.locator("body").getAttribute("data-prompted"), "yes");
      assert.equal(await id("install-web").count(), 0);
      await install.locator(".install-file").first().waitFor();
      const hrefs = await install.locator(".install-file").evaluateAll((list) => list.map((el) => el.href));
      assert.equal(hrefs.length, 4);
      assert.ok(hrefs.every((href) => href.startsWith(path) && !/debug|portable|simulator/.test(href)));
      assert.equal(calls, 1);
      await p.keyboard.press("Escape");
      await p.locator(".install-dialog").waitFor({ state: "hidden" });
      await id("install-open").click();
      assert.equal(calls, 1);
      await p.locator(".install-dialog header button").click();
    }
    await p.goto(url + "/app/me");
    await id("me-uid").filter({ hasText: user.uid }).waitFor();
    const nav = id("tab-bar");
    assert.equal(await nav.locator(".rail-brand").isVisible(), width >= 900);
    const check = async (route) => {
      await id(route + "-page").waitFor();
      const active = nav.locator("a.active");
      assert.equal(await active.count(), 1);
      assert.equal(await active.getAttribute("href"), "/app/" + route);
      assert.equal(await p.locator(".section-head:visible").count(), 1);
      for (const el of await p
        .locator(".section-head:visible, .plans-tabs:visible, .tab-bar a:visible")
        .all()) {
        const box = await el.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, route + " at " + width);
        assert.ok(
          await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 2),
          route + " overflow at " + width,
        );
      }
    };
    await check("me");
    await p.locator(".church-invite a").click();
    await check("home");
    assert.ok(await id("home-join-submit").isDisabled());
    await id("home-join-slug").fill("sunday");
    assert.ok(await id("home-join-submit").isEnabled());
    await nav.locator('a[href="/app/me"]').click();
    await id("me-sign-out").scrollIntoViewIfNeeded();
    await nav.locator('a[href="/app/chat"]').click();
    await id("chat-compose-open").waitFor();
    await check("chat");
    assert.equal(await p.locator(".app-main").evaluate((e) => e.scrollTop), 0);
    for (const tab of ["contacts", "calendar", "inbox", "chat"]) {
      await id("comms-tab-" + tab).click();
      await p.locator('[data-testid="comms-tab-' + tab + '"][aria-selected="true"]').waitFor();
      await check("chat");
    }
    await nav.locator('a[href="/app/plans"]').click();
    await check("plans");
    if (width < 900) {
      const platform = width === 320 ? "android" : "ios";
      const setDelivery = await installBridge(p, platform);
      await p.goto(url + "/app/me?section=system");
      await id("me-uid").filter({ hasText: user.uid }).waitFor();
      assert.equal(await id("install-open").count(), 0);
      if (platform === "android") {
        await p.route("https://api.github.com/**", (route) =>
          route.fulfill({ json: [{ tag_name: "v2.0.0", assets: [] }] }),
        );
        await id("me-apk-check").click();
        await id("me-apk-missing").waitFor();
        assert.equal(await id("me-apk-latest").count(), 0);
        assert.equal(await id("me-apk-available").count(), 0);
        let signer = "b".repeat(64);
        const name = "LogosHome-1.1.0-android.apk";
        const href = "https://github.com/joei4cm/BibicalCommunity/releases/download/v1.1.0/" + name;
        await p.route("https://api.github.com/**", route => route.fulfill({ json: [
          { tag_name:"v2.0.0", assets:[] },
          { tag_name:"v1.1.0", body:"<!-- logoshome-android:13:" + signer + " -->",
            assets:[{name, size:1234, browser_download_url:href}] },
        ] }));
        await id("me-apk-check").click();
        await id("me-apk-incompatible").waitFor();
        assert.equal(await id("me-apk-available").count(), 0);
        signer = "a".repeat(64);
        await id("me-apk-check").click();
        await id("me-apk-available").waitFor();
        assert.equal(await id("me-apk-available").locator("a").first().getAttribute("href"), href);
        // Resume the app with an eligible automatic check, including on a tablet.
        await p.evaluate(() => {
          localStorage.removeItem("lh.apkUpdate.lastCheck");
          window.dispatchEvent(new Event("online"));
        });
        const banner = id("apk-update-banner");
        await banner.waitFor();
        for (const w of [1024, width]) {
          await p.setViewportSize({ width: w, height: 760 });
          await p.waitForFunction(() => {
            const prompt = document.querySelector(".apk-update-banner").getBoundingClientRect();
            const main = document.querySelector(".app-main").getBoundingClientRect();
            return prompt.bottom <= main.top + 1 && main.height >= 460;
          });
        }
        await banner.getByRole("button").click();
        await banner.waitFor({state:"detached"});
        await id("me-apk-check").click();
        await id("me-apk-available").waitFor();
      }
      const status = id("call-alert-status");
      await status.filter({ hasText: /not enabled|尚未开启/ }).waitFor();
      await p.evaluate(() => {
        window.shell.buildMissing = true;
        window.dispatchEvent(new Event("focus"));
      });
      await status.filter({ hasText: /build has no push|安装包未启用/ }).waitFor();
      if (platform === "android") {
        const network = (state) => p.evaluate((value) => {
          window.shell.directState = value;
          window.dispatchEvent(new Event("focus"));
        }, state);
        await p.evaluate(() => { window.shell.noMic = true; });
        await network("off");
        await id("direct-start").click();
        await id("direct-alerts").locator('[data-state="online"]').waitFor();
        await id("direct-alerts").getByText(/Message alerts are on|已开启消息提醒/).waitFor();
        assert.equal(await p.evaluate(() => window.shell.directCalls), false);
        assert.equal(await p.evaluate(() => window.shell.directMessages), true);
        await p.evaluate(() => { window.shell.noMic = false; });
        await id("direct-start").click();
        await p.waitForFunction(() => window.shell.directCalls === true);
        assert.equal(await status.count(), 0);
        // Dispatch twice through the actual provider. A revoked membership
        // must fail closed without starting a retry loop in the background.
        let attempts = 0;
        const count = (req) => {
          if (req.url().endsWith("/v1/chat/calls") && req.postDataJSON()?.conversationId === "older-room") attempts++;
        };
        p.on("request",count);
        const denied = p.waitForResponse(r => r.url().endsWith("/v1/chat/calls") && r.status() === 403);
        await p.evaluate(() => {
          const ring = {kind:"incoming-call",conversationId:"older-room",expires:String(Date.now()+20000)};
          window.shell.emit("directRing",ring);
          window.shell.emit("directRing",ring);
        });
        await denied;
        await id("direct-check").click();
        await id("direct-result").filter({hasText:"56"}).waitFor();
        await network("sleeping");
        await id("direct-alerts").locator('[data-state="sleeping"]').waitFor();
        assert.ok(await id("direct-check").isDisabled());
        await id("direct-restore").uncheck();
        await p.waitForFunction(() => window.shell.restore === false);
        await id("direct-restore").check();
        await p.waitForFunction(() => window.shell.restore === true);
        const guide = id("direct-alerts").locator("summary");
        await guide.click();
        await id("direct-alerts").getByText(/Xiaomi|小米/).waitFor();
        await id("direct-power").click();
        await p.waitForFunction(() => window.shell.target === "battery");
        if (process.env.MEDIA_SHOTS)
          await id("direct-alerts").screenshot({path:process.env.MEDIA_SHOTS+"/power-ui.png"});
        await guide.click();
        await network("offline");
        await id("direct-alerts").locator('[data-state="offline"]').waitFor();
        await id("direct-check").click();
        await id("direct-result").filter({hasText:/Waiting for a network|没有可用网络/}).waitFor();
        await network("online");
        await id("direct-alerts").locator('[data-state="online"]').waitFor();
        await id("direct-check").click();
        await id("direct-result").filter({hasText:"56"}).waitFor();
        console.log("Direct message-only mode, microphone recovery and live status checks passed");
        if (process.env.MEDIA_SHOTS)
          await id("direct-alerts").screenshot({ path: process.env.MEDIA_SHOTS + "/direct-ui.png" });
        await id("direct-stop").click();
        await id("direct-alerts").locator('[data-state="off"]').waitFor();
        await network(null);
        p.off("request",count);
        assert.equal(attempts,1);
        await status.waitFor();
        console.log("Android direct setup, offline/online status, stop and provider fallback passed");
      }
      await p.evaluate(() => {
        window.shell.buildMissing = false;
        window.shell.noMic = true;
      });
      await id("me-enable-notifications").click();
      await status.filter({ hasText: /microphone|麦克风/ }).waitFor();
      await id("call-alert-settings").click();
      await p.waitForFunction(() => window.shell.target === "app");
      await p.evaluate(() => {
        window.shell.noMic = false;
      });
      await verifyRegistration(p);
      await p.evaluate(() => {
        window.shell.target = null;
      });
      await status.filter({ hasText: /full-screen|锁定屏幕/ }).waitFor();
      await id("call-alert-settings").click();
      await p.waitForFunction(
        (expected) => window.shell.target === expected,
        platform === "android" ? "fullScreen" : "app",
      );
      await p.evaluate(() => {
        window.shell.lockScreenDisabled = false;
        window.dispatchEvent(new Event("focus"));
      });
      await status.filter({ hasText: /audio only|只使用语音/ }).waitFor();
      assert.equal(await id("call-alert-settings").count(), 0);
      assert.ok(await status.evaluate((el) => el.getBoundingClientRect().right <= innerWidth));
      const at = Date.now() - 60000;
      const expires = at + 28000;
      setDelivery({ at, expires, result: "accepted" });
      await p.evaluate((expires) => {
        Object.assign(window.shell, {callExpires: expires, callStage: 4});
      }, expires);
      await id("call-refresh").click();
      const card = id("call-delivery");
      await card.locator('li[data-done="true"]').nth(3).waitFor();
      assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.equal(await card.locator(".call-flow").count(), 0);
      await p.evaluate(() => { window.shell.callStage = 5; });
      await id("call-refresh").click();
      await card.locator(".call-flow").filter({ hasText: /sent and received|发送并接收/ }).waitFor();
      await p.evaluate(() => { window.shell.callStage = 6; });
      await id("call-refresh").click();
      await card.locator(".call-flow").filter({ hasText: /hands-free|蓝牙/ }).waitFor();
      await p.evaluate(() => { window.shell.callStage = 7; });
      await id("call-refresh").click();
      await card.locator(".call-flow").filter({ hasText: /Sound detected|声音信号/ }).waitFor();
      assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      if (process.env.MEDIA_SHOTS)
        await card.screenshot({path: process.env.MEDIA_SHOTS + "/" + platform + "-audio-check.png"});
      setDelivery({ at: at + 1, expires: expires + 1, result: "accepted" });
      await id("call-refresh").click();
      await card.locator('li[data-done="false"]').nth(3).waitFor();
      await card.getByRole("status").filter({ hasText: /Provider accepted|推送服务已受理/ }).waitFor();
      // Expired tokens must recover on foreground without a permission prompt.
      let expired = true;
      const retire = (route) => {
        const r = route.request();
        if (expired && r.method() === "GET")
          return route.fulfill({ json: { [platform]: true, registered: false, renewalNeeded: platform } });
        if (expired && r.method() === "PATCH") {
          if (r.postDataJSON().token !== "f".repeat(64))
            return route.fulfill({json: {ok:true, updated:false, expired:true}});
          expired = false;
        }
        return route.fallback();
      };
      await p.route("**/v1/calls/push", retire);
      await id("call-refresh").click();
      await status.filter({ hasText: /expired|已过期/ }).waitFor();
      await p.evaluate((platform) => {
        window.shell.fresh = platform === "ios";
        document.dispatchEvent(new Event("visibilitychange"));
      }, platform);
      await status.filter({ hasText: /audio only|只使用语音/ }).waitFor();
      assert.equal(expired, false);
      assert.equal(await p.evaluate(() => window.shell.renewals ?? 0), platform === "android" ? 1 : 0);
      await p.unroute("**/v1/calls/push", retire);
      // Simulate a disconnected Worker. Local revocation must not wait for
      // DELETE and a server registration alone cannot restore lock-screen access.
      await p.route("**/v1/calls/push", route =>
        route.request().method() === "DELETE" ? route.abort("internetdisconnected") : route.fallback());
      assert.equal(await p.evaluate(async () => {
        const calls = await import("/src/lib/call-alerts.ts");
        const failed = await calls.disableCallAlerts().then(() => false, () => true);
        return failed && window.shell.disables === 1 && await calls.checkCallSetup() === "callSetupNeeded";
      }), true);
      await id("call-refresh").click();
      await card.waitFor({state: "detached"});
      await p.evaluate(async () => {
        const {clearAuthSession, deviceCallsStopped} = await import("/src/lib/auth-session.ts");
        clearAuthSession();
        await deviceCallsStopped();
      });
      assert.equal(await p.evaluate(() => window.shell.disables), 2);
      console.log("System call readiness, receipt, offline opt-out and logout passed", platform);
    }
    assert.deepEqual(errors, []);
    await p.close();
    console.log("Navigation passed", width, theme, language);
  }
} finally {
  await browser.close();
}
