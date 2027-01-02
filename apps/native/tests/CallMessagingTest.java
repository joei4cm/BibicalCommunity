package app.logoshome.shell;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Intent;
import android.service.notification.StatusBarNotification;

import java.util.Map;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34, 35})
@org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.LEGACY)
@org.robolectric.annotation.SQLiteMode(org.robolectric.annotation.SQLiteMode.Mode.LEGACY)
public class CallMessagingTest {
    private final android.content.Context service = RuntimeEnvironment.getApplication();
    private final NotificationManager manager = service.getSystemService(NotificationManager.class);

    @Test public void directSetupFailsClosedAndOnlyStartsForThePendingDigest() throws Exception {
        assertThrows(java.io.IOException.class, () -> DirectService.prepare(service, "http://example.invalid"));
        String old = DirectService.prepare(service, "https://example.invalid");
        String current = DirectService.prepare(service, "https://example.invalid");
        assertNotEquals(old, current);
        assertThrows(IllegalStateException.class, () -> DirectService.enable(service, old, true, false));
        DirectService.enable(service, current, true, false);
        assertThrows(IllegalStateException.class, () -> DirectService.enable(service, current, true, false));
        assertTrue(DirectService.enabled(service));
        DirectService.messagesOff(service);
        assertFalse(DirectService.enabled(service));
    }

    @Test public void changingSettingsPreservesActiveListenerAndCannotUndoAnOptOut() throws Exception {
        String base = "https://example.invalid";
        String initial = DirectService.prepare(service, base);
        DirectService.enable(service, initial, true, true);
        assertEquals(initial, DirectService.prepare(service, base));
        assertTrue(DirectService.enabled(service));
        assertTrue(DirectService.wants(service, "messages"));
        assertThrows(java.io.IOException.class, () -> DirectService.prepare(service, "https://other.invalid"));
        DirectService.messagesOff(service);
        assertThrows(IllegalStateException.class, () -> DirectService.enable(service, initial, true, true));
        assertTrue(DirectService.enabled(service));
        assertFalse(DirectService.wants(service, "messages"));
        assertTrue(DirectService.wants(service, "calls"));
        DirectService.stop(service);
        assertFalse(DirectService.enabled(service));
    }

    @Test public void directRetrySpreadsBurstsAndCapsPowerCost() {
        assertEquals(1600L, DirectService.backoff(0, 0));
        assertEquals(4000L, DirectService.backoff(1, 0.5));
        assertEquals(32000L, DirectService.backoff(4, 0.5));
        assertEquals(96000L, DirectService.backoff(1000, 0));
        assertEquals(144000L, DirectService.backoff(1000, 1));
    }

    @Test public void progressRejectsLateAndDuplicateUpdatesAndClearsOnLogout() {
        var state = service.getSharedPreferences("call-progress", 0);
        long first = System.currentTimeMillis() + 24000;
        deliver("incoming-call", first);
        assertEquals(first, state.getLong("expires", 0));
        assertEquals(1, state.getInt("stage", 0));
        NativeCallService.progress(service, first, 4);
        NativeCallService.progress(service, first, 2);
        assertEquals(4, state.getInt("stage", 0));
        NativeCallService.progress(service, first+1, 1);
        NativeCallService.progress(service, first, 4);
        assertEquals(1, state.getInt("stage", 0));
        NativeCallService.disable(service);
        NativeCallService.progress(service, first+1, 4);
        assertTrue(state.getAll().isEmpty());
    }

    @Test public void offlineOptOutRemovesOnlyCallsAndPreventsAutomaticReactivation() throws Exception {
        String base = "https://example.invalid";
        String key = NativeCallService.configure(service, base);
        long deadline = System.currentTimeMillis() + 24000;
        deliver("incoming-call", deadline);
        Notification old = manager.getActiveNotifications()[0].getNotification();
        manager.notify("unrelated", 8, old);
        NativeCallService.disable(service);
        assertFalse(NativeCallService.canOpen(service, "room", deadline));
        assertNull(NativeCallService.configure(service, base));
        deliver("incoming-call", deadline + 1000);
        assertEquals(1, manager.getActiveNotifications().length);
        assertEquals("unrelated", manager.getActiveNotifications()[0].getTag());
        NativeCallService.optIn(service);
        assertNotEquals(key, NativeCallService.configure(service, base));
        deliver("incoming-call", deadline + 2000);
        assertEquals(2, manager.getActiveNotifications().length);
    }

