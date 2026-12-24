package app.logoshome.shell;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.ByteArrayOutputStream;
import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.Base64;
import java.util.Random;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.annotation.SQLiteMode;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
@GraphicsMode(GraphicsMode.Mode.LEGACY)
@SQLiteMode(SQLiteMode.Mode.LEGACY)
public class LibraryExportTest {
    private final Context app = RuntimeEnvironment.getApplication();
    private Intent opened;
    private final LibraryExport writer = new LibraryExport() {
        @Override public void startActivityForResult(PluginCall call, Intent intent, String callback) {
            opened = intent;
        }
        @Override public Context getContext() { return app; }
    };

    private static class Call extends PluginCall {
        JSObject reply;
        String error;
        Call(JSObject data) { super(null, "LibraryExport", "1", "test", data); }
        @Override public void resolve(JSObject value) { reply = value; }
        @Override public void resolve() { reply = new JSObject(); }
        @Override public void reject(String reason, String code, Exception err, JSObject data) {
            error = reason;
        }
    }

    private Call pick(String uri, int result) throws Exception {
        Method callback = LibraryExport.class.getDeclaredMethod("destination", PluginCall.class, ActivityResult.class);
        callback.setAccessible(true);
        Call call = new Call(new JSObject());
        callback.invoke(writer, call, new ActivityResult(result, new Intent().setData(Uri.parse(uri))));
        return call;
    }

    @Test public void epubUsesEpubMimeAndBackupDoesNot() throws Exception {
        writer.begin(new Call(new JSObject().put("epub", true)));
        assertEquals("application/epub+zip", opened.getType());
        assertTrue(opened.getStringExtra(Intent.EXTRA_TITLE).endsWith(".epub"));
        pick("content://test/void", Activity.RESULT_CANCELED);
        writer.begin(new Call(new JSObject().put("epub", false)));
        assertEquals("application/octet-stream", opened.getType());
        assertTrue(opened.getStringExtra(Intent.EXTRA_TITLE).endsWith(".galilee"));
    }
    @Test public void onlyWritesToChosenDocumentAndPreservesFinalPartialChunk() throws Exception {
        String uri = "content://test/documents/books.galilee";
        assertTrue(pick(uri, Activity.RESULT_CANCELED).reply.getBoolean("cancelled"));
        assertNotNull(pick("file:///ignored", Activity.RESULT_OK).error);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        shadowOf(app.getContentResolver()).registerOutputStream(Uri.parse(uri), out);
        assertNotNull(pick(uri, Activity.RESULT_OK).reply);

        int size = 192 * 1024;
        byte[] data = new byte[2 * size + 17];
        new Random(42).nextBytes(data);
        for (int i = 0; i < data.length; i += size) {
            byte[] part = Arrays.copyOfRange(data, i, Math.min(i + size, data.length));
            Call call = new Call(new JSObject().put("chunk", Base64.getEncoder().encodeToString(part)));
            writer.append(call);
            assertNotNull(call.error, call.reply);
        }
        Call end = new Call(new JSObject());
        writer.finish(end);
        assertNotNull(end.reply);
        assertArrayEquals(data, out.toByteArray());
        Call extra = new Call(new JSObject());
        writer.finish(extra);
        assertNotNull(extra.error);
    }
}
