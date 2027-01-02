// Playwright fixture for the Capacitor boundary. Network, signaling, and WebRTC
// remain real. Only OS push callbacks and physical audio devices are simulated.
import assert from "node:assert/strict";
import { id } from "./local-chat-pair.mjs";

export async function installBridge(page, platform) {
  let current, delivery;
  await page.route("**/v1/calls/push", (route) => {
    const request = route.request();
    const method = request.method();
    if (method === "POST" || (method === "PATCH" && current)) current = request.postDataJSON();
    if (method === "DELETE") current = undefined;
    const registered = !!current;
    const systemCalls =
      current?.callKeyHash && (current.voipToken || current.nativeCalls) ? platform : null;
    return route.fulfill({
      json: method === "GET" ? { [platform]: true, registered, systemCalls, delivery } : { ok: true },
    });
  });
  await page.addInitScript((platform) => {
    localStorage.setItem("lh.apiBase", location.origin);
    if (platform === "android") window.androidBridge = {};
    else window.webkit = { messageHandlers: { bridge: {} } };
    const handlers = new Map();
    let nextId = 0;
    const state = (window.shell = {
      resets: 0,
      removed: 0,
      output: "external",
      listeners: [],
      emit: (name, data) => {
        for (const { eventName, cb } of handlers.values()) if (name === eventName) cb(data);
      },
    });
    const header = (name, methods) => ({
      name,
      methods: [
        ...methods.map((name) => ({ name, rtype: "promise" })),
        { name: "addListener", rtype: "callback" },
        { name: "removeListener", rtype: "callback" },
      ],
    });
    window.Capacitor = {
      getPlatform: () => platform,
      PluginHeaders: [
        header("AppIdentity", ["installed"]),
        header("CallAudio", [
          "prepareDirect",
          "startDirect",
          "stopDirect",
          "checkDirect",
          "setDirectRestore",
          "dismissRing",
          "prepareCalls",
          "disableCalls",
          "renewCallToken",
          "callSettings",
          "pictureInPicture",
          "available",
          "route",
          "current",
          "reset",
        ]),
        header("PushNotifications", [
          "getDeliveredNotifications",
          "removeDeliveredNotifications",
          "checkPermissions",
          "requestPermissions",
          "register",
          "createChannel",
        ]),
      ],
      nativeCallback(_, method, { eventName, callbackId }, cb) {
        if (method === "removeListener") return handlers.delete(callbackId);
        handlers.set(++nextId, { eventName, cb });
        return nextId;
      },
      async nativePromise(_, method, options) {
        if (method === "installed") return { code: 12, version: "1.0.0", signer: "a".repeat(64) };
        if (method === "pictureInPicture") state.pip = !options.close;
        if (method === "callSettings") state.target = options.target;
        if (method === "setDirectRestore") { state.restore = options.enabled; return {}; }
        if (method === "checkDirect")
          return state.directState === "online" ? {state:"ok", millis:56} : {state:"offline",millis:0};
        if (method === "prepareDirect") {
          state.destination ??= (crypto.randomUUID()+crypto.randomUUID()).replaceAll("-", "");
          return { destination: state.destination };
        }
        if (method === "startDirect") {
          state.directState = "online";
          state.directCalls = options.calls;
          state.directMessages = options.messages;
          return {};
        }
        if (method === "stopDirect") { state.destination = null; state.directState = "off"; return {}; }
        if (method === "disableCalls") {
          state.callsDisabled = true;
          state.disables = (state.disables ?? 0) + 1;
          return {};
        }
        if (method === "prepareCalls" && options.prompt) state.callsDisabled = false;
        if (method === "prepareCalls" && state.noMic) return {};
        if (method === "prepareCalls")
          return {
            callKeyHash: "c".repeat(64),
            ...(platform === "ios" && !state.waitForToken ? { voipToken: "d".repeat(64) } : {}),
          };
        if (method === "available")
          return {
            push: !state.buildMissing,
            directState: state.directState,
            directRestore: state.restore ?? true,
            batteryExempt: false,
            manufacturer: "Xiaomi",
            powerSave: true,
            directCalls: state.directCalls,
            directMessages: state.directMessages,
            callsDisabled: !!state.callsDisabled,
            callStage: state.callStage,
            callExpires: state.callExpires,
            microphone: !state.noMic,
            blocked: state.blocked,
            fullScreen: !state.lockScreenDisabled,
            lockScreenDisabled: platform === "ios" ? state.lockScreenDisabled : state.hiddenChannel,
            quietChannel: state.quietChannel,
            ...(platform === "ios" ? { environment: "development" } : { nativeCalls: true }),
          };
        if (method === "requestPermissions" || method === "checkPermissions")
          return { receive: "granted" };
        if (method === "createChannel") state.channel = options;
        if (method === "renewCallToken") {
          state.renewals = (state.renewals || 0) + 1;
          if (options.expired !== "a".repeat(64)) throw Error("Wrong stale token");
          state.fresh = true;
        }
        if (method === "register") state.emit("registration", { value: (state.fresh ? "f" : "a").repeat(64) });
        if (method === "route") {
          const output = options.target ?? (options.speaker ? "speaker" : "earpiece");
          if (options.automatic) state.output = output;
          else if (!state.refuse)
            setTimeout(() => {
              state.output = output;
            }, 45);
        }
        if (method === "reset") state.resets++;
        if (method === "getDeliveredNotifications") {
          const data = { kind: "incoming-call", conversationId: state.room };
          return {
            notifications: [
              platform === "android" ? { id: 1, tag: "lh-call-" + state.room } : { id: "1", data },
              { id: 2, tag: "other" },
            ],
          };
        }
        if (method === "removeDeliveredNotifications") {
          state.removed += options.notifications.length;
        }
        return { output: state.output, bluetoothAvailable: !!state.bluetoothAvailable };
      },
    };
  }, platform);
  return (value) => { delivery = value; };
}

