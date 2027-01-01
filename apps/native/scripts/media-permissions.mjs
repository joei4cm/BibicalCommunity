import { readFileSync, writeFileSync } from "node:fs";

// Capacitor platform folders are generated from scratch in release builds.
export function androidPermissions(xml) {
  // Only the foreground WebRTC shell can enter PiP, never the lock screen.
  xml = xml.replace(/<activity\b[^>]*android:name="\.MainActivity"[^>]*>/, (tag) =>
    tag.includes("android:supportsPictureInPicture=")
      ? tag
      : tag.replace("<activity", '<activity android:supportsPictureInPicture="true"'),
  );
  const declarations = [
    "ACCESS_NETWORK_STATE",
    "RECEIVE_BOOT_COMPLETED",
    "CAMERA",
    "RECORD_AUDIO",
    "MODIFY_AUDIO_SETTINGS",
    "POST_NOTIFICATIONS",
    "VIBRATE",
    "USE_FULL_SCREEN_INTENT",
    "FOREGROUND_SERVICE",
    "FOREGROUND_SERVICE_MICROPHONE",
    "FOREGROUND_SERVICE_SPECIAL_USE",
    "WAKE_LOCK",
  ]
    .filter((key) => !xml.includes(`android:name="android.permission.${key}"`))
    .map((key) => `    <uses-permission android:name="android.permission.${key}" />`);
  for (const feature of ["camera", "microphone"]) {
    if (!xml.includes(`android:name="android.hardware.${feature}"`)) {
      declarations.push(
        `    <uses-feature android:name="android.hardware.${feature}" android:required="false" />`,
      );
    }
  }
  if (!xml.includes("android.speech.RecognitionService")) {
    const query = '<intent><action android:name="android.speech.RecognitionService" /></intent>';
    if (xml.includes("</queries>")) xml = xml.replace("</queries>", query + "</queries>");
    else declarations.push("    <queries>" + query + "</queries>");
  }
  if (!declarations.length) return xml;
  if (!xml.includes("</manifest>")) throw new Error("Invalid Android manifest");
  return xml.replace("</manifest>", declarations.join("\n") + "\n</manifest>");
}

export function iosPermissions(xml) {
  const entries = Object.entries({
    NSSpeechRecognitionUsageDescription: "Transcribe a voice message on this device when you choose Transcribe.",
    NSMicrophoneUsageDescription: "Record voice messages and let people hear you in calls.",
    NSCameraUsageDescription: "Share your video during a video call.",
  })
    .filter(([key]) => !xml.includes(`<key>${key}</key>`))
    .map(([key, text]) => `\t<key>${key}</key>\n\t<string>${text}</string>`);
  if (!xml.includes("<key>UIBackgroundModes</key>")) {
    entries.push(
      "\t<key>UIBackgroundModes</key>\n\t<array><string>audio</string><string>voip</string></array>",
    );
  } else {
    xml = xml.replace(/(<key>UIBackgroundModes<\/key>\s*)<array\s*\/>/, "$1<array></array>");
    xml = xml.replace(
      /(<key>UIBackgroundModes<\/key>\s*<array>)([\s\S]*?)<\/array>/,
      (_, start, modes) =>
        start +
        modes +
        ["audio", "voip"]
          .filter((mode) => !modes.includes(`<string>${mode}</string>`))
          .map((mode) => `<string>${mode}</string>`)
          .join("") +
        "</array>",
    );
  }
  if (!entries.length) return xml;
  const end = xml.lastIndexOf("</dict>");
  if (end < 0) throw new Error("Invalid Info.plist");
  return xml.slice(0, end) + entries.join("\n") + "\n" + xml.slice(end);
}

export function patchPermissions(platform) {
  const ios = platform === "ios";
  const path = new URL(
    ios ? "../ios/App/App/Info.plist" : "../android/app/src/main/AndroidManifest.xml",
    import.meta.url,
  );
  const original = readFileSync(path, "utf8");
  const updated = (ios ? iosPermissions : androidPermissions)(original);
  if (original !== updated) writeFileSync(path, updated);
}
