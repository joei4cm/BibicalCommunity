package app.logoshome.shell;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.content.*;
import android.view.*;
import android.widget.*;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34, 35})
@GraphicsMode(GraphicsMode.Mode.LEGACY)
@SQLiteMode(SQLiteMode.Mode.LEGACY)
public final class LockScreenSmokeTest {
    Context app = RuntimeEnvironment.getApplication();

    String labels(View v) {
        assertFalse(v instanceof android.webkit.WebView);
        if (v instanceof TextView) {
            String text = ((TextView) v).getText().toString();
            if (text.equals("接听") || text.equals("拒绝"))
                assertTrue(v.isClickable() && v.isEnabled());
            return "[" + text + "]";
        }
        String result = "";
        if (v instanceof ViewGroup)
            for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++)
                result += labels(((ViewGroup) v).getChildAt(i));
        return result;
    }

    @Test
    public void privateLockScreen() throws Exception {
        long exp = System.currentTimeMillis() + 25000;
        NativeCallService.configure(app, "https://example.invalid");
        app.getSharedPreferences("call-notices", 0).edit().putLong("room", exp).commit();
        NativeCallService service =
                Robolectric.buildService(NativeCallService.class).create().get();
        // Existing service with a live invitation. Robolectric's default binder is null.
        org.robolectric.util.ReflectionHelpers.setField(service, "room", "room");
        org.robolectric.util.ReflectionHelpers.setField(service, "expires", exp);
        var binder = service.onBind(new Intent(app, NativeCallService.class));
        shadowOf(RuntimeEnvironment.getApplication())
                .setComponentNameAndServiceForBindService(
                        new ComponentName(app, NativeCallService.class), binder);
        Intent i =
                shadowOf(IncomingCallActivity.open(app, "room", exp, true, "show"))
                        .getSavedIntent();
        assertFalse(app.getPackageManager().getActivityInfo(i.getComponent(), 0).exported);
        try (var activity =
                Robolectric.buildActivity(IncomingCallActivity.class, i)
                        .create()
                        .start()
                        .resume()
                        .visible()) {
            var screen = activity.get();
            assertFalse(screen.isFinishing());
            assertTrue(
                    (screen.getWindow().getAttributes().flags
                                    & WindowManager.LayoutParams.FLAG_SECURE)
                            != 0);
            String labels = labels(screen.findViewById(android.R.id.content));
            assertTrue(
                    labels.contains("语音接听") && labels.contains("[拒绝]") && labels.contains("[接听]"));
            assertFalse(labels.contains("room"));
        }
    }

    @Test
    public void rejectForgedOrExpiredAction() throws Exception {
        Intent i =
                shadowOf(
                                IncomingCallActivity.open(
                                        app,
                                        "invalid",
                                        System.currentTimeMillis() - 500,
                                        true,
                                        "answer"))
                        .getSavedIntent();
        try (var activity = Robolectric.buildActivity(IncomingCallActivity.class, i).create()) {
            assertTrue(activity.get().isFinishing());
        }
    }
}
