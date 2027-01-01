import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const build = (env: Record<string, string>, check = false) =>
  spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../../scripts/call-secrets.mjs", import.meta.url)),
      ...(check ? ["--check"] : []),
    ],
    {
      env,
      encoding: "utf8",
    },
  );

test("push secret sync does not emit malformed or partial configurations", () => {
  for (const env of [
    { CALL_APNS_KEY: "test-secret" },
    { CALL_FCM_SERVICE_ACCOUNT: "test-secret" },
  ]) {
    const result = build(env);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /test-secret/);
  }
});

test("provider sync includes only configured values and keeps multiline credentials intact", () => {
  const apple = {
    CALL_APNS_KEY: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString(),
    CALL_APNS_TEAM: "ABCD123456",
    CALL_APNS_KEY_ID: "1TEST12345",
  };
  const fcm = {
    CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
      client_email: "test@example.invalid",
      project_id: "local",
      private_key: generateKeyPairSync("rsa", { modulusLength: 2048 })
        .privateKey.export({ type: "pkcs8", format: "pem" })
        .toString(),
    }),
  };
  for (const env of [apple, fcm, { ...apple, ...fcm }]) {
    const result = build({ ...env, EXTRA: "redacted" });
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), env);
  }

  const config = (project_id: string) =>
    JSON.stringify({
      project_info: { project_id, project_number: "123" },
      client: [
        {
          client_info: {
            android_client_info: { package_name: "app.logoshome.shell" },
            mobilesdk_app_id: "1:123:android:abc",
          },
          api_key: [{ current_key: "fixture-secret" }],
        },
      ],
    });
  const valid = {
    ...apple,
    ...fcm,
    FCM_ANDROID_CONFIG: config("local"),
    CALL_APNS_ENV: "production",
  };
  const ok = build(valid, true);
  assert.equal(ok.status, 0);
  assert.doesNotMatch(ok.stdout, /warning|PRIVATE KEY|fixture-secret|example.invalid/);
  for (const invalid of [
    { ...valid, FCM_ANDROID_CONFIG: config("other") },
    {
      ...valid,
      CALL_APNS_KEY: JSON.parse(fcm.CALL_FCM_SERVICE_ACCOUNT).private_key,
    },
    { ...valid, CALL_APNS_ENV: "bad" },
    {
      ...valid,
      CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
        ...JSON.parse(fcm.CALL_FCM_SERVICE_ACCOUNT),
        private_key: apple.CALL_APNS_KEY,
      }),
    },
  ]) {
    const rejected = build(invalid, true);
    assert.notEqual(rejected.status, 0);
    assert.doesNotMatch(
      rejected.stderr + rejected.stdout,
      /BEGIN PRIVATE KEY|fixture-secret|example.invalid/,
    );
  }
  assert.match(build({}, true).stdout, /not managed by Actions/);
});

test("FCM preflight checks sender permissions without targeting a device or exposing credentials", async (t) => {
  const { verifyFcm } = await import("../../scripts/verify-fcm.mjs");
  const { readFileSync } = await import("node:fs");
  const fixture = readFileSync(
    new URL("../../../native/tests/firebase-fixture.json", import.meta.url),
    "utf8",
  );
  const env = {
    FCM_ANDROID_CONFIG: fixture,
    CALL_FCM_SERVICE_ACCOUNT: JSON.stringify({
      project_id: "demo-offline-calls",
      client_email: "probe@example.invalid",
      private_key: generateKeyPairSync("rsa", { modulusLength: 2048 })
        .privateKey.export({ type: "pkcs8", format: "pem" })
        .toString(),
    }),
  };
  let mode = "success";
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(new Request(url, init));
    if (mode === "oauth") throw Error("sensitive OAuth error");
    if (url.includes("oauth2")) return Response.json({ access_token: "test-bearer" });
    return mode === "success"
      ? Response.json({})
      : new Response("sensitive result", { status: 403 });
  });
  await assert.rejects(
    verifyFcm({
      ...env,
      FCM_ANDROID_CONFIG: fixture.replace("demo-", "other-"),
    }),
    /different Firebase/,
  );
  await assert.rejects(verifyFcm({}), /requires/);
  assert.equal(requests.length, 0);
  await verifyFcm(env);
  assert.equal(requests.length, 2);
  assert.equal(requests[0]!.url, "https://oauth2.googleapis.com/token");
  assert.equal(
    requests[1]!.url,
    "https://fcm.googleapis.com/v1/projects/demo-offline-calls/messages:send",
  );
  assert.ok(requests.every((r) => r.redirect === "error" && r.method === "POST"));
  assert.equal(requests[1]!.headers.get("authorization"), "Bearer test-bearer");
  assert.deepEqual(await requests[1]!.json(), {
    validate_only: true,
    message: {
      topic: "logoshome-configuration-check",
      data: { kind: "configuration-check" },
      android: { priority: "HIGH", ttl: "0s" },
    },
  });
  for (mode of ["oauth", "denied"]) {
    await assert.rejects(verifyFcm(env), (e: Error) => {
      assert.match(e.message, mode === "oauth" ? /OAuth failed/ : /HTTP 403/);
      assert.doesNotMatch(e.message, /sensitive|PRIVATE KEY|test-bearer|example.invalid/);
      return true;
    });
  }
});

