import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportPKCS8 } from "jose";
import {
  pushConfig,
  pushTarget,
  sendCallPush,
  trustedPushEndpoint,
  notifyCall,
  refreshCallTarget,
} from "./call-push.ts";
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
  assert.equal(
    pushTarget.safeParse({ kind: "ios", app: "foo", token: "0".repeat(64) }).success,
    false,
  );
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
  assert.equal(message.android.notification.tag, "lh-call-testRoom");
  assert.equal(message.android.notification.visibility, "PRIVATE");
  assert.deepEqual(Object.keys(message.data).sort(), ["conversationId", "expires", "kind"]);
  assert.equal(requests[1]!.headers.get("apns-topic"), "app.logoshome.mobile");
  assert.equal(requests[1]!.headers.get("apns-push-type"), "alert");
  assert.equal((await requests[1]!.json()).aps.alert.body, message.notification.body);
});

test("invalid provider configuration is not advertised to phones", () => {
  const config = pushConfig({
    CALL_FCM_SERVICE_ACCOUNT: "{}",
    CALL_APNS_TEAM: "team",
    CALL_APNS_KEY_ID: "id",
    CALL_APNS_KEY: "wrong",
  } as Env);
  assert.equal(config.android, false);
  assert.equal(config.ios, false);
});

test("APNs uses each build's environment, topic, bounded collapse id and deadline", async (t) => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const env = {
    CALL_APNS_TEAM: "team",
    CALL_APNS_KEY_ID: "id",
    CALL_APNS_KEY: await exportPKCS8(pair.privateKey),
    CALL_APNS_SANDBOX: "true",
  } as Env;
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(new Request(url, init));
    return Response.json({});
  });
  const expires = Date.now() + 28000;
  for (const environment of ["production", "development", undefined] as const) {
    await sendCallPush(
      env,
      { kind: "ios", app: "shell", token: "a".repeat(64), environment },
      "room".repeat(25),
      expires,
    );
  }
  assert.deepEqual(
    requests.map((r) => new URL(r.url).host),
    ["api.push.apple.com", "api.sandbox.push.apple.com", "api.sandbox.push.apple.com"],
  );
  for (const req of requests) {
    assert.equal(req.headers.get("apns-topic"), "app.logoshome.shell");
    assert.equal(req.headers.get("apns-expiration"), String(Math.floor(expires / 1000)));
    assert.ok(req.headers.get("apns-collapse-id")!.length <= 64);
    assert.equal(req.headers.get("apns-priority"), "10");
  }
});

test("only capable Android shells receive a data-only ring and matching dismissal", async (t) => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  const target = { kind: "android", app: "shell", nativeCalls: true, token: "c".repeat(64) };
  const env = {
    CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
      project_id: "demo",
      client_email: "test2@example.org",
      private_key: await exportPKCS8(pair.privateKey),
    }),
    DB: {
      prepare: () => ({
        bind() {
          return this;
        },
        first: () => null,
        run() {},
        all: () => ({
          results: [target, { ...target, app: "mobile", token: "b".repeat(64) }].map((payload) => ({
            payload: JSON.stringify(payload),
            privacy_json: "{}",
          })),
        }),
      }),
    },
  } as unknown as Env;
  const messages: {
    token: string;
    data: { kind: string; expires: string };
    notification?: object;
    android: { notification?: object; priority: string };
  }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("https://oauth2.googleapis.com/"))
      return Response.json({ access_token: "mock" });
    messages.push(JSON.parse(init.body as string).message);
    return Response.json({});
  });
  const expires = Date.now() + 28000;
  const controller = new AbortController();
  const tasks: Promise<unknown>[] = [];
  const lifecycle = {
    signal: controller.signal,
    waitUntil: (p: Promise<unknown>) => tasks.push(p),
  };
  await notifyCall(env, "room", "alice", expires, lifecycle);
  controller.abort();
  await Promise.all(tasks);
  assert.equal(messages.length, 3);
  const native = messages.filter((m) => m.token === target.token);
  assert.deepEqual(
    native.map((m) => m.data.kind),
    ["incoming-call", "call-ended"],
  );
  for (const m of native) {
    assert.equal(m.notification, undefined);
    assert.equal(m.android.notification, undefined);
    assert.equal(m.android.priority, "HIGH");
    assert.equal(m.data.expires, String(expires));
  }
  assert.ok(messages.find((m) => m.token !== target.token)?.notification);
  await notifyCall(env, "room", "alice", expires, lifecycle);
  assert.equal(messages.length, 3);
});

