package app.logoshome.upgrade;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

// Test-only instrumentation, always signed with the disposable PR key.
// It is never compiled into the application or distributed with it.
public final class UpgradeTest extends Instrumentation {
    private boolean seed, calls, verify, handoff;
    private Activity activity;

    @Override public void onCreate(Bundle args) {
        verify = "verify".equals(args.getString("phase"));
        calls = "calls".equals(args.getString("phase"));
        handoff = "handoff".equals(args.getString("phase"));
        seed = "seed".equals(args.getString("phase"));
        start();
    }

    private WebView webView(View view) {
        if (view instanceof WebView) return (WebView) view;
        if (view instanceof ViewGroup) {
            ViewGroup parent = (ViewGroup) view;
            for (int i = 0; i < parent.getChildCount(); i++) {
                WebView found = webView(parent.getChildAt(i));
                if (found != null) return found;
            }
        }
        return null;
    }

    private String evaluate(String script) throws Exception {
        ArrayBlockingQueue<String> result = new ArrayBlockingQueue<>(1);
        runOnMainSync(() -> {
            WebView web = webView(activity.getWindow().getDecorView());
            if (web == null) result.offer("loading");
            else web.evaluateJavascript(script, value -> result.offer(String.valueOf(value)));
        });
        return result.poll(5, TimeUnit.SECONDS);
    }

    // Invoke the installed Capacitor plugin on the upgraded, offline APK.
    // No camera or microphone capture is required for a window transition.
    private void checkPicture() throws Exception {
        evaluate("window.directProbe='starting';" +
            "Capacitor.nativePromise('CallAudio','prepareDirect',{base:'https://example.invalid'})" +
            ".then(({destination})=>Capacitor.nativePromise('CallAudio','startDirect',{destination,messages:true,calls:true}))" +
            ".then(()=>window.directProbe='ready',()=>window.directProbe='failed');true");
        var manager = getTargetContext().getSystemService(android.app.NotificationManager.class);
        boolean visible = false;
        for (int i = 0; i < 60 && !visible; i++) {
            Thread.sleep(200);
            for (var n : manager.getActiveNotifications())
                if (n.getId() == 71 && (n.getNotification().flags & android.app.Notification.FLAG_FOREGROUND_SERVICE) != 0)
                    visible = true;
        }
        if (!visible) throw new AssertionError("Foreground listener missing " + evaluate("window.directProbe"));
        // Radios are off and example.invalid cannot answer. The plugin must
        // never report success from a cached service status.
        evaluate("window.checked='pending';Capacitor.nativePromise('CallAudio','checkDirect',{})" +
            ".then(r=>window.checked=r.state,()=>window.checked='error');true");
        String state = "";
        for (int i = 0; i < 40; i++) {
            Thread.sleep(100);
            state = evaluate("window.checked");
            if (!"\"pending\"".equals(state)) break;
        }
        if (!"\"offline\"".equals(state) && !"\"waiting\"".equals(state))
            throw new AssertionError("Unexpected offline probe " + state);
        evaluate("window.probePip='starting';" +
            "Capacitor.nativePromise('CallAudio','route',{speaker:true,automatic:true})" +
            ".then(()=>Capacitor.nativePromise('CallAudio','pictureInPicture',{portrait:true}))" +
            ".then(()=>window.probePip='entered',()=>window.probePip='denied');true");
        for (int i = 0; i < 50; i++) {
            Thread.sleep(200);
            if (activity.isInPictureInPictureMode()) return;
        }
        throw new AssertionError("No system PiP: " + evaluate("window.probePip"));
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            if (calls) {
                CallNotificationCheck.run(this);
                result.putString("upgrade", "calls-verified");
                finish(Activity.RESULT_OK, result);
                return;
            }
            String target = getTargetContext().getPackageName();
            activity = startActivitySync(new Intent().setClassName(target, target + ".MainActivity")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            if (handoff) {
                CallNotificationCheck.handoff(this, activity);
                result.putString("upgrade", "handed-off");
                finish(Activity.RESULT_OK, result);
                return;
            }
            String script;
            try (java.io.InputStream stream = getContext().getAssets().open("storage.js")) {
                script = new String(stream.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            }
            String state = "";
            for (int i = 0; i < 100; i++) {
                Thread.sleep(500);
                state = evaluate("window.upgradeResult || (document.readyState === 'complete' && " +
                    "location.origin === 'https://localhost' && document.querySelector('#root') ? 'ready' : location.origin + ' ' + document.readyState)");
                if ("\"ready\"".equals(state)) {
                    evaluate("window.upgradeResult='running';window.seedUpgrade=" + seed + ";" + script);
                } else if ("\"pass\"".equals(state)) {
                    if (verify) checkPicture();
                    if (seed) {
                        // finish() kills the instrumented process. Give WebView's
                        // deferred DOM storage writes time to commit while alive.
                        runOnMainSync(() -> activity.moveTaskToBack(true));
                        Thread.sleep(8000);
                    }
                    result.putString("upgrade", seed ? "seeded" : "retained");
                    finish(Activity.RESULT_OK, result);
                    return;
                } else if (state != null && state.contains("fail:")) throw new AssertionError(state);
            }
            throw new AssertionError("WebView did not complete upgrade test, last state " + state);
        } catch (Throwable e) {
            result.putString("failure", android.util.Log.getStackTraceString(e));
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
