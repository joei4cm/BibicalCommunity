import { createPrivateKey } from "node:crypto";
import { validateFirebase } from "../../native/scripts/push-config.mjs";

// Trusted deployment runner only. Error messages must never interpolate
// credentials or include parser diagnostics, which can contain key material.
function checkKey(raw, apple) {
  try {
    const pem = raw.replace(/\\n/g, "\n").trim();
    if (!pem.startsWith("-----BEGIN PRIVATE KEY-----")) throw Error();
    const key = createPrivateKey({ key: pem, format: "pem", type: "pkcs8" });
    const ok = apple
      ? key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1"
      : key.asymmetricKeyType === "rsa" && key.asymmetricKeyDetails?.modulusLength >= 2048;
    if (!ok) throw Error();
  } catch {
    throw Error(apple ? "Invalid APNs P-256 signing key" : "Invalid FCM RSA signing key");
  }
}

export function providerSecrets(env) {
  const { CALL_FCM_SERVICE_ACCOUNT, CALL_APNS_KEY, CALL_APNS_KEY_ID, CALL_APNS_TEAM } = env;
  const values = {};
  if (CALL_FCM_SERVICE_ACCOUNT) {
    let account;
    try {
      account = JSON.parse(CALL_FCM_SERVICE_ACCOUNT);
    } catch {
      throw Error("Invalid FCM service account JSON");
    }
    if (
      typeof account?.client_email !== "string" ||
      !account.client_email.includes("@") ||
      typeof account.project_id !== "string" ||
      !/^[\w-]+$/.test(account.project_id)
    ) {
      throw Error("Incomplete FCM service account");
    }
    checkKey(account.private_key, false);
    values.CALL_FCM_SERVICE_ACCOUNT = CALL_FCM_SERVICE_ACCOUNT;
  }
  if (CALL_APNS_TEAM || CALL_APNS_KEY_ID || CALL_APNS_KEY) {
    if (
      ![CALL_APNS_TEAM, CALL_APNS_KEY_ID].every((id) => /^[A-Z0-9]{10}$/.test(id ?? "")) ||
      !CALL_APNS_KEY
    )
      throw Error("Configure 10-character CALL_APNS_TEAM and CALL_APNS_KEY_ID with CALL_APNS_KEY");
    checkKey(CALL_APNS_KEY, true);
    Object.assign(values, { CALL_APNS_KEY, CALL_APNS_TEAM, CALL_APNS_KEY_ID });
  }
  return values;
}

export function checkPush(env) {
  const values = providerSecrets(env);
  const android = env.FCM_ANDROID_CONFIG;
  if (android) {
    try {
      validateFirebase(android);
    } catch {
      throw Error("Invalid FCM_ANDROID_CONFIG for app.logoshome.shell");
    }
    if (
      values.CALL_FCM_SERVICE_ACCOUNT &&
      JSON.parse(android).project_info.project_id !==
        JSON.parse(values.CALL_FCM_SERVICE_ACCOUNT).project_id
    )
      throw Error(
        "FCM_ANDROID_CONFIG and CALL_FCM_SERVICE_ACCOUNT target different Firebase projects",
      );
  }
  if (env.CALL_APNS_ENV && !["development", "production"].includes(env.CALL_APNS_ENV))
    throw Error("Invalid CALL_APNS_ENV");
  const warnings = [];
  if (!android) warnings.push("FCM_ANDROID_CONFIG missing. Android background calls disabled.");
  if (env.CALL_APNS_ENV !== "production")
    warnings.push("CALL_APNS_ENV is not production. Check the device provisioning profile.");
  // Worker-only secrets are supported. Their absence in Actions is not
  // evidence that production has no credentials.
  if (!values.CALL_FCM_SERVICE_ACCOUNT)
    warnings.push("FCM sender not managed by Actions. Verify Worker configuration.");
  if (!values.CALL_APNS_KEY)
    warnings.push("APNs sender not managed by Actions. Verify Worker configuration.");
  return warnings;
}
