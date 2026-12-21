package app.logoshome.shell;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.security.MessageDigest;
import java.util.Locale;

/** Only public information about this installed package, never the signing key. */
@CapacitorPlugin(name = "AppIdentity")
public class AppIdentity extends Plugin {
    @PluginMethod
    @SuppressWarnings("deprecation")
    public void installed(PluginCall call) {
        try {
            PackageManager manager = getContext().getPackageManager();
            boolean modern = Build.VERSION.SDK_INT >= 28;
            PackageInfo info = manager.getPackageInfo(getContext().getPackageName(),
                modern ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES);
            Signature[] signers = modern ? info.signingInfo.getApkContentsSigners() : info.signatures;
            if (signers.length != 1) {
                call.reject("Ambiguous package signer");
                return;
            }
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray());
            StringBuilder fingerprint = new StringBuilder();
            for (byte b : digest) fingerprint.append(String.format(Locale.ROOT, "%02x", b));
            JSObject identity = new JSObject();
            identity.put("signer", fingerprint.toString());
            identity.put("code", modern ? info.getLongVersionCode() : info.versionCode);
            identity.put("version", info.versionName);
            call.resolve(identity);
        } catch (Exception e) {
            call.reject("Cannot read package identity", e);
        }
    }
}
