// Fresh checkout and repeat sync use the same generated shell and bridge patches.
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import "./sync-web.mjs";

const platform = process.argv[2];
if (!["android", "ios"].includes(platform)) throw new Error("Choose android or ios");
const cwd = fileURLToPath(new URL("../", import.meta.url));
const cli = fileURLToPath(new URL("../node_modules/@capacitor/cli/bin/capacitor", import.meta.url));
const cap = (command) =>
  execFileSync(process.execPath, [cli, command, platform], { cwd, stdio: "inherit" });
if (!existsSync(new URL("../" + platform, import.meta.url))) cap("add");
cap("sync");
await import("./patch-" + platform + ".mjs");
