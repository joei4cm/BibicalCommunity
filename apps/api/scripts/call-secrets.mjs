// Pipe directly into Wrangler. Never print credential data to the terminal or CI logs.
if (process.stdout.isTTY) throw Error("Pipe to wrangler secret bulk");
const { CALL_FCM_SERVICE_ACCOUNT, CALL_APNS_KEY, CALL_APNS_KEY_ID, CALL_APNS_TEAM } = process.env;
const values = {};
if (CALL_FCM_SERVICE_ACCOUNT) {
  let config;
  try {
    config = JSON.parse(CALL_FCM_SERVICE_ACCOUNT);
  } catch {
    throw Error("Invalid FCM service account JSON");
  }
  if (
    typeof config?.client_email !== "string" ||
    !config.client_email.includes("@") ||
    !/^[\w-]+$/.test(config.project_id ?? "") ||
    typeof config.private_key !== "string" ||
    !config.private_key.includes("-----BEGIN PRIVATE KEY-----")
  )
    throw Error("Incomplete FCM service account");
  values.CALL_FCM_SERVICE_ACCOUNT = CALL_FCM_SERVICE_ACCOUNT;
}
if (CALL_APNS_KEY || CALL_APNS_KEY_ID || CALL_APNS_TEAM) {
  if (
    !CALL_APNS_TEAM ||
    !CALL_APNS_KEY_ID ||
    !CALL_APNS_KEY?.includes("-----BEGIN PRIVATE KEY-----")
  )
    throw Error("Configure CALL_APNS_TEAM, CALL_APNS_KEY_ID and CALL_APNS_KEY together");
  Object.assign(values, { CALL_APNS_KEY, CALL_APNS_KEY_ID, CALL_APNS_TEAM });
}
if (!Object.keys(values).length) throw Error("No call push credentials supplied");
process.stdout.write(JSON.stringify(values));
