package app.logoshome.upgrade;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.os.PowerManager;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import java.lang.reflect.Method;
import java.util.Map;

// The PR-only instrumentation is signed alongside the app. Inject at the
// decoded FCM boundary so the shipping manifest has no test entry point.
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
        if (Boolean.TRUE.equals(receive.invoke(null, c, data, "pr-check")))
            throw new AssertionError("Unexpected foreground delivery");
    }

    static void run(Context c) throws Exception {
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled() || manager.canUseFullScreenIntent())
            throw new AssertionError("Expected notifications with full screen denied");
        PowerManager power = c.getSystemService(PowerManager.class);
        for (int i = 0; i < 40 && power.isInteractive(); i++) SystemClock.sleep(100);
        if (power.isInteractive()) throw new AssertionError("Screen is still interactive");

        Method receive = method(c, "CallMessagingService", "receive", Context.class, Map.class, String.class);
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
        await(manager, true);
        disable.invoke(null, c);
        await(manager, false);
        send(receive, c, "incoming-call", expires + 2000);
        SystemClock.sleep(500);
        if (find(manager) != null) throw new AssertionError("Ring after local opt-out");
    }
}
