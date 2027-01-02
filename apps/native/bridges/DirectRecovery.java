package app.logoshome.shell;

import android.app.ActivityManager;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.UserManager;

/** Restore the visible, previously enabled listener only after credential storage is unlocked. */
public final class DirectRecovery extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (Build.VERSION.SDK_INT < 26 || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        if (!context.getSystemService(UserManager.class).isUserUnlocked()
                || !DirectService.enabled(context) || !DirectService.restoreEnabled(context)
                || !context.getSystemService(NotificationManager.class).areNotificationsEnabled()
                || (Build.VERSION.SDK_INT >= 28 &&
                    context.getSystemService(ActivityManager.class).isBackgroundRestricted())) return;
        try {
            context.startForegroundService(new Intent(context, DirectService.class).setAction(action));
        } catch (RuntimeException denied) {
            // No alarm, repeated job or activity launch. A visible app can resume the opt-in.
        }
    }
}
