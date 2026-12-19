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

    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String kind = data.get("kind");
        if (Build.VERSION.SDK_INT < 26 || message.getNotification() != null ||
            (!"incoming-call".equals(kind) && !"call-ended".equals(kind))) {
            super.onMessageReceived(message);
            return;
        }
        long now = System.currentTimeMillis();
        CallNotice call = CallNotice.parse(data, now);
        if (call == null) return;
        SharedPreferences recent = getSharedPreferences("call-notices", MODE_PRIVATE);
        if (!call.supersedes(recent.getLong(call.room, 0))) return;
        SharedPreferences.Editor editor = recent.edit();
        for (Map.Entry<String, ?> item : recent.getAll().entrySet()) {
            if ((Long) item.getValue() <= now) editor.remove(item.getKey());
        }
        editor.putLong(call.room, call.expires).apply();
        NotificationManager manager = getSystemService(NotificationManager.class);
        String tag = "lh-call-" + call.room;
        if (call.ended) {
            manager.cancel(tag, 1);
            return;
        }
        if (resumed && getSystemService(PowerManager.class).isInteractive()
                && !getSystemService(KeyguardManager.class).isKeyguardLocked()) {
            super.onMessageReceived(message);
            return;
        }
        if (!manager.areNotificationsEnabled()) return;
        if (manager.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "LogosHome · Calls",
                NotificationManager.IMPORTANCE_HIGH);
            channel.enableVibration(true);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
        // BridgeActivity passes these extras through onNewIntent even on cold start.
        Intent open = new Intent(this, MainActivity.class).setAction(tag)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("google.message_id", message.getMessageId())
            .putExtra("kind", kind).putExtra("conversationId", call.room)
            .putExtra("expires", Long.toString(call.expires));
        PendingIntent tap = PendingIntent.getActivity(this, 0, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification alert = new Notification.Builder(this, CHANNEL)
            .setCategory(Notification.CATEGORY_CALL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle("LogosHome")
            .setContentText("来电 · Incoming call")
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setTimeoutAfter(Math.max(1, call.expires - System.currentTimeMillis()))
            .setAutoCancel(true).setContentIntent(tap).build();
        manager.notify(tag, 1, alert);
    }
}
