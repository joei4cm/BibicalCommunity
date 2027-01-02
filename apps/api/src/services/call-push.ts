import { directCall } from "./direct";
import { buildPushPayload } from "@block65/webcrypto-web-push";
import { importPKCS8, SignJWT } from "jose";
import { requestGoogleBearer } from "./fcm-auth";
import { z } from "zod";
import type { Env } from "../env";
import { readPrivacy } from "./privacy-policy";
import { enforceRateLimit } from "./rate-limit";
import { sha256Hex } from "./crypto";

export const invitationMs = 28_000;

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
    keys: z.object({
      auth: z.string().min(16).max(64),
      p256dh: z.string().min(80).max(128),
    }),
  }),
  z.object({
    kind: z.literal("android"),
    app,
    nativeCalls: z.boolean().optional(),
    callKeyHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    token: z.string().regex(/^[\w:-]{32,1024}$/),
  }),
  z.object({
    kind: z.literal("ios"),
    app,
    voipToken: z
      .string()
      .regex(/^[a-f0-9]{64,256}$/i)
      .optional(),
    callKeyHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    environment: z.enum(["development", "production"]).optional(),
    token: z.string().regex(/^[a-f0-9]{64,256}$/i),
  }),
]);
type Target = z.infer<typeof pushTarget>;

function firebaseAccount(raw?: string) {
  if (!raw) return null;
  try {
    const { project_id, client_email, private_key } = JSON.parse(raw);
    if (
      typeof project_id !== "string" ||
      !/^[\w-]+$/.test(project_id) ||
      typeof client_email !== "string" ||
      !client_email.includes("@") ||
      typeof private_key !== "string" ||
      !private_key.includes("-----BEGIN PRIVATE KEY-----")
    )
      return null;
    return {
      project_id,
      client_email,
      private_key: private_key.replace(/\\n/g, "\n"),
    };
  } catch {
    return null;
  }
}

export function pushConfig(env: Env) {
  const account = firebaseAccount(env.CALL_FCM_SERVICE_ACCOUNT);
  return {
    web: env.CALL_VAPID_PRIVATE && env.CALL_VAPID_CONTACT ? env.CALL_VAPID_PUBLIC || null : null,
    android: !!account,
    firebaseProject: account?.project_id,
    ios: !!(
      env.CALL_APNS_KEY?.includes("-----BEGIN PRIVATE KEY-----") &&
      env.CALL_APNS_KEY_ID &&
      env.CALL_APNS_TEAM
    ),
  };
}

let cachedGoogle: { key: string; account: string; expires: number; bearer: string } | undefined;
async function googleBearer(account: string, key: string) {
  if (
    cachedGoogle?.account === account &&
    cachedGoogle.key === key &&
    cachedGoogle.expires > Date.now()
  )
    return cachedGoogle.bearer;
  const access_token = await requestGoogleBearer(account, key);
  cachedGoogle = {
    key,
    account,
    expires: Date.now() + 45 * 60000,
    bearer: access_token,
  };
  return access_token;
}

let appleToken: { key: string; kid: string; team: string; until: number; jwt: string } | undefined;
async function appleBearer(env: Env) {
  const key = env.CALL_APNS_KEY!,
    kid = env.CALL_APNS_KEY_ID!,
    team = env.CALL_APNS_TEAM!;
  if (
    appleToken?.key === key &&
    appleToken.kid === kid &&
    appleToken.team === team &&
    appleToken.until > Date.now()
  )
    return appleToken.jwt;
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid })
    .setIssuer(team)
    .setIssuedAt()
    .sign(await importPKCS8(key.replace(/\\n/g, "\n"), "ES256"));
  appleToken = { key, kid, team, until: Date.now() + 45 * 60000, jwt };
  return jwt;
}

