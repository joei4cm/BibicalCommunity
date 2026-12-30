// Pipe directly into Wrangler. Never print credential data to the terminal or CI logs.
import { providerSecrets, checkPush } from "./call-config.mjs";

if (process.argv[2] === "--check") {
  const warnings = checkPush(process.env);
  for (const message of warnings) console.log("::warning::" + message);
  console.log("Push configuration check completed. Delivery requires a signed device.");
} else {
  if (process.stdout.isTTY) throw Error("Pipe to wrangler secret bulk");
  const values = providerSecrets(process.env);
  if (!Object.keys(values).length) throw Error("No call push credentials supplied");
  process.stdout.write(JSON.stringify(values));
}
