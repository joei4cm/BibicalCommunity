import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The workflow supplies only presence flags here. Real signing material stays
// scoped to the signing steps on the relevant runner.
export function checkRelease(env, version) {
  const tag = "v" + version;
  const tagged = env.GITHUB_REF.startsWith("refs/tags/v");
  const full = tagged || env.FULL_RELEASE === "true";
  const sign = env.VERIFY_IOS === "true";
  const upload = env.UPLOAD_IOS === "true";
  const desktop = env.DESKTOP_ONLY === "true";
  const android = env.ANDROID_ONLY === "true";
  const preview = env.VERIFY_ANDROID === "true";
  const errors = [];
  if (
    preview &&
    (env.GITHUB_REF !== "refs/heads/main" ||
      env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      android ||
      full ||
      desktop ||
      upload ||
      env.RELEASE_TAG)
  )
    errors.push("Verify Android signing manually on main without publishing.");
  if (
    android &&
    (env.GITHUB_REF !== "refs/heads/main" ||
      env.RELEASE_TAG !== tag ||
      full ||
      desktop ||
      sign ||
      upload)
  )
    errors.push("Publish Android separately on main with the exact tag " + tag);
  if (desktop && (full || !env.RELEASE_TAG || env.GITHUB_REF.startsWith("refs/tags/")))
    errors.push("Choose desktop only on a branch with a new version tag.");
  if (
    (full || desktop) &&
    ((tagged && env.GITHUB_REF !== "refs/tags/" + tag) ||
      (env.RELEASE_TAG && env.RELEASE_TAG !== tag))
  ) {
    errors.push("Installer versions must match the release tag: " + tag);
  }
  if ((sign || upload) && env.GITHUB_REF !== "refs/heads/main")
    errors.push("iPhone signing is available on main only.");
  if (sign && (upload || full || desktop))
    errors.push("Run the iPhone signing check separately without publishing.");
  const groups = [
    [
      "Android APK",
      full || android || preview,
      [
        "ANDROID_KEYSTORE_BASE64",
        "ANDROID_KEY_ALIAS",
        "ANDROID_STORE_PASSWORD",
        "ANDROID_CERT_SHA256",
      ],
    ],
    [
      "Android background calls",
      full || preview || (android && env.REQUIRE_CALL_PUSH === "true"),
      ["FCM_ANDROID_CONFIG"],
    ],
    [
      "iPhone signing",
      sign || upload,
      ["IOS_CERTIFICATE_BASE64", "IOS_CERTIFICATE_PASSWORD", "IOS_PROFILE_BASE64"],
    ],
    ["FCM sender in Actions (verify Worker if missing)", false, ["CALL_FCM_SERVICE_ACCOUNT"]],
    ["Production iOS push environment", false, ["CALL_APNS_ENV"]],
    [
      "APNs sender in Actions (verify Worker if missing)",
      false,
      ["CALL_APNS_TEAM", "CALL_APNS_KEY_ID", "CALL_APNS_KEY"],
    ],
    ["TestFlight submission", upload, ["ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_PRIVATE_KEY"]],
  ];
  const report = [
    "### Mobile distribution configuration",
    "",
    "Presence checks only. Packages still require signing and installation checks.",
    "",
  ];
  for (const [label, required, keys] of groups) {
    const missing = keys.filter((key) => env["HAS_" + key] !== "true");
    report.push(
      "- " + label + " · " + (missing.length ? "Missing " + missing.join(", ") : "Configured"),
    );
    if (required && missing.length) errors.push("Missing " + missing.join(", "));
  }
  return { errors, report: report.join("\n") + "\n", tag };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const { version } = load("../../../package.json");
  const result = checkRelease(process.env, version);
  if (
    !/^\d+\.\d+\.\d+$/.test(version) ||
    ["native", "desktop", "web", "mobile"].some(
      (client) => load("../../" + client + "/package.json").version !== version,
    ) ||
    load("../../mobile/app.json").expo.version !== version
  )
    result.errors.push("Synchronize all client versions before packaging.");
  if (process.env.GITHUB_EVENT_NAME !== "pull_request" && process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.report);
  if (process.env.GITHUB_EVENT_NAME === "push" && process.env.GITHUB_REF === "refs/heads/main") {
    for (const line of result.report.split("\n")) {
      if (line.includes(" · Missing ")) console.log("::notice::" + line.slice(2));
    }
  }
  if (result.errors.length) {
    for (const error of result.errors) console.error("::error::" + error);
    process.exitCode = 1;
  } else appendFileSync(process.env.GITHUB_OUTPUT, "tag=" + result.tag + "\n");
}
