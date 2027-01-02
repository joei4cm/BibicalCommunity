package app.logoshome.upgrade;

import android.app.Activity;
import android.app.ActivityOptions;
import android.app.Instrumentation;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.os.PowerManager;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.TextView;
import java.lang.reflect.Method;
import java.util.Map;

// The PR-only instrumentation is signed alongside the app. Inject at the
// decoded direct socket boundary so the shipping manifest has no test entry point.
final class CallNotificationCheck {
    private static Method method(Context c, String owner, String name, Class<?>... types)
            throws Exception {
        Class<?> target = c.getClassLoader().loadClass(c.getPackageName() + "." + owner);
        Method method = target.getDeclaredMethod(name, types);
        method.setAccessible(true);
        return method;
    }

    private static Notification find(NotificationManager manager) {
        for (StatusBarNotification item : manager.getActiveNotifications())
            if ("lh-call-probe".equals(item.getTag())) return item.getNotification();
        return null;
    }

    private static Notification await(NotificationManager manager, boolean visible) {
        long until = SystemClock.elapsedRealtime() + 5000;
        do {
            Notification n = find(manager);
            if ((n != null) == visible) return n;
            SystemClock.sleep(100);
        } while (SystemClock.elapsedRealtime() < until);
        throw new AssertionError(visible ? "No call notification" : "Stale call notification");
    }

    private static void send(Method receive, Context c, String kind, long expires) throws Exception {
        Map<String, String> data = Map.of("kind", kind, "conversationId", "probe",
                "expires", String.valueOf(expires), "systemCall", "1");
        receive.invoke(null, c, new org.json.JSONObject(data));
    }

    private static TextView control(View view, String name) {
        if (view instanceof WebView) throw new AssertionError("Chat exposed on incoming call screen");
        if (view instanceof TextView && name.contentEquals(((TextView) view).getText()))
            return (TextView) view;
        TextView found = null;
        if (view instanceof ViewGroup) {
            ViewGroup parent = (ViewGroup) view;
            for (int i = 0; i < parent.getChildCount(); i++) {
                TextView child = control(parent.getChildAt(i), name);
                if (child != null) found = child;
            }
        }
        return found;
    }

    // Act as the notification sender on the disposable Android 15 AVD.
    // The app itself gets no extra launch privileges or test-only code.
    private static void answer(Instrumentation test, Notification call, long deadline) throws Exception {
        Context c = test.getTargetContext();
        var monitor = test.addMonitor(c.getPackageName() + ".IncomingCallActivity", null, false);
        var options = ActivityOptions.makeBasic();
        options.setPendingIntentBackgroundActivityStartMode(
                ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED);
        Notification.Action answer = call.actions[1];
        if (!"接听".contentEquals(answer.title)) throw new AssertionError("Unexpected answer action");
        answer.actionIntent.send(c, 0, null, null, null, null, options.toBundle());
        Activity activity = test.waitForMonitorWithTimeout(monitor, 10000);
        if (activity == null) throw new AssertionError("Answer did not launch the native activity");
        var progress = c.getSharedPreferences("call-progress", 0);
        long until = SystemClock.elapsedRealtime() + 8000;
        while (SystemClock.elapsedRealtime() < until && progress.getInt("stage", 0) < 3)
            SystemClock.sleep(50);
        if (progress.getLong("expires", 0) != deadline || progress.getInt("stage", 0) != 3)
            throw new AssertionError("No matching foreground microphone service after answer");
        assertLocked(c);
        // No signaling server is reachable offline. Exercise controls while
        // the service waits for the caller before its bounded retry expires.
        String[] outcome = {"Native controls did not respond"};
        test.runOnMainSync(() -> {
            if ((activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) == 0) {
                outcome[0] = "Insecure incoming call activity";
                return;
            }
            View root = activity.findViewById(android.R.id.content);
            var mute = control(root, "静音");
            if (mute == null || !mute.performClick()) return;
            var resume = control(root, "取消静音");
            if (resume == null || !resume.performClick()) return;
            var hangup = control(root, "挂断");
            if (hangup != null && hangup.performClick() && activity.isFinishing()) outcome[0] = null;
        });
        if (outcome[0] != null) throw new AssertionError(outcome[0]);
    }

