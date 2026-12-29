import { configureAPNs } from "./push-config.mjs";
import { brandIOS } from "./branding.mjs";
await brandIOS();
import { patchPermissions } from "./media-permissions.mjs";
patchPermissions("ios");
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const file = (name) => new URL("../ios/App/App/" + name, import.meta.url);
const delegate = file("AppDelegate.swift");
let base = readFileSync(delegate, "utf8").split("// AppDelegate.swift is compiled")[0].trimEnd();
if (!base.includes("SystemCalls.shared.start()")) {
  base = base.replace(
    /didFinishLaunchingWithOptions[^\n]+\{/,
    "$&\n        SystemCalls.shared.start()",
  );
  if (!base.includes("SystemCalls.shared.start()")) throw new Error("Missing iOS launch delegate");
}
if (!base.includes("BackgroundUploads.shared.restore()"))
  base = base.replace("SystemCalls.shared.start()", "SystemCalls.shared.start()\n        BackgroundUploads.shared.restore()");
const courier = readFileSync(new URL("../bridges/BackgroundUploads.swift", import.meta.url), "utf8");
const recovery = readFileSync(new URL("../bridges/CallRecovery.swift", import.meta.url), "utf8");
const calls = readFileSync(new URL("../bridges/SystemCalls.swift", import.meta.url), "utf8");
const bridge = readFileSync(new URL("../bridges/CallAudio.swift", import.meta.url), "utf8");
writeFileSync(delegate, base + "\n" + bridge + "\n" + recovery + "\n" + calls + "\n" + courier);
const scene = file("Base.lproj/Main.storyboard");
const xml = readFileSync(scene, "utf8").replace(
  'customClass="CAPBridgeViewController" customModule="Capacitor"',
  'customClass="CallViewController"',
);
if (!xml.includes('customClass="CallViewController"')) throw new Error("Missing call bridge");
writeFileSync(scene, xml);
const project = file("../App.xcodeproj/project.pbxproj");
const info = file("Info.plist");
const entitlements = file("App.entitlements");
const settings = configureAPNs(
  {
    project: readFileSync(project, "utf8"),
    info: readFileSync(info, "utf8"),
    entitlements: existsSync(entitlements) ? readFileSync(entitlements, "utf8") : undefined,
  },
  process.env.CALL_APNS_ENV,
);
writeFileSync(project, settings.project);
writeFileSync(info, settings.info);
if (settings.entitlements) writeFileSync(entitlements, settings.entitlements);