export async function sendCallPush(
  env: Env,
  target: Target,
  conversationId: string,
  expires: number,
  cancel = false,
  video = false,
  signal?: AbortSignal,
  onFallback?: () => void,
) {
  // Only an opaque room reference goes to the OS. No name, SDP, token or chat content.
  const native = target.kind === "android" && target.app === "shell" && target.nativeCalls;
  if (cancel && !native) return;
  const data = {
    kind: cancel ? "call-ended" : "incoming-call",
    conversationId,
    expires: String(expires),
  };
  if (native && target.callKeyHash) Object.assign(data, { systemCall: "1", video: String(video) });
  const title = "加利利";
  const body = "来电 · Incoming call";
  const ttl = Math.min(25, Math.floor((expires - Date.now()) / 1000));
  if (ttl <= 0 || signal?.aborted) return;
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
    const account = firebaseAccount(env.CALL_FCM_SERVICE_ACCOUNT);
    if (!account) return;
    const { project_id, client_email, private_key } = account;
    // Only retry a definite OAuth rejection, never an ambiguous delivery.
    for (let attempt = 0; attempt < 2; attempt++) {
      const bearer = await googleBearer(client_email, private_key);
      const remaining = Math.min(ttl, Math.floor((expires - Date.now()) / 1000));
      if (remaining <= 0 || signal?.aborted) return;
      const sent = await fetch(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(project_id)}/messages:send`,
        {
          method: "POST",
          redirect: "error",
          headers: {
            Authorization: "Bearer " + bearer,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token: target.token,
              data,
              notification: native ? undefined : { title, body },
              android: {
                priority: "HIGH",
                ttl: remaining + "s",
                collapse_key: "lh-" + conversationId.slice(0, 60),
                notification: native
                  ? undefined
                  : {
                      channel_id: "incoming-calls",
                      tag: "lh-call-" + conversationId,
                      sound: "default",
                      visibility: "PRIVATE",
                    },
              },
            },
          }),
        },
      );
      if (sent.status !== 401 || attempt !== 0 || signal?.aborted || expires <= Date.now())
        return sent;
      const error = await sent.clone().text();
      if (error.includes("THIRD_PARTY_AUTH_ERROR")) return sent;
      if (cachedGoogle?.bearer === bearer) cachedGoogle = undefined;
    }
    return;
  }
  let jwt = await appleBearer(env);
  if (expires <= Date.now() || signal?.aborted) return;
  const sandbox = target.environment
    ? target.environment === "development"
    : env.CALL_APNS_SANDBOX === "true";
  const host = sandbox ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  // Never send a cancellation or a silent update over PushKit. CallKit
  // observes cancellation over the authenticated invitation socket.
  const deliver = (voip: boolean) =>
    fetch(`https://${host}/3/device/${voip ? target.voipToken : target.token}`, {
      method: "POST",
      redirect: "error",
      headers: {
        authorization: "bearer " + jwt,
        "apns-topic": "app.logoshome." + target.app + (voip ? ".voip" : ""),
        "apns-priority": "10",
        "apns-push-type": voip ? "voip" : "alert",
        ...(!voip ? { "apns-collapse-id": "lh-" + conversationId.slice(0, 60) } : {}),
        "apns-expiration": voip ? "0" : String(Math.floor(expires / 1000)),
      },
      body: JSON.stringify(
        voip
          ? { ...data, video, aps: { "content-available": 1 } }
          : {
              ...data,
              aps: {
                alert: { title, body },
                "thread-id": "lh-" + conversationId,
                sound: "default",
              },
            },
      ),
    });
  const push = async (voip: boolean) => {
    const sent = await deliver(voip);
    if (sent.status !== 403) return sent;
    const detail = await sent
      .clone()
      .json<{ reason?: string }>()
      .catch(() => null);
    if (detail?.reason !== "ExpiredProviderToken") return sent;
    if (signal?.aborted || Date.now() >= expires) return;
    if (appleToken?.jwt === jwt) appleToken = undefined;
    jwt = await appleBearer(env);
    if (signal?.aborted || Date.now() >= expires) return;
    return deliver(voip);
  };
  if (target.app === "shell" && target.callKeyHash && target.voipToken) {
    const response = await push(true);
    if (!response || response.ok || ![400, 403, 410].includes(response.status)) return response;
    // Only a definite rejection permits a second, ordinary APNs alert.
    onFallback?.();
    console.warn("VoIP push rejected", response.status);
    if (signal?.aborted || Date.now() >= expires) return;
  }
  return push(false);
}

// PATCH can only renew an opt-in for this session, app and platform. Never
// insert on refresh, even if a logout or privacy change raced a token event.
export async function refreshCallTarget(
  db: Env["DB"],
  session: string,
  target: Exclude<Target, { kind: "web" }>,
  waitingForPushKit = false,
) {
  const destination = await sha256Hex(target.token);
  const keepVoip =
    target.kind === "ios" &&
    target.app === "shell" &&
    !!target.callKeyHash &&
    !target.voipToken &&
    waitingForPushKit;
  const change = await db
    .prepare(
      `UPDATE OR IGNORE call_push SET destination=?1,
       payload=CASE WHEN ?2 AND json_extract(payload,'$.callKeyHash')=json_extract(?3,'$.callKeyHash')
         AND json_extract(payload,'$.environment') IS json_extract(?3,'$.environment')
         AND json_type(payload,'$.voipToken')='text'
         THEN json_set(?3,'$.voipToken',json_extract(payload,'$.voipToken')) ELSE ?3 END,
       last_result=CASE WHEN last_result='expired' THEN NULL ELSE last_result END
     WHERE session_id=?4 AND json_extract(payload,'$.kind')=?5 AND json_extract(payload,'$.app')=?6
       AND (last_result IS NOT 'expired' OR destination<>?1)`,
    )
    .bind(destination, Number(keepVoip), JSON.stringify(target), session, target.kind, target.app)
    .run();
  if (change.meta.changes) return { ok: true, updated: true };
  const expired = await db
    .prepare(
      "SELECT 1 FROM call_push WHERE session_id=? AND destination=? AND last_result='expired' AND json_extract(payload,'$.kind')=? AND json_extract(payload,'$.app')=?",
    )
    .bind(session, destination, target.kind, target.app)
    .first();
  return { ok: true, updated: false, expired: !!expired };
}

