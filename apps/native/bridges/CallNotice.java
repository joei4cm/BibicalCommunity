package app.logoshome.shell;

import java.util.Map;

/** The server's expiry is also the generation number for successive rings in one room. */
final class CallNotice {
    final String room;
    final long expires;
    final boolean ended;

    private CallNotice(String room, long expires, boolean ended) {
        this.room = room;
        this.expires = expires;
        this.ended = ended;
    }

    static CallNotice parse(Map<String, String> data, long now) {
        String room = data.get("conversationId");
        String kind = data.get("kind");
        if (room == null || !room.matches("[a-zA-Z0-9_-]{1,100}")) return null;
        if (!"incoming-call".equals(kind) && !"call-ended".equals(kind)) return null;
        try {
            long expires = Long.parseLong(data.get("expires"));
            if (expires <= now || expires > now + 60000) return null;
            return new CallNotice(room, expires, "call-ended".equals(kind));
        } catch (NumberFormatException invalid) {
            return null;
        }
    }

    // A dismissal takes precedence even if FCM delivers it before the ring.
    boolean supersedes(long lastExpiry) {
        return ended ? expires >= lastExpiry : expires > lastExpiry;
    }
}