export async function suspendListener(page) {
  await page.waitForFunction(() => window.shell.listeners.some((ws) => ws.readyState === 1));
  await page.evaluate(() => {
    const s = window.shell;
    s.suspended = true;
    for (const ws of s.listeners) ws.close();
    s.removed = 0;
    s.resets = 0;
  });
}

export async function deliverAlert(page) {
  await page.evaluate(() => {
    const s = window.shell;
    const data = {
      kind: "incoming-call",
      conversationId: s.room,
      expires: String(Date.now() + 20000),
    };
    const tap = (data, actionId = "tap") =>
      s.emit("pushNotificationActionPerformed", { actionId, notification: { data } });
    tap({ ...data, expires: "1" });
    tap(data, "dismiss");
    s.deliver = () => {
      // Background retry timers can fire while assertions run. Only the
      // real notification tap should bring the simulated radio back online.
      s.suspended = false;
      tap(data);
      tap(data);
    };
  });
  await page.waitForTimeout(100);
  assert.equal(await id(page, "call-accept").count(), 0);
  await page.evaluate(() => window.shell.deliver());
  await id(page, "call-accept").waitFor();
  assert.ok(await page.evaluate(() => window.inputs.every((t) => t.readyState === "ended")));
}

export async function verifyRoutes(page, video) {
  const button = id(page, "call-output");
  const pressed = async (expected) =>
    page.waitForFunction((value) => {
      const button = document.querySelector('[data-testid="call-output"]');
      return button && !button.disabled && button.getAttribute("aria-pressed") === String(value);
    }, expected);
  await pressed(video);
  await button.tap();
  await pressed(!video);
  await page.evaluate(() => (window.shell.refuse = true));
  await button.tap();
  await page.locator(".call-note[role=alert]").waitFor();
  await pressed(!video);
  await page.evaluate(() => (window.shell.refuse = false));
  await button.tap();
  await pressed(video);
  await page.evaluate(() => window.shell.emit("routeChanged", { output: "external" }));
  await pressed(false);
  await button.getByText("音频输出").waitFor();
  const device = (available) =>
    page.evaluate((available) => {
      const state = window.shell;
      state.output = "earpiece";
      state.bluetoothAvailable = available;
      state.emit("routeChanged", { output: state.output, bluetoothAvailable: available });
    }, available);
  await device(true);
  await page.waitForSelector('[data-testid="call-output"][aria-expanded="false"]');
  await button.tap();
  await id(page, "call-route-bluetooth").tap();
  await button.getByText("蓝牙 / 车载").waitFor();
  const mic = (bluetoothMic) =>
    page.evaluate(
      (bluetoothMic) =>
        window.shell.emit("routeChanged", {
          output: "bluetooth",
          bluetoothMic,
          bluetoothAvailable: true,
        }),
      bluetoothMic,
    );
  await pressed(false);
  await mic(false);
  const mismatch = page.getByText(/麦克风未切到蓝牙/);
  await mismatch.waitFor();
  await mic(true);
  await mismatch.waitFor({ state: "hidden" });
  await pressed(false);
  await button.tap();
  await id(page, "call-route-earpiece").waitFor();
  if (process.env.MEDIA_SHOTS)
    await page.screenshot({
      path: process.env.MEDIA_SHOTS + "/bluetooth-" + (video ? "video" : "audio") + ".png",
    });
  await id(page, "call-route-earpiece").tap();
  await pressed(false);
  await device(false);
  await page.waitForSelector('[data-testid="call-output"]:not([aria-expanded])');
}

