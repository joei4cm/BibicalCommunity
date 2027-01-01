// On a trusted workstation only. No secrets in flags, stdout, or generated files.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPush } from "./call-config.mjs";
import { verifyFcm } from "./verify-fcm.mjs";

const repo = "github.com/joei4cm/BibicalCommunity";
function run(args, input) {
  const result = spawnSync("gh", [...args, "--repo", repo], {
    input,
    stdio: ["pipe", "ignore", "ignore"],
  });
  if (result.status !== 0) throw Error("GitHub access failed at " + args.join(" "));
}

export async function provision(platform, read, apply = false, gh = run, verify = verifyFcm) {
  if (!["android", "ios", "both"].includes(platform)) throw Error("Choose android, ios or both");
  const secrets = {};
  if (platform !== "ios") {
    secrets.FCM_ANDROID_CONFIG = read("google-services.json");
    secrets.CALL_FCM_SERVICE_ACCOUNT = read("service-account.json");
  }
  if (platform !== "android") {
    secrets.CALL_APNS_TEAM = read("team-id.txt");
    secrets.CALL_APNS_KEY_ID = read("key-id.txt");
    secrets.CALL_APNS_KEY = read("AuthKey.p8");
  }
  for (const [key, value] of Object.entries(secrets)) {
    if (!value?.trim() || Buffer.byteLength(value) > 48 * 1024)
      throw Error("Empty or oversized " + key);
    secrets[key] = value.trim();
  }
  checkPush(secrets);
  if (secrets.FCM_ANDROID_CONFIG) {
    const config = JSON.parse(secrets.FCM_ANDROID_CONFIG);
    if (
      config.project_info.project_id === "demo-offline-calls" ||
      secrets.FCM_ANDROID_CONFIG.includes("fixture-only-no-connection")
    )
      throw Error("Test Firebase configuration cannot be provisioned");
  }
  if (!apply) return;
  // Verify the complete selection before the first write. GitHub updates
  // these entries individually, so report the exact step on any failure.
  gh(["secret", "list", "--json", "name"]);
  if (secrets.CALL_APNS_KEY) gh(["variable", "list", "--json", "name"]);
  if (secrets.FCM_ANDROID_CONFIG)
    await verify({
      FCM_ANDROID_CONFIG: secrets.FCM_ANDROID_CONFIG,
      CALL_FCM_SERVICE_ACCOUNT: secrets.CALL_FCM_SERVICE_ACCOUNT,
    });
  for (const [key, value] of Object.entries(secrets)) gh(["secret", "set", key], value);
  if (secrets.CALL_APNS_KEY) gh(["variable", "set", "CALL_APNS_ENV", "--body", "production"]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , platform, directory, mode = "--check"] = process.argv;
  try {
    if (!directory || process.argv.length > 5 || !["--check", "--apply"].includes(mode))
      throw Error("Usage: provision-call-push.mjs android|ios|both DIRECTORY [--check|--apply]");
    await provision(
      platform,
      (name) => {
        try {
          return readFileSync(join(directory, name), "utf8");
        } catch {
          throw Error("Cannot read " + name);
        }
      },
      mode === "--apply",
    );
    console.log(
      mode === "--apply"
        ? "GitHub settings updated. Deploy main and rebuild signed apps before device testing."
        : "Local format and project checks passed. No provider requests or GitHub changes.",
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
