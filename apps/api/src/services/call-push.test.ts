import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportPKCS8 } from "jose";
import { pushTarget, sendCallPush, trustedPushEndpoint, notifyCall } from "./call-push.ts";
import type { Env } from "../env";

test("push destinations are limited to known HTTPS services and native tokens", () => {
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/fake",
    "https://web.push.apple.com/Q",
    "https://updates.push.services.mozilla.com/wpush/v1/example",
  ])
    assert.ok(trustedPushEndpoint(endpoint));
  for (const endpoint of [
    "https://example.org/",
    "https://fcm.googleapis.com.evil.test",
    "http://fcm.googleapis.com/path",
    "https://fcm.googleapis.com:9021/",
    "https://127.0.0.1/",
  ])
    assert.equal(trustedPushEndpoint(endpoint), false);
  assert.equal(pushTarget.safeParse({ kind: "ios", app: "foo", token: "0".repeat(64) }).success, false);
});

test("FCM and APNs send time-limited generic alerts without including caller identity", async (t) => {
  const apns = await generateKeyPair("ES256", { extractable: true });
  const fcm = await generateKeyPair("RS256", { extractable: true });
  const env = {
    CALL_APNS_KEY: await exportPKCS8(apns.privateKey),
    CALL_APNS_TEAM: "test",
    CALL_APNS_KEY_ID: "kid",
    CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
      project_id: "test",
      client_email: "test@example.org",
      private_key: await exportPKCS8(fcm.privateKey),
    }),
  } as Env;
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("https://oauth2.googleapis.com/"))
      return Response.json({ access_token: "mock-token" });
    requests.push(new Request(url, init));
    return Response.json({});
  });
  for (const kind of ["android", "ios"] as const) {
    const device = { kind, app: "mobile" as const, token: "a".repeat(64) };
    await sendCallPush(env, device, "testRoom", Date.now() - 2000);
    await sendCallPush(env, device, "testRoom", Date.now() + 28000);
  }
  assert.equal(requests.length, 2);
  const { message } = await requests[0]!.json();
  assert.equal(message.android.ttl, "25s");
  assert.equal(message.android.notification.channel_id, "incoming-calls");
  assert.equal(message.android.priority, "HIGH");
  assert.deepEqual(Object.keys(message.data).sort(), ["conversationId", "expires", "kind"]);
  assert.equal(requests[1]!.headers.get("apns-topic"), "app.logoshome.mobile");
  assert.equal(requests[1]!.headers.get("apns-push-type"), "alert");
  assert.equal((await requests[1]!.json()).aps.alert.body, message.notification.body);
});

test("privacy opt-out, invalid privacy and stale registrations fail closed", async (t) => {
  const data = { kind: "ios", app: "shell", token: "a".repeat(64) };
  let sent = 0,
    deleted = 0;
  const apns = await generateKeyPair("ES256", { extractable: true });
  const env = {
    CALL_APNS_KEY: await exportPKCS8(apns.privateKey),
    CALL_APNS_TEAM: "test",
    CALL_APNS_KEY_ID: "kid",
    DB: {
      prepare(sql: string) {
        return {
          bind() {
            return this;
          },
          first: () => null,
          run() {
            if (sql.includes("DELETE FROM call_push")) deleted++;
          },
          all: () => ({
            results: ['{"notifyCalls":false}', "broken", "{}"].map((privacy_json) => ({
              privacy_json,
              payload: JSON.stringify(data),
              destination: "id",
            })),
          }),
        };
      },
    },
  } as unknown as Env;
  t.mock.method(globalThis, "fetch", async () => {
    sent++;
    return new Response(null, { status: 410 });
  });
  await notifyCall(env, "testRoom", "caller", Date.now() + 28000);
  assert.equal(sent, 1);
  assert.equal(deleted, 1);
});

test("Web Push builds an encrypted, short-lived request without following redirects", async (t) => {
  const { subtle } = crypto;
  const signing = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const device = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const env = {
    CALL_VAPID_PUBLIC: Buffer.from(await subtle.exportKey("raw", signing.publicKey)).toString(
      "base64url",
    ),
    CALL_VAPID_PRIVATE: (await subtle.exportKey("jwk", signing.privateKey)).d,
    CALL_VAPID_CONTACT: "mailto:test@example.org",
  } as Env;
  const endpoint = "https://web.push.apple.com/test";
  const keys = {
    auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
    p256dh: Buffer.from(await subtle.exportKey("raw", device.publicKey)).toString("base64url"),
  };
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, endpoint);
    assert.equal(init.redirect, "error");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("ttl"), "25");
    assert.equal(headers.get("urgency"), "high");
    assert.equal(headers.get("content-encoding"), "aes128gcm");
    return new Response(null, { status: 201 });
  });
  await sendCallPush(env, { kind: "web", endpoint, keys }, "testRoom", Date.now() + 28000);
  assert.equal(calls, 1);
});
