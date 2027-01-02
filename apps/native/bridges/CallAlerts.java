package app.logoshome.shell;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PowerManager;

import java.util.Map;
import java.util.HashMap;

// Shared by both native transports, even when the WebView is suspended.
final class CallAlerts {
    static final String CHANNEL = "incoming-calls";
    static volatile boolean resumed;

    // Existing channels belong to the user, including silenced channels.
    static void ensureChannel(NotificationManager manager) {
        if (manager.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel channel =
                    new NotificationChannel(
                            CHANNEL, "加利利 · Calls", NotificationManager.IMPORTANCE_HIGH);
            channel.setSound(android.provider.Settings.System.DEFAULT_RINGTONE_URI,
                    new android.media.AudioAttributes.Builder()
                            .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build());
            channel.enableVibration(true);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
    }

    // Only invitations deferred to the unlocked WebView live here. Do not
    // persist them as already shown: after process loss the server can still
    // replay a live invitation and the OS can present it on the lock screen.
    private static final Map<String, Map<String, String>> pending = new HashMap<>();

    static void forget() {
        synchronized (NativeCallService.class) { pending.clear(); }
    }

    static void background(Context context) {
        synchronized (NativeCallService.class) {
            if (pending.isEmpty()) return;
            Map<String, Map<String, String>> deferred = new HashMap<>(pending);
            pending.clear();
            if (!NativeCallService.configured(context)) return;
            for (Map<String, String> data : deferred.values()) {
                try { deliver(context, data, "handoff-" + data.get("expires"), true); }
                catch (RuntimeException ignored) { /* notification access may have changed */ }
            }
        }
    }

    static void answeredInApp(Context context, String room, String expires) {
        Map<String,String> data = new HashMap<>();
        data.put("kind","call-ended");
        data.put("conversationId",room);
        data.put("expires",expires);
        receive(context, data, "local");
    }

    // Serialize notification delivery with local revocation, even without a WebView.
    // true means the active, unlocked WebView should handle the ring.
    static boolean receive(Context context, Map<String, String> data, String messageId) {
        synchronized (NativeCallService.class) {
            if (NativeCallService.disabled(context)) return false;
            return deliver(context, data, messageId, false);
        }
    }

    private static boolean deliver(Context context, Map<String, String> data, String messageId, boolean handoff) {
        long now = System.currentTimeMillis();
        CallNotice call = CallNotice.parse(data, now);
        if (call == null) return false;
        SharedPreferences recent = context.getSharedPreferences("call-notices", Context.MODE_PRIVATE);
        if (!call.supersedes(Math.abs(recent.getLong(call.room, 0)))) return false;
        pending.values().removeIf(item -> CallNotice.parse(item, now) == null);
        Map<String, String> previous = pending.get(call.room);
        if (previous != null && !call.supersedes(Long.parseLong(previous.get("expires")))) return false;
        pending.remove(call.room);
        boolean foreground = !handoff && resumed && !call.ended
                && context.getSystemService(PowerManager.class).isInteractive()
                && !context.getSystemService(KeyguardManager.class).isKeyguardLocked();
        if (foreground && "1".equals(data.get("systemCall")) && NativeCallService.configured(context)) {
            pending.put(call.room, new HashMap<>(data));
            NativeCallService.progress(context, call.expires, 1);
            return true;
        }
        SharedPreferences.Editor editor = recent.edit();
        for (Map.Entry<String, ?> item : recent.getAll().entrySet()) {
            if (Math.abs((Long) item.getValue()) <= now) editor.remove(item.getKey());
        }
        editor.putLong(call.room, call.ended ? -call.expires : call.expires).apply();
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        String tag = "lh-call-" + call.room;
        if (call.ended) {
            manager.cancel(tag, 1);
            NativeCallService.dismiss(call.room, call.expires);
            return false;
        }
        NativeCallService.progress(context, call.expires, 1);
        if (foreground) return true;
        if (!manager.areNotificationsEnabled()) return false;
        ensureChannel(manager);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        if (channel == null || channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        // BridgeActivity passes these extras through onNewIntent even on cold start.
        Intent open =
                new Intent(context, MainActivity.class)
                        .setAction(tag)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                        .putExtra("google.message_id", messageId)
                        .putExtra("kind", "incoming-call")
                        .putExtra("conversationId", call.room)
                        .putExtra("expires", Long.toString(call.expires));
        PendingIntent tap =
                PendingIntent.getActivity(
                        context,
                        0,
                        open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean system = "1".equals(data.get("systemCall")) && NativeCallService.configured(context);
        boolean video = "true".equals(data.get("video"));
        PendingIntent show =
                system
                        ? IncomingCallActivity.open(context, call.room, call.expires, video, "show")
                        : tap;
        Notification.Builder builder =
                new Notification.Builder(context, CHANNEL)
                        .setCategory(Notification.CATEGORY_CALL)
                        .setSmallIcon(android.R.drawable.sym_call_incoming)
                        .setContentTitle("加利利")
                        .setContentText(video ? "视频来电 · Video call" : "来电 · Incoming call")
                        .setVisibility(Notification.VISIBILITY_PRIVATE)
                        .setTimeoutAfter(Math.max(1, call.expires - System.currentTimeMillis()))
                        .setOnlyAlertOnce(true)
                        .setAutoCancel(!system)
                        .setContentIntent(show);
        if (system) {
            PendingIntent answer =
                    IncomingCallActivity.open(context, call.room, call.expires, video, "answer");
            PendingIntent decline =
                    IncomingCallActivity.open(context, call.room, call.expires, video, "decline");
            // Some system builds reject CallStyle outside a foreground service
            // without a full-screen intent. Keep both actions on the heads-up
            // notification when Android 14+ disallows a full-screen takeover.
            boolean fullScreen = Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent();
            if (fullScreen) builder.setFullScreenIntent(show, true);
            if (Build.VERSION.SDK_INT >= 31 && fullScreen) {
                android.app.Person person =
                        new android.app.Person.Builder().setName("加利利").build();
                builder.setStyle(Notification.CallStyle.forIncomingCall(person, decline, answer));
            } else {
                builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "拒绝", decline);
                builder.addAction(android.R.drawable.sym_call_incoming, "接听", answer);
            }
        }
        manager.notify(tag, 1, builder.build());
        if (system) NativeCallService.progress(context, call.expires, 2);
        return false;
    }
}
