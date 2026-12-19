import { brandIOS } from "./branding.mjs";
await brandIOS();
import { patchPermissions } from "./media-permissions.mjs";
patchPermissions("ios");
import { readFileSync, writeFileSync } from "node:fs";
const file = (name) => new URL("../ios/App/App/" + name, import.meta.url);
const delegate = file("AppDelegate.swift");
const base = readFileSync(delegate, "utf8").split("// AppDelegate.swift is compiled")[0].trimEnd();
const bridge = readFileSync(new URL("../bridges/CallAudio.swift", import.meta.url), "utf8");
writeFileSync(delegate, base + "\n" + bridge);
const scene = file("Base.lproj/Main.storyboard");
const xml = readFileSync(scene, "utf8").replace(
  'customClass="CAPBridgeViewController" customModule="Capacitor"',
  'customClass="CallViewController"',
);
if (!xml.includes('customClass="CallViewController"')) throw new Error("Missing call bridge");
writeFileSync(scene, xml);
// Personal/simulator builds may not have the Push Notifications entitlement.
if (["development", "production"].includes(process.env.CALL_APNS_ENV)) {
  writeFileSync(
    file("App.entitlements"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>aps-environment</key><string>${process.env.CALL_APNS_ENV}</string></dict></plist>`,
  );
  const project = file("../App.xcodeproj/project.pbxproj");
  const settings = readFileSync(project, "utf8");
  if (!settings.includes("CODE_SIGN_ENTITLEMENTS = App/App.entitlements;"))
    writeFileSync(
      project,
      settings.replaceAll(
        "INFOPLIST_FILE = App/Info.plist;",
        "$&\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;",
      ),
    );
}