test("Worker push check distinguishes partial provider bindings without logging unrelated secrets", () => {
  const path = fileURLToPath(new URL("../../scripts/check-call-bindings.mjs", import.meta.url));
  const check = (input: string) => {
    const r = spawnSync(process.execPath, [path], { input, encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.doesNotMatch(r.stdout + r.stderr, /unrelated|opaque|CALL_/);
    return r.stdout;
  };
  const list = (...keys: string[]) =>
    JSON.stringify(
      ["unrelated", ...keys].map((name) => ({
        type: "secret_text",
        name,
        value: "opaque",
      })),
    );
  const partial = check(list("CALL_FCM_SERVICE_ACCOUNT", "CALL_APNS_TEAM"));
  assert.match(partial, /FCM sender bindings present/);
  assert.match(partial, /APNs sender bindings incomplete/);
  const apple = check(list("CALL_APNS_TEAM", "CALL_APNS_KEY_ID", "CALL_APNS_KEY"));
  assert.match(apple, /APNs sender bindings present/);
  assert.match(apple, /FCM sender bindings incomplete/);
  assert.match(check("opaque"), /Unable to confirm/);
});

test("push provisioning validates both platforms before writes and passes secrets only on stdin", async () => {
  const { provision } = await import("../../scripts/provision-call-push.mjs");
  const { readFileSync } = await import("node:fs");
  const fixture = readFileSync(
    new URL("../../../native/tests/firebase-fixture.json", import.meta.url),
    "utf8",
  );
  const files: Record<string, string> = {
    "google-services.json": fixture
      .replace("demo-offline-calls", "calls-prod")
      .replace("fixture-only-no-connection", "example-key"),
    "service-account.json": JSON.stringify({
      project_id: "calls-prod",
      client_email: "test@example.invalid",
      private_key: generateKeyPairSync("rsa", {
        modulusLength: 2048,
      }).privateKey.export({ type: "pkcs8", format: "pem" }),
    }),
    "team-id.txt": "ABCD123456\n",
    "key-id.txt": "IOSK123456",
    "AuthKey.p8": String(
      generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({
        type: "pkcs8",
        format: "pem",
      }),
    ),
  };
  const read = (name: string) => files[name];
  const steps: string[] = [];
  const gh = (args: string[], input?: string) => {
    steps.push(args.join(" "));
    assert.equal(!!input, args[0] === "secret" && args[1] === "set");
  };
  const verify = async () => {
    steps.push("FCM validation");
  };
  await provision("both", read, false, gh, verify);
  await assert.rejects(
    provision(
      "both",
      (name: string) => (name === "AuthKey.p8" ? "" : read(name)),
      true,
      gh,
      verify,
    ),
  );
  await assert.rejects(
    provision(
      "android",
      (name: string) =>
        name === "google-services.json"
          ? fixture.replace("demo-offline-calls", "calls-prod")
          : read(name),
      true,
      gh,
      verify,
    ),
    /Test Firebase/,
  );
  assert.deepEqual(steps, []);
  await assert.rejects(
    provision("both", read, true, gh, async () => {
      throw Error("provider");
    }),
  );
  assert.equal(
    steps.some((s) => s.includes(" set ")),
    false,
  );
  steps.length = 0;
  await provision("both", read, true, gh, verify);
  assert.deepEqual(steps, [
    "secret list --json name",
    "variable list --json name",
    "FCM validation",
    "secret set FCM_ANDROID_CONFIG",
    "secret set CALL_FCM_SERVICE_ACCOUNT",
    "secret set CALL_APNS_TEAM",
    "secret set CALL_APNS_KEY_ID",
    "secret set CALL_APNS_KEY",
    "variable set CALL_APNS_ENV --body production",
  ]);
});
