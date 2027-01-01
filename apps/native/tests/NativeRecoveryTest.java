package app.logoshome.shell;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;
import static org.robolectric.util.ReflectionHelpers.setField;

import android.os.Looper;

import okhttp3.*;

import okio.ByteString;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.*;

import java.io.IOException;
import java.time.Duration;
import java.util.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 35})
@GraphicsMode(GraphicsMode.Mode.LEGACY)
@SQLiteMode(SQLiteMode.Mode.LEGACY)
public class NativeRecoveryTest {
    private final List<Link> links = new ArrayList<>();

    private static final class Link implements WebSocket {
        final Request req;
        final WebSocketListener listener;
        boolean closed;
        String last;

        Link(Request request, WebSocketListener listener) {
            req = request;
            this.listener = listener;
        }

        public Request request() {
            return req;
        }

        public long queueSize() {
            return 0;
        }

        public boolean send(String text) {
            last = text;
            return true;
        }

        public boolean send(ByteString bytes) {
            return true;
        }

        public boolean close(int code, String reason) {
            closed = true;
            return true;
        }

        public void cancel() {
            closed = true;
        }

        void drop() {
            listener.onFailure(this, new IOException("handover"), null);
        }
    }

    private NativeCallService start() throws Exception {
        NativeCallService service =
                Robolectric.buildService(NativeCallService.class).create().get();
        NativeCallService.configure(service, "https://example.invalid");
        long expires = System.currentTimeMillis() + 27000;
        service.getSharedPreferences("call-notices", 0).edit().putLong("dm", expires).commit();
        WebSocket.Factory transport =
                (request, listener) -> {
                    Link link = new Link(request, listener);
                    links.add(link);
                    return link;
                };
        setField(service, "transport", transport);
        assertTrue(service.attach("dm", expires, () -> {}));
        return service;
    }

    @Test public void audioEvidenceRequiresTheSameStreamsAndMatchingHandsFreePort() {
        var flow = new CallAudioFlow();
        assertEquals(0, flow.sample("a", 20, "b", 10, -1));
        assertEquals(0, flow.sample("a", 30, "b", 10, -1));
        assertEquals(0, flow.sample("a", 30, "b", 20, -1));
        assertEquals(0, flow.sample("other", 40, "b", 30, -1));
        flow.reset();
        assertEquals(0, flow.sample("a", 50, "b", 40, 7));
        assertEquals(5, flow.sample("a", 60, "b", 50, 8));
        assertEquals(0, flow.sample("a", -1, "b", 55, 8));
        assertEquals(0, flow.sample("a", 70, "b", 60, 8));
        assertEquals(6, flow.sample("a", 80, "b", 70, 8));
        assertEquals(0, flow.sample("a", 90, "b", 80, -1));
        assertEquals(0, flow.sample("a", 100, "b", 90, 8, "mic", 0, 0));
        assertEquals(0, flow.sample("a", 110, "b", 100, 8, "mic", 0, 1));
        assertEquals(0, flow.sample("a", 120, "b", 110, 8, "mic", 1, 1));
        assertEquals(0, flow.sample("a", 130, "b", 120, 8, "other", 2, 2));
        assertEquals(7, flow.sample("a", 140, "b", 130, 8, "other", 3, 3));
    }

    @Test public void cancelledRingCannotReopenWhileUiDismissalIsQueued() throws Exception {
        var service = start();
        var notices = service.getSharedPreferences("call-notices", 0);
        long deadline = notices.getLong("dm", 0);
        assertTrue(NativeCallService.canOpen(service, "dm", deadline));
        notices.edit().putLong("dm", -deadline).apply();
        assertFalse(NativeCallService.canOpen(service, "dm", deadline));
        assertFalse(service.attach("dm", deadline, () -> {}));
        service.answer();
        assertFalse(service.answered);
        service.hangup();
    }

    @Test public void answerBeforeSignalingIsReadyClaimsExactlyOnce() throws Exception {
        var service = start();
        long deadline = service.getSharedPreferences("call-notices", 0).getLong("dm", 0);
        var link = links.get(0);
        service.answer();
        assertTrue(service.answered);
        assertNull(link.last);
        String ring = "{\"type\":\"ring\",\"expires\":" + deadline + "}";
        link.listener.onMessage(link, ring);
        shadowOf(Looper.getMainLooper()).idle();
        assertTrue(link.last.contains("accept-native"));
        link.last = null;
        service.answer();
        link.listener.onMessage(link, ring);
        shadowOf(Looper.getMainLooper()).idle();
        assertNull(link.last);
        service.hangup();
    }

