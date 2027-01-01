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
configureAndroid();
patchPermissions("android");
const manifest = new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url);
writeFileSync(manifest, callService(readFileSync(manifest, "utf8")));
const gradle = new URL("../android/app/build.gradle", import.meta.url);
let build = readFileSync(gradle, "utf8");
if (!build.includes("com.google.firebase:firebase-messaging:"))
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
const mainActivity = path.join(root, "android/app/src/main/java/app/logoshome/shell/MainActivity.java");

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
        CallMessagingService.resumed = true;
        if (android.os.Build.VERSION.SDK_INT >= 26 && !isInPictureInPictureMode() && getBridge() != null)
            getBridge().triggerWindowJSEvent("callpipclosed");
    }

    @Override public void onPause() {
        CallMessagingService.resumed = false;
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
  "CallMessagingService.java",
  "IncomingCallActivity.java",
  "NativeCallService.java",
  "NativePeer.java",
])
  copyFileSync(path.join(root, "bridges", name), path.join(path.dirname(mainActivity), name));
if (readFileSync(mainActivity, "utf8") !== MAIN_ACTIVITY) writeFileSync(mainActivity, MAIN_ACTIVITY);