export async function notifyCall(
  env: Env,
  conversationId: string,
  from: string,
  expires: number,
  lifecycle?: {
    video?: boolean;
    signal: AbortSignal;
    waitUntil: (task: Promise<unknown>) => void;
  },
) {
  const config = pushConfig(env);
  const providers = !!(config.web || config.android || config.ios);
  if (!providers && !(env.CHAT_UPDATES && lifecycle)) return;
  if (!(await enforceRateLimit(env.DB, "call:push:" + from, 6, 60000)).ok) return;
  if (env.CHAT_UPDATES && lifecycle) {
    lifecycle.waitUntil(
      directCall(env, conversationId, from, expires, lifecycle).catch(() =>
        console.warn("Direct call delivery unavailable"),
      ),
    );
  }
  if (!providers) return;
  const targets = await env.DB.prepare(
    `
    SELECT p.session_id,p.payload,p.destination,u.privacy_json FROM call_push p
    JOIN sessions s ON s.id=p.session_id JOIN users u ON u.id=s.user_id
    JOIN conversation_members m ON m.user_id=u.id JOIN conversations c ON c.id=m.conversation_id
    WHERE m.conversation_id=? AND c.kind='dm' AND m.archived=0 AND m.user_id<>?
    AND s.expires_at>? AND u.tombstoned=0
    AND EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id=c.id AND user_id=?)
    AND p.last_result IS NOT 'expired'
    LIMIT 10`,
  )
    .bind(conversationId, from, Date.now(), from)
    .all<{
      session_id: string;
      payload: string;
      destination: string;
      privacy_json: string;
    }>();
  const results = await Promise.allSettled(
    targets.results.map(async (row) => {
      if (!readPrivacy(row.privacy_json)?.notifyCalls) return;
      const target = pushTarget.parse(JSON.parse(row.payload));
      if (!config[target.kind] || lifecycle?.signal.aborted) return;
      let ordinary = target.kind === "ios" && !(target.voipToken && target.callKeyHash);
      const res = await sendCallPush(
        env,
        target,
        conversationId,
        expires,
        false,
        lifecycle?.video,
        lifecycle?.signal,
        () => {
          ordinary = true;
        },
      ).catch(() => null);
      // A slow Web Push endpoint must not delay an Android dismissal.
      if (
        res?.ok &&
        lifecycle &&
        target.kind === "android" &&
        target.app === "shell" &&
        target.nativeCalls
      ) {
        const dismiss = () => {
          if (Date.now() >= expires) return;
          lifecycle.waitUntil(
            sendCallPush(env, target, conversationId, expires, true).catch(() => {
              console.warn("Call dismissal unavailable");
            }),
          );
        };
        if (lifecycle.signal.aborted) dismiss();
        else lifecycle.signal.addEventListener("abort", dismiss, { once: true });
      }
      if (res && !res.ok)
        console.warn("Call push provider rejected request", target.kind, res.status);
      if (
        res?.status === 410 ||
        (target.kind === "web" && res?.status === 404) ||
        (target.kind === "android" &&
          res?.status === 404 &&
          (await res.text()).includes("UNREGISTERED"))
      ) {
        if (target.kind !== "web" && target.app === "shell") {
          // Remove the unusable token and native answer secret immediately.
          // Keep only session consent and a one-way destination hash to reject
          // a cached token on refresh. A late rejection cannot retire a new token.
          await env.DB.prepare(
            `UPDATE call_push SET payload=json_object('kind',?,'app','shell'),
               last_result='expired',last_expires=NULL
             WHERE session_id=? AND destination=? AND payload=?
               AND (last_expires IS NULL OR last_expires < ?)`,
          )
            .bind(target.kind, row.session_id, row.destination, row.payload, expires)
            .run();
        } else {
          await env.DB.prepare("DELETE FROM call_push WHERE destination=? AND payload=?")
            .bind(row.destination, row.payload)
            .run();
        }
      } else if (
        target.kind !== "web" &&
        target.app === "shell" &&
        (res || (res === null && !lifecycle?.signal.aborted))
      ) {
        // A provider acknowledgement is not proof of delivery. Correlate only
        // with this device's native callback for the exact same invitation.
        const result = res?.ok
          ? ordinary
            ? "alert"
            : "accepted"
          : res && res.status >= 400 && res.status < 500 && res.status !== 429
            ? "rejected"
            : "unknown";
        await env.DB.prepare(
          `UPDATE call_push SET last_expires=?, last_result=?
           WHERE session_id=? AND destination=? AND payload=?
             AND (last_expires IS NULL OR last_expires < ?)`,
        )
          .bind(expires, result, row.session_id, row.destination, row.payload, expires)
          .run();
      }
      if (res === null) console.warn("Call push delivery unavailable", target.kind);
    }),
  );
  if (results.some((r) => r.status === "rejected")) console.warn("Call push delivery failed");
}