test("privacy opt-out, invalid privacy and stale registrations fail closed", async (t) => {
  const data = { kind: "ios", app: "mobile", token: "a".repeat(64) };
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
  const device = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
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

test("PushKit uses a distinct token, immediate delivery and only falls back on rejection", async (t) => {
  const keys = await generateKeyPair("ES256", { extractable: true });
  const env = {
    CALL_APNS_KEY: await exportPKCS8(keys.privateKey),
    CALL_APNS_TEAM: "team",
    CALL_APNS_KEY_ID: "test",
  } as Env;
  const target = {
    kind: "ios" as const,
    app: "shell" as const,
    token: "a".repeat(64),
    voipToken: "b".repeat(64),
    callKeyHash: "d".repeat(64),
  };
  const requests: Request[] = [];
  let reject = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(new Request(url, init));
    return new Response(null, { status: reject && url.endsWith(target.voipToken) ? 410 : 200 });
  });
  await sendCallPush(env, target, "room", Date.now() + 28000, false, true);
  await sendCallPush(env, target, "room", Date.now() + 28000, true);
  assert.equal(requests.length, 1);
  const request = requests[0]!;
  assert.ok(request.url.endsWith(target.voipToken));
  assert.equal(request.headers.get("apns-topic"), "app.logoshome.shell.voip");
  assert.equal(request.headers.get("apns-expiration"), "0");
  assert.equal(request.headers.get("apns-push-type"), "voip");
  const body = await request.json();
  assert.deepEqual(Object.keys(body).sort(), ["aps", "conversationId", "expires", "kind", "video"]);
  assert.equal(body.video, true);
  reject = true;
  await sendCallPush(env, target, "room", Date.now() + 28000);
  assert.equal(requests.length, 3);
  assert.ok(requests[2]!.url.endsWith(target.token));
  assert.equal(requests[2]!.headers.get("apns-push-type"), "alert");
});

test("FCM retries one rejected bearer but not a cancelled invitation or uncertain delivery", async (t) => {
  const key = await generateKeyPair("RS256", { extractable: true });
  const env = {
    CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
      client_email: "rotated@example.invalid",
      project_id: "local",
      private_key: await exportPKCS8(key.privateKey),
    }),
  } as Env;
  const target = {
    kind: "android" as const,
    app: "shell" as const,
    nativeCalls: true,
    token: "a".repeat(64),
  };
  const attempts: string[] = [];
  let tokens = 0,
    status = 401;
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("https://oauth2."))
      return Response.json({ access_token: "test-" + ++tokens });
    attempts.push(new Headers(init.headers).get("Authorization")!);
    if (attempts.length === 3) controller.abort();
    return new Response(null, { status });
  });
  const expiry = Date.now() + 25000;
  assert.equal((await sendCallPush(env, target, "room", expiry))?.status, 401);
  assert.deepEqual(attempts, ["Bearer test-1", "Bearer test-2"]);
  await sendCallPush(env, target, "room", expiry, false, false, controller.signal);
  assert.equal(attempts.length, 3);
  status = 503;
  await sendCallPush(env, target, "room", expiry);
  assert.equal(attempts.length, 4);
});

test("an expired Apple bearer is refreshed on the same VoIP channel, never after cancellation", async (t) => {
  const key = await generateKeyPair("ES256", { extractable: true });
  const env = {
    CALL_APNS_KEY: await exportPKCS8(key.privateKey),
    CALL_APNS_TEAM: "TEST",
    CALL_APNS_KEY_ID: "K",
  } as Env;
  const target = {
    kind: "ios" as const,
    app: "shell" as const,
    token: "a".repeat(64),
    voipToken: "b".repeat(64),
    callKeyHash: "d".repeat(64),
    environment: "production" as const,
  };
  const requests: Request[] = [];
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(new Request(url, init));
    if (requests.length === 2) return new Response(null, { status: 200 });
    if (requests.length === 3) controller.abort();
    return Response.json({ reason: "ExpiredProviderToken" }, { status: 403 });
  });
  const expiry = Date.now() + 20000;
  assert.ok((await sendCallPush(env, target, "room", expiry))?.ok);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.headers.get("apns-push-type"), "voip");
    assert.ok(request.url.endsWith(target.voipToken));
  }
  await sendCallPush(env, target, "room", expiry, false, false, controller.signal);
  assert.equal(requests.length, 3);
});

