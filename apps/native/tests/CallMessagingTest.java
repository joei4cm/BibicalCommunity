package app.logoshome.shell;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Intent;
import android.service.notification.StatusBarNotification;
import com.google.firebase.messaging.RemoteMessage;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34, 35})
@org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.LEGACY)
@org.robolectric.annotation.SQLiteMode(org.robolectric.annotation.SQLiteMode.Mode.LEGACY)
public class CallMessagingTest {
    private final CallMessagingService service =
        Robolectric.buildService(CallMessagingService.class).create().get();
    private final NotificationManager manager = service.getSystemService(NotificationManager.class);

    private void deliver(String kind, long expires) {
        service.onMessageReceived(new RemoteMessage.Builder("test")
            .setMessageId("message")
            .addData("kind", kind)
            .addData("conversationId", "room")
            .addData("expires", Long.toString(expires)).build());
    }

    @Test public void backgroundNotificationHasPrivateTapAndBoundedLifetime() {
        long deadline = System.currentTimeMillis() + 27000;
        deliver("incoming-call", deadline);
        StatusBarNotification[] alerts = manager.getActiveNotifications();
        assertEquals(1, alerts.length);
        assertEquals("lh-call-room", alerts[0].getTag());
        Notification notification = alerts[0].getNotification();
        assertEquals(Notification.CATEGORY_CALL, notification.category);
        assertEquals(Notification.VISIBILITY_PRIVATE, notification.visibility);
        assertEquals(NotificationManager.IMPORTANCE_HIGH,
            manager.getNotificationChannel(notification.getChannelId()).getImportance());
        assertTrue(notification.getTimeoutAfter() > 0 && notification.getTimeoutAfter() <= 27000);
        Intent intent = shadowOf(notification.contentIntent).getSavedIntent();
        assertEquals("room", intent.getStringExtra("conversationId"));
        assertTrue(intent.hasExtra("google.message_id"));
        assertEquals(MainActivity.class.getName(), intent.getComponent().getClassName());
        deliver("call-ended", deadline);
        deliver("incoming-call", deadline);
        assertEquals(0, manager.getActiveNotifications().length);
    }

    @Test public void keyguardOverridesAStillResumedWebView() {
        CallMessagingService.resumed = true;
        try {
            shadowOf(service.getSystemService(android.app.KeyguardManager.class)).setKeyguardLocked(true);
            deliver("incoming-call", System.currentTimeMillis() + 26000);
            assertEquals(1, manager.getActiveNotifications().length);
        } finally { CallMessagingService.resumed = false; }
    }

    @Test public void disabledNotificationsStayDisabled() {
        shadowOf(manager).setNotificationsEnabled(false);
        deliver("incoming-call", System.currentTimeMillis() + 20000);
        assertEquals(0, manager.getActiveNotifications().length);
    }

    @Test public void lateDismissalDoesNotSilenceTheNextRing() {
        long now = System.currentTimeMillis();
        deliver("incoming-call", now - 1);
        deliver("call-ended", now + 15000);
        deliver("incoming-call", now + 15000);
        assertEquals(0, manager.getActiveNotifications().length);
        deliver("incoming-call", now + 27000);
        deliver("call-ended", now + 15000);
        assertEquals(1, manager.getActiveNotifications().length);
    }
}
