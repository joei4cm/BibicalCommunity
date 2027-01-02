package app.logoshome.shell;

import android.os.Build;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class CallMessagingService extends MessagingService {
    static void renew(android.content.Context context, com.getcapacitor.PluginCall call) {
        String expired = call.getString("expired", "");
        if (expired.isEmpty() || NativeCallService.disabled(context)) {
            call.reject("Call registration unavailable");
            return;
        }
        try {
            var messaging = com.google.firebase.messaging.FirebaseMessaging.getInstance();
            messaging.getToken().addOnCompleteListener(current -> {
                if (!current.isSuccessful() || NativeCallService.disabled(context)) {
                    call.reject("Call registration unavailable");
                    return;
                }
                if (!expired.equals(current.getResult())) { call.resolve(); return; }
                messaging.deleteToken().addOnCompleteListener(deleted -> {
                    if (deleted.isSuccessful()) call.resolve();
                    else call.reject("Cannot renew call registration");
                });
            });
        } catch (RuntimeException unavailable) { call.reject("Call registration unavailable"); }
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String kind = data.get("kind");
        if (Build.VERSION.SDK_INT < 26
                || message.getNotification() != null
                || (!"incoming-call".equals(kind) && !"call-ended".equals(kind))) {
            super.onMessageReceived(message);
            return;
        }
        if (CallAlerts.receive(this, data, message.getMessageId())) super.onMessageReceived(message);
    }
}