test("receipt records distinguish VoIP acceptance, fallback, rejection and ambiguous failure", async (t) => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const token = "a".repeat(64);
  const payload = JSON.stringify({
    kind: "ios",
    app: "shell",
    token,
    callKeyHash: "c".repeat(64),
    voipToken: "d".repeat(64),
  });
  const { DatabaseSync } = await import("node:sqlite");
  const { readFileSync } = await import("node:fs");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY,user_id TEXT,expires_at INTEGER);
    CREATE TABLE users (id TEXT,privacy_json TEXT,tombstoned INTEGER);
    CREATE TABLE conversations (id TEXT,kind TEXT);
    CREATE TABLE conversation_members (user_id TEXT,conversation_id TEXT,archived INTEGER);
    CREATE TABLE rate_limits (key TEXT PRIMARY KEY,window_start INTEGER,count INTEGER);
    INSERT INTO users VALUES ('alice','{}',0);
    INSERT INTO sessions VALUES ('s1','alice',3000000000000);
    INSERT INTO conversations VALUES ('room','dm');
    INSERT INTO conversation_members VALUES ('alice','room',0),('bob','room',0);
  `);
  const migrate = (name: string) =>
    db.exec(readFileSync(new URL("../../migrations/" + name + ".sql", import.meta.url), "utf8"));
  migrate("0016_call_push");
  db.prepare("INSERT INTO call_push VALUES ('s1','device',?)").run(payload);
  migrate("0020_call_delivery");
  const latest = () => db.prepare("SELECT last_result FROM call_push").get()?.last_result;
  const env = {
    CALL_APNS_KEY: await exportPKCS8(pair.privateKey),
    CALL_APNS_TEAM: "team",
    CALL_APNS_KEY_ID: "id",
    DB: {
      prepare(sql: string) {
        const stmt = db.prepare(sql);
        return {
          bind(...args: (number | string)[]) {
            return {
              first: () => stmt.get(...args),
              all: () => ({ results: stmt.all(...args) }),
              run: () => ({ meta: stmt.run(...args) }),
            };
          },
        };
      },
    },
  } as unknown as Env;
  const expires = Date.now() + 28000;
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (status === 0) throw Error("disconnected");
    return new Response(null, { status: status === 410 && url.endsWith(token) ? 200 : status });
  });
  let offset = 0;
  for (const [code, result] of [
    [200, "accepted"],
    [410, "alert"],
    [403, "rejected"],
    [503, "unknown"],
    [0, "unknown"],
  ] as const) {
    status = code;
    await notifyCall(env, "room", "bob", expires + offset++);
    assert.equal(latest(), result);
  }
  status = 200;
  await notifyCall(env, "room", "bob", expires);
  assert.equal(latest(), "unknown", "a late response must not overwrite a newer invitation");
  const registration = JSON.parse(payload);
  const { voipToken, ...pending } = registration;
  const stored = () =>
    JSON.parse(db.prepare("SELECT payload FROM call_push").get()?.payload as string);
  await refreshCallTarget(env.DB, "s1", pending, true);
  assert.equal(stored().voipToken, voipToken, "cold APNs callback retains PushKit");
  await refreshCallTarget(env.DB, "s1", { ...pending, environment: "development" }, true);
  assert.equal(stored().voipToken, undefined, "no cross-environment token reuse");
  await refreshCallTarget(env.DB, "s1", registration);
  await refreshCallTarget(env.DB, "s1", pending);
  assert.equal(stored().voipToken, undefined, "explicit invalidation drops PushKit");
  db.exec("DELETE FROM rate_limits");
  t.mock.restoreAll();
  let sends = 0;
  t.mock.method(globalThis, "fetch", async () => {
    sends++;
    return new Response(null, { status: 410 });
  });
  await notifyCall(env, "room", "bob", expires + 100);
  assert.equal(latest(), "expired");
  assert.deepEqual(stored(), { kind: "ios", app: "shell" });
  await notifyCall(env, "room", "bob", expires + 101);
  assert.equal(sends, 1, "no delivery to retired tokens");
  assert.equal((await refreshCallTarget(env.DB, "s1", pending)).expired, true);
  assert.equal(
    (await refreshCallTarget(env.DB, "s1", { ...pending, kind: "android", token: "n".repeat(64) }))
      .updated,
    false,
  );
  const rotated = { ...registration, token: "e".repeat(64) };
  assert.equal((await refreshCallTarget(env.DB, "s1", rotated)).updated, true);
  assert.equal(latest(), null);
  assert.deepEqual(stored(), rotated);
  db.exec("DELETE FROM rate_limits");
  const android = {
    kind: "android",
    app: "shell",
    nativeCalls: true,
    token: "x".repeat(64),
  } as const;
  db.prepare("UPDATE call_push SET payload=?").run(JSON.stringify(android));
  await refreshCallTarget(env.DB, "s1", android);
  env.CALL_FCM_SERVICE_ACCOUNT = JSON.stringify({
    project_id: "demo",
    client_email: "probe@example.invalid",
    private_key: await exportPKCS8(
      (await generateKeyPair("RS256", { extractable: true })).privateKey,
    ),
  });
  t.mock.restoreAll();
  let unregistered = false;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.startsWith("https://oauth2.googleapis.com"))
      return Response.json({ access_token: "test" });
    return new Response(unregistered ? "UNREGISTERED" : "NOT_FOUND", { status: 404 });
  });
  await notifyCall(env, "room", "bob", expires + 102);
  assert.equal(latest(), "rejected", "an unrelated 404 must not trigger deletion");
  unregistered = true;
  await notifyCall(env, "room", "bob", expires + 103);
  assert.equal(latest(), "expired");
  assert.deepEqual(stored(), { kind: "android", app: "shell" });
  assert.equal((await refreshCallTarget(env.DB, "s1", android)).expired, true);
  const replacement = { ...android, token: "y".repeat(64) };
  assert.equal((await refreshCallTarget(env.DB, "s1", replacement)).updated, true);
  assert.deepEqual(stored(), replacement);
  db.exec("DELETE FROM sessions");
  assert.equal((await refreshCallTarget(env.DB, "s1", registration)).updated, false);
  assert.equal(latest(), undefined);
});
