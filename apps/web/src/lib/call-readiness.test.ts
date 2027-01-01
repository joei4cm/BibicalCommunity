import { it } from "node:test";
import assert from "node:assert/strict";
import { callReadiness, deliveryCheck, type PushSetup } from "./call-readiness";

const device = { push: true, microphone: true };
const server: PushSetup = {
  registered: true,
  android: true,
  ios: true,
  systemCalls: "ios",
};

it("separates package, account and server configuration from permission failures", () => {
  assert.equal(callReadiness("ios", { push: false }, server, "denied"), "callBuildMissing");
  assert.equal(
    callReadiness("ios", device, { ...server, ios: false }, "granted"),
    "callServerMissing",
  );
  assert.equal(
    callReadiness("ios", device, { ...server, notifyCalls: false }, "granted"),
    "callSaveFirst",
  );
  assert.equal(callReadiness("ios", device, server, "denied"), "notifyDenied");
  assert.equal(callReadiness("ios", device, server, "prompt"), "callSetupNeeded");
});

it("does not equate ordinary push, another platform or an old API with system answering", () => {
  for (const systemCalls of [undefined, null, "android"] as const)
    assert.equal(
      callReadiness("ios", device, { ...server, systemCalls }, "granted"),
      "callAlertOnly",
    );
  assert.equal(callReadiness("ios", device, server, "granted"), "callSystemRegistered");
  assert.equal(
    callReadiness("ios", { ...device, microphone: false }, server, "granted"),
    "callMicNeeded",
  );
});

it("prioritizes a blocked Android channel over special full-screen permissions", () => {
  const android = { ...server, systemCalls: "android" as const };
  const limited = { ...device, fullScreen: false };
  assert.equal(
    callReadiness("android", { ...limited, blocked: true }, android, "granted"),
    "notifyDenied",
  );
  assert.equal(callReadiness("android", limited, android, "granted"), "fullScreenDisabled");
  assert.equal(callReadiness("android", device, android, "granted"), "callSystemRegistered");
});

it("warns about a silent channel or private lock screen without changing the user setting", () => {
  const android = { ...server, systemCalls: "android" as const };
  const silent = { ...device, quietChannel: true };
  assert.equal(callReadiness("android", silent, android, "granted"), "quietCallChannel");
  assert.equal(
    callReadiness("android", { ...silent, lockScreenDisabled: true }, android, "granted"),
    "lockScreenDisabled",
  );
  assert.equal(callReadiness("ios", silent, server, "granted"), "callSystemRegistered");
});

it("reports only local milestones for the exact invitation within a day", () => {
  const now = 1800000000000;
  const delivery = {
    at: now,
    expires: now + 28000,
    result: "accepted" as const,
  };
  const local = { ...device, callExpires: delivery.expires, callStage: 4 };
  const config = { ...server, delivery };
  assert.equal(deliveryCheck(local, config, now)?.message, "callMedia");
  const car = { ...local, callStage: 6 };
  assert.equal(deliveryCheck({ ...local, callStage: 5 }, config, now)?.message, "callDuplex");
  assert.equal(deliveryCheck(car, config, now)?.message, "callHandsFree");
  assert.equal(deliveryCheck({ ...car, callStage: 7 }, config, now)?.message, "callSignal");
  assert.equal(deliveryCheck({ ...car, callExpires: now }, config, now)?.stage, 0);
  assert.equal(deliveryCheck({ ...car, callsDisabled: true }, config, now), null);
  assert.equal(deliveryCheck({ ...local, callExpires: now }, config, now)?.message, "callAccepted");
  assert.equal(deliveryCheck(local, { ...config, notifyCalls: false }, now), null);
  assert.equal(deliveryCheck(local, config, now + 86400001), null);
  assert.equal(
    deliveryCheck(device, { ...server, delivery: { ...delivery, result: "alert" } }, now)?.message,
    "callFallback",
  );
  assert.equal(
    deliveryCheck(device, { ...server, delivery: { ...delivery, result: "rejected" } }, now)?.stage,
    0,
  );
});
it("detects a signed APK built against another Firebase project", () => {
  const wrong = { ...device, firebaseProject: "test" };
  assert.equal(
    callReadiness("android", wrong, { ...server, firebaseProject: "prod" }, "granted"),
    "callWrongProject",
  );
  assert.equal(
    callReadiness("ios", wrong, { ...server, firebaseProject: "prod" }, "granted"),
    "callSystemRegistered",
  );
});

it("local opt-out overrides a stale server registration and old call receipt", () => {
  const revoked = { ...device, callsDisabled: true, callStage: 4, callExpires: 28001 };
  assert.equal(callReadiness("ios", revoked, server, "granted"), "callSetupNeeded");
  assert.equal(
    deliveryCheck(
      revoked,
      { ...server, delivery: { at: 1, expires: 28001, result: "accepted" } },
      50,
    ),
    null,
  );
});

it("expired registrations request renewal only on the opted-in platform", () => {
  const expired = { ...server, registered: false, renewalNeeded: "android" as const };
  assert.equal(callReadiness("android", device, expired, "granted"), "callTokenExpired");
  assert.equal(callReadiness("ios", device, expired, "granted"), "callSetupNeeded");
  assert.equal(
    callReadiness("android", { ...device, callsDisabled: true }, expired, "granted"),
    "callSetupNeeded",
  );
  assert.equal(callReadiness("android", device, expired, "denied"), "notifyDenied");
});