export async function verifyRegistration(page) {
  const post = page.waitForRequest(
    (r) => r.url().endsWith("/v1/calls/push") && r.method() === "POST",
  );
  const permission = await page.evaluate(async () => {
    const { enableAlerts } = await import("/src/lib/call-alerts.ts");
    return enableAlerts(true);
  });
  assert.equal(permission, "granted");
  if (await page.evaluate(() => window.Capacitor.getPlatform() === "android")) {
    const channel = await page.evaluate(() => window.shell.channel);
    assert.equal(channel.id, "incoming-calls");
    assert.equal(channel.importance, 4);
    assert.equal(channel.visibility, 0);
  }
  const renewed = page.waitForRequest(
    (r) =>
      r.url().endsWith("/v1/calls/push") &&
      r.method() === "PATCH" &&
      r.postDataJSON().token === "b".repeat(64),
  );
  await page.evaluate(() => window.shell.emit("registration", { value: "b".repeat(64) }));
  for (const request of [await post, await renewed]) {
    const registration = request.postDataJSON();
    assert.equal(registration.callKeyHash, "c".repeat(64));
    if (registration.kind === "ios") {
      assert.equal(registration.environment, "development");
      assert.equal(registration.voipToken, "d".repeat(64));
    } else assert.equal(registration.nativeCalls, true);
  }
  // Simulate the app coming back online after a cold start without data.
  const refreshed = page.waitForRequest(
    (r) =>
      r.url().endsWith("/v1/calls/push") &&
      r.method() === "PATCH" &&
      r.postDataJSON().token === "a".repeat(64),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await refreshed;
  if (await page.evaluate(() => window.Capacitor.getPlatform() === "android")) {
    const checks = await page.evaluate(async () => {
      const { checkCallSetup, openCallSettings } = await import("/src/lib/call-alerts.ts");
      window.shell.quietChannel = true;
      const quiet = await checkCallSetup();
      await openCallSettings("channel");
      window.shell.quietChannel = false;
      window.shell.hiddenChannel = true;
      const hidden = await checkCallSetup();
      window.shell.hiddenChannel = false;
      return [quiet, hidden, window.shell.target];
    });
    assert.deepEqual(checks, ["quietCallChannel", "lockScreenDisabled", "channel"]);
  }
  const setup = await page.evaluate(async () => {
    const { enableAlerts, openCallSettings } = await import("/src/lib/call-alerts.ts");
    const state = window.shell;
    state.noMic = true;
    const missing = await enableAlerts(true);
    await openCallSettings("app");
    state.noMic = false;
    state.waitForToken = true;
    const partial = await enableAlerts(true);
    state.waitForToken = false;
    if (window.Capacitor.getPlatform() === "ios") state.emit("voipChanged");
    return [missing, state.target, partial];
  });
  assert.equal(setup[0], "callMicNeeded");
  assert.equal(setup[1], "app");
  assert.equal(
    setup[2],
    (await page.evaluate(() => window.Capacitor.getPlatform())) === "ios"
      ? "callAlertOnly"
      : "granted",
  );
  await page.waitForFunction(
    async () => {
      const { checkCallSetup } = await import("/src/lib/call-alerts.ts");
      return (await checkCallSetup()) === "callSystemRegistered";
    },
    null,
    { polling: 150 },
  );
  const result = await page.evaluate(async () => {
    const { enableAlerts } = await import("/src/lib/call-alerts.ts");
    window.shell.blocked = true;
    const denied = await enableAlerts(true);
    window.shell.blocked = false;
    window.shell.lockScreenDisabled = true;
    return [denied, await enableAlerts(true), window.Capacitor.getPlatform()];
  });
  assert.equal(result[0], "denied");
  assert.equal(result[1], result[2] === "ios" ? "lockScreenDisabled" : "fullScreenDisabled");
}