    private void deliver(String kind, long expires) {
        CallAlerts.receive(service, Map.of(
                "kind", kind,
                "conversationId", "room",
                "expires", Long.toString(expires)), "message");
    }

    @Test
    public void backgroundNotificationHasPrivateTapAndBoundedLifetime() {
        long deadline = System.currentTimeMillis() + 27000;
        deliver("incoming-call", deadline);
        StatusBarNotification[] alerts = manager.getActiveNotifications();
        assertEquals(1, alerts.length);
        assertEquals("lh-call-room", alerts[0].getTag());
        Notification notification = alerts[0].getNotification();
        assertEquals(Notification.CATEGORY_CALL, notification.category);
        assertEquals(Notification.VISIBILITY_PRIVATE, notification.visibility);
        assertEquals(
                NotificationManager.IMPORTANCE_HIGH,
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

    @Test
    public void keyguardOverridesAStillResumedWebView() {
        CallAlerts.resumed = true;
        try {
            shadowOf(service.getSystemService(android.app.KeyguardManager.class))
                    .setKeyguardLocked(true);
            deliver("incoming-call", System.currentTimeMillis() + 26000);
            assertEquals(1, manager.getActiveNotifications().length);
        } finally {
            CallAlerts.resumed = false;
        }
    }

    @Test
    public void disabledNotificationsStayDisabled() {
        shadowOf(manager).setNotificationsEnabled(false);
        deliver("incoming-call", System.currentTimeMillis() + 20000);
        assertEquals(0, manager.getActiveNotifications().length);
    }

    @Test
    public void systemCallUsesIsolatedScreenAndRejectsLateTaps() throws Exception {
        long deadline = System.currentTimeMillis() + 24000;
        String hash = NativeCallService.configure(service, "https://example.invalid");
        assertTrue(hash.matches("[a-f0-9]{64}"));
        assertEquals(hash, NativeCallService.configure(service, "https://example.invalid"));
        assertNull(NativeCallService.configure(service, "http://example.invalid"));
        CallAlerts.receive(service, Map.of(
                "systemCall", "1",
                "video", "true",
                "kind", "incoming-call",
                "conversationId", "room",
                "expires", Long.toString(deadline)), "message");
        Notification call = manager.getActiveNotifications()[0].getNotification();
        Intent intent = shadowOf(call.contentIntent).getSavedIntent();
        assertEquals(IncomingCallActivity.class.getName(), intent.getComponent().getClassName());
        assertTrue(intent.getBooleanExtra("video", false));
        assertTrue(NativeCallService.canOpen(service, "room", deadline));
        assertFalse(NativeCallService.canOpen(service, "room", deadline + 1));
        assertTrue(call.actions.length >= 2);
        if (android.os.Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent())
            assertNotNull(call.fullScreenIntent);
        else assertNull(call.fullScreenIntent);
        deliver("call-ended", deadline);
        assertFalse(NativeCallService.canOpen(service, "room", deadline));
        assertEquals(0, manager.getActiveNotifications().length);
        NativeCallService.disable(service);
        assertFalse(NativeCallService.configured(service));
    }

    @Test
    public void lateDismissalDoesNotSilenceTheNextRing() {
        long now = System.currentTimeMillis();
        deliver("incoming-call", now - 1);
        deliver("call-ended", now + 15000);
        deliver("incoming-call", now + 15000);
        assertEquals(0, manager.getActiveNotifications().length);
        deliver("incoming-call", now + 27000);
        deliver("call-ended", now + 15000);
        assertEquals(1, manager.getActiveNotifications().length);
    }

    private boolean ringWhileOpen(long deadline) {
        return CallAlerts.receive(service, Map.of(
                "systemCall", "1", "kind", "incoming-call", "conversationId", "room",
                "expires", Long.toString(deadline)), "message");
    }

    @Test public void handoffRespectsLocalAnswerRemoteCancellationAndDisable() throws Exception {
        NativeCallService.configure(service, "https://example.invalid");
        long deadline = System.currentTimeMillis() + 22000;
        shadowOf(service.getSystemService(android.app.KeyguardManager.class)).setKeyguardLocked(false);
        shadowOf(service.getSystemService(android.os.PowerManager.class)).setIsInteractive(true);
        CallAlerts.resumed = true;
        try {
            assertTrue(ringWhileOpen(deadline));
            assertFalse(ringWhileOpen(deadline));
            assertEquals(0, manager.getActiveNotifications().length);
            CallAlerts.answeredInApp(service, "room", Long.toString(deadline));
            CallAlerts.background(service);
            assertEquals(0, manager.getActiveNotifications().length);
            assertTrue(ringWhileOpen(++deadline));
            deliver("call-ended", deadline);
            CallAlerts.background(service);
            assertEquals(0, manager.getActiveNotifications().length);
            assertTrue(ringWhileOpen(++deadline));
            deliver("call-ended", deadline - 1);
            CallAlerts.background(service);
            CallAlerts.background(service);
            assertTrue(NativeCallService.canOpen(service, "room", deadline));
            assertEquals(1, manager.getActiveNotifications().length);
            deliver("call-ended", deadline);
            assertTrue(ringWhileOpen(++deadline));
            NativeCallService.disable(service);
            CallAlerts.background(service);
            assertEquals(0, manager.getActiveNotifications().length);
        } finally {
            CallAlerts.resumed = false;
            CallAlerts.forget();
        }
    }

    @Test public void restartRequiresOptInUnlockAndNotifications() throws Exception {
        var boot = new Intent(Intent.ACTION_BOOT_COMPLETED);
        var update = new Intent(Intent.ACTION_MY_PACKAGE_REPLACED);
        var receiver = new DirectRecovery();
        var starts = new java.util.ArrayList<String>();
        var c = new android.content.ContextWrapper(service) {
            @Override public android.content.ComponentName startForegroundService(Intent intent) {
                starts.add(intent.getAction());
                return intent.getComponent();
            }
        };
        receiver.onReceive(c, boot);
        assertTrue(starts.isEmpty());
        String key = DirectService.prepare(service, "https://example.invalid");
        DirectService.enable(service, key, true, false);
        var user = shadowOf(service.getSystemService(android.os.UserManager.class));
        user.setUserUnlocked(false);
        receiver.onReceive(c, boot);
        user.setUserUnlocked(true);
        DirectService.setRestore(service, false);
        receiver.onReceive(c, update);
        DirectService.setRestore(service, true);
        shadowOf(manager).setNotificationsEnabled(false);
        receiver.onReceive(c, boot);
        shadowOf(manager).setNotificationsEnabled(true);
        receiver.onReceive(c, new Intent(Intent.ACTION_SCREEN_ON));
        assertTrue(starts.isEmpty());
        receiver.onReceive(c, boot);
        receiver.onReceive(c, update);
        assertEquals(2, starts.size());
        DirectService.stop(service);
        receiver.onReceive(c, boot);
        assertEquals(2, starts.size());
    }

    @Test public void saverOnlySlowsPersistentFailures() {
        assertEquals(2000, DirectService.retryDelay(0, .5, true));
        assertEquals(16000, DirectService.retryDelay(3, .5, true));
        assertEquals(64000, DirectService.retryDelay(4, .5, true));
        assertEquals(240000, DirectService.retryDelay(18, .5, true));
        assertEquals(120000, DirectService.retryDelay(18, .5, false));
    }
}
