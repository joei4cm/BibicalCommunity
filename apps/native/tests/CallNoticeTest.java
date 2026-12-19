package app.logoshome.shell;

import java.util.Map;

public class CallNoticeTest {
    private static CallNotice read(String kind, String room, String expiry) {
        return CallNotice.parse(Map.of("kind", kind, "conversationId", room, "expires", expiry), 1000);
    }
    public static void main(String[] args) {
        String kind = "incoming-call";
        for (String bad : new String[]{"1000", "not-a-number", "999", "64100"}) {
            assert read(kind, "room", bad) == null;
        }
        assert read(kind, "../room", "1500") == null;
        assert read("chat", "room", "1500") == null;
        CallNotice ring = read(kind, "room", "28000");
        CallNotice cancel = read("call-ended", "room", "28000");
        CallNotice next = read(kind, "room", "32000");
        assert ring.supersedes(0);
        assert !ring.supersedes(ring.expires);
        assert cancel.supersedes(ring.expires);
        assert !ring.supersedes(cancel.expires);
        assert next.supersedes(cancel.expires);
        assert !cancel.supersedes(next.expires);
        System.out.println("Call notice expiry, duplicates and reordering passed");
    }
}
