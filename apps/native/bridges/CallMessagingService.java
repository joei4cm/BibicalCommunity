package app.logoshome.shell;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PowerManager;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/** Runs without a WebView, including when the process is started by FCM. */
public final class CallMessagingService extends MessagingService {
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

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String kind = data.get("kind");
        if (Build.VERSION.SDK_INT < 26
                || message.getNotification() != null
                || (!"incoming-call".equals(kind) && !"call-ended".equals(kind))) {
            super.onMessageReceived(message);
            return;
        }
        long now = System.currentTimeMillis();
        CallNotice call = CallNotice.parse(data, now);
        if (call == null) return;
        SharedPreferences recent = getSharedPreferences("call-notices", MODE_PRIVATE);
        if (!call.supersedes(Math.abs(recent.getLong(call.room, 0)))) return;
        SharedPreferences.Editor editor = recent.edit();
        for (Map.Entry<String, ?> item : recent.getAll().entrySet()) {
            if (Math.abs((Long) item.getValue()) <= now) editor.remove(item.getKey());
        }
        editor.putLong(call.room, call.ended ? -call.expires : call.expires).apply();
        NotificationManager manager = getSystemService(NotificationManager.class);
        String tag = "lh-call-" + call.room;
        if (call.ended) {
            manager.cancel(tag, 1);
            NativeCallService.dismiss(call.room, call.expires);
            return;
        }
        NativeCallService.progress(this, call.expires, 1);
        if (resumed
                && getSystemService(PowerManager.class).isInteractive()
                && !getSystemService(KeyguardManager.class).isKeyguardLocked()) {
            super.onMessageReceived(message);
            return;
        }
        if (!manager.areNotificationsEnabled()) return;
        ensureChannel(manager);
        // BridgeActivity passes these extras through onNewIntent even on cold start.
        Intent open =
                new Intent(this, MainActivity.class)
                        .setAction(tag)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                        .putExtra("google.message_id", message.getMessageId())
                        .putExtra("kind", kind)
                        .putExtra("conversationId", call.room)
                        .putExtra("expires", Long.toString(call.expires));
        PendingIntent tap =
                PendingIntent.getActivity(
                        this,
                        0,
                        open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean system = "1".equals(data.get("systemCall")) && NativeCallService.configured(this);
        boolean video = "true".equals(data.get("video"));
        PendingIntent show =
                system
                        ? IncomingCallActivity.open(this, call.room, call.expires, video, "show")
                        : tap;
        Notification.Builder builder =
                new Notification.Builder(this, CHANNEL)
                        .setCategory(Notification.CATEGORY_CALL)
                        .setSmallIcon(android.R.drawable.sym_call_incoming)
                        .setContentTitle("加利利")
                        .setContentText(video ? "视频来电 · Video call" : "来电 · Incoming call")
                        .setVisibility(Notification.VISIBILITY_PRIVATE)
                        .setTimeoutAfter(Math.max(1, call.expires - System.currentTimeMillis()))
                        .setAutoCancel(!system)
                        .setContentIntent(show);
        if (system) {
            PendingIntent answer =
                    IncomingCallActivity.open(this, call.room, call.expires, video, "answer");
            PendingIntent decline =
                    IncomingCallActivity.open(this, call.room, call.expires, video, "decline");
            if (Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent())
                builder.setFullScreenIntent(show, true);
            if (Build.VERSION.SDK_INT >= 31) {
                android.app.Person person =
                        new android.app.Person.Builder().setName("加利利").build();
                builder.setStyle(Notification.CallStyle.forIncomingCall(person, decline, answer));
            } else {
                builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "拒绝", decline);
                builder.addAction(android.R.drawable.sym_call_incoming, "接听", answer);
            }
        }
        manager.notify(tag, 1, builder.build());
        if (system && manager.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE)
            NativeCallService.progress(this, call.expires, 2);
    }
}
