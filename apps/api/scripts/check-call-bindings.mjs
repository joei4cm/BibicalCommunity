// Read Wrangler's binding metadata on stdin. Only per-provider readiness
// leaves this process. Never log the list, parser errors or private values.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function workerSenders(raw) {
  try {
    const bindings = JSON.parse(raw);
    if (!Array.isArray(bindings)) return null;
    const names = new Set(bindings.filter((b) => b.type === "secret_text").map((b) => b.name));
    return {
      FCM: names.has("CALL_FCM_SERVICE_ACCOUNT"),
      APNs: ["CALL_APNS_KEY", "CALL_APNS_KEY_ID", "CALL_APNS_TEAM"].every((n) => names.has(n)),
    };
  } catch {
    return null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const senders = workerSenders(readFileSync(0, "utf8"));
  if (!senders) {
    console.log("::warning::Unable to confirm Worker push bindings");
  } else {
    for (const [provider, configured] of Object.entries(senders)) {
      console.log(
        configured
          ? `::notice::Worker ${provider} sender bindings present. Device delivery not verified.`
          : `::warning::Worker ${provider} sender bindings incomplete. Check production secrets.`,
      );
    }
  }
}
