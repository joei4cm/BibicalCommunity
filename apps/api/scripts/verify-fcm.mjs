// Run with node --import tsx. No arbitrary endpoints, registration tokens or live sends.
import { pathToFileURL } from "node:url";
import { requestGoogleBearer } from "../src/services/fcm-auth.ts";
import { checkPush } from "./call-config.mjs";

export async function verifyFcm({ FCM_ANDROID_CONFIG, CALL_FCM_SERVICE_ACCOUNT }) {
  if (!FCM_ANDROID_CONFIG || !CALL_FCM_SERVICE_ACCOUNT)
    throw Error("FCM verification requires the Android config and sender account");
  checkPush({ FCM_ANDROID_CONFIG, CALL_FCM_SERVICE_ACCOUNT });
  const { project_id, client_email, private_key } = JSON.parse(CALL_FCM_SERVICE_ACCOUNT);
  const signal = AbortSignal.timeout(15000);
  let stage = "OAuth";
  try {
    const token = await requestGoogleBearer(
      client_email,
      private_key.replace(/\\n/g, "\n"),
      signal,
    );
    stage = "HTTP v1 validation";
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${project_id}/messages:send`,
      {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          validate_only: true,
          message: {
            topic: "logoshome-configuration-check",
            data: { kind: "configuration-check" },
            android: { priority: "HIGH", ttl: "0s" },
          },
        }),
      },
    );
    if (response.status !== 200) {
      stage += " (HTTP " + response.status + ")";
      throw Error();
    }
    const result = await response.json();
    if (!result || typeof result !== "object" || Array.isArray(result) || result.error)
      throw Error();
  } catch {
    // Provider diagnostics may include the request body, assertion, project or bearer.
    throw Error(
      "FCM " + stage + " failed. Check sender permissions and Firebase Cloud Messaging API.",
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await verifyFcm(process.env);
  console.log("FCM OAuth and validate_only passed. No message delivered.");
}
