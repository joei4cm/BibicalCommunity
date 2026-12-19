import { buildPushPayload } from "@block65/webcrypto-web-push";
import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";
import type { Env } from "../env";
import { readPrivacy } from "./privacy-policy";
import { enforceRateLimit } from "./rate-limit";
import { sha256Hex } from "./crypto";

export async function mintCallId(env: Env, conversationId: string): Promise<string> {
  const secret = env.TURN_SECRET ?? env.HANDLE_PEPPER ?? "dev-call-room";
  const digest = await sha256Hex(`${secret}:call-room:${conversationId}`);
  return `call_${digest.slice(0, 26)}`;
}

export function trustedPushEndpoint(raw: string) {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      (["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(
        url.hostname,
      ) ||
        url.hostname.endsWith(".push.apple.com") ||
        url.hostname.endsWith(".notify.windows.com"))
    );
  } catch {
    return false;
  }
}

const app = z.enum(["shell", "mobile"]);
export const pushTarget = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("web"),
    endpoint: z.string().max(2048).refine(trustedPushEndpoint),
    keys: z.object({ auth: z.string().min(16).max(64), p256dh: z.string().min(80).max(128) }),
  }),
  z.object({ kind: z.literal("android"), app, token: z.string().regex(/^[\w:-]{32,1024}$/) }),
  z.object({ kind: z.literal("ios"), app, token: z.string().regex(/^[a-f0-9]{64,256}$/i) }),
]);
type Target = z.infer<typeof pushTarget>;

export function pushConfig(env: Env) {
  return {
    web: env.CALL_VAPID_PRIVATE && env.CALL_VAPID_CONTACT ? env.CALL_VAPID_PUBLIC || null : null,
    android: !!env.CALL_FCM_SERVICE_ACCOUNT,
    ios: !!(env.CALL_APNS_KEY && env.CALL_APNS_KEY_ID && env.CALL_APNS_TEAM),
  };
}

let cachedGoogle: { account: string; expires: number; bearer: string } | undefined;
async function googleBearer(account: string, key: string) {
  if (cachedGoogle?.account === account && cachedGoogle.expires > Date.now())
    return cachedGoogle.bearer;
  const url = "https://oauth2.googleapis.com/token";
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(account)
    .setAudience(url)
    .setIssuedAt()
    .setExpirationTime("50m")
    .sign(await importPKCS8(key, "RS256"));
  const response = await fetch(url, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const { access_token } = await response.json<{ access_token?: string }>();
  if (!response.ok || !access_token) throw new Error("FCM authorization failed");
  cachedGoogle = { account, expires: Date.now() + 45 * 60000, bearer: access_token };
  return access_token;
}

export async function sendCallPush(env: Env, target: Target, conversationId: string, expires: number) {
  // Only an opaque room reference goes to the OS. No name, SDP, token or chat content.
  const data = { kind: "incoming-call", conversationId, expires: String(expires) };
  const title = "LogosHome";
  const body = "来电 · Incoming call";
  const ttl = Math.min(25, Math.floor((expires - Date.now()) / 1000));
  if (ttl <= 0) return;
  if (target.kind === "web") {
    const request = await buildPushPayload(
      {
        data: JSON.stringify({ ...data, title, body }),
        options: { ttl, urgency: "high", topic: "incoming-call" },
      },
      { ...target, expirationTime: null },
      {
        publicKey: env.CALL_VAPID_PUBLIC!,
        privateKey: env.CALL_VAPID_PRIVATE!,
        subject: env.CALL_VAPID_CONTACT!,
      },
    );
    return fetch(target.endpoint, { ...request, redirect: "error" });
  }
  if (target.kind === "android") {
    const { project_id, client_email, private_key } = JSON.parse(env.CALL_FCM_SERVICE_ACCOUNT!);
    const bearer = await googleBearer(client_email, private_key);
    return fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(project_id)}/messages:send`,
      {
        method: "POST",
        headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token: target.token,
            data,
            notification: { title, body },
            android: {
              priority: "HIGH",
              ttl: ttl + "s",
              collapse_key: "incoming-call",
              notification: {
                channel_id: "incoming-calls",
                tag: "incoming-call",
                sound: "default",
                visibility: "PRIVATE",
              },
            },
          },
        }),
      },
    );
  }
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: env.CALL_APNS_KEY_ID! })
    .setIssuer(env.CALL_APNS_TEAM!)
    .setIssuedAt()
    .sign(await importPKCS8(env.CALL_APNS_KEY!.replace(/\\n/g, "\n"), "ES256"));
  const host = env.CALL_APNS_SANDBOX === "true" ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  return fetch(`https://${host}/3/device/${target.token}`, {
    method: "POST",
    headers: {
      authorization: "bearer " + jwt,
      "apns-topic": "app.logoshome." + target.app,
      "apns-priority": "10",
      "apns-push-type": "alert",
      "apns-collapse-id": "incoming-call",
      "apns-expiration": String(Math.floor(expires / 1000)),
    },
    body: JSON.stringify({ ...data, aps: { alert: { title, body }, sound: "default" } }),
  });
}

export async function notifyCall(env: Env, conversationId: string, from: string, expires: number) {
  const config = pushConfig(env);
  if (!config.web && !config.android && !config.ios) return;
  if (!(await enforceRateLimit(env.DB, "call:push:" + from, 6, 60000)).ok) return;
  const targets = await env.DB.prepare(
    `
    SELECT p.payload,p.destination,u.privacy_json FROM call_push p
    JOIN sessions s ON s.id=p.session_id JOIN users u ON u.id=s.user_id
    JOIN conversation_members m ON m.user_id=u.id JOIN conversations c ON c.id=m.conversation_id
    WHERE m.conversation_id=? AND c.kind='dm' AND m.archived=0 AND m.user_id<>?
    AND s.expires_at>? AND u.tombstoned=0
    AND EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id=c.id AND user_id=?)
    LIMIT 10`,
  )
    .bind(conversationId, from, Date.now(), from)
    .all<{ payload: string; destination: string; privacy_json: string }>();
  await Promise.allSettled(
    targets.results.map(async (row) => {
      if (!readPrivacy(row.privacy_json)?.notifyCalls) return;
      const target = pushTarget.parse(JSON.parse(row.payload));
      if (!config[target.kind]) return;
      const res = await sendCallPush(env, target, conversationId, expires);
      if (
        res?.status === 410 ||
        (target.kind === "web" && res?.status === 404) ||
        (target.kind === "android" &&
          res?.status === 404 &&
          (await res.text()).includes("UNREGISTERED"))
      ) {
        await env.DB.prepare("DELETE FROM call_push WHERE destination=? AND payload=?")
          .bind(row.destination, row.payload)
          .run();
      }
    }),
  );
}
