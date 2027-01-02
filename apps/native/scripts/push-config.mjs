import { existsSync, readFileSync, writeFileSync } from "node:fs";

export function validateFirebase(raw, packageName = "app.logoshome.shell") {
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error("Invalid Firebase JSON");
  }
  const project = config?.project_info;
  const client = Array.isArray(config?.client)
    ? config.client.find((c) => c?.client_info?.android_client_info?.package_name === packageName)
    : null;
  if (
    !project?.project_id ||
    !/^\d+$/.test(project.project_number) ||
    !client?.client_info?.mobilesdk_app_id?.startsWith(`1:${project.project_number}:android:`) ||
    !client?.api_key?.some((key) => key?.current_key?.trim())
  ) {
    throw new Error(`Firebase project, API key or Android client missing for ${packageName}`);
  }
}

export function configureAndroid() {
  const dest = new URL("../android/app/google-services.json", import.meta.url);
  const raw = process.env.FCM_ANDROID_CONFIG;
  if (raw) {
    validateFirebase(raw);
    writeFileSync(dest, raw, { mode: 0o600 });
  } else if (existsSync(dest)) {
    validateFirebase(readFileSync(dest, "utf8"));
  } else if (process.env.REQUIRE_CALL_PUSH === "true") {
    throw new Error("FCM_ANDROID_CONFIG is required for this build");
  } else {
    console.log("Building Android with native direct alerts only.");
    return false;
  }
  return true;
}

export function callService(xml, firebase = true) {
  if (!xml.includes('android:name=".DirectRecovery"'))
    xml = xml.replace(
      "</application>",
      `
        <receiver android:name=".DirectRecovery" android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
    </application>`,
    );
  if (!xml.includes('android:name=".DirectService"'))
    xml = xml.replace(
      "</application>",
      `
        <service android:name=".DirectService" android:exported="false"
            android:foregroundServiceType="specialUse">
            <property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="User-enabled ongoing connection for messaging and incoming call alerts without Google services" />
        </service>
    </application>`,
    );
  if (!xml.includes('android:name=".OutboxJob"'))
    xml = xml.replace(
      "</application>",
      `
        <service android:name=".OutboxJob" android:exported="true"
            android:permission="android.permission.BIND_JOB_SERVICE" />
    </application>`,
    );
  if (!xml.includes('android:name=".IncomingCallActivity"'))
    xml = xml.replace(
      "</application>",
      `
        <activity android:name=".IncomingCallActivity" android:exported="false"
            android:theme="@android:style/Theme.Material.NoActionBar"
            android:showWhenLocked="true" android:turnScreenOn="true"
            android:launchMode="singleTask" android:taskAffinity="app.logoshome.shell.calls"
            android:excludeFromRecents="true" />
        <service android:name=".NativeCallService" android:exported="false"
            android:foregroundServiceType="microphone" />
    </application>`,
    );
  if (!firebase)
    return xml
      .replace(
        /<service android:name="com\.capacitorjs\.plugins\.pushnotifications\.MessagingService"[^>]*\/>/,
        "",
      )
      .replace(/<service android:name="\.CallMessagingService"[\s\S]*?<\/service>/, "")
      .replace(/<meta-data android:name="com\.google\.firebase\.messaging[^>]*\/>/, "");
  if (xml.includes('android:name=".CallMessagingService"')) return xml;
  if (!xml.includes("</application>")) throw new Error("Missing Android application");
  if (!xml.includes("xmlns:tools="))
    xml = xml.replace("<manifest ", '<manifest xmlns:tools="http://schemas.android.com/tools" ');
  return xml.replace(
    "</application>",
    `
        <service android:name="com.capacitorjs.plugins.pushnotifications.MessagingService" tools:node="remove" />
        <service android:name=".CallMessagingService" android:exported="false">
            <intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter>
        </service>
        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="incoming-calls" />
    </application>`,
  );
}

// Keep local entitlements intact across repeated cap sync runs.
export function configureAPNs({ info, project, entitlements }, env = "") {
  if (env && !["development", "production"].includes(env)) throw new Error("Invalid CALL_APNS_ENV");
  const put = (xml, key) => {
    const pair = `<key>${key}</key><string>${env}</string>`;
    const pattern = new RegExp(`<key>${key}</key>\\s*<string>[^<]*</string>`);
    if (pattern.test(xml)) return xml.replace(pattern, env ? pair : "");
    if (!env) return xml;
    if (xml.includes(`<key>${key}</key>`) || !/<\/dict>\s*<\/plist>/.test(xml))
      throw new Error("Unexpected plist structure");
    return xml.replace(/<\/dict>\s*<\/plist>/, pair + "$&");
  };
  info = put(info, "LogosHomeAPNSEnvironment");
  if (env || entitlements) {
    entitlements = put(
      entitlements ||
        '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict></dict></plist>',
      "aps-environment",
    );
    if (env && !project.includes("CODE_SIGN_ENTITLEMENTS = App/App.entitlements;")) {
      if (
        project.includes("CODE_SIGN_ENTITLEMENTS =") ||
        !project.includes("INFOPLIST_FILE = App/Info.plist;")
      )
        throw new Error("Check Xcode entitlement settings");
      project = project.replaceAll(
        "INFOPLIST_FILE = App/Info.plist;",
        "$&\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;",
      );
    }
  }
  return { info, project, entitlements };
}
