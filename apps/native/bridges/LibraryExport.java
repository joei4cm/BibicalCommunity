package app.logoshome.shell;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;

// No storage permission or caller-supplied path. Only the URI returned by the
// system save dialog is writable, and only for this export.
@CapacitorPlugin(name="LibraryExport")
public class LibraryExport extends Plugin {
    private OutputStream stream;
    private boolean choosing;
    private int written;

    @PluginMethod public synchronized void begin(PluginCall call) {
        if (choosing || stream != null) { call.reject("Export in progress"); return; }
        boolean epub = Boolean.TRUE.equals(call.getBoolean("epub"));
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE).setType(epub ? "application/epub+zip" : "application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, epub ? "Galilee-book.epub" : "Galilee-library.galilee");
        choosing = true;
        try { startActivityForResult(call, intent, "destination"); }
        catch (RuntimeException error) { choosing = false; call.reject("Picker unavailable", error); }
    }

    @ActivityCallback private synchronized void destination(PluginCall call, ActivityResult result) {
        choosing = false;
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        JSObject response = new JSObject();
        if (result.getResultCode()!=Activity.RESULT_OK || uri==null) {
            response.put("cancelled", true);
            call.resolve(response);
            return;
        }
        try {
            if (!"content".equals(uri.getScheme())) throw new IOException("Invalid destination");
            stream = getContext().getContentResolver().openOutputStream(uri, "wt");
            if (stream == null) throw new IOException("No output stream");
            written = 0;
            call.resolve(response);
        } catch (Exception error) { call.reject("Cannot save file", error); }
    }

    @PluginMethod public synchronized void append(PluginCall call) {
        String chunk = call.getString("chunk");
        try {
            if (stream==null || chunk==null || chunk.length()>262144) throw new IOException("Invalid chunk");
            byte[] bytes = Base64.decode(chunk, Base64.NO_WRAP);
            written += bytes.length;
            if (written>96*1024*1024) throw new IOException("File too large");
            stream.write(bytes);
            call.resolve();
        } catch (Exception error) { closeQuietly(); call.reject("Write failed", error); }
    }

    @PluginMethod public synchronized void finish(PluginCall call) {
        try {
            if (stream==null) throw new IOException("No destination");
            stream.close();
            call.resolve();
        } catch (IOException error) { call.reject("Flush failed",error); }
        finally { stream=null; }
    }

    @PluginMethod public synchronized void abort(PluginCall call) { closeQuietly(); call.resolve(); }
    @Override protected synchronized void handleOnDestroy() { closeQuietly(); }
    private void closeQuietly() {
        try { if (stream!=null) stream.close(); } catch (IOException ignored) {}
        stream=null;
    }
}
