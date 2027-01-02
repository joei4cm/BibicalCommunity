import { brandAndroid } from "./branding.mjs";
/**
 * Capacitor regenerates `android/` in CI (`cap add android`).
 * Re-apply shell hardening after add/sync so APKs behave like a native app:
 * - no pinch/zoom chrome
 * - no overscroll rubber-band voids
 * - fixed text zoom (system font scale won't blow the layout)
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { patchPermissions } from "./media-permissions.mjs";
import { configureAndroid, callService } from "./push-config.mjs";
const firebase = configureAndroid();
if (!firebase) {
  // cap sync regenerates these files, including the optional plugin, on every run.
  for (const name of ["capacitor.settings.gradle", "app/capacitor.build.gradle"]) {
    const file = new URL("../android/" + name, import.meta.url);
    writeFileSync(
      file,
      readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => !line.includes(":capacitor-push-notifications"))
        .join("\n"),
    );
  }
  const file = new URL("../android/app/src/main/assets/capacitor.plugins.json", import.meta.url);
  const plugins = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(
    file,
    JSON.stringify(plugins.filter((p) => p.pkg !== "@capacitor/push-notifications")),
  );
}
patchPermissions("android");
const manifest = new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url);
writeFileSync(manifest, callService(readFileSync(manifest, "utf8"), firebase));
const gradle = new URL("../android/app/build.gradle", import.meta.url);
let build = readFileSync(gradle, "utf8");
if (!firebase)
  build = build.replace(/^ *implementation "com\.google\.firebase:firebase-messaging:.*$/gm, "");
if (firebase && !build.includes("com.google.firebase:firebase-messaging:"))
  build = build.replace(
    "dependencies {",
    `dependencies {
    implementation "com.google.firebase:firebase-messaging:24.1.0"`,
  );
if (!build.includes("org.robolectric:robolectric:"))
  build += `
android {
    testOptions.unitTests.includeAndroidResources = true
    sourceSets.test.java.srcDir('../../tests')
}
dependencies {
    testImplementation 'org.robolectric:robolectric:4.14.1'
}
`;
if (!build.includes("scripts/robolectric.gradle"))
  build += "\napply from: '../../scripts/robolectric.gradle'\n";
if (!build.includes("io.github.webrtc-sdk:android:"))
  build += `
dependencies {
    implementation "io.github.webrtc-sdk:android:144.7559.08"
    implementation "com.squareup.okhttp3:okhttp:4.12.0"
}
`;
writeFileSync(gradle, build);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mainActivity = path.join(
  root,
  "android/app/src/main/java/app/logoshome/shell/MainActivity.java",
);

const MAIN_ACTIVITY = `package app.logoshome.shell;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallAudio.class);
        registerPlugin(AppIdentity.class);
        registerPlugin(LibraryExport.class);
        super.onCreate(savedInstanceState);
        hardenWebView();
    }

    @Override public void onResume() {
        super.onResume();
        CallAlerts.resumed = true;
        DirectService.foreground(this);
        if (android.os.Build.VERSION.SDK_INT >= 26 && !isInPictureInPictureMode() && getBridge() != null)
            getBridge().triggerWindowJSEvent("callpipclosed");
    }

    @Override public void onPause() {
        CallAlerts.resumed = false;
        if (android.os.Build.VERSION.SDK_INT >= 26) CallAlerts.background(this);
        super.onPause();
    }

    @Override public void onPictureInPictureModeChanged(boolean active, android.content.res.Configuration config) {
        super.onPictureInPictureModeChanged(active, config);
        if (!active && getBridge() != null) getBridge().triggerWindowJSEvent("callpipclosed");
    }

    private void hardenWebView() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;

        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        WebSettings settings = webView.getSettings();
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
    }
}
`;

if (!existsSync(mainActivity)) throw new Error("Missing generated Android activity");
await brandAndroid();

for (const name of [
  "CallAudio.java",
  "CallAudioFlow.java",
  "CallBluetooth.java",
  "VoiceRecognition.java",
  "OutboxJob.java",
  "AppIdentity.java",
  "LibraryExport.java",
  "CallNotice.java",
  "CallAlerts.java",
  "DirectHealth.java",
  "DirectService.java",
  "DirectRecovery.java",
  "IncomingCallActivity.java",
  "NativeCallService.java",
  "NativePeer.java",
])
  copyFileSync(path.join(root, "bridges", name), path.join(path.dirname(mainActivity), name));
if (readFileSync(mainActivity, "utf8") !== MAIN_ACTIVITY)
  writeFileSync(mainActivity, MAIN_ACTIVITY);
const receiver = path.join(path.dirname(mainActivity), "CallMessagingService.java");
if (firebase) copyFileSync(path.join(root, "bridges/CallMessagingService.java"), receiver);
else
  writeFileSync(
    receiver,
    `package app.logoshome.shell;
final class CallMessagingService {
    static void renew(android.content.Context context, com.getcapacitor.PluginCall call) {
        call.reject("Firebase not installed");
    }
}
`,
  );