    static void assertLocked(Context context) {
        var lock = context.getSystemService(KeyguardManager.class);
        if (!lock.isDeviceSecure() || !lock.isDeviceLocked() || !lock.isKeyguardLocked())
            throw new AssertionError("Expected a secure locked device");
    }

    static void handoff(Instrumentation test, Activity activity) throws Exception {
        Context c = test.getTargetContext();
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        Method receive = method(c, "DirectService", "deliver", Context.class, org.json.JSONObject.class);
        method(c, "NativeCallService", "configure", Context.class, String.class)
                .invoke(null, c, "https://example.invalid");
        test.waitForIdleSync();
        long expires = System.currentTimeMillis() + 14000;
        send(receive, c, "incoming-call", expires);
        SystemClock.sleep(400);
        if (find(manager) != null) throw new AssertionError("Duplicate foreground ring");
        test.runOnMainSync(() -> activity.moveTaskToBack(true));
        Notification n = await(manager, true);
        if (n.visibility != Notification.VISIBILITY_PRIVATE || n.fullScreenIntent != null)
            throw new AssertionError("Unsafe handoff");
        send(receive, c, "call-ended", expires);
        await(manager, false);
    }

    static void run(Instrumentation test) throws Exception {
        Context c = test.getTargetContext();
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled() || manager.canUseFullScreenIntent())
            throw new AssertionError("Expected notifications with full screen denied");
        PowerManager power = c.getSystemService(PowerManager.class);
        for (int i = 0; i < 40 && power.isInteractive(); i++) SystemClock.sleep(100);
        if (power.isInteractive()) throw new AssertionError("Screen is still interactive");

        for (int i = 0; i < 50 && !c.getSystemService(KeyguardManager.class).isDeviceLocked(); i++)
            SystemClock.sleep(100);
        assertLocked(c);
        Method receive = method(c, "DirectService", "deliver", Context.class, org.json.JSONObject.class);
        var message = new org.json.JSONObject().put("kind","message").put("at", 42);
        receive.invoke(null,c,message);
        boolean found = false;
        for (int i = 0; i < 40 && !found; i++) {
            SystemClock.sleep(100);
            for (var n : manager.getActiveNotifications())
                if (n.getId() == 72 && n.getNotification().visibility == Notification.VISIBILITY_PRIVATE)
                    found = true;
        }
        if (!found) throw new AssertionError("Missing private message");
        manager.cancel(72);
        SystemClock.sleep(300);
        receive.invoke(null,c,message);
        for (var n : manager.getActiveNotifications())
            if (n.getId() == 72) throw new AssertionError("Duplicate message");
        Method disable = method(c, "NativeCallService", "disable", Context.class);
        Method setup = method(c, "NativeCallService", "configure", Context.class, String.class);
        setup.invoke(null, c, "https://example.invalid");
        long expires = System.currentTimeMillis() + 23000;
        send(receive, c, "incoming-call", expires);
        Notification n = await(manager, true);
        if (!Notification.CATEGORY_CALL.equals(n.category) ||
                n.visibility != Notification.VISIBILITY_PRIVATE || n.fullScreenIntent != null ||
                n.contentIntent == null || n.getTimeoutAfter() <= 0 || n.actions == null ||
                n.actions.length < 2 || n.actions[0].actionIntent == null ||
                n.actions[1].actionIntent == null || n.actions[0].actionIntent.equals(n.actions[1].actionIntent))
            throw new AssertionError("Incomplete heads-up actions, timeout or privacy");
        send(receive, c, "call-ended", expires);
        await(manager, false);
        send(receive, c, "incoming-call", expires);
        SystemClock.sleep(350);
        if (find(manager) != null) throw new AssertionError("Replayed ring");
        send(receive, c, "incoming-call", expires + 1000);
        answer(test, await(manager, true), expires + 1000);
        await(manager, false);
        send(receive, c, "incoming-call", expires + 1500);
        await(manager, true);
        disable.invoke(null, c);
        await(manager, false);
        send(receive, c, "incoming-call", expires + 2000);
        SystemClock.sleep(500);
        if (find(manager) != null) throw new AssertionError("Ring after local opt-out");
        method(c, "DirectService", "stop", Context.class).invoke(null, c);
        receive.invoke(null,c,message.put("at",43));
        for (var item : manager.getActiveNotifications())
            if (item.getId() == 72) throw new AssertionError("Message after stop");
        assertLocked(c);
    }
}
