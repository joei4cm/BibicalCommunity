const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

// Run for local Metro, EAS and expo export, including clean checkouts.
execFileSync(
  process.platform === "win32" ? "python" : "python3",
  [path.join(__dirname, "scripts", "bundle-cuvs.py")],
  { stdio: "inherit" },
);

const config = getDefaultConfig(__dirname);
if (!config.resolver.assetExts.includes("db")) config.resolver.assetExts.push("db");
module.exports = config;