    @Test public void cpuLockOnlyCoversAnsweredHandshakeAndRecovery() throws Exception {
        var service = start();
        service.keepConnecting();
        assertNull(org.robolectric.util.ReflectionHelpers.getField(service, "connectingLock"));
        service.answered = true;
        service.keepConnecting();
        android.os.PowerManager.WakeLock lock =
                org.robolectric.util.ReflectionHelpers.getField(service, "connectingLock");
        assertTrue(lock.isHeld());
        setField(service, "connected", true);
        service.keepConnecting();
        assertFalse(lock.isHeld());
        setField(service, "reconnecting", true);
        service.keepConnecting();
        lock = org.robolectric.util.ReflectionHelpers.getField(service, "connectingLock");
        assertTrue(lock.isHeld());
        service.hangup();
        assertFalse(lock.isHeld());
    }

    @Test public void notificationControlsTargetOnlyTheAnsweredRing() throws Exception {
        NativeCallService service = start();
        long deadline = service.getSharedPreferences("call-notices", 0).getLong("dm", 0);
        android.content.Intent control = new android.content.Intent().putExtra("room", "dm")
                .putExtra("expires", deadline).putExtra("command", "mute");
        service.onStartCommand(control, 0, 1);
        assertFalse(service.muted);
        service.answered = true;
        service.onStartCommand(control, 0, 2);
        service.onStartCommand(control, 0, 3);
        assertTrue(service.muted);
        service.onStartCommand(control.putExtra("command", "unmute"), 0, 4);
        assertFalse(service.muted);
        control.putExtra("command", "hangup");
        service.onStartCommand(control.putExtra("expires", deadline - 1), 0, 5);
        assertFalse(service.finished);
        service.onStartCommand(control.putExtra("expires", deadline), 0, 6);
        assertTrue(service.finished);
    }

    @Test public void answerDuringHandoverWaitsForFreshInvitation() throws Exception {
        var service = start();
        var main = shadowOf(Looper.getMainLooper());
        long expires = service.getSharedPreferences("call-notices", 0).getLong("dm", 0);
        String ring = "{\"type\":\"ring\",\"expires\":" + expires + "}";
        Link first = links.get(0);
        first.listener.onMessage(first, ring);
        first.drop();
        main.idle();
        service.answered = true;
        main.idleFor(Duration.ofMillis(350));
        Link second = links.get(1);
        assertNull(second.req.header("X-Call-Resume"));
        first.listener.onMessage(first, ring);
        main.idle();
        assertNull(second.last);
        second.listener.onMessage(second, ring);
        main.idle();
        assertTrue(second.last.contains("accept-native"));
        service.hangup();
    }

    @Test public void cancellationDuringBackoffSuppressesReopen() throws Exception {
        var service = start();
        links.get(0).drop();
        var main = shadowOf(Looper.getMainLooper());
        main.idle();
        assertFalse(service.finished);
        service.getSharedPreferences("call-notices", 0).edit().putLong("dm", -1).commit();
        main.idleFor(Duration.ofSeconds(2));
        assertTrue(service.finished);
        assertEquals(1, links.size());
    }

    @Test public void focusRecoveryPreservesExplicitMute() throws Exception {
        NativeCallService service = start();
        service.muted = true;
        service.focusChanged(android.media.AudioManager.AUDIOFOCUS_LOSS_TRANSIENT);
        assertTrue(service.interrupted && service.muted);
        service.focusChanged(android.media.AudioManager.AUDIOFOCUS_GAIN);
        assertTrue(!service.interrupted && service.muted);
        service.decline();
    }

    @Test
    public void acceptedCallKeepsMuteAndIgnoresStaleCallbacksUntilDeadline() throws Exception {
        NativeCallService service = start();
        service.answered = service.connected = service.muted = true;
        setField(service, "resumeToken", "test-recovery");
        Link first = links.get(0);
        assertNull(first.req.header("X-Call-Resume"));
        first.drop();
        var main = shadowOf(Looper.getMainLooper());
        main.idleFor(Duration.ofMillis(350));
        assertTrue(first.closed && service.reconnecting && service.muted && !service.finished);
        Link next = links.get(1);
        assertEquals("test-recovery", next.req.header("X-Call-Resume"));
        assertEquals(first.req.url(), next.req.url());
        assertEquals(first.req.header("Authorization"), next.req.header("Authorization"));
        first.listener.onClosing(first, 1000, "replaced");
        first.listener.onMessage(first, "{\"type\":\"hangup\"}");
        first.drop();
        main.idleFor(Duration.ofSeconds(1));
        assertFalse(service.finished);
        assertEquals(2, links.size());
        next.drop();
        main.idleFor(Duration.ofMillis(700));
        assertEquals(3, links.size());
        main.idleFor(Duration.ofSeconds(22));
        assertTrue(service.finished && links.get(2).closed);
    }

    @Test
    public void declineIsExplicitAndNeverReconnects() throws Exception {
        var service = start();
        service.decline();
        assertTrue(links.get(0).last.contains("declined"));
        links.get(0).drop();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(2));
        assertTrue(service.finished);
        assertEquals(1, links.size());
    }
}
