package app.logoshome.shell;

import java.util.ArrayList;

public class DirectHealthTest {
    public static void main(String[] args) {
        DirectHealth h = new DirectHealth();
        ArrayList<String> events = new ArrayList<>();
        DirectHealth.Result result = (state, ms) -> events.add(state + ":" + ms);
        assert !h.begin(0, false, result);
        assert events.remove(0).equals("unsupported:0");
        h.ready(true, 1000);
        assert !h.begin(3999, true, null);
        assert h.begin(4000, true, null);
        assert !h.begin(4001, false, result);
        assert !h.begin(4002, false, result);
        assert events.remove(0).equals("busy:0");
        h.reply(4100, false);
        assert events.remove(0).equals("ok:100");
        assert !h.begin(94099, false, null);
        assert h.begin(94100, false, null);
        h.reply(94101, false);
        assert h.begin(94102, false, result);
        h.reply(94105, true);
        assert events.remove(0).equals("busy:0");
        assert h.begin(97110, false, result);
        h.reset();
        h.reply(97112, false);
        assert events.remove(0).equals("failed:0");
        assert events.isEmpty();
        assert !h.begin(97120, true, null);
        h.ready(true, 99999);
        assert h.begin(100000, false, result);
        h.reply(100006, false);
        assert events.remove(0).equals("ok:6");
        System.out.println("Direct health wake, recovery, coalescing, stale responses and timeout reset passed");
    }
}
