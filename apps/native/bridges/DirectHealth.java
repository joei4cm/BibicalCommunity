package app.logoshome.shell;

/** Main-thread state for one socket. Never treat a cached status as a successful probe. */
final class DirectHealth {
    static final long TIMEOUT_MS = 8000;
    interface Result { void complete(String state, long millis); }
    private Result observer;
    private long started = -1;
    private long verified = -1;
    private boolean supported;

    void ready(boolean canProbe, long now) {
        supported = canProbe;
        verified = now;
    }

    // Coalesce a screen wake, a network change and a manual check. A reply
    // proves that the server still recognizes this device on this socket.
    boolean begin(long now, boolean networkRecovered, Result callback) {
        if (!supported) {
            if (callback != null) callback.complete("unsupported", 0);
            return false;
        }
        if (started >= 0) {
            if (callback != null) {
                if (observer == null) observer = callback;
                else callback.complete("busy", 0);
            }
            return false;
        }
        if (callback == null && now - verified < (networkRecovered ? 3000 : 90000)) return false;
        started = now;
        observer = callback;
        return true;
    }

    void reply(long now, boolean busy) {
        if (started < 0) return;
        if (!busy) verified = now;
        finish(busy ? "busy" : "ok", busy ? 0 : Math.max(1, now - started));
    }

    void reset() {
        supported = false;
        verified = -1;
        finish("failed", 0);
    }

    private void finish(String state, long millis) {
        Result callback = observer;
        observer = null;
        started = -1;
        if (callback != null) callback.complete(state, millis);
    }
}
